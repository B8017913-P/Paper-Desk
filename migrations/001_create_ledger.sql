CREATE TABLE IF NOT EXISTS paper_accounts (
  account_id TEXT PRIMARY KEY,
  starting_cash DOUBLE PRECISION NOT NULL DEFAULT 3000,
  cash DOUBLE PRECISION NOT NULL DEFAULT 3000,
  realized_pnl DOUBLE PRECISION NOT NULL DEFAULT 0,
  watchlist JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS paper_positions (
  account_id TEXT NOT NULL REFERENCES paper_accounts(account_id) ON DELETE CASCADE,
  symbol TEXT NOT NULL,
  name TEXT NOT NULL,
  shares DOUBLE PRECISION NOT NULL,
  avg_cost DOUBLE PRECISION NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (account_id, symbol)
);

CREATE TABLE IF NOT EXISTS paper_fills (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES paper_accounts(account_id) ON DELETE CASCADE,
  symbol TEXT NOT NULL,
  name TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('BUY', 'SELL')),
  shares DOUBLE PRECISION NOT NULL,
  price DOUBLE PRECISION NOT NULL,
  total DOUBLE PRECISION NOT NULL,
  realized_pnl DOUBLE PRECISION,
  quote_source TEXT NOT NULL,
  note TEXT,
  client_order_id TEXT,
  actor TEXT,
  executed_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_paper_fills_account_executed
  ON paper_fills (account_id, executed_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_paper_fills_account_client_order
  ON paper_fills (account_id, client_order_id)
  WHERE client_order_id IS NOT NULL;
