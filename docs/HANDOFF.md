# 專案交接（`sichuan-mahjong`）

## 目標與使用情境
- 麻將類遊戲家族第三款：**四川血戰到底麻將（Sichuan Bloody Battle Mahjong）**，對齊首款母版 `taiwan-mahjong`。
- 純靜態免登入、零外連 CDN、純虛擬計分休閒娛樂；支援單機 AI（L1–L6）、同機傳玩（全螢幕防偷窺遮罩涵蓋換三張／定缺／出牌）、WebRTC / BroadcastChannel P2P＋觀戰模式、8 題精選何切／定缺／防守殘局與單檔 `offline.html`。

## 使用者已確認的偏好、專案例外及原因
- 全權授權自主開工、通過 6 道品質驗收、本地 `git commit`，並嘗試 `gh` 建庫推送與啟用 GitHub Pages（遇速率限制則保留本地 commit 並留一鍵補推指令）。
- 嚴格遵守 `MAHJONG-GAME-SPEC.md` 憲法：108 張純花色、換三張可開關、必選定缺、禁吃牌、血戰到底、一炮多響、刮風下雨即時結算與退稅、查花豬／查大叫、封頂 3/4/5/不封頂、自摸加番/加底/無、257-bit SRA 加密牌牆、L1–L6 校準、「◎ 評估」、18 語系、`#ioDialog`、分享 QR SVG。

## 檔案分工、資料保存、版本與快取機制
- 核心引擎：`mahjong-tiles.js`（純 SVG 牌面與 108/136/144 編碼）、`mental-poker.js`（257-bit SRA＋換三張承諾信封）、`p2p-net.js`（零 CDN WebRTC / BroadcastChannel）、`scmj-core.js`（四川規則引擎、番型計分、刮風下雨、查叫花豬、牌譜 IO、8 題題庫）、`scmj-ai.js`（嚴格隔離視野、智慧換三張與定缺、13 張 Pareto 向聽＋七對／龍七對、進張、定缺安張風險、L1–L6 EV）。
- 介面與殼層：`index.html`、`style.css`、`app.js`、`locales.js`（18 語系）、`qr.js`、`site.js`、`download.js`、`versions.js`、`sw.js`、`manifest.webmanifest`、`version.js`（`v001`）。
- 本機儲存：`localStorage` 鍵 `sichuan-mahjong:state:v1`（`schemaVersion: 1`，安全 `try/catch` 降級，單／多人虛擬分分離）。

## 單檔離線版產生與驗收、授權和素材來源
- `node tools/offline.mjs` 產生完全獨立、排除線上模組的 `offline.html`（已於 `file://` 透過無頭 Edge 實測）。
- 全數程式、純 SVG 麻將牌與 PNG 圖示均為自製，採 MIT License © 2026 TaiOne。

## 本次更新的通用偏好與範本同步狀態
- 已對齊 `taiwan-mahjong`、`MAHJONG-GAME-SPEC.md`、`KNOWLEDGE-MAHJONG.md`、R042 純文字 `v001 by TaiOne`、意見許願箱白名單連結、R053 獨立分享鈕與 18 語系結構。

## 共用 webApps.html 與 GitHub 公開 webApps 目錄各自的登記及驗收狀態
- Local 清單：尚未登記（執行時 `4417` 服務未啟動，回報 `fetch failed`）。啟動清單服務後可執行 `node C:\projects\webApp\webapp-kit\tools\catalog.mjs --add sichuan-mahjong "四川血戰到底麻將"` 與 `--refresh`。
- GitHub 公開目錄 `webApps`：待建庫與 GitHub Pages 部署完成後再同步登記。

## 本機預覽、測試、建置及發布指令
```powershell
node tools/gen-icons.mjs
node tools/offline.mjs
node tools/prepare-preview.mjs
node tools/preview.mjs
node --test tools/verify.mjs
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/calibrate-levels.mjs --deals 16
node tools/test-mutation.mjs
node tools/test-crypto-p2p.mjs
node tools/test-e2e-edge.mjs
```

