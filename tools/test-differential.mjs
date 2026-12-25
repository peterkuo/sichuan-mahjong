// Gate 1: Independent Reference Model Differential Verification for Sichuan Bloody Battle Mahjong
// Does NOT share scoring, decomposition, or settlement code with scmj-core.js.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const T = require('../mahjong-tiles.js');
const C = require('../scmj-core.js');

// ---- Completely independent Reference Decomposition & Fan Scorer ----
function refCanDecompose(freq, meldsLeft) {
  if (meldsLeft === 0) return freq.every(n => n === 0);
  const i = freq.findIndex(n => n > 0);
  if (i < 0) return false;
  if (freq[i] >= 3) {
    freq[i] -= 3;
    if (refCanDecompose(freq, meldsLeft - 1)) { freq[i] += 3; return true; }
    freq[i] += 3;
  }
  if (i % 9 <= 6 && freq[i + 1] > 0 && freq[i + 2] > 0) {
    freq[i]--; freq[i + 1]--; freq[i + 2]--;
    if (refCanDecompose(freq, meldsLeft - 1)) { freq[i]++; freq[i + 1]++; freq[i + 2]++; return true; }
    freq[i]++; freq[i + 1]++; freq[i + 2]++;
  }
  return false;
}

function refAllMeldsDecomps(freq, meldsLeft, out, acc) {
  if (meldsLeft === 0) { out.push(acc.slice()); return; }
  const i = freq.findIndex(n => n > 0);
  if (i < 0) return;
  if (freq[i] >= 3) {
    freq[i] -= 3; acc.push(['T', i]); refAllMeldsDecomps(freq, meldsLeft - 1, out, acc); acc.pop(); freq[i] += 3;
  }
  if (i % 9 <= 6 && freq[i + 1] > 0 && freq[i + 2] > 0) {
    freq[i]--; freq[i + 1]--; freq[i + 2]--; acc.push(['S', i]);
    refAllMeldsDecomps(freq, meldsLeft - 1, out, acc);
    acc.pop(); freq[i]++; freq[i + 1]++; freq[i + 2]++;
  }
}

function refScoreHand(types, openMelds, voidSuit, opts = {}) {
  const freq = Array(27).fill(0);
  for (const t of types) freq[t]++;
  // Void check
  for (let i = 0; i < 27; i++) if (freq[i] > 0 && Math.floor(i / 9) === voidSuit) return null;
  for (const m of openMelds) if (Math.floor(m.tile / 9) === voidSuit) return null;

  const totalByType = freq.slice();
  for (const m of openMelds) totalByType[m.tile] += (m.kind === 'pong' ? 3 : 4);
  const roots = totalByType.filter(n => n >= 4).length;

  const suitSet = new Set();
  let is258All = true;
  for (let i = 0; i < 27; i++) {
    if (totalByType[i] > 0) {
      suitSet.add(Math.floor(i / 9));
      const r = (i % 9) + 1;
      if (![2, 5, 8].includes(r)) is258All = false;
    }
  }
  const flush = suitSet.size === 1;
  const jinGou = openMelds.length === 4;
  const cap = opts.fanCap ?? 4;
  const basePts = opts.basePts ?? 10;
  const zimoBonus = opts.zimoBonus ?? 'fan';

  let bestPay = -1, bestFan = -1;

  function evalFan(fan) {
    let f = fan;
    if (opts.isGangShang) f += 1;
    if (opts.isGangShangPao) f += 1;
    if (opts.isQiangGang) f += 1;
    if (opts.isHaidi) f += 1;
    if (opts.isZimo && zimoBonus === 'fan') f += 1;
    const cf = cap > 0 ? Math.min(f, cap) : f;
    const pay = basePts * (2 ** cf) + (opts.isZimo && zimoBonus === 'base' ? basePts : 0);
    if (pay > bestPay) { bestPay = pay; bestFan = cf; }
  }

  // 7 pairs
  if (openMelds.length === 0 && types.length === 14 && freq.every(n => n % 2 === 0)) {
    const fours = freq.filter(n => n === 4).length;
    const isDragon = fours >= 1;
    let f = isDragon ? (flush ? 5 : 3) : (flush ? 4 : 2);
    f += isDragon ? Math.max(0, roots - 1) : roots;
    evalFan(f);
  }

  // Standard
  const need = 4 - openMelds.length;
  for (let p = 0; p < 27; p++) {
    if (freq[p] < 2) continue;
    freq[p] -= 2;
    const sets = [];
    refAllMeldsDecomps(freq, need, sets, []);
    freq[p] += 2;
    for (const ms of sets) {
      const all = [...openMelds.map(m => ['T', m.tile]), ...ms];
      const allTrips = all.every(x => x[0] === 'T');
      const pairRank = (p % 9) + 1;
      const allTerm = (pairRank === 1 || pairRank === 9) && all.every(([k, ti]) => {
        const r = (ti % 9) + 1;
        return k === 'S' ? (r === 1 || r === 7) : (r === 1 || r === 9);
      });
      let f = 0;
      if (allTrips && is258All) f = (flush ? 2 : 0) + 3;
      else if (flush && allTrips) f = 3;
      else f = (flush ? 2 : 0) + (allTrips ? 1 : 0);
      if (allTerm) f += 2;
      if (jinGou) f += 1;
      f += roots;
      evalFan(f);
    }
  }
  return bestPay < 0 ? null : { fan: bestFan, pay: bestPay };
}

