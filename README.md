# Sichuan Bloody Battle Mahjong

Play live: https://peterkuo.github.io/sichuan-mahjong/
Directory: https://peterkuo.github.io/webApps/

A free, ad-free, zero-CDN **Sichuan Bloody Battle Mahjong (四川血戰到底麻將)** web app built with pure embedded SVG tiles, offline single-file HTML export, exact 13-tile dingque shanten evaluation, Lv.1–6 AI, and zero-trust 108-tile Mental Poker (SRA) peer-to-peer play.

I write under the pen name TaiOne, which sounds like Taiwan.

## Features
- **108 pure suited tiles** (`uid 0..107`: Characters, Dots, Bamboos — no honors, no flowers) rendered in crisp embedded SVG with toggleable corner indices (`1m`, `2p`, `3s`).
- **Swap-Three (換三張)**: Optional opening swap of 3 same-suit tiles (clockwise, counter-clockwise, across, or random).
- **Mandatory Dingque (定缺)**: Every player declares one void suit (`萬` / `筒` / `條`); holding void tiles blocks winning/pong/kong and risks the Flower Pig penalty on draw.
- **Bloody Battle loop (血戰到底)**: No Chi (Win / Pong / Kong only). Supports Multiple Ron (一炮多響). Winners settle immediately and exit while remaining players continue until 3 win or the wall reaches 0 tiles.
- **Wind & Rain Kong payouts (刮風下雨)**: Direct kong 2× base, add-kong (wind) 1× per active opponent, concealed kong (rain) 2× per active opponent, plus optional tax refund (退稅) on exhaustive draw.
- **Draw Audit**: Flower Pig (查花豬) max-cap fan penalty and Max-Wait Check (查大叫).
- **Authentic Sichuan Scoring**: Plain Win (0F), All Triplets (1F), Pure Flush (2F), Seven Pairs (2F), Dragon 7 Pairs (3F), Pure Triplets (3F), 2/5/8 Triplets (3F), All Terminals (2F), Pure 7 Pairs (4F), Golden Hook (+1F), Last Tile (+1F), Kong Win (+1F), Kong Discard (+1F), Rob Kong (+1F), Roots (+1F each), Self-Draw +1F / +Base / None, Fan Cap (3 / 4 / 5 / Uncapped).
- **Modes**: Solo vs AI (Lv.1–6), Pass & Play (anti-peek curtain covering Swap-Three, Dingque, and turns), Online P2P (WebRTC / local BroadcastChannel + spectator mode), and 8 curated Sichuan puzzles.
- **Evaluation (`◎ Eval`)**: Strict public-information Swap-Three, Dingque, shanten, ukeire, and **void-aware defense risk** recommendations.
- **Record & Sharing**: Export/download/paste restore (`#ioDialog`), QR Code SVG share dialog, 18 languages (with RTL Arabic support), 4 eye-care felt themes, and portable `offline.html`.
- **Fair Play & Privacy**: Pure virtual leisure points only (zero real money or gambling). Online P2P uses host-authoritative sync with a 257-bit SRA-108 shuffle proof and strict per-seat hidden-tile isolation (clients and spectators never receive the wall or other players’ concealed tiles). Local preferences stay on your device. Only online views on the public GitHub Pages host are counted via GoatCounter (no URL parameters or game data sent).

## Install & Offline Use
- **iPhone / iPad (Safari)**: Tap **Share** → **Add to Home Screen** → **Add**.
- **Android (Chrome)**: Open the **⋮** menu → **Install** or **Add to Home screen**.
- **Offline HTML**: Open **?** → **Download offline HTML** (or press `Ctrl+S` / `⌘S`). The downloaded file works standalone with no internet connection and never auto-updates.

## Development & Verification
```bash
node tools/gen-icons.mjs
node tools/offline.mjs
node tools/preview.mjs
node --test tools/verify.mjs
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/calibrate-levels.mjs --deals 16
node tools/test-mutation.mjs
node tools/test-crypto-p2p.mjs
node tools/test-e2e-edge.mjs
```

## License
MIT License © 2026 TaiOne. See [LICENSE](./LICENSE).
