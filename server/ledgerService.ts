import {
  ACCOUNT_MAP,
  ACCOUNT_PROFILES,
  STARTING_CASH_USD,
  VALID_ACCOUNT_IDS,
  type AccountId,
} from './accountRegistry.js';
import { sql, withTransaction, type QueryExecutor } from './db.js';
import {
  fetchMarketQuotes,
  normalizeDisplaySymbol,
  type QuoteBatchResponse,
} from './quoteService.js';
import {
  FEE_MODEL_ID,
  evaluateAccount,
  executeMarketOrder,
  normalizeTicker,
  roundMoney,
  roundShares,
  roundUnitCost,
  type AccountState,
  type AccountValuation,
  type LegacyQuoteSource,
  type OrderSide,
  type Position,
  type StockQuote,
  type TradeFeeBreakdown,
  type TradeFill,
} from './tradingCore.js';

const MAX_FILLS_LIMIT = 200;
const MAX_WATCHLIST_SIZE = 50;
const MAX_NOTE_LENGTH = 280;
const MAX_CLIENT_ORDER_ID_LENGTH = 64;
const CLIENT_ORDER_ID_REGEX = /^[A-Za-z0-9._:-]{1,64}$/;
const MAX_ORDER_SHARES = 1_000_000;
const MAX_ORDER_AMOUNT_USD = 1_000_000;
const MAX_IMPORT_FILLS = 500;
const MAX_IMPORT_POSITIONS = 100;

interface AccountRow {
  account_id: string;
  starting_cash: number;
  cash: number;
  realized_pnl: number;
  total_fees: number | null;
  watchlist: unknown;
  updated_at: string | number;
}

interface PositionRow {
  account_id: string;
  symbol: string;
  name: string;
  shares: number;
  avg_cost: number;
  updated_at: string | number;
}

interface FillRow {
  id: string;
  account_id: string;
  symbol: string;
  name: string;
  side: string;
  shares: number;
  price: number;
  total: number;
  fee_total: number | null;
  fee_commission: number | null;
  fee_platform: number | null;
  fee_settlement: number | null;
  fee_sec: number | null;
  fee_taf: number | null;
  net_cash_delta: number | null;
  realized_pnl: number | null;
  quote_source: string;
  note: string | null;
  client_order_id: string | null;
  actor: string | null;
  executed_at: string | number;
}

export type QuoteFetcher = (symbols: string[]) => Promise<QuoteBatchResponse>;

function parseWatchlist(raw: unknown, accountId: AccountId): string[] {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }
  }
  if (Array.isArray(parsed)) {
    const clean = Array.from(
      new Set(
        parsed
          .filter((item): item is string => typeof item === 'string')
          .map((item) => normalizeDisplaySymbol(item))
          .filter((item): item is string => item !== null),
      ),
    ).slice(0, MAX_WATCHLIST_SIZE);
    if (clean.length > 0) {
      return clean;
    }
  }
  return [...ACCOUNT_MAP[accountId].defaultWatchlist];
}

function rowToFill(row: FillRow): TradeFill {
  const side: OrderSide = row.side === 'SELL' ? 'SELL' : 'BUY';
  const total = Number(row.total);
  const commission = Number(row.fee_commission ?? 0) || 0;
  const platformFee = Number(row.fee_platform ?? 0) || 0;
  const settlementFee = Number(row.fee_settlement ?? 0) || 0;
  const secFee = Number(row.fee_sec ?? 0) || 0;
  const tafFee = Number(row.fee_taf ?? 0) || 0;
  const feeTotal =
    row.fee_total !== null && row.fee_total !== undefined
      ? Number(row.fee_total)
      : roundMoney(commission + platformFee + settlementFee + secFee + tafFee);
  const fees: TradeFeeBreakdown = {
    model: FEE_MODEL_ID,
    commission,
    platformFee,
    settlementFee,
    secFee,
    tafFee,
    total: feeTotal,
  };
  const netCashDelta =
    row.net_cash_delta !== null && row.net_cash_delta !== undefined
      ? Number(row.net_cash_delta)
      : side === 'BUY'
        ? roundMoney(-(total + feeTotal))
        : roundMoney(total - feeTotal);

  return {
    id: row.id,
    accountId: row.account_id as AccountId,
    symbol: row.symbol,
    name: row.name,
    side,
    shares: Number(row.shares),
    price: Number(row.price),
    total,
    fees,
    netCashDelta,
    realizedPnl: row.realized_pnl === null || row.realized_pnl === undefined ? null : Number(row.realized_pnl),
    quoteSource: (row.quote_source || 'cnbc-delayed') as LegacyQuoteSource,
    executedAt: Number(row.executed_at),
    ...(row.note ? { note: row.note } : {}),
    ...(row.actor ? { actor: row.actor } : {}),
    ...(row.client_order_id ? { clientOrderId: row.client_order_id } : {}),
  };
}