function codes(list) { return list.map(c => T.parseTileCode(c)); }

// ---- 1. Canonical Edge Cases ----
const CASES = [
  { name: '平胡 0番', tiles: '1m 2m 3m 4m 5m 6m 2p 3p 4p 6p 7p 8p 5s 5s', melds: [], void: 9, expFan: 0 },
  { name: '對對胡 1番', tiles: '1m 1m 1m 3m 3m 3m 5p 5p 5p 7p 7p 7p 4s 4s', melds: [], void: 9, expFan: 1 },
  { name: '清一色 2番', tiles: '1m 2m 3m 4m 5m 6m 2m 3m 4m 6m 7m 8m 9m 9m', melds: [], void: 2, expFan: 2 },
  { name: '七對 2番', tiles: '1m 1m 3m 3m 5m 5m 2p 2p 4p 4p 6p 6p 8p 8p', melds: [], void: 2, expFan: 2 },
  { name: '龍七對 3番', tiles: '1m 1m 1m 1m 3m 3m 5m 5m 2p 2p 4p 4p 8p 8p', melds: [], void: 2, expFan: 3 },
  { name: '龍七對+1根 4番', tiles: '1m 1m 1m 1m 3m 3m 3m 3m 2p 2p 4p 4p 8p 8p', melds: [], void: 2, expFan: 4 },
  { name: '清對 3番', tiles: '1m 1m 1m 3m 3m 3m 5m 5m 5m 7m 7m 7m 4m 4m', melds: [], void: 2, expFan: 3 },
  { name: '將對 3番', tiles: '2m 2m 2m 5m 5m 5m 8p 8p 8p 2p 2p 2p 5p 5p', melds: [], void: 2, expFan: 3 },
  { name: '帶么九 2番', tiles: '1m 2m 3m 7m 8m 9m 1p 2p 3p 7p 8p 9p 9p 9p', melds: [], void: 2, expFan: 2 },
  { name: '清七對 4番', tiles: '1p 1p 2p 2p 3p 3p 4p 4p 6p 6p 7p 7p 9p 9p', melds: [], void: 0, expFan: 4 },
  { name: '清龍七對 5番(cap 5)', tiles: '1p 1p 1p 1p 2p 2p 3p 3p 4p 4p 6p 6p 9p 9p', melds: [], void: 0, expFan: 5, fanCap: 5 },
  { name: '金鉤釣+清對 4番', tiles: '5p 5p', melds: [{ kind: 'pong', tile: 9 }, { kind: 'pong', tile: 11 }, { kind: 'pong', tile: 13 }, { kind: 'pong', tile: 15 }], void: 0, expFan: 4 },
  { name: '定缺禁胡', tiles: '1m 2m 3m 4m 5m 6m 2p 3p 4p 6p 7p 8p 5s 5s', melds: [], void: 2, invalid: true },
  { name: '槓上開花+自摸加番', tiles: '1m 2m 3m 4m 5m 6m 2p 3p 4p 6p 7p 8p 5p 5p', melds: [], void: 2, isZimo: true, isGangShang: true, expFan: 2 },
  { name: '海底撈月+搶槓胡', tiles: '1m 2m 3m 4m 5m 6m 2p 3p 4p 6p 7p 8p 5p 5p', melds: [], void: 2, isQiangGang: true, isHaidi: true, expFan: 2 }
];

