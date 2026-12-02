# 紙盤 PaperDesk — 美股虛擬證券模擬交易

繁體中文（香港 zh-HK）美股模擬證券網頁應用，提供四個固定獨立模擬帳戶：

1. **段永平**（`duan`）
2. **彼得・蒂爾**（`thiel` / 別名 `til`）
3. **巴菲特**（`buffett`）
4. **佩洛西**（`pelosi`）

每個帳戶獨立擁有 **USD $3,000** 起始模擬現金、持倉組合、自選股清單與成交紀錄。本應用僅供虛擬投資與模擬練習，非真實券商、不設存款或真實資金交易。

## 專屬帳戶深連結（Project 綁定）

開啟以下連結會自動選取並持久化對應帳戶、跳過首頁與其他席位；加上 `&lock=1` 可啟用單一席位鎖定，避免誤切到其他帳戶：

- **段永平**：`/?account=duan`（鎖定：`/?account=duan&lock=1`）
- **彼得・蒂爾**：`/?account=thiel` 或 `/?account=til`（鎖定：`/?account=thiel&lock=1`）
- **巴菲特**：`/?account=buffett`（鎖定：`/?account=buffett&lock=1`）
- **佩洛西**：`/?account=pelosi`（鎖定：`/?account=pelosi&lock=1`）

## 功能特點

- **四帳戶獨立運作與深連結綁定**：支援 `?account=<id>` 與 `&lock=1` 專屬席位鎖定，多視窗同時開啟不同帳戶互不搶奪席位，也不覆蓋彼此成交紀錄。
- **JSON 帳戶資訊 API 與快照匯出／匯入**：
  - `GET /api/accounts` / `GET /api/accounts?account=<id>` 提供穩定帳戶代碼、別名、深連結與 `localStorage` 格式描述。
  - 工作區支援單一帳戶 JSON 匯出／匯入（嚴格校驗 `accountId`，阻擋跨帳戶誤匯入），並提供 `window.__PAPERDESK__` 讀取與匯出介面。
- **美股報價與搜尋**：透過 `/api/quotes`（單次最多 20 隻代號）及 `/api/search` 取得真實美股延遲報價（CNBC 批量接口優先，自動備援 Yahoo Finance 與 Nasdaq）；若上游報價暫時不可用，系統會明確提示「報價暫時不可用」並暫停下單，絕不以虛假模擬價格替代。
- **市價盤模擬下單**：支援按股數或按金額下單，提供快捷倉位比例鍵及即時現金／持倉校驗。
- **本機持久化與自動升級**：採用瀏覽器 `localStorage`（`paperdesk:v1:ledger`，`schemaVersion: 2`），未交易的舊版 USD $1,000,000 帳戶會自動遷移至 USD $3,000，重設帳戶亦恢復至 USD $3,000。

## 本機開發

```bash
npm install
npm run dev
```

開啟 `http://127.0.0.1:5173`。

### 建置與測試

```bash
npm test
npm run build
```