function assembleAccountState(
  accountId: AccountId,
  accountRow: AccountRow | undefined,
  positionRows: PositionRow[],
  fillRows: FillRow[],
): AccountState {
  const positions: Record<string, Position> = {};
  for (const row of positionRows) {
    const shares = Number(row.shares);
    const avgCost = Number(row.avg_cost);
    if (Number.isFinite(shares) && shares > 0 && Number.isFinite(avgCost) && avgCost > 0) {
      positions[row.symbol] = {
        symbol: row.symbol,
        name: row.name,
        shares,
        avgCost,
        updatedAt: Number(row.updated_at),
      };
    }
  }

  const fills = fillRows.map(rowToFill);
  const summedFillFees = roundMoney(fills.reduce((acc, f) => acc + (f.fees?.total ?? 0), 0));
  const storedTotalFees =
    accountRow && accountRow.total_fees !== null && accountRow.total_fees !== undefined
      ? Number(accountRow.total_fees)
      : summedFillFees;

  return {
    id: accountId,
    startingCash: accountRow ? Number(accountRow.starting_cash) : STARTING_CASH_USD,
    cash: accountRow ? Number(accountRow.cash) : STARTING_CASH_USD,
    realizedPnl: accountRow ? Number(accountRow.realized_pnl) : 0,
    totalFees: Number.isFinite(storedTotalFees) ? roundMoney(storedTotalFees) : summedFillFees,
    positions,
    fills,
    watchlist: parseWatchlist(accountRow?.watchlist, accountId),
    updatedAt: accountRow ? Number(accountRow.updated_at) : Date.now(),
  };
}

export function clampFillsLimit(raw: string | number | null | undefined, defaultLimit = 50): number {
  const parsed = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number.parseInt(raw, 10) : Number.NaN;
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return defaultLimit;
  }
  return Math.min(MAX_FILLS_LIMIT, Math.max(1, Math.floor(parsed)));
}

async function seedAccountsWithExecutor(exec: QueryExecutor): Promise<void> {
  const now = Date.now();
  for (const profile of ACCOUNT_PROFILES) {
    await exec.query(
      `INSERT INTO paper_accounts (account_id, starting_cash, cash, realized_pnl, total_fees, watchlist, updated_at)
       VALUES ($1, $2, $3, 0, 0, $4::jsonb, $5)
       ON CONFLICT (account_id) DO NOTHING`,
      [
        profile.id,
        STARTING_CASH_USD,
        STARTING_CASH_USD,
        JSON.stringify(profile.defaultWatchlist),
        now,
      ],
    );
  }
}

export async function ensureAccountsSeeded(): Promise<void> {
  await seedAccountsWithExecutor({
    query: (text, params) => sql(text, params),
  });
}

async function loadAccountWithExecutor(
  exec: QueryExecutor,
  accountId: AccountId,
  fillsLimit = 50,
): Promise<AccountState> {
  const [accountRows, positionRows, fillRows] = await Promise.all([
    exec.query<AccountRow>(
      `SELECT account_id, starting_cash, cash, realized_pnl, total_fees, watchlist, updated_at
       FROM paper_accounts
       WHERE account_id = $1`,
      [accountId],
    ),
    exec.query<PositionRow>(
      `SELECT account_id, symbol, name, shares, avg_cost, updated_at
       FROM paper_positions
       WHERE account_id = $1
       ORDER BY symbol ASC`,
      [accountId],
    ),
    exec.query<FillRow>(
      `SELECT id, account_id, symbol, name, side, shares, price, total,
              fee_total, fee_commission, fee_platform, fee_settlement, fee_sec, fee_taf, net_cash_delta,
              realized_pnl, quote_source, note, client_order_id, actor, executed_at
       FROM paper_fills
       WHERE account_id = $1
       ORDER BY executed_at DESC
       LIMIT $2`,
      [accountId, fillsLimit],
    ),
  ]);

  return assembleAccountState(accountId, accountRows[0], positionRows, fillRows);
}

