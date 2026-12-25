# Sichuan Bloody Battle Mahjong (`sichuan-mahjong`)

- 使用繁體中文（台灣）撰寫協作與交接文件；公開網頁預設英文（`en`），`README.md` 為英文。
- 本專案屬 **麻將類遊戲家族第三款**（對齊首款母版 `taiwan-mahjong`），遵守 `C:\projects\webApp\webapp-kit\docs\MAHJONG-GAME-SPEC.md` 與 `KNOWLEDGE-MAHJONG.md`。
- 獨立 Git 儲存庫，預設分支 `main`，本機目錄／儲存庫／Pages 路徑同名為 `sichuan-mahjong`。
- 本專案為純靜態、零外連 CDN、純虛擬計分免費休閒娛樂（嚴禁任何真實金錢、儲值、賭博導流）。
- 共用術語底線：悔棋按鈕統一 `↶ 悔棋 │ ↷ 前進`（禁用「重做」）；輔助評估禁用「讓子」。

## 專案特色與四川規則邊界
- 標準 108 張純花色牌（`uid 0..107`，僅萬/筒/條，無字牌無花牌）。
- 換三張（可開關，順時針/逆時針/對家/隨機）→ 必選定缺（`缺萬`/`缺筒`/`缺條`）→ 只能碰/槓/胡（不可吃牌）。
- 血戰到底：一家胡牌立即結算鎖定退場，剩餘玩家繼續摸打直到 3 家胡牌或牌牆摸完（0 張）。
- 支援一炮多響（可開關）、刮風下雨即時槓牌結算與退稅（可開關）、流局查花豬與查大叫。
- 精確番型與封頂選項（3/4/5/不封頂）、自摸加番/加底/無，全鏈路同步至牌譜、分享連結、P2P 與 AI。
- 257-bit SRA Mental Poker 108 張加密牌牆與換三張承諾信封驗證。

## 常用指令
```powershell
node tools/gen-icons.mjs
node tools/offline.mjs
node tools/prepare-preview.mjs
node --test tools/verify.mjs
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/calibrate-levels.mjs --deals 16
node tools/test-mutation.mjs
node tools/test-crypto-p2p.mjs
node tools/test-e2e-edge.mjs
```