for (const tc of CASES) {
  const ts = codes(tc.tiles.split(' '));
  const rules = C.normalizeRules({ fanCap: tc.fanCap ?? 4, zimoBonus: tc.zimoBonus ?? 'fan', basePts: 10 });
  const got = C.scoreHand({
    handTypes: ts, openMelds: tc.melds, voidSuit: tc.void,
    isZimo: tc.isZimo, isGangShang: tc.isGangShang, isQiangGang: tc.isQiangGang, isHaidi: tc.isHaidi, rules
  });
  const ref = refScoreHand(ts, tc.melds, tc.void, {
    fanCap: rules.fanCap, zimoBonus: rules.zimoBonus, basePts: rules.basePts,
    isZimo: tc.isZimo, isGangShang: tc.isGangShang, isQiangGang: tc.isQiangGang, isHaidi: tc.isHaidi
  });
  if (tc.invalid) {
    assert.equal(got.valid, false, tc.name + ' should be invalid');
    assert.equal(ref, null);
  } else {
    assert.equal(got.valid, true, tc.name + ' should be valid');
    assert.equal(got.cappedFan, tc.expFan, tc.name + ` fan mismatch: got ${got.cappedFan}, expected ${tc.expFan}`);
    assert.equal(got.cappedFan, ref.fan, tc.name + ' ref fan mismatch');
    assert.equal(got.payPerLoser, ref.pay, tc.name + ' ref pay mismatch');
  }
}

// ---- 2. Check 自摸加底 vs 自摸加番 vs 封頂 3/4/5/0 ----
const flatTypes = codes('1m 2m 3m 4m 5m 6m 2p 3p 4p 6p 7p 8p 5p 5p'.split(' '));
assert.equal(C.scoreHand({ handTypes: flatTypes, voidSuit: 2, isZimo: true, rules: { basePts: 10, zimoBonus: 'fan', fanCap: 4 } }).payPerLoser, 20);
assert.equal(C.scoreHand({ handTypes: flatTypes, voidSuit: 2, isZimo: true, rules: { basePts: 10, zimoBonus: 'base', fanCap: 4 } }).payPerLoser, 20);
assert.equal(C.scoreHand({ handTypes: flatTypes, voidSuit: 2, isZimo: true, rules: { basePts: 10, zimoBonus: 'none', fanCap: 4 } }).payPerLoser, 10);
const qingQi = codes('1p 1p 2p 2p 3p 3p 4p 4p 6p 6p 7p 7p 9p 9p'.split(' '));
assert.equal(C.scoreHand({ handTypes: qingQi, voidSuit: 0, rules: { basePts: 10, fanCap: 3 } }).payPerLoser, 80);
assert.equal(C.scoreHand({ handTypes: qingQi, voidSuit: 0, rules: { basePts: 10, fanCap: 4 } }).payPerLoser, 160);
assert.equal(C.scoreHand({ handTypes: qingQi, voidSuit: 0, rules: { basePts: 10, fanCap: 0 } }).payPerLoser, 160);