export async function getAccountState(
  accountId: AccountId,
  options?: { fillsLimit?: number },
): Promise<AccountState> {
  await ensureAccountsSeeded();
  const limit = clampFillsLimit(options?.fillsLimit, 50);
  return loadAccountWithExecutor({ query: (text, params) => sql(text, params) }, accountId, limit);
}

export async function getAllAccountsState(options?: {
  fillsLimit?: number;
}): Promise<Record<AccountId, AccountState>> {
  await ensureAccountsSeeded();
  const limit = clampFillsLimit(options?.fillsLimit, 100);

  const [accountRows, positionRows, fillRows] = await Promise.all([
    sql<AccountRow>(
      `SELECT account_id, starting_cash, cash, realized_pnl, total_fees, watchlist, updated_at
       FROM paper_accounts`,
    ),
    sql<PositionRow>(
      `SELECT account_id, symbol, name, shares, avg_cost, updated_at
       FROM paper_positions
       ORDER BY symbol ASC`,
    ),
    sql<FillRow>(
      `SELECT id, account_id, symbol, name, side, shares, price, total,
              fee_total, fee_commission, fee_platform, fee_settlement, fee_sec, fee_taf, net_cash_delta,
              realized_pnl, quote_source, note, client_order_id, actor, executed_at
       FROM paper_fills
       ORDER BY executed_at DESC`,
    ),
  ]);

  const accById = new Map<string, AccountRow>();
  for (const row of accountRows) {
    accById.set(row.account_id, row);
  }

  const posById = new Map<string, PositionRow[]>();
  for (const row of positionRows) {
    const list = posById.get(row.account_id) ?? [];
    list.push(row);
    posById.set(row.account_id, list);
  }

  const fillsById = new Map<string, FillRow[]>();
  for (const row of fillRows) {
    const list = fillsById.get(row.account_id) ?? [];
    if (list.length < limit) {
      list.push(row);
      fillsById.set(row.account_id, list);
    }
  }

  const result = {} as Record<AccountId, AccountState>;
  for (const id of VALID_ACCOUNT_IDS) {
    result[id] = assembleAccountState(
      id,
      accById.get(id),
      posById.get(id) ?? [],
      fillsById.get(id) ?? [],
    );
  }
  return result;
}

export async function evaluateAccountWithLiveQuotes(
  account: AccountState,
  quoteFetcher: QuoteFetcher = fetchMarketQuotes,
): Promise<{
  valuation: AccountValuation;
  quotes: Record<string, StockQuote>;
  unavailable: string[];
}> {
  const heldSymbols = Object.keys(account.positions);
  if (heldSymbols.length === 0) {
    return {
      valuation: evaluateAccount(account, {}),
      quotes: {},
      unavailable: [],
    };
  }

  const quotes: Record<string, StockQuote> = {};
  const unavailable: string[] = [];

  for (let i = 0; i < heldSymbols.length; i += 20) {
    const chunk = heldSymbols.slice(i, i + 20);
    const batch = await quoteFetcher(chunk);
    for (const [sym, q] of Object.entries(batch.quotes)) {
      quotes[sym] = q;
    }
    for (const sym of batch.unavailable) {
      unavailable.push(sym);
    }
  }

  return {
    valuation: evaluateAccount(account, quotes),
    quotes,
    unavailable,
  };
}

export interface ServerTradeInput {
  accountId: AccountId;
  side: unknown;
  symbol: unknown;
  shares?: unknown;
  amountUsd?: unknown;
  sellAll?: unknown;
  note?: unknown;
  clientOrderId?: unknown;
  actor: string;
  quoteFetcher?: QuoteFetcher;
  now?: number;
}

