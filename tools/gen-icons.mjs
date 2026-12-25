import { deflateSync, crc32 } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

function u32(n) { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; }
function chunk(type, data) {
  const input = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([u32(data.length), input, u32(crc32(input))]);
}
function roundedRect(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - (hw - r);
  const dy = Math.abs(py - cy) - (hh - r);
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}

// Sichuan Mahjong icon: ornate 1-Dot (一筒) ivory tile on warm deep crimson-pine felt
function renderPNG(size) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  const bg = [0x3d, 0x26, 0x22];      // warm lacquer dark
  const bgDark = [0x24, 0x17, 0x14];
  const tileBack = [0x2d, 0x6b, 0x52];
  const tileEdge = [0xd8, 0xd0, 0xbf];
  const tileFace = [0xfc, 0xfa, 0xf3];
  const tileLine = [0xc4, 0xba, 0xa6];
  const red = [0xb6, 0x2a, 0x24];
  const blue = [0x21, 0x4d, 0x78];
  const green = [0x1f, 0x6f, 0x46];
  const ss = 2;

  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let rA = 0, gA = 0, bA = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (x + (sx + 0.5) / ss) / size;
          const v = (y + (sy + 0.5) / ss) / size;
          const t = Math.min(1, Math.hypot(u - 0.5, v - 0.5) / 0.72);
          let col = [
            bg[0] + (bgDark[0] - bg[0]) * t * 0.55,
            bg[1] + (bgDark[1] - bg[1]) * t * 0.55,
            bg[2] + (bgDark[2] - bg[2]) * t * 0.55
          ];
          if (roundedRect(u - 0.018, v - 0.036, 0.5, 0.53, 0.25, 0.34, 0.055) < 0) {
            col = [col[0] * 0.58, col[1] * 0.58, col[2] * 0.58];
          }
          if (roundedRect(u, v, 0.5, 0.53, 0.255, 0.33, 0.058) < 0) col = tileBack;
          if (roundedRect(u, v, 0.5, 0.505, 0.255, 0.33, 0.058) < 0) col = tileEdge;
          const dFace = roundedRect(u, v, 0.5, 0.48, 0.25, 0.325, 0.054);
          if (dFace < 0) {
            col = dFace > -0.012 ? tileLine : tileFace;
            // Minimalist ornate 1-Dot medallion (一筒)
            const dist = Math.hypot(u - 0.5, v - 0.48);
            if (dist < 0.165 && dist >= 0.14) col = blue;
            else if (dist < 0.125 && dist >= 0.088) col = red;
            else if (dist < 0.088 && dist >= 0.068) col = tileFace;
            else if (dist < 0.068 && dist >= 0.036) col = green;
            else if (dist < 0.036) col = red;
            // Top-left blue corner badge
            if (Math.hypot(u - 0.32, v - 0.23) < 0.025) col = blue;
          }
          rA += col[0]; gA += col[1]; bA += col[2];
        }
      }
      const off = y * (size * 3 + 1) + 1 + x * 3;
      raw[off] = Math.round(rA / (ss * ss));
      raw[off + 1] = Math.round(gA / (ss * ss));
      raw[off + 2] = Math.round(bA / (ss * ss));
    }
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([u32(size), u32(size), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

mkdirSync('icons', { recursive: true });
for (const n of [180, 192, 512]) writeFileSync(`icons/app-${n}.png`, renderPNG(n));
console.log('Generated Sichuan Mahjong icons: 180, 192, 512');
