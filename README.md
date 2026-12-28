# 量尺

台股相對強弱排名。每天自動更新，手機打開就能看，不需要自己的電腦或伺服器。

## 怎麼運作

| 部分 | 在哪裡 | 做什麼 |
| --- | --- | --- |
| 收盤更新 | GitHub Actions（`clock.yml`），平日密集喚醒，行情與法人公布後補齊 | 抓證交所、櫃買中心、公開資訊觀測站的公開資料，計算排名，加密後放到 `data` 分支 |
| 盤中報價 | 同一個排程，盤中被喚醒後每 4 分鐘更新到收盤 | 抓即時報價，加密後放到 `live` 分支 |
| AI 讀新聞 | GitHub Actions，收盤更新完成後 | 用開源模型（Qwen 3.5 9B，直接在雲端機器上跑，不需金鑰）判讀名單與熱門股的新聞標題，放到 `ai` 分支。不影響排名 |
| 網頁 | GitHub Pages（`docs/`） | 下載加密檔，在手機上解密顯示；離線時顯示最後一次的資料 |
| 即時報價 | Cloudflare Worker（`relay-worker.js`） | 盤中畫面上的股票每 5 秒、整個市場每 30 秒更新；失效時退回 GitHub 的盤中檔 |

資料以 AES-256-GCM 加密，金鑰由密碼經 PBKDF2 產生，沒有密碼只看得到登入畫面。持股與觀察清單只存在使用者的手機瀏覽器，不會上傳。

## 設定

1. 儲存庫 Settings → Secrets and variables → Actions，新增 `SITE_PASSWORD`（至少 10 個字）。
2. Settings → Pages，Source 選 Deploy from a branch，`main` 分支的 `/docs`。
3. Actions → 時鐘 → Run workflow。第一次要抓一年的資料，約 30 分鐘。

更換密碼：改掉 `SITE_PASSWORD`，刪除 `data` 與 `live` 分支，再執行一次「時鐘」。

## 檔案

| 檔案 | 用途 |
| --- | --- |
| `lib/sources.js`、`lib/revenue.js` | 抓資料 |
| `lib/state.js` | 接續上次抓過的資料 |
| `lib/factors.js`、`model.json` | 排名用的項目與權重 |
| `lib/compute.js` | 排名、個股細節、每月名單 |
| `lib/vault.js`、`docs/vault.js` | 加密與解密 |
| `record/` | 每月定案的名單（加密），以提交時間證明沒有事後修改 |
| `validation.json` | 回測結果 |

僅供個人研究，不構成投資建議。