export type ServerTradeOutcome =
  | {
      ok: true;
      idempotentReplay: boolean;
      account: AccountState;
      fill: TradeFill;
      quote: StockQuote | null;
      valuation: AccountValuation;
    }
  | {
      ok: false;
      status: 400 | 503;
      error: string;
      cash?: number;
      heldShares?: number;
    };

export async function executeServerTrade(input: ServerTradeInput): Promise<ServerTradeOutcome> {
  const rawSide = typeof input.side === 'string' ? input.side.trim().toUpperCase() : '';
  if (rawSide !== 'BUY' && rawSide !== 'SELL') {
    return { ok: false, status: 400, error: '請提供有效的買賣方向（side 須為 "BUY" 或 "SELL"）。' };
  }
  const side: OrderSide = rawSide;

  const rawSymbol = typeof input.symbol === 'string' ? normalizeTicker(input.symbol) : '';
  const symbol = normalizeDisplaySymbol(rawSymbol);
  if (!symbol) {
    return { ok: false, status: 400, error: '請提供有效的美股代號（例如 AAPL、NVDA、BRK.B）。' };
  }

  const hasShares = input.shares !== undefined && input.shares !== null && input.shares !== '';
  const hasAmount = input.amountUsd !== undefined && input.amountUsd !== null && input.amountUsd !== '';
  const sellAll = input.sellAll === true;

  if (sellAll && side !== 'SELL') {
    return { ok: false, status: 400, error: 'sellAll 僅適用於沽出（SELL）訂單。' };
  }

  const sizingCount = Number(hasShares) + Number(hasAmount) + Number(sellAll);
  if (sizingCount === 0) {
    return {
      ok: false,
      status: 400,
      error: '請提供 shares（股數）、amountUsd（美元金額）或 sellAll: true（僅限 SELL）。',
    };
  }
  if (sizingCount > 1) {
    return {
      ok: false,
      status: 400,
      error: 'shares、amountUsd 與 sellAll 只能擇一提供。',
    };
  }

  let parsedShares: number | null = null;
  let parsedAmountUsd: number | null = null;

  if (hasShares) {
    const num = typeof input.shares === 'number' ? input.shares : Number(input.shares);
    if (!Number.isFinite(num) || num <= 0 || num > MAX_ORDER_SHARES) {
      return {
        ok: false,
        status: 400,
        error: `shares 須為大於 0 且不超過 ${MAX_ORDER_SHARES.toLocaleString('en-US')} 的有效數字。`,
      };
    }
    parsedShares = roundShares(num);
  }

  if (hasAmount) {
    const num = typeof input.amountUsd === 'number' ? input.amountUsd : Number(input.amountUsd);
    if (!Number.isFinite(num) || num <= 0 || num > MAX_ORDER_AMOUNT_USD) {
      return {
        ok: false,
        status: 400,
        error: `amountUsd 須為大於 0 且不超過 $${MAX_ORDER_AMOUNT_USD.toLocaleString('en-US')} 的有效數字。`,
      };
    }
    parsedAmountUsd = roundMoney(num);
  }

  let note: string | null = null;
  if (input.note !== undefined && input.note !== null) {
    if (typeof input.note !== 'string') {
      return { ok: false, status: 400, error: 'note 必須為文字字串。' };
    }
    const trimmed = input.note.trim();
    if (trimmed.length > MAX_NOTE_LENGTH) {
      return { ok: false, status: 400, error: `note 長度不可超過 ${MAX_NOTE_LENGTH} 字元。` };
    }
    note = trimmed || null;
  }

  let clientOrderId: string | null = null;
  if (input.clientOrderId !== undefined && input.clientOrderId !== null && input.clientOrderId !== '') {
    if (typeof input.clientOrderId !== 'string') {
      return { ok: false, status: 400, error: 'clientOrderId 必須為文字字串。' };
    }
    const trimmed = input.clientOrderId.trim();
    if (trimmed.length > MAX_CLIENT_ORDER_ID_LENGTH || !CLIENT_ORDER_ID_REGEX.test(trimmed)) {
      return {
        ok: false,
        status: 400,
        error: 'clientOrderId 只允許英數字及 . _ : -，長度上限 64 字元。',
      };
    }
    clientOrderId = trimmed;
  }

  const quoteFetcher = input.quoteFetcher ?? fetchMarketQuotes;

  // Check idempotency before hitting upstream quote providers when clientOrderId was supplied.
  if (clientOrderId) {
    await ensureAccountsSeeded();
    const existing = await sql<FillRow>(
      `SELECT id, account_id, symbol, name, side, shares, price, total,
              fee_total, fee_commission, fee_platform, fee_settlement, fee_sec, fee_taf, net_cash_delta,
              realized_pnl, quote_source, note, client_order_id, actor, executed_at
       FROM paper_fills
       WHERE account_id = $1 AND client_order_id = $2
       LIMIT 1`,
      [input.accountId, clientOrderId],
    );
    if (existing[0]) {
      const account = await getAccountState(input.accountId, { fillsLimit: 50 });
      const { valuation, quotes } = await evaluateAccountWithLiveQuotes(account, quoteFetcher);
      return {
        ok: true,
        idempotentReplay: true,
        account,
        fill: rowToFill(existing[0]),
        quote: quotes[existing[0].symbol] ?? null,
        valuation,
      };
    }
  }

  // Always fetch authoritative market price server-side — never trust client-provided prices.
  const quoteBatch = await quoteFetcher([symbol]);
  const liveQuote = quoteBatch.quotes[symbol] ?? null;
  if (!liveQuote || !Number.isFinite(liveQuote.price) || liveQuote.price <= 0) {
    return {
      ok: false,
      status: 503,
      error: `無法取得 ${symbol} 即時／延遲市場報價，暫停模擬下單，請稍後重試。`,
    };
  }

  const now = input.now ?? Date.now();

  const txResult = await withTransaction<
    | { ok: true; idempotentReplay: boolean; account: AccountState; fill: TradeFill }
    | { ok: false; status: 400; error: string; cash?: number; heldShares?: number }
  >(async (tx) => {
    await seedAccountsWithExecutor(tx);

    const lockedRows = await tx.query<AccountRow>(
      `SELECT account_id, starting_cash, cash, realized_pnl, total_fees, watchlist, updated_at
       FROM paper_accounts
       WHERE account_id = $1
       FOR UPDATE`,
      [input.accountId],
    );

    if (clientOrderId) {
      const dupRows = await tx.query<FillRow>(
        `SELECT id, account_id, symbol, name, side, shares, price, total,
                fee_total, fee_commission, fee_platform, fee_settlement, fee_sec, fee_taf, net_cash_delta,
                realized_pnl, quote_source, note, client_order_id, actor, executed_at
         FROM paper_fills
         WHERE account_id = $1 AND client_order_id = $2
         LIMIT 1`,
        [input.accountId, clientOrderId],
      );
      if (dupRows[0]) {
        const currentAcc = await loadAccountWithExecutor(tx, input.accountId, 50);
        return {
          ok: true,
          idempotentReplay: true,
          account: currentAcc,
          fill: rowToFill(dupRows[0]),
        };
      }
    }

    const posRows = await tx.query<PositionRow>(
      `SELECT account_id, symbol, name, shares, avg_cost, updated_at
       FROM paper_positions
       WHERE account_id = $1`,
      [input.accountId],
    );

    const currentAccount = assembleAccountState(input.accountId, lockedRows[0], posRows, []);
    const heldShares = currentAccount.positions[symbol]?.shares ?? 0;

    let resolvedShares: number;
    if (sellAll) {
      if (heldShares <= 0) {
        return {
          ok: false,
          status: 400,
          error: `目前帳戶並未持有 ${symbol}，無法全部清倉。`,
          cash: currentAccount.cash,
          heldShares: 0,
        };
      }
      resolvedShares = heldShares;
    } else if (parsedAmountUsd !== null) {
      resolvedShares = Math.floor((parsedAmountUsd / liveQuote.price) * 10000) / 10000;
      if (resolvedShares <= 0) {
        return {
          ok: false,
          status: 400,
          error: `交易金額 $${parsedAmountUsd.toFixed(2)} 不足以成交最小股數單位（${symbol} 現價 $${liveQuote.price.toFixed(2)}）。`,
          cash: currentAccount.cash,
          heldShares,
        };
      }
    } else {
      resolvedShares = parsedShares!;
    }

    const orderOutcome = executeMarketOrder({
      account: currentAccount,
      quote: liveQuote,
      side,
      shares: resolvedShares,
      now,
      note,
      actor: input.actor,
      clientOrderId,
    });

    if (!orderOutcome.ok) {
      return {
        ok: false,
        status: 400,
        error: orderOutcome.error,
        cash: currentAccount.cash,
        heldShares,
      };
    }

    const { account: nextAccount, fill } = orderOutcome;

    await tx.query(
      `UPDATE paper_accounts
       SET cash = $2, realized_pnl = $3, total_fees = $4, watchlist = $5::jsonb, updated_at = $6
       WHERE account_id = $1`,
      [
        input.accountId,
        nextAccount.cash,
        nextAccount.realizedPnl,
        nextAccount.totalFees,
        JSON.stringify(nextAccount.watchlist.slice(0, MAX_WATCHLIST_SIZE)),
        nextAccount.updatedAt,
      ],
    );

    const updatedPos = nextAccount.positions[symbol];
    if (updatedPos) {
      await tx.query(
        `INSERT INTO paper_positions (account_id, symbol, name, shares, avg_cost, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (account_id, symbol) DO UPDATE
         SET name = EXCLUDED.name,
             shares = EXCLUDED.shares,
             avg_cost = EXCLUDED.avg_cost,
             updated_at = EXCLUDED.updated_at`,
        [
          input.accountId,
          updatedPos.symbol,
          updatedPos.name,
          updatedPos.shares,
          updatedPos.avgCost,
          updatedPos.updatedAt,
        ],
      );
    } else {
      await tx.query(
        `DELETE FROM paper_positions WHERE account_id = $1 AND symbol = $2`,
        [input.accountId, symbol],
      );
    }

    await tx.query(
      `INSERT INTO paper_fills (
         id, account_id, symbol, name, side, shares, price, total,
         fee_total, fee_commission, fee_platform, fee_settlement, fee_sec, fee_taf, net_cash_delta,
         realized_pnl, quote_source, note, client_order_id, actor, executed_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21)`,
      [
        fill.id,
        fill.accountId,
        fill.symbol,
        fill.name,
        fill.side,
        fill.shares,
        fill.price,
        fill.total,
        fill.fees.total,
        fill.fees.commission,
        fill.fees.platformFee,
        fill.fees.settlementFee,
        fill.fees.secFee,
        fill.fees.tafFee,
        fill.netCashDelta,
        fill.realizedPnl,
        fill.quoteSource,
        fill.note ?? null,
        fill.clientOrderId ?? null,
        fill.actor ?? null,
        fill.executedAt,
      ],
    );

    const hydrated = await loadAccountWithExecutor(tx, input.accountId, 50);
    return {
      ok: true,
      idempotentReplay: false,
      account: hydrated,
      fill,
    };
  });

  if (!txResult.ok) {
    return txResult;
  }

  const otherSymbols = Object.keys(txResult.account.positions).filter((s) => s !== symbol);
  const quotesForValuation: Record<string, StockQuote> = { [symbol]: liveQuote };
  if (otherSymbols.length > 0) {
    const extraBatch = await quoteFetcher(otherSymbols.slice(0, 20));
    for (const [sym, q] of Object.entries(extraBatch.quotes)) {
      quotesForValuation[sym] = q;
    }
  }

  return {
    ok: true,
    idempotentReplay: txResult.idempotentReplay,
    account: txResult.account,
    fill: txResult.fill,
    quote: liveQuote,
    valuation: evaluateAccount(txResult.account, quotesForValuation),
  };
}