## GitHub 儲存庫、分支、Pages 來源、正式網址
- 儲存庫：`https://github.com/peterkuo/sichuan-mahjong`（分支 `main`，Pages 根目錄 `/`）
- 正式網址：`https://peterkuo.github.io/sichuan-mahjong/`
- **目前狀態（2026-12-25）**：已完成本地獨立 `git init -b main` 與提交（`v001`，初始提交 `ccfc4c9`，工作區乾淨）。因跨對話共用節流閥 `webapp-kit/tools/gh-throttle.mjs` 顯示 `createRepository` 處於冷卻期（原因：`secondary rate limit on iching-coins`，冷卻至 `2026-12-25T14:09:07.732Z`），依規範**暫未呼叫 `gh repo create`**，避免觸發 GitHub 次級速率限制。

### 一鍵補推與啟用 GitHub Pages 指令（冷卻解除後執行）
```powershell
Set-Location C:\projects\webApp\sichuan-mahjong
node C:\projects\webApp\webapp-kit\tools\gh-throttle.mjs status
gh repo create peterkuo/sichuan-mahjong --public --source=. --remote=origin --push --description "Free ad-free Sichuan Bloody Battle Mahjong (108 pure SVG tiles, Swap-Three, Dingque, Wind & Rain, Lv.1-6 AI, SRA P2P, offline HTML)" --homepage "https://peterkuo.github.io/sichuan-mahjong/"
gh api -X POST repos/peterkuo/sichuan-mahjong/pages -f "build_type=legacy" -f "source[branch]=main" -f "source[path]=/"
git rev-parse HEAD
git ls-remote origin refs/heads/main
node tools/smoke.mjs --url https://peterkuo.github.io/sichuan-mahjong/
```

## 已測項目與結果、實機待測項目
- 全數 6 道品質驗收、`verify.mjs` 16/16 與 `stability-lint`（0 error / 0 warn）皆已通過，詳見 [AUDIT_REPORT.md](../AUDIT_REPORT.md)。
- 實機待測：iOS Safari / Android Chrome 主畫面獨立視窗安裝與真機雙手機 WebRTC P2P 實連線測試。

## 已知限制與下一步
- WebRTC 依賴 PeerJS 雲端信令建立連線，若在嚴格企業 NAT 環境可能需要 TURN 伺服器。
- `offline.html` 不含線上 P2P 功能（已明確提示）。
- 下一步：可依使用者回饋評估是否同步納入 `webApps` 公開目錄與調整微調視覺細節。

