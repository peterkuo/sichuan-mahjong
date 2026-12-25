# Sichuan Bloody Battle Mahjong (`sichuan-mahjong`) — 6-Gate Quality Audit Report

- Version: `v001`
- Date: `2026-12-25`
- Family: Mahjong Family #3 (aligned to master template `taiwan-mahjong`)
- Overall Status: **PASS (6/6 Gates + 16/16 webapp-kit checks)**

## Summary Table

| Gate | Script | Result | Key Metrics |
| --- | --- | --- | --- |
| 0. Kit & Offline | `node --test tools/verify.mjs` | **PASS** | 16/16 passed (178.9ms): 18 locales, no duplicate IDs, zero-CDN, terminology (`前進` / no `重做` / no `讓子`), `offline.html` clean, SW & manifest local, R042 + feedback whitelist, GoatCounter isolated, `QrEncode` direct call, syntax check |
| 1. Differential Reference | `node tools/test-differential.mjs` | **PASS** | 15 canonical Sichuan edge cases + 906 randomized hands (0–4 open melds, 7 pairs / 龍七對, 清對, 將對, 帶么九, 清七對, 金鉤釣, 根, 海底/槓花/槓炮/搶槓, 自摸加番/加底/無, 封頂 3/4/5/不封頂, 定缺禁胡) + Wind/Rain kong payout = **100% exact match** |
| 2. Property-Based & Isolation | `node tools/test-properties.mjs` | **PASS** | 160 full Bloody Battle games (447 wins, 26 exhaustive draws, 138 kong payouts): 108-tile strict bijection (`uid 0..107`), zero-sum score conservation, zero Chi offers, terminal lock, Undo/Forward exact symmetry across setup + play, Record IO roundtrip, strict AI isolation |
| 3. AI Calibration & Puzzles | `node tools/calibrate-levels.mjs --deals 16` | **PASS** | 64 Duplicate 4-seat rotated hands/pair: `L3 vs 3×L1: +129.5 pts/hand (51 vs 1 wins)` · `L4 vs 3×L2: +12.3 pts/hand (54 vs 62 wins)` · `L6 vs 3×L3: +3.8 pts/hand (46 vs 64 wins)` · Curated puzzles: **8/8 (100%)** |
| 4. Targeted Mutation Testing | `node tools/test-mutation.mjs` | **PASS** | **12/12 P0/P1 mutants KILLED (100%)** in isolated temp directories (void-win block, Multi-Ron, fan cap, Dragon 7 Pairs, Jiangdui, roots, void kong block, direct kong payout, Swap-3 same-suit check, missed-win fan-gate, AI wall leak, spectator swap leak) |
| 5. Crypto P2P & Arbitration | `node tools/test-crypto-p2p.mjs` | **PASS** | 859ms: 108-tile 257-bit SRA shuffle/deal/front+dead-wall draw/verify, tamper/forged-key/prime-mismatch rejection, encrypted Swap-3 envelope binding, Dingque commitment binding, spectator zero-leakage filter, replay/out-of-order guard, Hu > Pong/Kong & Multi-Ron arbitration |
| 6. Dual-Viewport E2E (Edge CDP) | `node tools/test-e2e-edge.mjs` | **PASS** | Desktop `1280×800`: 0px overflow, dual-pane, 27-tile tracker, Swap-3→Dingque→4/4 void badges→2-tap discard→Undo/Forward→Eval→Index toggle→QR `<svg>` 180×180→`#ioDialog` export/import→dialog liveness; Mobile `390×844`: 0px overflow, 2-row 14-tile hand, 4 tabs; corrupted `localStorage` resilient; `de`/`ar` RTL 0px overflow; Dual-tab local P2P synced 13 tiles; `file://offline.html` 14 SVG tiles; **0 console/page errors** |

## Real Bugs Caught & Fixed During Audit
1. **Multi-Ron & Robbing-the-Kong 108-tile conservation bug (caught by Gate 2)**: Pushing `we.winUid` into every Ron winner's `p.hand` duplicated tile UIDs (109+ tiles on Multi-Ron) and robbing a kakan cleared `lastDiscard` without keeping the robbed tile UID accounted for. Fixed by keeping the single Ron / robbed-kong tile in the discarder's river marked `ronTile: true, claimed: false` and displaying `winResult.winUid` visually in showdown without cloning into `p.hand`.
2. **Offline static scan false positive on `const src =` (caught by `verify.mjs`)**: Renamed local variable in `app.js` to `winSource`.
3. **German directory name matching project ID (caught by `verify.mjs`)**: Changed German label from `Sichuan-Mahjong` to `Blutiges Sichuan-Mahjong`.
4. **Puzzle `sc2-heqie-sanmen` (caught by Gate 3)**: Original hand allowed dropping `2m/5m/8m` for a faster Tenpai than `9p`. Replaced with a genuine single-solution 3-sided pair wait (`2m/5m/8m` on dropping `9p`).
5. **Redundant mutant `M09` (caught by Gate 4)**: Replaced redundant length check mutant with same-suit enforcement mutant (`suits.size === 1` → `true`) so all 12 mutants test distinct rules.