export async function updateServerWatchlist(params: {
  accountId: AccountId;
  action: 'toggle' | 'add' | 'remove' | 'set';
  symbol?: string;
  symbols?: string[];
}): Promise<{ ok: true; account: AccountState } | { ok: false; status: 400; error: string }> {
  const { accountId, action } = params;

  let singleSymbol: string | null = null;
  let listSymbols: string[] | null = null;

  if (action === 'set') {
    if (!Array.isArray(params.symbols) || params.symbols.length === 0) {
      return { ok: false, status: 400, error: 'symbols 須為非空美股代號陣列。' };
    }
    if (params.symbols.length > MAX_WATCHLIST_SIZE) {
      return { ok: false, status: 400, error: `自選股上限為 ${MAX_WATCHLIST_SIZE} 隻。` };
    }
    const clean: string[] = [];
    const seen = new Set<string>();
    for (const item of params.symbols) {
      if (typeof item !== 'string') continue;
      const sym = normalizeDisplaySymbol(item);
      if (sym && !seen.has(sym)) {
        seen.add(sym);
        clean.push(sym);
      }
    }
    if (clean.length === 0) {
      return { ok: false, status: 400, error: '請提供至少一隻有效的美股代號。' };
    }
    listSymbols = clean;
  } else {
    const sym = typeof params.symbol === 'string' ? normalizeDisplaySymbol(params.symbol) : null;
    if (!sym) {
      return { ok: false, status: 400, error: '請提供有效的美股代號。' };
    }
    singleSymbol = sym;
  }

  const now = Date.now();
  const account = await withTransaction(async (tx) => {
    await seedAccountsWithExecutor(tx);
    const rows = await tx.query<AccountRow>(
      `SELECT account_id, starting_cash, cash, realized_pnl, watchlist, updated_at
       FROM paper_accounts
       WHERE account_id = $1
       FOR UPDATE`,
      [accountId],
    );

    const current = parseWatchlist(rows[0]?.watchlist, accountId);
    let next: string[];

    if (action === 'set') {
      next = listSymbols!;
    } else if (action === 'add') {
      next = current.includes(singleSymbol!)
        ? current
        : [singleSymbol!, ...current].slice(0, MAX_WATCHLIST_SIZE);
    } else if (action === 'remove') {
      const filtered = current.filter((s) => s !== singleSymbol!);
      next = filtered.length > 0 ? filtered : current;
    } else {
      // toggle
      const exists = current.includes(singleSymbol!);
      if (exists) {
        const filtered = current.filter((s) => s !== singleSymbol!);
        next = filtered.length > 0 ? filtered : current;
      } else {
        next = [singleSymbol!, ...current].slice(0, MAX_WATCHLIST_SIZE);
      }
    }

    await tx.query(
      `UPDATE paper_accounts
       SET watchlist = $2::jsonb, updated_at = $3
       WHERE account_id = $1`,
      [accountId, JSON.stringify(next), now],
    );

    return loadAccountWithExecutor(tx, accountId, 50);
  });

  return { ok: true, account };
}