## 補推與公開上架紀錄（2026-12-26）
- **GitHub 儲存庫**：[peterkuo/sichuan-mahjong](https://github.com/peterkuo/sichuan-mahjong)（public，`main`）
- **正式網址 / Pages**：[https://peterkuo.github.io/sichuan-mahjong/](https://peterkuo.github.io/sichuan-mahjong/)（`main` / `/` 已啟用）
- **交付版本**：`v001`（程式提交 `b10bb77a0d6b3db40ebd3650ce2e9ccc93bd4cb9`，純交接紀錄不升版）
- **公開目錄佇列**：已投遞進 `webapp-kit` `directory-queue`，待全批補推完成後合批同步至 `webApps`。

## 七點式靜態審查與 1,000 局無頭壓測紀錄（2026-12-26）
- **壓測工具**：新增 [tools/state-test.mjs](../tools/state-test.mjs)（串接共用 `shared-invariants.mjs` 與真實 `scmj-core.js` / `scmj-ai.js` / `p2p-net.js` / `mental-poker.js`），涵蓋 10% 重複 `reqId` 冪等、10% 舊 `seq` 亂序丟棄、5% 斷線重連 `controllerEpoch` 切換、JSON 與牌譜往返序列化、108 張雙射／零和／定缺／禁吃牌、`sanitizeStateForPlayer` 逐席與觀戰零洩漏、每 100 局記憶體檢查及邊界回歸斷言。
- **修復項目（共 6 大類，最小局部 Diff）**：
  1. `scmj-core.js`：`submitSwapSelection` / `submitDingque` 補 seat 驗證與重複提交冪等防護；`submitClaimDeclaration` 防重複覆寫並拒絕不在 `pendingClaims[seat]` 的偽造搶牌。
  2. `scmj-core.js`：內建 `reqId` 冪等緩衝（上限 128）、單調 `seq` 與 `controllerEpoch` 檢查（`restoreSnapshot` 單調保留）；`exportRecordText` / `importRecordText` 同步保留並於已終局匯入標記 `_scoreCommitted: true`。
  3. `scmj-core.js` + `app.js`：抽出共用 `sanitizeStateForPlayer(state, targetSeat)`，補齊清零 `seed`、遮罩頂層 `lastDrawnUid`、遮罩準備期他家 `voidSuit`、清空他家 `ankan.uids`、過濾 `pendingClaims`/`claimDeclarations` 與移除他家 `log.draw.uid`。
  4. `p2p-net.js`：`_validateEnvelope` 補 `Number.isInteger(msg.seq)` 防 `NaN`/浮點毒化序號追蹤；`ws.onerror`/`ws.onclose`/`close()` 集中清理 `heartbeatTimer`、`seenMsgIds`、`lastSeqByPeer`。
  5. `app.js`：移除 `swap` 階段 `aiSeats.length + humanCount === 4` 導致 P2P 斷線接管死鎖的條件；補齊 `controllerEpoch`、`syncSeq`/`lastRemoteSyncSeq`、集中式 `cleanup()` 與 `pagehide` 清理，以及 `onPeerJoin` 重複計數防護。
  6. `app.js`：客端 P2P 動作（`swap`/`dingque`/`self`/`discard`/`claim`）改為只 `sendTo` 房主而不直改 `wall: []` 快照，房主補齊 `action_swap`/`action_dingque`/`action_self` 座位驗證，並為 `zimoBtn`/`kongSelfBtn`/`submitHumanClaim` 加上防連點與 `try/catch`。
- **驗收結果（全部 0 error）**：
  - `node tools/state-test.mjs`：`PASS: [sichuan-mahjong] 1000 games, 0 errors`
  - `node tools/offline.mjs`：已重建 `offline.html`
  - `node --test tools/verify.mjs`：16/16 pass
  - `node C:\projects\webApp\webapp-kit\tools\stability-lint.mjs C:\projects\webApp\sichuan-mahjong`：`0 error(s), 0 warn(s)`
  - 回歸：`test-properties`（160 局）、`test-differential`（15 邊界 + 906 隨機）、`test-mutation`（12/12 killed）、`test-crypto-p2p`、`test-e2e-edge` 全過（`errors=0`）。
- `[KNOWN_BUGS_CANDIDATE] [P2P 客端誤改空牌牆快照] 客端收到清空 wall/deck 與遮罩他家手牌的 sanitizeState 快照後仍直呼本地規則引擎套用動作，導致立即誤判流局／牌堆耗盡並汙染本機分數 -> 客端在 P2P 模式一律僅將動作 sendTo 房主權威驗證並等待 sync_state，嚴禁對已過濾快照執行本地回合推進。`

## 依 `docs/REVIEW.md` 完成 Top 3 與關鍵 Bug 修繕（2026-12-26，`v002`）
- **版本號**：`v001` → `v002`（已重建 `offline.html`）
- **核心修繕項目**：
  1. **P2P 連線、深連結與悔棋同步**：`init()` 接通 `#room=` URL 參數（自動開啟 `#modeDialog` 並預填房號）；`handleUndo()` 與 `handleP2PMessage()` 補齊跨網路悔棋同意請求（`action_undo_req` / `undo_req` / `undo_resp` / `undo_declined`）；下修 `p2pCryptoNote` / `helpCrypto` 過度宣稱，誠實標示為房主權威 SRA-108 洗牌證明＋逐席暗牌隔離同步。
  2. **單機換三張／定缺可悔棋＋防誤觸＋手機 44px 熱區**：修復 `scmj-core.js` 中 `submitSwapSelection`、`submitDingque`、`submitClaimDeclaration` 在 AI 先行 `skipUndo` 後未壓入復原快照的 Bug；`#newRoundBtn` 局中改為 3 秒二次點擊防誤觸確認並以 Top-Layer Toast 提示（R098/R099）；移除 32px `.mobile-quick-bar`，全面將手機版 `.icon-btn`、`.act-btn`、`.tab-btn`、`.dq-btn`、`.claim-btn`、`.tool-btn` 放大至 `>= 44px`（R100），並在 `.hand-actions` 提供精簡手機 44px 悔棋／模式入口。
  3. **去重複控件＋複盤閉環**：移除重複的 `#tileIndexToggle`、`#hintBtn` 與 `#modeDialog` 內重複外觀區塊（外觀統一收進 `#helpDialog`），將 7 項進階規則細項收進可摺疊 `<details>`，非單機模式自動隱藏頂欄 `#levelSelect`；終局關閉結算遮罩後顯示「📊 本局結算」（`#reopenResultBtn` / `#recordResultBtn`）隨時重開明細，並將刮風下雨金額與流局退稅／查花豬／查大叫流水完整寫入 `#moveLog`。
  4. **18 語系同步**：`locales.js` 補齊全部新鍵值並維持 18 語系零缺鍵。
- **自動化驗收結果（全綠）**：
  - `node tools/offline.mjs`：重建成功
  - `node --test tools/verify.mjs`：16/16 pass
  - `node C:\projects\webApp\webapp-kit\tools\stability-lint.mjs C:\projects\webApp\sichuan-mahjong`：0 error(s), 0 warn(s)
  - `node tools/state-test.mjs`：1000 games, 0 errors
  - `node tools/test-e2e-edge.mjs`：desktop(1280×800) 0px / mobile(390×844) 0px overflow，手機熱區 `>= 44px`、單機換三張／定缺悔棋、`#room=` 預填、`#newRoundBtn` 二次確認、P2P 4 分頁隔離、離線單檔全過（`errors=0`）
  - `node C:\projects\webApp\webapp-kit\tools\stability-smoke.mjs sichuan-mahjong`：5/5 gates PASS

## UI/Layout 規範對齊紀錄（2026-12-27）
- **對齊範圍**（依最新 `POKER-GAME-SPEC.md` / `MAHJONG-GAME-SPEC.md`，維持 `v002` 不動 `webapp-kit`）：
  1. **桌機 >= 960px 左側 100% 全滿屏大牌桌**（`style.css`）：採 CSS Grid（`minmax(0, 1fr) minmax(308px, 344px)`）＋ `.workspace { display: contents }` 將 `.topbar` 收進右側欄最上方（零重複 DOM id，不影響手機頂列），左側牌桌頂到底滿屏呈現；將桌面 `@media (min-width: 960px)` 置於基礎樣式之後，手牌放大至 `58px` 寬（`aspect-ratio: 3 / 4`）、牌河與副露等比例放大；手機 `390×844` 維持精簡頂列＋雙排手牌＋底部分頁且 0px 水平溢出。
  2. **18 語系一致標示玩家方位／門風**（`index.html`、`app.js`、`locales.js`）：補齊全 18 語系 `you`、`south`、`west`、`north`、`east`、`seatLabel`、`seatYou`；單機與 P2P 玩家於牌桌座位、計分板、出牌紀錄、結算明細與輪替提示一致顯示「南家（你）」/`South (You)`（P2P 客端動態顯示「西家（你）」/`North (You)` 等對應方位），同機傳玩統一顯示方位並於交接遮罩標註座位號；調整 `.seat-name` 與 `.sb-name` 寬度防截字。
  3. **指標穿透隔離與座標 Hit-Test**（`style.css`、`tools/test-e2e-edge.mjs`）：`.mj-svg` 與 `.tile-btn .risk-dot` 補 `pointer-events: none`，並於 E2E 以 `document.elementFromPoint` 驗證全手牌按鈕下半部零遮擋。
  4. **消滅偽按鈕與結算彈窗 `×` 關閉鍵**（`index.html`、`style.css`、`app.js`）：將 `#evalStatusTag` 改為真正可點擊切換的 `<button>`（無輔助權限時 Honest `disabled`）、`#modeBadge` 改為可開啟 `#modeDialog` 的 `<button>`；結算覆蓋層 `#roundResult .result-card` 新增右上角 `#resultDismissBtn`（`×` 關閉鍵，RTL 相容 `inset-inline-end`、手機 `44px` 熱區），關閉後保留 `#reopenResultBtn` 隨時重開。
  5. **E2E 錯誤報告修繕與新增斷言**（`tools/test-e2e-edge.mjs`）：修復原 `try/finally` 無 `catch` 會吞掉斷言錯誤的隱患，並新增桌機頂部對齊、`.topbar` 位於右欄、牌寬 `>= 52px`、玩家方位標籤（含 P2P 客端動態方位）、`#evalStatusTag` 切換、`#modeBadge` 開啟模式、`#resultDismissBtn` 關閉結算與手牌座標 Hit-Test 斷言。
- **驗證結果（全部通過）**：
  - `node tools/offline.mjs`：重建成功
  - `node --test tools/verify.mjs`：16/16 pass
  - `node C:\projects\webApp\webapp-kit\tools\stability-lint.mjs C:\projects\webApp\sichuan-mahjong`：0 error(s), 0 warn(s)
  - `node tools/test-e2e-edge.mjs`：`PASS e2e-edge: desktop(1280x800)=0px, mobile(390x844)=0px (2-row 14 tiles, 4 tabs), swap3+dingque=OK, voidBadges=4/4, qr=180x180, undo/redo/io=OK, liveness=OK, chaos-ls=OK, de/ar=OK, p2p-4tab-privacy=OK, offline-file=OK, errors=0`

## Wave 2 規範對齊（`v006`，2026-12-27）
- 對齊 `MAHJONG-GAME-SPEC.md` 與 `taiwan-mahjong` `v006` 母版金絲雀（未更動 `scmj-core.js` / `scmj-ai.js`）：
  1. **`R163` 綠氈校準護眼主題**：於「？」外觀偏好新增 6 組護眼色票＋自訂 `<input type="color">`（相對亮度自動推導對比度 ≥ 7:1，18 語系完整，持久化至 `sichuan-mahjong:state:v1`）；深色模式下 27 張記牌矩陣、評估表、`.result-audit`、`.status-pill.on`、`.result-crypto` 與 `.app-toast` 全面 token 化。
  2. **P2P 連線大廳收斂至 `☰ 模式`**：單機首屏維持純淨無連線按鈕，`#p2pLobbyBox` 補「連線大廳」標題與 `#p2pInviteBtn` 一鍵邀請 / QR 按鈕，對齊 `p2pCryptoNote` 靜態 fallback；將 `<select id="language">` 移入「？」外觀偏好消除 `header-language-select` 警告（`#modeDialog` 已無重複外觀區塊）。
  3. **共通規範細節**：R105 `@media screen`、`#appToast` 預設 `display: none` 錨定頂部安全區、`.room-input` 防縮水、升版 `v006` 重建 `offline.html`、`test-e2e-edge.mjs` 補 CDP `setDownloadBehavior: deny`（R115）與連線大廳／R163 斷言。
- **驗證結果（`v006`）**：`stability-lint`（0 error / 0 warn）、`verify.mjs`（16/16）、`test-differential.mjs`、`test-crypto-p2p.mjs`、`test-mutation.mjs`（12/12 KILLED）、`state-test.mjs`（`--expose-gc`，1000 games / 0 errors）、`stability-smoke`（8/8 gates）、`test-e2e-edge.mjs`（0px / errors=0）全數 PASS。
- **既有待補註記（非本次引起）**：`tools/test-properties.mjs:127` 仍沿用舊斷言（呼叫 3 次 `undoState`），但 `v002`（`6c6290b`）已刻意將 `scmj-core.js` 的 `pushUndo` 改為逐席記錄（4 換三＋4 定缺＋1 棄牌 = 9 次）；本次未改動核心引擎與舊測試，留待後續單獨更新 `test-properties.mjs`。另無 `--expose-gc` 時 `state-test.mjs` 於 Node v24 第 400 局觸發 V8 延遲回收警戒（63.1MB > 50MB），加 `--expose-gc` 即通過 1,000 局 0 錯誤。

## v007 回歸檢查

川麻支援分開設定底分與封頂番數。0 代表不封頂，試算沿用本桌自摸加番或加底。開房及牌譜保留原分值。更新 v002 起逐席復原的舊測試，驗證九步復原與重做。新增連線抽位定莊、擲骰切牆、按墩發牌及牌譜紀錄。

## v008 回歸檢查

單人新場由四家等機率抽莊。新場和續局分流，連莊、輪莊、牌譜與指定題目依原局面。驗收需涵蓋玩家及 AI 起莊，固定手牌測試另載指定牌譜。

## 2026-12-29 · wave1 SICHUAN-MAHJONG-P1-001

單人前進至歷史末端才交回既有 scheduleAiIfNeeded 判斷下一手。保留中途回看，不改叫牌、出牌、棋力、同機或連線規則。 Chrome 桌機及手機尺寸離線檔、專案測試 16 項通過，靜態檢查無新增錯誤或警告。v009 僅本機預覽，未提交、未發布。

## 2026-12-29 · wave5 SICHUAN-MAHJONG-P2-001

已修正「定缺後可留缺門牌打其他門，規則未交代」。Chrome 本機與離線版回測及專案驗證 16 項通過，靜態檢查無新增項目。v009 僅本機預覽，未提交、未發布。

## T5 靜態回測 · v009

已處理 clipboard-missing-execcommand、css-grid-unbounded-single-col、i18n-undefined-key、moreapps-id-nonstandard。Chrome 網頁與離線版、專案測試 16 項及 strict 通過。沿用本機候選，未提交、未發布。

## 2026-12-30 · v009 擲骰開局

- 沿用本機候選版，未提交、未發布，Actions 維持暫停。兩骰合計決定開門牆，較小點數決定跳過幾墩。108 張萬筒索，無風牌、花牌或對應加番。保留換三張、定缺與血戰流程。
- 真人手動擲，AI 自動。連線房主核對該手與指定座位。擲骰前不發手牌，略過動畫只影響自己的畫面。單機可直接略過。牌譜保留骰點與開門位置，舊牌譜不重擲。
- 已重建 offline.html。tools/verify.mjs 和 tools/points.test.mjs 通過，stability-lint 零錯誤與警告。Chrome 1280×800、390×844、離線單檔、同機四人加觀戰、觀戰者開局前離房後恢復單機牌牆均通過。驗證換三張、定缺與四家缺門標示。未測實體手機與跨裝置 WebRTC。
- 參考[血戰到底規則](https://www.sanbaiman.com/old_blogs/tools/rules/MIL-SBR.pdf#page=12)與[MIL 介紹](https://mahjong-mil.org/wp-content/uploads/2024/08/Brief_Introduction_to_Bloody_Mahjong-1.pdf)。
- 六道驗收通過，AI 強度測試每組輪換 128 手，牌題 8/8。另跑 tools/state-test.mjs，1,000 局零錯誤。

## 2026-12-30 · v009 牌桌局況

- 按手數顯示，每根一番、龍七對內含第一根，自摸依桌規加番、加底或不加，顯示封頂。牌桌常駐開門方位與加番提示，點整列可查明細。舊譜無骰點則開門未知。矮橫向視窗手牌改為單列。
- 本機候選，未提交或發布，Actions 維持暫停。已重建離線檔。六道驗收、stability-lint、桌機與手機尺寸、離線版、同瀏覽器四人加觀戰通過。未測實體手機或跨裝置 WebRTC。

## 2026-12-30 · v009 暗槓牌面

- 川麻維持暗槓中間兩張公開、兩側蓋住。新增單機與連線快照的顯示回歸測試。
- 本次授權提交 v009 至 main 並發布至 https://peterkuo.github.io/sichuan-mahjong/ ，封存 v008，Actions 維持暫停。桌機、手機尺寸、離線版與同瀏覽器四人加觀戰通過。未測實體手機或跨裝置 WebRTC。

## 2026-12-30 · v010 手機搶牌

- 真人回報小螢幕的搶牌按鈕被牌遮擋。限制牌河繪製範圍、獨立保留動作列與至少 44px 觸控區；短螢幕搶牌時暫收次要操作，短橫向手牌分區顯示。未改牌例、AI 或搶牌仲裁。
- 已重建離線檔。本機 Chrome 觸控模擬驗證碰、過（川麻無吃），核對副露、輪到自己和兩段出牌。網頁 320×568、360×640、375×667、390×844、568×320、844×390、1280×800；離線檔 360×640、844×390。未測實體手機及跨機連線。本次授權提交 v010 至 main 並發布至 https://peterkuo.github.io/sichuan-mahjong/ ，封存 v009。自訂 Actions 維持暫停。

## 2026-12-30 · v011 精簡牌桌

- 左上角改用「第1手」等短標籤，點按可看詳情。「開門」跟隨實際開門座位，舊牌譜缺開門資訊時不推算。移除獨立打出按鈕，同張手牌點兩次出牌，改點另一張只換選。換三張與定缺仍用專屬操作。
- 四家牌河共用自適應牌寬，短橫向分開牌河與手牌。手機搶牌時將放大牌置於中央，載入牌譜清除前局提示。未變更玩法、計分或 AI。
- 已重建 offline.html。六道驗收、單元測試與密集牌河測試通過。Chrome 模擬手機直橫向及桌面，含 320×568、568×320、1280×720，也測試離線檔及同機五分頁連線。未測實體手機或跨機連線。本次授權提交 v011 至 main 並發布至 https://peterkuo.github.io/sichuan-mahjong/ ，封存 v010。自訂 Actions 維持暫停。

## 2026-12-30 · v012 最新出牌置頂

- 出牌時收起前一次副露的放大提示及發光效果，保留已副露的牌組。放大出牌和牌河最新未被取走的牌均優先於副露提示，搶牌按鈕仍能操作。未改玩法及計分。
- 重建離線檔。驗收涵蓋 Chrome 模擬觸控，碰後立即點同張牌兩次，檢查牌面九點、舊提示、實際副露及按鈕。未測實體手機。本次授權提交 v012 至 main 並發布至 https://peterkuo.github.io/sichuan-mahjong/ ，封存 v011。自訂 Actions 維持暫停。

## 2026-12-31 · v013 結算顯示胡牌與來源

- 結算上方放大實際胡牌，區分自摸、放槍、搶槓及一炮多響。攤牌時把該張牌移到手牌末端加金框，紀錄同步補牌名與來源。依 winEvents 逐筆列出胡牌順序，最後流局仍保留先前已胡的牌。
- 已重建離線單檔，靜態檢查、單元測試與 --wins 測試通過。Chrome 模擬網頁 1280×800、390×844、320×568 和離線版 390×844。使用合成結算牌譜驗證顯示，未測實體手機。一般瀏覽器回歸測試通過，未修改計分或牌例。本次授權提交 v013 至 main 並發布至 https://peterkuo.github.io/sichuan-mahjong/ ，封存 v012。自訂 Actions 維持暫停。