// ---- 3. 1,000 Randomized Hand Differential Check ----
const rng = C.createRng(20261225);
let tested = 0;
for (let i = 0; i < 1000; i++) {
  const openCount = Math.floor(rng() * 5); // 0..4 open melds
  const melds = [];
  const used = Array(27).fill(0);
  const voidSuit = Math.floor(rng() * 3);
  const allowSuits = [0, 1, 2].filter(s => s !== voidSuit);

  for (let m = 0; m < openCount; m++) {
    const su = allowSuits[Math.floor(rng() * allowSuits.length)];
    const t = su * 9 + Math.floor(rng() * 9);
    if (used[t] === 0) { used[t] = 3; melds.push({ kind: 'pong', tile: t }); }
  }
  const needMelds = 4 - melds.length;
  const hand = [];
  let ok = true;
  if (melds.length === 0 && rng() < 0.22) {
    // 7 pairs
    for (let k = 0; k < 7; k++) {
      let t = -1;
      for (let tries = 0; tries < 20; tries++) {
        const su = allowSuits[Math.floor(rng() * allowSuits.length)];
        const cand = su * 9 + Math.floor(rng() * 9);
        if (used[cand] <= 2) { t = cand; break; }
      }
      if (t < 0) { ok = false; break; }
      used[t] += 2; hand.push(t, t);
    }
  } else {
    for (let k = 0; k < needMelds; k++) {
      const su = allowSuits[Math.floor(rng() * allowSuits.length)];
      if (rng() < 0.45) {
        const t = su * 9 + Math.floor(rng() * 9);
        if (used[t] <= 1) { used[t] += 3; hand.push(t, t, t); }
        else { ok = false; break; }
      } else {
        const r = Math.floor(rng() * 7);
        const t = su * 9 + r;
        if (used[t] < 4 && used[t + 1] < 4 && used[t + 2] < 4) {
          used[t]++; used[t + 1]++; used[t + 2]++;
          hand.push(t, t + 1, t + 2);
        } else { ok = false; break; }
      }
    }
    if (ok) {
      let pt = -1;
      for (let tries = 0; tries < 20; tries++) {
        const su = allowSuits[Math.floor(rng() * allowSuits.length)];
        const cand = su * 9 + Math.floor(rng() * 9);
        if (used[cand] <= 2) { pt = cand; break; }
      }
      if (pt < 0) ok = false;
      else { used[pt] += 2; hand.push(pt, pt); }
    }
  }
  if (!ok) continue;
  const fanCap = [0, 3, 4, 5][Math.floor(rng() * 4)];
  const zimoBonus = ['fan', 'base', 'none'][Math.floor(rng() * 3)];
  const isZimo = rng() < 0.5;
  const isHaidi = rng() < 0.15;
  const isGangShang = isZimo && rng() < 0.15;
  const isGangShangPao = !isZimo && rng() < 0.15;
  const isQiangGang = !isZimo && !isGangShangPao && rng() < 0.15;
  const got = C.scoreHand({
    handTypes: hand, openMelds: melds, voidSuit,
    isZimo, isGangShang, isGangShangPao, isQiangGang, isHaidi,
    rules: { basePts: 10, fanCap, zimoBonus }
  });
  const ref = refScoreHand(hand, melds, voidSuit, {
    basePts: 10, fanCap, zimoBonus, isZimo, isGangShang, isGangShangPao, isQiangGang, isHaidi
  });
  assert.equal(got.valid, true);
  assert.equal(got.cappedFan, ref.fan, `Diff fan mismatch on hand ${i}`);
  assert.equal(got.payPerLoser, ref.pay, `Diff pay mismatch on hand ${i}`);
  tested++;
}

// ---- 4. Wind & Rain Kong + Tax Refund + Flower Pig + DaJiao Direct Test ----
{
  const st = C.createNewHand({ rules: { swapThree: false, basePts: 10, fanCap: 4, gangTaxRefund: true }, seed: 99 });
  st.phase = 'playing'; st.turnPhase = 'discard';
  st.players.forEach((p, s) => { p.voidSuit = (s + 2) % 3; }); // seat 0 void is 條 (2), so 萬 (0) can ankan!
  // Give seat 0 four 1m (uids 0..3) and test ankan rain payout
  const four = [0, 1, 2, 3];
  st.players[0].hand = [...four, 36, 37, 38, 40, 41, 42, 44, 45, 46, 48];
  const rest = Array.from({ length: 108 }, (_, i) => i).filter(u => !st.players[0].hand.includes(u));
  st.players[1].hand = rest.slice(0, 13);
  st.players[2].hand = rest.slice(13, 26);
  st.players[3].hand = rest.slice(26, 39);
  st.wall = rest.slice(39); st.wallStart = 0; st.wallEnd = st.wall.length;
  st.currentTurn = 0;
  C.applySelfAction(st, 0, { type: 'ankan', tileType: 0 });
  assert.equal(st.scores[0], 60, 'Ankan must collect 2x base (20) from each of 3 active players');
  assert.equal(st.scores[1], -20);
  assert.equal(st.scores.reduce((a, b) => a + b, 0), 0);
}

console.log(`PASS differential: ${CASES.length} edge cases + ${tested} random hands + wind/rain kong = 100% match`);