export async function resetServerAccount(accountId: AccountId): Promise<AccountState> {
  const now = Date.now();
  const profile = ACCOUNT_MAP[accountId];

  return withTransaction(async (tx) => {
    await seedAccountsWithExecutor(tx);
    await tx.query(
      `SELECT account_id FROM paper_accounts WHERE account_id = $1 FOR UPDATE`,
      [accountId],
    );
    await tx.query(`DELETE FROM paper_positions WHERE account_id = $1`, [accountId]);
    await tx.query(`DELETE FROM paper_fills WHERE account_id = $1`, [accountId]);
    await tx.query(
      `UPDATE paper_accounts
       SET starting_cash = $2, cash = $3, realized_pnl = 0, total_fees = 0, watchlist = $4::jsonb, updated_at = $5
       WHERE account_id = $1`,
      [
        accountId,
        STARTING_CASH_USD,
        STARTING_CASH_USD,
        JSON.stringify(profile.defaultWatchlist),
        now,
      ],
    );

    return loadAccountWithExecutor(tx, accountId, 50);
  });
}

export async function importServerAccountSnapshot(
  accountId: AccountId,
  accountState: AccountState,
): Promise<{ ok: true; account: AccountState } | { ok: false; status: 400; error: string }> {
  if (accountState.id !== accountId) {
    return {
      ok: false,
      status: 400,
      error: `匯入資料的帳戶代碼 (${accountState.id}) 與目標帳戶 (${accountId}) 不符。`,
    };
  }

  const positionsList = Object.values(accountState.positions).slice(0, MAX_IMPORT_POSITIONS);
  const fillsList = accountState.fills.slice(0, MAX_IMPORT_FILLS);
  const watchlist = parseWatchlist(accountState.watchlist, accountId);
  const now = Date.now();

  const updated = await withTransaction(async (tx) => {
    await seedAccountsWithExecutor(tx);
    await tx.query(
      `SELECT account_id FROM paper_accounts WHERE account_id = $1 FOR UPDATE`,
      [accountId],
    );
    await tx.query(`DELETE FROM paper_positions WHERE account_id = $1`, [accountId]);
    await tx.query(`DELETE FROM paper_fills WHERE account_id = $1`, [accountId]);
    await tx.query(
      `UPDATE paper_accounts
       SET starting_cash = $2, cash = $3, realized_pnl = $4, total_fees = $5, watchlist = $6::jsonb, updated_at = $7
       WHERE account_id = $1`,
      [
        accountId,
        roundMoney(accountState.startingCash),
        roundMoney(accountState.cash),
        roundMoney(accountState.realizedPnl),
        roundMoney(accountState.totalFees ?? 0),
        JSON.stringify(watchlist),
        now,
      ],
    );

    for (const pos of positionsList) {
      const cleanSym = normalizeDisplaySymbol(pos.symbol);
      if (!cleanSym || pos.shares <= 0 || pos.avgCost <= 0) continue;
      await tx.query(
        `INSERT INTO paper_positions (account_id, symbol, name, shares, avg_cost, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (account_id, symbol) DO UPDATE
         SET name = EXCLUDED.name, shares = EXCLUDED.shares, avg_cost = EXCLUDED.avg_cost, updated_at = EXCLUDED.updated_at`,
        [
          accountId,
          cleanSym,
          (pos.name || cleanSym).slice(0, 120),
          roundShares(pos.shares),
          roundUnitCost(pos.avgCost),
          Number.isFinite(pos.updatedAt) ? Math.floor(pos.updatedAt) : now,
        ],
      );
    }

    for (const fill of fillsList) {
      const cleanSym = normalizeDisplaySymbol(fill.symbol);
      if (!cleanSym || !fill.id) continue;
      const side = fill.side === 'SELL' ? 'SELL' : 'BUY';
      const total = roundMoney(fill.total);
      const feeCommission = roundMoney(fill.fees?.commission ?? 0);
      const feePlatform = roundMoney(fill.fees?.platformFee ?? 0);
      const feeSettlement = roundMoney(fill.fees?.settlementFee ?? 0);
      const feeSec = roundMoney(fill.fees?.secFee ?? 0);
      const feeTaf = roundMoney(fill.fees?.tafFee ?? 0);
      const feeTotal = roundMoney(
        fill.fees?.total ?? feeCommission + feePlatform + feeSettlement + feeSec + feeTaf,
      );
      const netCashDelta =
        typeof fill.netCashDelta === 'number' && Number.isFinite(fill.netCashDelta)
          ? roundMoney(fill.netCashDelta)
          : side === 'BUY'
            ? roundMoney(-(total + feeTotal))
            : roundMoney(total - feeTotal);

      await tx.query(
        `INSERT INTO paper_fills (
           id, account_id, symbol, name, side, shares, price, total,
           fee_total, fee_commission, fee_platform, fee_settlement, fee_sec, fee_taf, net_cash_delta,
           realized_pnl, quote_source, note, client_order_id, actor, executed_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21)
         ON CONFLICT (id) DO NOTHING`,
        [
          String(fill.id).slice(0, 128),
          accountId,
          cleanSym,
          (fill.name || cleanSym).slice(0, 120),
          side,
          roundShares(fill.shares),
          roundMoney(fill.price),
          total,
          feeTotal,
          feeCommission,
          feePlatform,
          feeSettlement,
          feeSec,
          feeTaf,
          netCashDelta,
          fill.realizedPnl === null ? null : roundMoney(fill.realizedPnl),
          String(fill.quoteSource || 'cnbc-delayed').slice(0, 40),
          fill.note ? String(fill.note).slice(0, MAX_NOTE_LENGTH) : null,
          fill.clientOrderId ? String(fill.clientOrderId).slice(0, MAX_CLIENT_ORDER_ID_LENGTH) : null,
          fill.actor ? String(fill.actor).slice(0, 80) : 'import',
          Number.isFinite(fill.executedAt) ? Math.floor(fill.executedAt) : now,
        ],
      );
    }

    return loadAccountWithExecutor(tx, accountId, 50);
  });

  return { ok: true, account: updated };
}
