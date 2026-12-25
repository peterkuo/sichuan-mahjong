/*
 * Standard 144-tile Mahjong encoding (uid 0..143; Sichuan uses 0..107 pure suited tiles).
 * Pure embedded SVG renderer. Zero external images / CDN. MIT License (c) 2026 TaiOne.
 *   0..35   : 萬 Characters 1..9 (tileType 0..8, suit 0)
 *   36..71  : 筒 Dots 1..9       (tileType 9..17, suit 1)
 *   72..107 : 條 Bamboos 1..9    (tileType 18..26, suit 2)
 */
(function (root) {
  'use strict';

  const WAN_CN = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
  const SUIT_CN = ['萬', '筒', '條'];
  const SUIT_CODE = ['m', 'p', 's'];
  const HONOR_CN = ['東', '南', '西', '北', '中', '發', '白'];
  const HONOR_IDX = ['E', 'S', 'W', 'N', 'C', 'F', 'B'];
  const FLOWER_CN = ['春', '夏', '秋', '冬', '梅', '蘭', '竹', '菊'];
  const FLOWER_IDX = ['S1', 'S2', 'S3', 'S4', 'F1', 'F2', 'F3', 'F4'];

  const PAL = {
    ink: '#262421',
    red: '#b62a24',
    green: '#1f6f46',
    blue: '#214d78',
    gold: '#a66b12',
    plum: '#8e325c',
    ivory: '#fdfbf6',
    side: '#d7cfbe',
    back: '#2e6850',
    backLight: '#3c7f64',
    border: '#bfb6a2'
  };

  function tileType(uid) {
    if (uid >= 136 && uid <= 143) return 34 + (uid - 136);
    return Math.floor(uid / 4);
  }

  function isFlower(uid) {
    return uid >= 136 && uid <= 143;
  }

  function isFlowerType(t) {
    return t >= 34 && t <= 41;
  }

  function isHonorType(t) {
    return t >= 27 && t <= 33;
  }

  function isSuitedType(t) {
    return t >= 0 && t <= 26;
  }

  function suitOfType(t) {
    if (t >= 0 && t <= 8) return 0;   // 萬 m
    if (t >= 9 && t <= 17) return 1;  // 筒 p
    if (t >= 18 && t <= 26) return 2; // 條 s
    if (t >= 27 && t <= 33) return 3; // 字 z
    return 4;                         // 花 f
  }

  function suitOfUid(uid) {
    return suitOfType(tileType(uid));
  }

  function rankOfType(t) {
    if (t <= 26) return (t % 9) + 1;
    if (t <= 33) return t - 26;
    return ((t - 34) % 4) + 1;
  }

  function tileCode(t) {
    if (t <= 8) return (t + 1) + 'm';
    if (t <= 17) return (t - 8) + 'p';
    if (t <= 26) return (t - 17) + 's';
    if (t <= 33) return HONOR_IDX[t - 27];
    if (t <= 41) return FLOWER_IDX[t - 34];
    return '?';
  }

  function parseTileCode(code) {
    const s = String(code || '').trim();
    const m = /^([1-9])([mps])$/i.exec(s);
    if (m) {
      const r = Number(m[1]) - 1;
      const su = m[2].toLowerCase();
      return su === 'm' ? r : su === 'p' ? 9 + r : 18 + r;
    }
    const u = s.toUpperCase();
    const hi = HONOR_IDX.indexOf(u);
    if (hi >= 0) return 27 + hi;
    const fi = FLOWER_IDX.indexOf(u);
    if (fi >= 0) return 34 + fi;
    const hcn = HONOR_CN.indexOf(s);
    if (hcn >= 0) return 27 + hcn;
    const fcn = FLOWER_CN.indexOf(s);
    if (fcn >= 0) return 34 + fcn;
    return -1;
  }

  function tileLabel(t, compact) {
    if (t >= 0 && t <= 8) return compact ? (t + 1) + '萬' : WAN_CN[t] + '萬';
    if (t >= 9 && t <= 17) return (t - 8) + '筒';
    if (t >= 18 && t <= 26) return (t - 17) + '條';
    if (t >= 27 && t <= 33) return HONOR_CN[t - 27];
    if (t >= 34 && t <= 41) return FLOWER_CN[t - 34];
    return '?';
  }

  function tileLabelFromUid(uid, compact) {
    return tileLabel(tileType(uid), compact);
  }

  function sortTiles(uids, voidSuit) {
    const vs = (voidSuit === 0 || voidSuit === 1 || voidSuit === 2) ? voidSuit : -1;
    return uids.slice().sort((a, b) => {
      const ta = tileType(a), tb = tileType(b);
      if (vs >= 0) {
        const va = suitOfType(ta) === vs ? 1 : 0;
        const vb = suitOfType(tb) === vs ? 1 : 0;
        if (va !== vb) return va - vb; // put void suit cleanly on the right side
      }
      if (ta !== tb) return ta - tb;
      return a - b;
    });
  }

  function buildDeckUids(sizeOrFlowers) {
    let n = 108;
    if (sizeOrFlowers === 108 || sizeOrFlowers === 136 || sizeOrFlowers === 144) n = sizeOrFlowers;
    else if (sizeOrFlowers === true) n = 144;
    else if (sizeOrFlowers === false) n = 136;
    const out = [];
    for (let i = 0; i < n; i++) out.push(i);
    return out;
  }

  function buildSichuanDeckUids() {
    return buildDeckUids(108);
  }

  // ---- Pure SVG Art Primitives (viewBox 0 0 60 80) ----
  function drawDot(cx, cy, r, color) {
    return '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="' + color + '"/>' +
      '<circle cx="' + cx + '" cy="' + cy + '" r="' + (r * 0.62).toFixed(1) + '" fill="none" stroke="' + PAL.ivory + '" stroke-width="1.2"/>' +
      '<circle cx="' + cx + '" cy="' + cy + '" r="' + (r * 0.25).toFixed(1) + '" fill="' + PAL.ivory + '"/>';
  }

  function drawDotsGlyph(rank) {
    const B = PAL.blue, R = PAL.red, G = PAL.green;
    const coords = {
      1: [[30, 42, 16, R]],
      2: [[30, 26, 9, G], [30, 56, 9, B]],
      3: [[18, 22, 7.6, B], [30, 41, 7.6, R], [42, 60, 7.6, G]],
      4: [[20, 26, 8, B], [40, 26, 8, G], [20, 56, 8, G], [40, 56, 8, B]],
      5: [[18, 24, 7.4, B], [42, 24, 7.4, G], [30, 41, 7.4, R], [18, 58, 7.4, G], [42, 58, 7.4, B]],
      6: [[20, 22, 7.2, G], [40, 22, 7.2, G], [20, 41, 7.2, R], [40, 41, 7.2, R], [20, 60, 7.2, R], [40, 60, 7.2, R]],
      7: [[16, 20, 6.2, G], [30, 24, 6.2, G], [44, 28, 6.2, G], [20, 44, 6.8, R], [40, 44, 6.8, R], [20, 61, 6.8, R], [40, 61, 6.8, R]],
      8: [[20, 19, 6.1, B], [40, 19, 6.1, B], [20, 34, 6.1, B], [40, 34, 6.1, B], [20, 49, 6.1, B], [40, 49, 6.1, B], [20, 64, 6.1, B], [40, 64, 6.1, B]],
      9: [[16, 22, 6.2, G], [30, 22, 6.2, G], [44, 22, 6.2, G], [16, 41, 6.2, R], [30, 41, 6.2, R], [44, 41, 6.2, R], [16, 60, 6.2, B], [30, 60, 6.2, B], [44, 60, 6.2, B]]
    };
    const list = coords[rank] || [];
    if (rank === 1) {
      return '<circle cx="30" cy="42" r="18.5" fill="none" stroke="' + B + '" stroke-width="2.6"/>' +
        '<circle cx="30" cy="42" r="14.2" fill="' + R + '"/>' +
        '<circle cx="30" cy="42" r="9" fill="none" stroke="' + PAL.ivory + '" stroke-width="1.5" stroke-dasharray="3.2 2.4"/>' +
        '<circle cx="30" cy="42" r="4.2" fill="' + PAL.ivory + '"/>';
    }
    let s = '';
    for (const [cx, cy, r, col] of list) s += drawDot(cx, cy, r, col);
    return s;
  }

  function drawStick(x, y, h, color) {
    const w = 5.4, rx = 2.6;
    return '<rect x="' + (x - w / 2).toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + w + '" height="' + h.toFixed(1) +
      '" rx="' + rx + '" fill="' + color + '"/>' +
      '<line x1="' + (x - w / 2 + 0.6).toFixed(1) + '" y1="' + (y + h / 2).toFixed(1) + '" x2="' + (x + w / 2 - 0.6).toFixed(1) +
      '" y2="' + (y + h / 2).toFixed(1) + '" stroke="' + PAL.ivory + '" stroke-width="1.3"/>';
  }

  function drawBambooGlyph(rank) {
    const G = PAL.green, R = PAL.red, B = PAL.blue;
    if (rank === 1) {
      return '<ellipse cx="30" cy="47" rx="11" ry="9" fill="' + G + '"/>' +
        '<circle cx="24" cy="31" r="6.8" fill="' + G + '"/>' +
        '<polygon points="18,30 12,33 18,35" fill="' + R + '"/>' +
        '<circle cx="22.8" cy="30" r="1.4" fill="' + PAL.ivory + '"/>' +
        '<path d="M27,44 Q38,38 44,44 Q38,52 28,49Z" fill="' + B + '"/>' +
        '<path d="M36,52 L47,63 L39,62 L32,54Z" fill="' + R + '"/>' +
        '<line x1="28" y1="56" x2="26" y2="66" stroke="' + R + '" stroke-width="2" stroke-linecap="round"/>' +
        '<line x1="33" y1="56" x2="34" y2="66" stroke="' + R + '" stroke-width="2" stroke-linecap="round"/>';
    }
    if (rank === 2) return drawStick(30, 16, 22, G) + drawStick(30, 44, 22, G);
    if (rank === 3) return drawStick(30, 16, 21, B) + drawStick(19, 44, 21, G) + drawStick(41, 44, 21, G);
    if (rank === 4) return drawStick(20, 16, 21, B) + drawStick(40, 16, 21, G) + drawStick(20, 44, 21, G) + drawStick(40, 44, 21, B);
    if (rank === 5) return drawStick(17, 16, 21, G) + drawStick(43, 16, 21, B) + drawStick(30, 30, 21, R) + drawStick(17, 44, 21, B) + drawStick(43, 44, 21, G);
    if (rank === 6) return [18, 30, 42].map(x => drawStick(x, 16, 21, G) + drawStick(x, 44, 21, G)).join('');
    if (rank === 7) {
      return drawStick(30, 13, 16, R) +
        [18, 30, 42].map(x => drawStick(x, 32, 16, x === 30 ? R : G)).join('') +
        [18, 30, 42].map(x => drawStick(x, 51, 16, G)).join('');
    }
    if (rank === 8) {
      return '<g>' +
        '<path d="M18,17 L29,34 M42,17 L31,34 M18,63 L29,46 M42,63 L31,46" stroke="' + G + '" stroke-width="5.2" stroke-linecap="round"/>' +
        drawStick(16, 17, 16, B) + drawStick(44, 17, 16, B) +
        drawStick(16, 47, 16, G) + drawStick(44, 47, 16, G) +
        '</g>';
    }
    return [17, 30, 43].map(x => {
      const c = x === 30 ? R : x === 17 ? B : G;
      return drawStick(x, 14, 15, c) + drawStick(x, 33, 15, c) + drawStick(x, 52, 15, c);
    }).join('');
  }

  function drawWanGlyph(rank) {
    return '<text x="30" y="37" text-anchor="middle" font-size="25" font-weight="800" fill="' + PAL.ink +
      '" font-family="ui-serif, Georgia, \'Noto Serif TC\', \'PMingLiU\', serif">' + WAN_CN[rank - 1] + '</text>' +
      '<text x="30" y="64" text-anchor="middle" font-size="24" font-weight="800" fill="' + PAL.red +
      '" font-family="ui-serif, Georgia, \'Noto Serif TC\', \'PMingLiU\', serif">萬</text>';
  }

  function renderCornerIndex(t) {
    const code = tileCode(t);
    const suit = suitOfType(t);
    const col = suit === 0 ? PAL.red : suit === 1 ? PAL.blue : suit === 2 ? PAL.green : PAL.blue;
    return '<text x="7" y="12.5" font-size="10.5" font-weight="800" fill="' + col +
      '" font-family="ui-sans-serif, system-ui, sans-serif">' + code + '</text>';
  }

  function renderTileSvg(uidOrType, opts) {
    const o = opts || {};
    const t = o.isType ? uidOrType : tileType(uidOrType);
    const showIndex = o.showIndex !== false;
    const cls = o.className ? ' ' + o.className : '';
    const aria = o.ariaLabel || tileLabel(t);

    if (o.faceDown) {
      return '<svg class="mj-svg mj-back' + cls + '" viewBox="0 0 60 80" aria-hidden="true">' +
        '<rect x="1" y="3" width="58" height="75" rx="8" fill="#1e4937"/>' +
        '<rect x="1" y="1" width="58" height="72" rx="8" fill="' + PAL.back + '" stroke="#e8e2d4" stroke-width="1.4"/>' +
        '<rect x="7" y="7" width="46" height="60" rx="5" fill="none" stroke="' + PAL.backLight + '" stroke-width="1.6"/>' +
        '<rect x="13" y="13" width="34" height="48" rx="3" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="1"/>' +
        '</svg>';
    }

    let glyph = '';
    if (t >= 0 && t <= 8) glyph = drawWanGlyph(t + 1);
    else if (t >= 9 && t <= 17) glyph = drawDotsGlyph(t - 8);
    else if (t >= 18 && t <= 26) glyph = drawBambooGlyph(t - 17);

    const idxMarkup = showIndex ? renderCornerIndex(t) : '';

    return '<svg class="mj-svg' + cls + '" viewBox="0 0 60 80" role="img" aria-label="' + aria + '">' +
      '<rect x="1.5" y="5" width="57" height="74" rx="7.5" fill="' + PAL.back + '"/>' +
      '<rect x="1.5" y="2.5" width="57" height="73" rx="7.5" fill="' + PAL.side + '"/>' +
      '<rect x="1.5" y="1" width="57" height="71" rx="7" fill="' + PAL.ivory + '" stroke="' + PAL.border + '" stroke-width="1.3"/>' +
      '<rect x="4" y="3.5" width="52" height="66" rx="5" fill="none" stroke="rgba(255,255,255,0.75)" stroke-width="1"/>' +
      '<g transform="translate(0,1)">' + glyph + '</g>' +
      idxMarkup +
      '</svg>';
  }

  function renderMiniBackSvg() {
    return '<svg class="mj-svg mj-mini-back" viewBox="0 0 24 32" aria-hidden="true">' +
      '<rect x="1" y="2" width="22" height="29" rx="3" fill="#1e4937"/>' +
      '<rect x="1" y="1" width="22" height="27" rx="3" fill="' + PAL.back + '" stroke="#e8e2d4" stroke-width="1"/>' +
      '</svg>';
  }

  const api = {
    WAN_CN,
    SUIT_CN,
    SUIT_CODE,
    HONOR_CN,
    HONOR_IDX,
    FLOWER_CN,
    FLOWER_IDX,
    tileType,
    isFlower,
    isFlowerType,
    isHonorType,
    isSuitedType,
    suitOfType,
    suitOfUid,
    rankOfType,
    tileCode,
    parseTileCode,
    tileLabel,
    tileLabelFromUid,
    sortTiles,
    buildDeckUids,
    buildSichuanDeckUids,
    renderTileSvg,
    renderMiniBackSvg
  };

  root.MahjongTiles = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
