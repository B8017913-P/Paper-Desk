# 紙盤 PaperDesk — 美股虛擬證券模擬交易

繁體中文（香港 zh-HK）美股模擬證券網頁應用與 Agent 交易 API，提供四個固定獨立模擬帳戶：

1. **段永平**（`duan`）
2. **彼得・蒂爾**（`thiel` / 別名 `til`）
3. **巴菲特**（`buffett`）
4. **佩洛西**（`pelosi`）

每個帳戶獨立擁有 **USD $3,000** 起始模擬現金、持倉組合、自選股清單與成交紀錄。本應用僅供虛擬投資與模擬練習，非真實券商、不設存款或真實資金交易。

## 模擬交易收費模型（富途證券香港美股標準 · 固定式）

所有網頁與 `/api/trade` 模擬買賣均自動計費（**絕不使用 $0 免佣**），買入時從現金扣減 `成交金額 + 費用` 並計入持倉成本，沽出時從成交款扣除費用並計入淨已實現盈虧：

- **佣金（Commission）**：`$0.0049 / 股`，每筆最低 `$0.99`，最高不超過交易金額 `0.5%`（若與最低標準衝突，以 `$0.99` 為準；碎股亦套用此標準）
- **平台使用費（固定式 Platform Fee）**：`$0.005 / 股`，每筆最低 `$1.00`，最高不超過交易金額 `0.5%`（若與最低標準衝突，以 `$1.00` 為準）
- **交收費（Settlement Fee）**：`$0.003 / 股`（向上進位至 `$0.01`，最低 `$0.01`）
- **SEC 證監會規費（僅沽出）**：`交易金額 × $0.0000206`（`$20.60 / 百萬美元`，最低 `$0.01`，向上進位至 `$0.01`）
- **FINRA 交易活動費（TAF，僅沽出）**：`$0.00`（FINRA 2026 Q4 暫停徵收至 2026-12-31；2027-01-01 恢復 `$0.000195 / 股`，上限 `$9.79`）

## 伺服器端共享帳本（Postgres / PGlite）與 UI 同步

- **雲端持久化**：透過 Cursor `apps-database`（`cursor-app.json` + `migrations/001_create_ledger.sql` + `scripts/migrate.mjs`）使用 Postgres 儲存四個席位的現金、持倉與成交紀錄；本機開發未設定 `DATABASE_URL` 時自動使用 PGlite 記憶體資料庫。
- **UI 與 Agent 即時同步**：網頁版自動連線 `/api/portfolio`（私有／團隊部署透過 Cursor 登入身分自動驗證；公開部署可點選頂部「連接伺服器帳本」輸入金鑰），每 15 秒及切換回分頁時同步伺服器帳本。無論是人類在網頁下單，或 Cursor Project Agent 透過 `POST /api/trade` 下單，雙方皆共享同一份帳本。

## Agent 交易 API（每席獨立金鑰隔離）

所有帳本讀寫端點皆須提供 `X-PaperDesk-Token: <token>` 或 `Authorization: Bearer <token>`（每席對應獨立環境變數金鑰，嚴格禁止跨席讀寫，誤傳其他帳戶會回傳 `403 Forbidden`）：

- `PAPERDESK_TOKEN_DUAN` → 僅限 `duan`（段永平）
- `PAPERDESK_TOKEN_THIEL` → 僅限 `thiel` / `til`（彼得・蒂爾）
- `PAPERDESK_TOKEN_BUFFETT` → 僅限 `buffett`（巴菲特）
- `PAPERDESK_TOKEN_PELOSI` → 僅限 `pelosi`（佩洛西）
- `PAPERDESK_ADMIN_TOKEN` → 選配：管理員／網頁版全四席金鑰

主要端點：

- `GET /api/accounts` / `GET /api/accounts?account=<id>` — 公開帳戶描述與 API 規格
- `GET /api/quotes?symbols=AAPL,BRK.B` — 真實美股延遲報價（CNBC / Yahoo / Nasdaq 多源備援，無報價回傳 `503`，絕無虛假價格）
- `GET /api/search?q=AAPL` — 美股代號搜尋
- `GET /api/portfolio?account=<id>` — 查詢綁定帳戶的現金、持倉、即時估值與成交紀錄（需金鑰）
- `POST /api/trade` — 市價模擬買入／沽出，伺服器即時取價並在資料庫交易鎖內原子撮合（支援 `shares`、`amountUsd`、`sellAll`、`note`、`clientOrderId` 冪等鍵）
- `POST /api/watchlist` — 更新綁定帳戶自選股（`toggle` / `add` / `remove` / `set`）
- `POST /api/reset` — 重設綁定帳戶回 USD $3,000（須傳入 `"confirm": true`）

## 專屬帳戶深連結（Project 綁定）

- **段永平**：`/?account=duan`（鎖定：`/?account=duan&lock=1`）
- **彼得・蒂爾**：`/?account=thiel` 或 `/?account=til`（鎖定：`/?account=thiel&lock=1`）
- **巴菲特**：`/?account=buffett`（鎖定：`/?account=buffett&lock=1`）
- **佩洛西**：`/?account=pelosi`（鎖定：`/?account=pelosi&lock=1`）

## 本機開發與測試

```bash
npm install
env -u DATABASE_URL npm run dev
```

開啟 `http://127.0.0.1:5173`。

```bash
env -u DATABASE_URL npm test
env -u DATABASE_URL npm run build
```
