/*
 * Complete Sichuan Bloody Battle Mahjong (四川血戰到底麻將) Core Engine.
 * 108 pure suited tiles (uid 0..107: 萬 0..35, 筒 36..71, 條 72..107; zero honors, zero flowers).
 * Full rules:
 *   - Optional Swap-Three (換三張): same-suit 3 tiles swapped clockwise / ccw / across / random
 *   - Mandatory Void Suit (定缺): void tiles cannot win/pong/kong; flower-pig (花豬) penalty on draw
 *   - No Chi (不可吃牌); Hu > Pong/Kong; optional Multi-Ron (一炮多響)
 *   - Bloody Battle loop (血戰到底): winners exit & settle immediately; play continues until 3 win or wall=0
 *   - Real-time Wind & Rain (刮風下雨): direct kong 2x, kakan 1x/active, ankan 2x/active + optional tax refund (退稅)
 *   - Exhaustive draw audit: Flower Pig (查花豬) & Max Wait Check (查大叫)
 *   - Exact Sichuan Fan scoring: 平胡(0), 對對胡(1), 清一色(2), 七對(2), 龍七對(3), 清對(3), 將對(3),
 *     帶么九(2), 清七對(4), 金鉤釣(+1), 海底撈月(+1), 槓上開花(+1), 槓上炮(+1), 搶槓胡(+1),
 *     根(+1/4-of-a-kind), 自摸加番/加底, 封頂番數(3/4/5/不封頂)
 *   - Missed-win fan-gate (過水), Undo/Forward snapshots, Record IO, URL rule sync, 8 curated puzzles.
 * Pure JS, zero external dependencies. MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const T = (typeof module !== 'undefined' && module.exports && typeof require === 'function')
    ? require('./mahjong-tiles.js')
    : root.MahjongTiles;

  const DEFAULT_RULES = {
    swapThree: true,         // 換三張
    swapDir: 'clockwise',    // 'clockwise' (+1) | 'ccw' (+3) | 'across' (+2) | 'random'
    multiRon: true,          // 一炮多響
    fanCap: 4,               // 1–12 | 0 (不封頂)
    zimoBonus: 'fan',        // 'fan' (自摸加番) | 'base' (自摸加底) | 'none'
    gangTaxRefund: true,     // 流局未下叫退稅
    basePts: 10,             // 虛擬底分 (純休閒零賭博)
    handsPerMatch: 4         // 1 / 4 / 8 局輪莊參考
  };

  const RULE_PRESETS = {
    chengduClassic: Object.assign({}, DEFAULT_RULES),
    chengdu3Fan: Object.assign({}, DEFAULT_RULES, { fanCap: 3, zimoBonus: 'base' }),
    highFan5: Object.assign({}, DEFAULT_RULES, { fanCap: 5, swapDir: 'random', multiRon: true }),
    noSwapFast: Object.assign({}, DEFAULT_RULES, { swapThree: false, fanCap: 4, multiRon: true })
  };

  function validTablePoint(key, value) {
    if (!Number.isSafeInteger(value)) return false;
    if (key === 'basePts') return value >= 1 && value <= 99999;
    if (key === 'fanCap') return value >= 0 && value <= 12;
    return false;
  }

  function normalizeRules(r) {
    const o = Object.assign({}, DEFAULT_RULES, r || {});
    o.swapThree = Boolean(o.swapThree);
    o.swapDir = ['clockwise', 'ccw', 'across', 'random'].includes(o.swapDir) ? o.swapDir : 'clockwise';
    o.multiRon = Boolean(o.multiRon);
    if (typeof o.fanCap === 'string' && /^[0-9]+$/.test(o.fanCap)) o.fanCap = Number(o.fanCap);
    o.fanCap = validTablePoint('fanCap', o.fanCap) ? o.fanCap : DEFAULT_RULES.fanCap;
    o.zimoBonus = ['fan', 'base', 'none'].includes(o.zimoBonus) ? o.zimoBonus : 'fan';
    o.gangTaxRefund = Boolean(o.gangTaxRefund);
    if (typeof o.basePts === 'string' && /^[0-9]+$/.test(o.basePts)) o.basePts = Number(o.basePts);
    o.basePts = validTablePoint('basePts', o.basePts) ? o.basePts : DEFAULT_RULES.basePts;
    o.handsPerMatch = [1, 4, 8].includes(Number(o.handsPerMatch)) ? Number(o.handsPerMatch) : 4;
    return o;
  }

  function detectPreset(rules) {
    const r = normalizeRules(rules);
    for (const [k, p] of Object.entries(RULE_PRESETS)) {
      if (Object.keys(DEFAULT_RULES).every(key => r[key] === p[key])) return k;
    }
    return 'custom';
  }

  function encodeRules(rules) {
    const r = normalizeRules(rules);
    const dirMap = { clockwise: 0, ccw: 1, across: 2, random: 3 };
    const zMap = { fan: 0, base: 1, none: 2 };
    return [
      r.swapThree ? 1 : 0,
      dirMap[r.swapDir],
      r.multiRon ? 1 : 0,
      r.fanCap,
      zMap[r.zimoBonus],
      r.gangTaxRefund ? 1 : 0,
      r.basePts,
      r.handsPerMatch
    ].join('.');
  }

  function decodeRules(str) {
    if (!str || typeof str !== 'string') return normalizeRules();
    const parts = str.split('.');
    if (parts.length < 7) return normalizeRules();
    const dirs = ['clockwise', 'ccw', 'across', 'random'];
    const zs = ['fan', 'base', 'none'];
    return normalizeRules({
      swapThree: parts[0] === '1',
      swapDir: dirs[Number(parts[1])] || 'clockwise',
      multiRon: parts[2] === '1',
      fanCap: Number(parts[3]),
      zimoBonus: zs[Number(parts[4])] || 'fan',
      gangTaxRefund: parts[5] === '1',
      basePts: Number(parts[6]),
      handsPerMatch: Number(parts[7]) || 4
    });
  }

  function createRng(seed) {
    let s = (Number(seed) || 1) >>> 0;
    return function () {
      s = (s + 0x6D2B79F5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffleArray(arr, rng) {
    const out = arr.slice();
    const r = rng || Math.random;
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      const tmp = out[i]; out[i] = out[j]; out[j] = tmp;
    }
    return out;
  }

  function countsFromUids(uids) {
    const c = new Int8Array(27);
    for (let i = 0; i < uids.length; i++) {
      const t = T.tileType(uids[i]);
      if (t >= 0 && t < 27) c[t]++;
    }
    return c;
  }

  function countsFromTypes(types) {
    const c = new Int8Array(27);
    for (let i = 0; i < types.length; i++) {
      const t = types[i];
      if (t >= 0 && t < 27) c[t]++;
    }
    return c;
  }

  function cloneState(st) {
    if (typeof structuredClone === 'function') return structuredClone(st);
    try { return JSON.parse(JSON.stringify(st)); } catch { return Object.assign({}, st); }
  }

  function hasVoidTile(uids, voidSuit) {
    if (voidSuit !== 0 && voidSuit !== 1 && voidSuit !== 2) return false;
    for (let i = 0; i < uids.length; i++) {
      if (T.suitOfUid(uids[i]) === voidSuit) return true;
    }
    return false;
  }

  function hasVoidInCounts(counts27, voidSuit) {
    if (voidSuit !== 0 && voidSuit !== 1 && voidSuit !== 2) return false;
    const base = voidSuit * 9;
    for (let i = base; i < base + 9; i++) {
      if (counts27[i] > 0) return true;
    }
    return false;
  }

  function hasVoidInMelds(melds, voidSuit) {
    if (voidSuit !== 0 && voidSuit !== 1 && voidSuit !== 2) return false;
    return melds.some(m => T.suitOfType(m.tile) === voidSuit);
  }

  function resolveSwapOffset(dir, rng) {
    if (dir === 'ccw') return 3;
    if (dir === 'across') return 2;
    if (dir === 'random') {
      const opts = [1, 2, 3];
      return opts[Math.floor((rng || Math.random)() * 3)];
    }
    return 1; // clockwise
  }

  function swapOffsetToDir(offset) {
    if (offset === 3) return 'ccw';
    if (offset === 2) return 'across';
    return 'clockwise';
  }

  function isValidSwapSelection(handUids, swapUids) {
    if (!Array.isArray(swapUids) || swapUids.length !== 3) return false;
    if (new Set(swapUids).size !== 3) return false;
    const suits = new Set();
    for (const u of swapUids) {
      if (!handUids.includes(u)) return false;
      suits.add(T.suitOfUid(u));
    }
    return suits.size === 1;
  }

  // ---- Winning Hand Decomposition (4 melds + 1 pair, plus 7 pairs / 龍七對) ----
  function decomposeMeldsRecursive(counts, needMelds, acc, results, limit) {
    if (results.length >= limit) return;
    if (needMelds === 0) {
      results.push(acc.slice());
      return;
    }
    let idx = -1;
    for (let i = 0; i < 27; i++) {
      if (counts[i] > 0) { idx = i; break; }
    }
    if (idx < 0) return;

    if (counts[idx] >= 3) {
      counts[idx] -= 3;
      acc.push({ kind: 'triplet', tile: idx, open: false });
      decomposeMeldsRecursive(counts, needMelds - 1, acc, results, limit);
      acc.pop();
      counts[idx] += 3;
    }
    if ((idx % 9) <= 6 && counts[idx + 1] > 0 && counts[idx + 2] > 0) {
      counts[idx]--; counts[idx + 1]--; counts[idx + 2]--;
      acc.push({ kind: 'seq', tile: idx, open: false });
      decomposeMeldsRecursive(counts, needMelds - 1, acc, results, limit);
      acc.pop();
      counts[idx]++; counts[idx + 1]++; counts[idx + 2]++;
    }
  }

  function findStandardDecompositions(counts27, neededMelds, limit) {
    const maxRes = limit || 32;
    const results = [];
    const c = Int8Array.from(counts27);
    for (let p = 0; p < 27; p++) {
      if (c[p] < 2) continue;
      c[p] -= 2;
      const meldSets = [];
      decomposeMeldsRecursive(c, neededMelds, [], meldSets, maxRes);
      for (const ms of meldSets) {
        results.push({ type: 'standard', pair: p, melds: ms });
        if (results.length >= maxRes) { c[p] += 2; return results; }
      }
      c[p] += 2;
    }
    return results;
  }

  // Sichuan 7 pairs (4-of-a-kind splits into 2 pairs -> Dragon 7 Pairs 龍七對)
  function checkSevenPairs(counts27, openMeldsCount) {
    if (openMeldsCount !== 0) return null;
    let total = 0, pairs = 0, fours = 0;
    for (let i = 0; i < 27; i++) {
      const n = counts27[i];
      if (n % 2 !== 0) return null;
      total += n;
      pairs += n / 2;
      if (n === 4) fours++;
    }
    if (total !== 14 || pairs !== 7) return null;
    return { isSevenPairs: true, fours };
  }

  function canWinCounts(counts27, openMeldsCount, voidSuit) {
    if (hasVoidInCounts(counts27, voidSuit)) return false;
    const neededMelds = 4 - openMeldsCount;
    if (neededMelds < 0) return false;
    let total = 0;
    for (let i = 0; i < 27; i++) {
      if (counts27[i] < 0 || counts27[i] > 4) return false;
      total += counts27[i];
    }
    if (total !== neededMelds * 3 + 2) return false;
    if (findStandardDecompositions(counts27, neededMelds, 1).length > 0) return true;
    if (checkSevenPairs(counts27, openMeldsCount)) return true;
    return false;
  }

  function getWaitsForCounts(counts27, openMeldsCount, voidSuit) {
    if (hasVoidInCounts(counts27, voidSuit)) return [];
    const c = Int8Array.from(counts27);
    const waits = [];
    for (let t = 0; t < 27; t++) {
      if (T.suitOfType(t) === voidSuit) continue;
      if (c[t] >= 4) continue;
      c[t]++;
      if (canWinCounts(c, openMeldsCount, voidSuit)) waits.push(t);
      c[t]--;
    }
    return waits;
  }

  // Count total "根" (4-of-a-kind across concealed tiles + open pong/kong/ankan melds)
  function countRoots(counts27, openMelds) {
    const tot = new Int8Array(27);
    for (let i = 0; i < 27; i++) tot[i] += counts27[i];
    for (const m of openMelds) {
      if (m.kind === 'pong') tot[m.tile] += 3;
      else if (m.kind === 'kong' || m.kind === 'ankan' || m.kind === 'mingkong' || m.kind === 'kakan') tot[m.tile] += 4;
    }
    let roots = 0;
    for (let i = 0; i < 27; i++) if (tot[i] >= 4) roots++;
    return roots;
  }

  function is258Rank(r) {
    return r === 2 || r === 5 || r === 8;
  }

  function meldHasTerminal(m) {
    const r = (m.tile % 9) + 1;
    if (m.kind === 'seq') return r === 1 || r === 7; // 123 or 789
    return r === 1 || r === 9;
  }

  // ---- Exact Sichuan Bloody Battle Fan Scorer ----
  // Returns { valid, rawFan, cappedFan, fan, mult, items, payPerLoser, decomp }
  function fanPayment(rawFan, isZimo, rules) {
    const cappedFan = rules.fanCap > 0 ? Math.min(rawFan, rules.fanCap) : rawFan;
    const mult = Math.pow(2, cappedFan);
    const baseAdd = (isZimo && rules.zimoBonus === 'base') ? rules.basePts : 0;
    const payPerLoser = rules.basePts * mult + baseAdd;
    return { cappedFan, mult, baseAdd, payPerLoser };
  }

  function scoreHand(ctx) {
    const rules = normalizeRules(ctx.rules);
    const openMelds = ctx.openMelds || [];
    const counts = ctx.handCounts ? Int8Array.from(ctx.handCounts) : countsFromTypes(ctx.handTypes);
    const voidSuit = (ctx.voidSuit === 0 || ctx.voidSuit === 1 || ctx.voidSuit === 2) ? ctx.voidSuit : -1;
    if (hasVoidInCounts(counts, voidSuit) || hasVoidInMelds(openMelds, voidSuit)) {
      return { valid: false, rawFan: 0, cappedFan: 0, fan: 0, mult: 0, items: [], payPerLoser: 0 };
    }

    const neededMelds = 4 - openMelds.length;
    const decomps = findStandardDecompositions(counts, neededMelds, 32);
    const sp = checkSevenPairs(counts, openMelds.length);
    if (sp) decomps.push({ type: 'sevenPairs', fours: sp.fours, pair: -1, melds: [] });
    if (decomps.length === 0) {
      return { valid: false, rawFan: 0, cappedFan: 0, fan: 0, mult: 0, items: [], payPerLoser: 0 };
    }

    // Suit membership across concealed + open melds
    const suits = new Set();
    let all258 = true;
    for (let i = 0; i < 27; i++) {
      if (counts[i] > 0) {
        suits.add(T.suitOfType(i));
        if (!is258Rank((i % 9) + 1)) all258 = false;
      }
    }
    for (const m of openMelds) {
      suits.add(T.suitOfType(m.tile));
      if (!is258Rank((m.tile % 9) + 1)) all258 = false;
    }
    const isFlush = suits.size === 1;
    const totalRoots = countRoots(counts, openMelds);
    const isJinGouDiao = openMelds.length === 4; // 4 open melds, winning on single pair wait!

    let best = null;
    for (const decomp of decomps) {
      const items = [];
      const add = (key, fan, extra) => {
        if (fan > 0) items.push(extra ? Object.assign({ key, fan }, extra) : { key, fan });
      };

      if (decomp.type === 'sevenPairs') {
        const isDragon = decomp.fours >= 1;
        if (isFlush && !isDragon) {
          add('qingqidu', 4); // 清七對 (4番)
        } else if (isFlush && isDragon) {
          add('qingyise', 2);
          add('longqidu', 3); // 清龍七對 (5番 total)
        } else if (isDragon) {
          add('longqidu', 3); // 龍七對 (3番, includes 1st root)
        } else {
          add('qidu', 2);     // 七對 (2番)
        }
        const extraRoots = isDragon ? Math.max(0, totalRoots - 1) : totalRoots;
        if (extraRoots > 0) add('gen', extraRoots, { n: extraRoots });
      } else {
        const allMelds = [
          ...openMelds.map(m => ({ kind: 'triplet', tile: m.tile, open: m.kind !== 'ankan' })),
          ...decomp.melds.map(m => ({ kind: m.kind, tile: m.tile, open: false }))
        ];
        const isAllTriplets = allMelds.every(m => m.kind === 'triplet');
        const pairRank = (decomp.pair % 9) + 1;
        const isAllTerminals = (pairRank === 1 || pairRank === 9) && allMelds.every(meldHasTerminal);

        if (isAllTriplets && all258) {
          // 將對 (3番) replaces 對對胡(1)
          if (isFlush) add('qingyise', 2);
          add('jiangdui', 3);
        } else if (isFlush && isAllTriplets) {
          add('qingdui', 3); // 清對 (3番)
        } else {
          if (isFlush) add('qingyise', 2);
          if (isAllTriplets) add('duiduihu', 1);
        }

        if (isAllTerminals) add('daiyaojiu', 2);
        if (isJinGouDiao) add('jingoudiao', 1);
        if (totalRoots > 0) add('gen', totalRoots, { n: totalRoots });
      }

      // Situational bonuses
      if (ctx.isGangShang) add('gangshangkaihua', 1);
      if (ctx.isGangShangPao) add('gangshangpao', 1);
      if (ctx.isQiangGang) add('qianggang', 1);
      if (ctx.isHaidi) add('haidi', 1);
      if (ctx.isZimo && rules.zimoBonus === 'fan') add('zimofan', 1);

      const rawFan = items.reduce((s, it) => s + it.fan, 0);
      if (rawFan === 0 && items.length === 0) items.push({ key: 'pinghu', fan: 0 });
      const { cappedFan, mult, baseAdd, payPerLoser } = fanPayment(rawFan, ctx.isZimo, rules);

      if (!best || payPerLoser > best.payPerLoser || (payPerLoser === best.payPerLoser && rawFan > best.rawFan)) {
        best = {
          valid: true,
          rawFan,
          cappedFan,
          fan: cappedFan,
          mult,
          baseAdd,
          payPerLoser,
          items,
          decomp
        };
      }
    }
    return best;
  }

  // Max fan among all waiting tiles (for 查大叫)
  function computeMaxWaitScore(handUids, openMelds, voidSuit, rules) {
    const r = normalizeRules(rules);
    if (hasVoidTile(handUids, voidSuit) || hasVoidInMelds(openMelds, voidSuit)) {
      return { isFlowerPig: true, isTenpai: false, waits: [], maxFan: 0, pay: 0 };
    }
    const counts = countsFromUids(handUids);
    const waits = getWaitsForCounts(counts, openMelds.length, voidSuit);
    if (waits.length === 0) {
      return { isFlowerPig: false, isTenpai: false, waits: [], maxFan: 0, pay: 0 };
    }
    let bestFan = 0, bestPay = r.basePts;
    for (const wt of waits) {
      counts[wt]++;
      const sc = scoreHand({
        handCounts: counts,
        openMelds,
        voidSuit,
        isZimo: false,
        rules: r
      });
      counts[wt]--;
      if (sc.valid && sc.payPerLoser > bestPay) {
        bestPay = sc.payPerLoser;
        bestFan = sc.cappedFan;
      }
    }
    return { isFlowerPig: false, isTenpai: true, waits, maxFan: bestFan, pay: bestPay };
  }

  function activeSeats(state) {
    return state.players.filter(p => !p.hasWon).map(p => p.seat);
  }

  function nextActiveSeat(state, fromSeat) {
    for (let off = 1; off <= 4; off++) {
      const s = (fromSeat + off) % 4;
      if (!state.players[s].hasWon) return s;
    }
    return fromSeat;
  }

  // ---- Legal Claims Helper (Hu > Kong/Pong; NO Chi in Sichuan!) ----
  function getLegalClaimsForSeat(state, seat, discardUid, discarderSeat, isKakan) {
    const p = state.players[seat];
    const claims = [];
    if (p.hasWon || seat === discarderSeat) return claims;
    const dt = T.tileType(discardUid);
    const remainingWall = Math.max(0, state.wallEnd - state.wallStart);

    // 1. Ron (胡) — forbidden if holding ANY void tile (including the discard itself!)
    if (!hasVoidTile(p.hand, p.voidSuit) && T.suitOfType(dt) !== p.voidSuit) {
      const c = countsFromUids(p.hand);
      c[dt]++;
      if (canWinCounts(c, p.melds.length, p.voidSuit)) {
        // Compute fan to check Sichuan 過水 fan-gate
        const sc = scoreHand({
          handCounts: c,
          openMelds: p.melds,
          voidSuit: p.voidSuit,
          isZimo: false,
          isQiangGang: Boolean(isKakan),
          isGangShangPao: Boolean(state.lastDiscard?.afterKong),
          isHaidi: remainingWall === 0 && !isKakan,
          rules: state.rules
        });
        const blockedByPass = p.missedWinFan !== null && sc.cappedFan <= p.missedWinFan;
        if (!blockedByPass) {
          claims.push({ type: 'hu', tileType: dt, priority: 3, fan: sc.cappedFan });
        }
      }
    }

    // Robbing the kong (搶槓胡) only allows hu
    if (isKakan) return claims;

    // Cannot pong/kong void-suit tiles
    if (T.suitOfType(dt) === p.voidSuit) return claims;

    const matching = p.hand.filter(u => T.tileType(u) === dt);
    if (matching.length >= 3 && remainingWall > 0) {
      claims.push({ type: 'kong', tileType: dt, useUids: matching.slice(0, 3), priority: 2 });
    }
    if (matching.length >= 2) {
      claims.push({ type: 'pong', tileType: dt, useUids: matching.slice(0, 2), priority: 2 });
    }
    return claims;
  }

  function arbitrateClaims(declarations, discarderSeat, rules) {
    const r = rules || DEFAULT_RULES;
    const active = declarations.filter(d => d && d.action && d.action.type !== 'pass');
    if (active.length === 0) return { type: 'pass', winners: [] };

    const huClaims = active.filter(d => d.action.type === 'hu');
    if (huClaims.length > 0) {
      huClaims.sort((a, b) => ((a.seat - discarderSeat + 4) % 4) - ((b.seat - discarderSeat + 4) % 4));
      return {
        type: 'hu',
        winners: r.multiRon ? huClaims : [huClaims[0]]
      };
    }

    const kongPong = active.filter(d => d.action.type === 'kong' || d.action.type === 'pong');
    if (kongPong.length > 0) {
      return { type: kongPong[0].action.type, winners: [kongPong[0]] };
    }
    return { type: 'pass', winners: [] };
  }

  function getSelfActions(state, seat) {
    const p = state.players[seat];
    const actions = [];
    if (state.phase !== 'playing' || state.turnPhase !== 'discard' || state.currentTurn !== seat || p.hasWon) return actions;

    // Zimo (strictly requires zero void tiles!)
    if (!hasVoidTile(p.hand, p.voidSuit)) {
      const c = countsFromUids(p.hand);
      if (canWinCounts(c, p.melds.length, p.voidSuit)) {
        actions.push({ type: 'zimo' });
      }
    }

    const remainingWall = Math.max(0, state.wallEnd - state.wallStart);
    if (remainingWall > 0) {
      const byType = new Map();
      for (const u of p.hand) {
        const t = T.tileType(u);
        if (T.suitOfType(t) === p.voidSuit) continue;
        if (!byType.has(t)) byType.set(t, []);
        byType.get(t).push(u);
      }
      for (const [t, uids] of byType) {
        if (uids.length === 4) actions.push({ type: 'ankan', tileType: t, useUids: uids.slice(0, 4) });
      }
      for (const m of p.melds) {
        if (m.kind === 'pong' && T.suitOfType(m.tile) !== p.voidSuit) {
          const extra = p.hand.find(u => T.tileType(u) === m.tile);
          if (extra !== undefined) actions.push({ type: 'kakan', tileType: m.tile, useUid: extra });
        }
      }
    }
    return actions;
  }

  function makeInitialPlayer(seat) {
    return {
      seat,
      hand: [],
      melds: [],          // { kind: 'pong'|'kong'|'ankan', tile, uids, fromSeat }
      discards: [],       // { uid, claimed: false }
      voidSuit: -1,       // 0=萬, 1=筒, 2=條
      swapSelected: null, // [uid, uid, uid] during swap phase
      hasWon: false,
      winOrder: 0,
      winResult: null,    // { type: 'zimo'|'ron', fromSeat, winUid, rawFan, cappedFan, items, payPerLoser }
      gangNet: 0,         // Net wind/rain points earned/paid this hand
      missedWinFan: null
    };
  }

  // Relative to East, seat order is counter-clockwise. The wall runs clockwise.
  function wallOpening(dice, size, dealerSeat) {
    if (!Array.isArray(dice) || dice.length !== 2 ||
        !dice.every(n => Number.isInteger(n) && n >= 1 && n <= 6)) throw new RangeError('Invalid dice');
    const total = dice.reduce((a, b) => a + b, 0);
    const side = (total - 1) % 4;
    const skip = Math.min(...dice);
    const stacks = size === 108 ? [14, 13, 14, 13] : Array(4).fill(size / 8);
    let offset = 0;
    for (let w = 0; w !== side; w = (w + 3) % 4) offset += stacks[w];
    let first = side;
    let index = skip;
    while (index >= stacks[first]) {
      index -= stacks[first];
      first = (first + 3) % 4;
    }
    return {
      dice: dice.slice(), side: (dealerSeat + side) % 4, skip,
      firstSeat: (dealerSeat + first) % 4, firstStack: index + 1,
      offset: ((offset + skip) * 2) % size
    };
  }

  function cutWall(wall, opening) {
    if (!opening) return wall;
    return wall.slice(opening.offset).concat(wall.slice(0, opening.offset));
  }



  function createNewHand(opts) {
    const o = opts || {};
    const rules = normalizeRules(o.rules);
    const dealerSeat = o.dealerSeat != null ? o.dealerSeat : 0;
    const handNumber = o.handNumber || 1;
    const seed = o.seed != null ? o.seed : Math.floor(Math.random() * 0xffffffff);
    const rng = createRng(seed);
    const uncut = o.wall ? o.wall.slice() : shuffleArray(T.buildSichuanDeckUids(), rng);
    const opening = o.dice ? wallOpening(o.dice, uncut.length, dealerSeat) : null;
    const wall = cutWall(uncut, opening);
    const players = [0, 1, 2, 3].map(makeInitialPlayer);
    const swapOffset = rules.swapThree ? resolveSwapOffset(rules.swapDir, rng) : 0;

    const state = {
      rules,
      seed,
      opening,
      initialDealerSeat: o.initialDealerSeat ?? 0,
      dealerSeat,
      handNumber,
      scores: o.scores ? o.scores.slice() : [0, 0, 0, 0],
      handDeltas: [0, 0, 0, 0],
      wall,
      wallStart: 0,
      wallEnd: wall.length,
      players,
      phase: rules.swapThree ? 'swap' : 'dingque', // 'swap' | 'dingque' | 'playing' | 'ended'
      swapOffset,
      swapDirActual: swapOffset ? swapOffsetToDir(swapOffset) : 'none',
      currentTurn: dealerSeat,
      turnPhase: 'setup', // 'setup' | 'discard' | 'claim' | 'ended'
      lastDrawnUid: null,
      lastDiscard: null,  // { seat, uid, isKakan, afterKong }
      pendingClaims: {},
      claimDeclarations: {},
      justDrewFromKong: false,
      afterKongDiscardPending: false,
      turnCount: 0,
      winCount: 0,
      seq: 0,
      controllerEpoch: 0,
      seenReqIds: [],
      gangEvents: [],     // [{ kind, seat, tileType, payers:[{seat, amount}], refunded }]
      winEvents: [],      // [{ seat, type, fromSeat, rawFan, cappedFan, items, deltas }]
      drawAudit: null,    // { flowerPigs, tenpaiSeats, nonTenpaiSeats, refunds, flowerPigTransfers, daJiaoTransfers }
      log: [],
      result: null,
      cryptoProof: o.cryptoProof || null,
      puzzleId: null,
      undoStack: [],
      redoStack: []
    };

    // Wait for the actual throw before exposing or dealing any tiles.
    if (o.deferDeal) {
      state.phase = state.turnPhase = 'opening';
      state.throwId = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
      return state;
    }

    // Deal 13 tiles each, plus 14th to dealer (wall remaining = 55)
    // Older fixtures use the original one-at-a-time order. Live tables take two stacks at a time.
    for (let taken = 0; taken < 13;) {
      const packet = opening ? Math.min(4, 13 - taken) : 1;
      for (let off = 0; off < 4; off++) {
        const seat = (dealerSeat + off) % 4;
        for (let j = 0; j < packet; j++) players[seat].hand.push(state.wall[state.wallStart++]);
      }
      taken += packet;
    }
    const dealerExtra = state.wall[state.wallStart++];
    players[dealerSeat].hand.push(dealerExtra);
    state.lastDrawnUid = dealerExtra;
    for (let s = 0; s < 4; s++) players[s].hand = T.sortTiles(players[s].hand);
    state.log.push({ type: 'deal', dealerSeat, handNumber, swapDir: state.swapDirActual });
    return state;
  }

  function snapshotForUndo(state) {
    const copy = cloneState(state);
    copy.undoStack = [];
    copy.redoStack = [];
    return copy;
  }

  function pushUndo(state) {
    state.undoStack.push(snapshotForUndo(state));
    if (state.undoStack.length > 250) state.undoStack.shift();
    state.redoStack = [];
  }

  function restoreSnapshot(state, snap) {
    const undoStack = state.undoStack;
    const redoStack = state.redoStack;
    const kept = cloneState(snap);
    kept.undoStack = undoStack;
    kept.redoStack = redoStack;
    kept.seq = Math.max(Number(state.seq) || 0, Number(kept.seq) || 0);
    kept.controllerEpoch = Math.max(Number(state.controllerEpoch) || 0, Number(kept.controllerEpoch) || 0);
    kept.seenReqIds = Array.isArray(state.seenReqIds) ? state.seenReqIds.slice(-128) : [];
    return kept;
  }

  function shouldIgnoreAction(state, opts) {
    if (!opts) return false;
    if (opts.controllerEpoch !== undefined && opts.controllerEpoch !== (state.controllerEpoch || 0)) {
      return true;
    }
    if (opts.reqId !== undefined && opts.reqId !== null && opts.reqId !== '') {
      if (Array.isArray(state.seenReqIds) && state.seenReqIds.includes(opts.reqId)) return true;
    }
    if (opts.seq !== undefined) {
      if (!Number.isInteger(opts.seq) || opts.seq <= (state.seq || 0)) return true;
    }
    return false;
  }

  function recordActionMeta(state, opts) {
    const o = opts || {};
    state.seq = typeof o.seq === 'number' && Number.isInteger(o.seq) && o.seq > (state.seq || 0)
      ? o.seq
      : (state.seq || 0) + 1;
    if (o.reqId !== undefined && o.reqId !== null && o.reqId !== '') {
      if (!Array.isArray(state.seenReqIds)) state.seenReqIds = [];
      state.seenReqIds.push(o.reqId);
      if (state.seenReqIds.length > 128) state.seenReqIds.splice(0, state.seenReqIds.length - 128);
    }
  }

  function undoState(state) {
    if (!state.undoStack || state.undoStack.length === 0) return null;
    const curr = snapshotForUndo(state);
    const prev = state.undoStack.pop();
    state.redoStack.push(curr);
    return restoreSnapshot(state, prev);
  }

  function redoState(state) {
    if (!state.redoStack || state.redoStack.length === 0) return null;
    const curr = snapshotForUndo(state);
    const next = state.redoStack.pop();
    state.undoStack.push(curr);
    return restoreSnapshot(state, next);
  }

  // ---- Setup Phase Actions: Swap-Three & Dingque ----
  function submitSwapSelection(state, seat, uids, opts) {
    const o = opts || {};
    if (shouldIgnoreAction(state, o)) return state;
    if (state.phase !== 'swap') throw new Error('Not in swap-3 phase');
    const p = state.players[seat];
    if (!p) throw new Error('Invalid seat: ' + seat);
    if (p.swapSelected !== null) return state;
    if (!isValidSwapSelection(p.hand, uids)) {
      throw new Error('Swap-3 requires 3 distinct tiles of the same suit from your hand');
    }
    if (!o.skipUndo) pushUndo(state);
    p.swapSelected = uids.slice();
    recordActionMeta(state, o);

    if (state.players.every(pl => Array.isArray(pl.swapSelected) && pl.swapSelected.length === 3)) {
      executeSwapThree(state);
    }
    return state;
  }

  function executeSwapThree(state) {
    const off = state.swapOffset || 1;
    const sent = state.players.map(p => p.swapSelected.slice());
    // Remove outgoing tiles
    for (let s = 0; s < 4; s++) {
      const remSet = new Set(sent[s]);
      state.players[s].hand = state.players[s].hand.filter(u => !remSet.has(u));
      state.players[s].swapSelected = null;
    }
    // Deliver incoming tiles: seat s gives to (s + off) % 4
    for (let s = 0; s < 4; s++) {
      const to = (s + off) % 4;
      state.players[to].hand.push(...sent[s]);
      state.players[to].hand = T.sortTiles(state.players[to].hand);
    }
    // Ensure dealer's lastDrawnUid stays valid
    const dHand = state.players[state.dealerSeat].hand;
    if (!dHand.includes(state.lastDrawnUid)) state.lastDrawnUid = dHand[dHand.length - 1];
    state.phase = 'dingque';
    state.log.push({ type: 'swap_done', dir: state.swapDirActual, offset: off });
  }

  function submitDingque(state, seat, suit, opts) {
    const o = opts || {};
    if (shouldIgnoreAction(state, o)) return state;
    if (state.phase !== 'dingque') throw new Error('Not in dingque phase');
    if (suit !== 0 && suit !== 1 && suit !== 2) throw new Error('Invalid void suit (must be 0, 1, or 2)');
    if (!state.players[seat]) throw new Error('Invalid seat: ' + seat);
    if (state.players[seat].voidSuit >= 0) return state;
    if (!o.skipUndo) pushUndo(state);
    state.players[seat].voidSuit = suit;
    recordActionMeta(state, o);

    if (state.players.every(pl => pl.voidSuit >= 0)) {
      for (let s = 0; s < 4; s++) {
        state.players[s].hand = T.sortTiles(state.players[s].hand, state.players[s].voidSuit);
      }
      const dHand = state.players[state.dealerSeat].hand;
      if (!dHand.includes(state.lastDrawnUid)) state.lastDrawnUid = dHand[dHand.length - 1];
      state.phase = 'playing';
      state.turnPhase = 'discard';
      state.currentTurn = state.dealerSeat;
      state.log.push({ type: 'dingque_done', suits: state.players.map(p => p.voidSuit) });
    }
    return state;
  }

  // ---- Real-Time Gang Settlement (刮風下雨) ----
  function settleGang(state, kind, seat, tileType, directPayerSeat) {
    const base = state.rules.basePts;
    const payers = [];
    if (kind === 'mingkong') {
      const amt = 2 * base;
      payers.push({ seat: directPayerSeat, amount: amt });
      state.players[directPayerSeat].gangNet -= amt;
      state.players[directPayerSeat].seat;
      state.scores[directPayerSeat] -= amt;
      state.handDeltas[directPayerSeat] -= amt;
      state.players[seat].gangNet += amt;
      state.scores[seat] += amt;
      state.handDeltas[seat] += amt;
    } else {
      const amt = kind === 'ankan' ? 2 * base : base;
      let total = 0;
      for (let s = 0; s < 4; s++) {
        if (s === seat || state.players[s].hasWon) continue;
        payers.push({ seat: s, amount: amt });
        state.players[s].gangNet -= amt;
        state.scores[s] -= amt;
        state.handDeltas[s] -= amt;
        total += amt;
      }
      state.players[seat].gangNet += total;
      state.scores[seat] += total;
      state.handDeltas[seat] += total;
    }
    state.gangEvents.push({ kind, seat, tileType, payers, refunded: false });
    state.log.push({ type: kind, seat, tileType, payers: payers.slice() });
  }

  // ---- Round Termination: Exhaustive Draw (退稅 / 查花豬 / 查大叫) ----
  function finishRound(state, reason, lastWinnerSeat) {
    const drawAudit = {
      flowerPigs: [],
      tenpaiSeats: [],
      nonTenpaiSeats: [],
      refunds: [],
      flowerPigTransfers: [],
      daJiaoTransfers: []
    };

    if (reason === 'draw') {
      const active = activeSeats(state);
      const infos = {};
      for (const s of active) {
        const p = state.players[s];
        const info = computeMaxWaitScore(p.hand, p.melds, p.voidSuit, state.rules);
        infos[s] = info;
        if (info.isFlowerPig) drawAudit.flowerPigs.push(s);
        else if (info.isTenpai) drawAudit.tenpaiSeats.push(s);
        else drawAudit.nonTenpaiSeats.push(s);
      }

      // 1. 退稅 (Tax Refund): un-won players who are Flower Pig or NOT Tenpai refund their gang earnings
      if (state.rules.gangTaxRefund) {
        for (const ev of state.gangEvents) {
          if (ev.refunded) continue;
          const receiver = state.players[ev.seat];
          if (receiver.hasWon) continue;
          const info = infos[ev.seat];
          if (!info || !info.isTenpai || info.isFlowerPig) {
            ev.refunded = true;
            let totalRef = 0;
            for (const py of ev.payers) {
              state.scores[py.seat] += py.amount;
              state.handDeltas[py.seat] += py.amount;
              state.players[py.seat].gangNet += py.amount;
              state.scores[ev.seat] -= py.amount;
              state.handDeltas[ev.seat] -= py.amount;
              state.players[ev.seat].gangNet -= py.amount;
              totalRef += py.amount;
            }
            drawAudit.refunds.push({ seat: ev.seat, kind: ev.kind, total: totalRef, payers: ev.payers });
          }
        }
      }

      // 2. 查花豬: each Flower Pig pays max-cap fan to EVERY non-Flower-Pig active player
      const capFan = state.rules.fanCap > 0 ? state.rules.fanCap : 4; // bounded 16x for uncapped
      const flowerPigPay = state.rules.basePts * Math.pow(2, capFan);
      const nonPigs = active.filter(s => !infos[s].isFlowerPig);
      for (const pig of drawAudit.flowerPigs) {
        for (const to of nonPigs) {
          state.scores[pig] -= flowerPigPay;
          state.handDeltas[pig] -= flowerPigPay;
          state.scores[to] += flowerPigPay;
          state.handDeltas[to] += flowerPigPay;
          drawAudit.flowerPigTransfers.push({ from: pig, to, amount: flowerPigPay, fan: capFan });
        }
      }

      // 3. 查大叫: each non-pig, non-tenpai player pays each tenpai player their max wait payout
      for (const nt of drawAudit.nonTenpaiSeats) {
        for (const tp of drawAudit.tenpaiSeats) {
          const amt = infos[tp].pay;
          state.scores[nt] -= amt;
          state.handDeltas[nt] -= amt;
          state.scores[tp] += amt;
          state.handDeltas[tp] += amt;
          drawAudit.daJiaoTransfers.push({ from: nt, to: tp, amount: amt, fan: infos[tp].maxFan });
        }
      }
      state.drawAudit = drawAudit;
      state.log.push({
        type: 'draw_game',
        flowerPigs: drawAudit.flowerPigs,
        tenpai: drawAudit.tenpaiSeats,
        refunds: drawAudit.refunds,
        flowerPigTransfers: drawAudit.flowerPigTransfers,
        daJiaoTransfers: drawAudit.daJiaoTransfers
      });
    }

    const firstWinner = state.winEvents.length > 0 ? state.winEvents[0].seat : lastWinnerSeat;
    const nextDealer = (firstWinner != null && firstWinner >= 0) ? firstWinner : ((state.dealerSeat + 1) % 4);
    state.phase = 'ended';
    state.turnPhase = 'ended';
    state.result = {
      type: reason, // 'bloody_complete' | 'draw'
      deltas: state.handDeltas.slice(),
      winEvents: state.winEvents.slice(),
      gangEvents: state.gangEvents.slice(),
      drawAudit: state.drawAudit,
      nextDealerSeat: nextDealer,
      nextHandNumber: state.handNumber + 1
    };
    return state;
  }

  function drawNextTileForSeat(state, seat) {
    const remaining = Math.max(0, state.wallEnd - state.wallStart);
    if (remaining <= 0) return finishRound(state, 'draw');
    if (activeSeats(state).length <= 1) return finishRound(state, 'bloody_complete');

    const p = state.players[seat];
    if (p.hasWon) return drawNextTileForSeat(state, nextActiveSeat(state, seat));
    p.missedWinFan = null; // reset 過水 on own turn
    state.currentTurn = seat;
    state.turnPhase = 'discard';
    state.justDrewFromKong = false;
    state.afterKongDiscardPending = false;
    state.lastDiscard = null;
    state.pendingClaims = {};
    state.claimDeclarations = {};

    const drawn = state.wall[state.wallStart++];
    p.hand.push(drawn);
    p.hand = T.sortTiles(p.hand, p.voidSuit);
    state.lastDrawnUid = drawn;
    state.log.push({ type: 'draw', seat, uid: drawn });
    return state;
  }

  function drawKongReplacement(state, seat) {
    const remaining = Math.max(0, state.wallEnd - state.wallStart);
    if (remaining <= 0) return finishRound(state, 'draw');
    const p = state.players[seat];
    const rep = state.wall[--state.wallEnd];
    p.hand.push(rep);
    p.hand = T.sortTiles(p.hand, p.voidSuit);
    state.lastDrawnUid = rep;
    state.justDrewFromKong = true;
    state.afterKongDiscardPending = true;
    state.currentTurn = seat;
    state.turnPhase = 'discard';
    state.lastDiscard = null;
    state.pendingClaims = {};
    state.claimDeclarations = {};
    return state;
  }

  // ---- Immediate Hu Settlement (Bloody Battle: winners lock & exit!) ----
  function settleWins(state, winEntries, discarderSeat, isZimo) {
    const remainingWall = Math.max(0, state.wallEnd - state.wallStart);
    const activeLosers = isZimo ? activeSeats(state).filter(s => s !== winEntries[0].seat) : [discarderSeat];
    let lastWinSeat = discarderSeat != null ? discarderSeat : winEntries[0].seat;

    for (const we of winEntries) {
      const p = state.players[we.seat];
      const handTypes = p.hand.map(u => T.tileType(u));
      if (!isZimo) handTypes.push(T.tileType(we.winUid));
      const sc = scoreHand({
        handTypes,
        openMelds: p.melds,
        voidSuit: p.voidSuit,
        isZimo,
        isGangShang: isZimo && state.justDrewFromKong,
        isGangShangPao: !isZimo && Boolean(we.afterKong),
        isQiangGang: Boolean(we.isQiangGang),
        isHaidi: (isZimo && remainingWall === 0) || (!isZimo && remainingWall === 0 && !we.isQiangGang),
        rules: state.rules
      });
      if (!sc.valid) throw new Error('Illegal win attempted by seat ' + we.seat);

      const deltas = [0, 0, 0, 0];
      for (const ls of activeLosers) {
        deltas[ls] -= sc.payPerLoser;
        deltas[we.seat] += sc.payPerLoser;
        state.scores[ls] -= sc.payPerLoser;
        state.scores[we.seat] += sc.payPerLoser;
        state.handDeltas[ls] -= sc.payPerLoser;
        state.handDeltas[we.seat] += sc.payPerLoser;
      }

      p.hand = T.sortTiles(p.hand, p.voidSuit);
      p.hasWon = true;
      p.winOrder = ++state.winCount;
      p.winResult = {
        type: isZimo ? 'zimo' : 'ron',
        fromSeat: isZimo ? null : discarderSeat,
        winUid: we.winUid,
        rawFan: sc.rawFan,
        cappedFan: sc.cappedFan,
        payPerLoser: sc.payPerLoser,
        items: sc.items,
        deltas
      };
      state.winEvents.push({
        seat: we.seat,
        order: p.winOrder,
        type: isZimo ? 'zimo' : 'ron',
        fromSeat: isZimo ? null : discarderSeat,
        winUid: we.winUid,
        rawFan: sc.rawFan,
        cappedFan: sc.cappedFan,
        payPerLoser: sc.payPerLoser,
        items: sc.items,
        deltas
      });
      state.log.push({ type: isZimo ? 'zimo' : 'ron', seat: we.seat, from: discarderSeat, uid: we.winUid, fan: sc.cappedFan, pay: deltas[we.seat] });
      lastWinSeat = we.seat;
    }

    state.lastDiscard = null;
    state.pendingClaims = {};
    state.claimDeclarations = {};
    state.justDrewFromKong = false;
    state.afterKongDiscardPending = false;

    // Bloody Battle continues while at least 2 players haven't won!
    if (activeSeats(state).length <= 1) {
      return finishRound(state, 'bloody_complete', lastWinSeat);
    }
    const nextSeat = nextActiveSeat(state, lastWinSeat);
    return drawNextTileForSeat(state, nextSeat);
  }

  function applyDiscard(state, seat, uid, opts) {
    const o = opts || {};
    if (shouldIgnoreAction(state, o)) return state;
    if (state.phase !== 'playing' || state.turnPhase !== 'discard' || state.currentTurn !== seat) {
      throw new Error('Not seat ' + seat + ' discard turn');
    }
    const p = state.players[seat];
    if (p.hasWon) throw new Error('Seat already won');
    const idx = p.hand.indexOf(uid);
    if (idx < 0) throw new Error('Tile not in hand');
    if (!o.skipUndo) pushUndo(state);
    recordActionMeta(state, o);

    p.hand.splice(idx, 1);
    p.hand = T.sortTiles(p.hand, p.voidSuit);
    p.missedWinFan = null;
    const afterKong = Boolean(state.afterKongDiscardPending);
    state.afterKongDiscardPending = false;
    state.justDrewFromKong = false;
    state.lastDrawnUid = null;
    p.discards.push({ uid, claimed: false });
    state.turnCount++;
    state.lastDiscard = { seat, uid, isKakan: false, afterKong };
    state.log.push({ type: 'discard', seat, uid, afterKong });

    const pending = {};
    for (let off = 1; off < 4; off++) {
      const s = (seat + off) % 4;
      const cl = getLegalClaimsForSeat(state, s, uid, seat, false);
      if (cl.length > 0) pending[s] = cl;
    }
    if (Object.keys(pending).length > 0) {
      state.turnPhase = 'claim';
      state.pendingClaims = pending;
      state.claimDeclarations = {};
    } else {
      drawNextTileForSeat(state, nextActiveSeat(state, seat));
    }
    return state;
  }

  function applySelfAction(state, seat, action, opts) {
    const o = opts || {};
    if (shouldIgnoreAction(state, o)) return state;
    if (state.phase !== 'playing' || state.turnPhase !== 'discard' || state.currentTurn !== seat) {
      throw new Error('Invalid self action timing');
    }
    const p = state.players[seat];
    if (p.hasWon) throw new Error('Seat already won');

    if (action.type === 'zimo') {
      if (hasVoidTile(p.hand, p.voidSuit)) throw new Error('Cannot win with void-suit tiles remaining');
      const c = countsFromUids(p.hand);
      if (!canWinCounts(c, p.melds.length, p.voidSuit)) throw new Error('Illegal zimo');
      if (!o.skipUndo) pushUndo(state);
      recordActionMeta(state, o);
      const winUid = state.lastDrawnUid != null && p.hand.includes(state.lastDrawnUid)
        ? state.lastDrawnUid
        : p.hand[p.hand.length - 1];
      return settleWins(state, [{ seat, winUid }], null, true);
    }

    if (action.type === 'ankan') {
      if (T.suitOfType(action.tileType) === p.voidSuit) throw new Error('Cannot kong void suit');
      const uids = p.hand.filter(u => T.tileType(u) === action.tileType);
      if (uids.length !== 4) throw new Error('Illegal ankan');
      if (Math.max(0, state.wallEnd - state.wallStart) <= 0) throw new Error('No wall tiles left for kong');
      if (!o.skipUndo) pushUndo(state);
      recordActionMeta(state, o);
      p.hand = p.hand.filter(u => T.tileType(u) !== action.tileType);
      p.melds.push({ kind: 'ankan', tile: action.tileType, uids: uids.slice(0, 4), fromSeat: seat });
      settleGang(state, 'ankan', seat, action.tileType, null);
      return drawKongReplacement(state, seat);
    }

    if (action.type === 'kakan') {
      if (T.suitOfType(action.tileType) === p.voidSuit) throw new Error('Cannot kong void suit');
      const meld = p.melds.find(m => m.kind === 'pong' && m.tile === action.tileType);
      const extraUid = p.hand.find(u => T.tileType(u) === action.tileType);
      if (!meld || extraUid === undefined) throw new Error('Illegal kakan');
      if (Math.max(0, state.wallEnd - state.wallStart) <= 0) throw new Error('No wall tiles left for kong');
      if (!o.skipUndo) pushUndo(state);
      recordActionMeta(state, o);
      p.hand = p.hand.filter(u => u !== extraUid);
      state.log.push({ type: 'kakan_try', seat, tileType: action.tileType, uid: extraUid });

      // Check Robbing the Kong (搶槓胡) BEFORE settling wind payment!
      const pending = {};
      for (let off = 1; off < 4; off++) {
        const s = (seat + off) % 4;
        const cl = getLegalClaimsForSeat(state, s, extraUid, seat, true);
        if (cl.length > 0) pending[s] = cl;
      }
      if (Object.keys(pending).length > 0) {
        state.turnPhase = 'claim';
        state.lastDiscard = { seat, uid: extraUid, isKakan: true, afterKong: false };
        state.pendingClaims = pending;
        state.claimDeclarations = {};
        return state;
      }
      meld.kind = 'kong';
      meld.uids.push(extraUid);
      meld.addedUid = extraUid;
      settleGang(state, 'kakan', seat, action.tileType, null);
      return drawKongReplacement(state, seat);
    }

    throw new Error('Unknown self action: ' + action.type);
  }

  function submitClaimDeclaration(state, seat, action, opts) {
    const o = opts || {};
    if (shouldIgnoreAction(state, o)) return state;
    if (state.phase !== 'playing' || state.turnPhase !== 'claim') throw new Error('Not in claim phase');
    if (!state.pendingClaims[seat]) throw new Error('Seat ' + seat + ' has no pending claim');
    if (state.claimDeclarations[seat]) return state;
    const rawAct = action || { type: 'pass' };
    if (rawAct.type !== 'pass' && !state.pendingClaims[seat].some(c => c.type === rawAct.type)) {
      throw new Error('Illegal claim action ' + rawAct.type + ' for seat ' + seat);
    }
    if (!o.skipUndo) pushUndo(state);
    recordActionMeta(state, o);

    const huOpt = state.pendingClaims[seat].find(c => c.type === 'hu');
    const act = rawAct;
    state.claimDeclarations[seat] = act;
    if (huOpt && act.type !== 'hu') {
      const prev = state.players[seat].missedWinFan;
      state.players[seat].missedWinFan = prev === null ? huOpt.fan : Math.max(prev, huOpt.fan);
    }

    const waitingSeats = Object.keys(state.pendingClaims).map(Number);
    if (!waitingSeats.every(s => Boolean(state.claimDeclarations[s]))) return state;

    const decls = waitingSeats.map(s => ({ seat: s, action: state.claimDeclarations[s] }));
    const { seat: discarderSeat, uid: discardUid, isKakan, afterKong } = state.lastDiscard;
    const verdict = arbitrateClaims(decls, discarderSeat, state.rules);

    if (verdict.type === 'hu') {
      const dList = state.players[discarderSeat].discards;
      if (!isKakan) {
        if (dList.length) dList[dList.length - 1].ronTile = true;
      } else {
        dList.push({ uid: discardUid, claimed: false, ronTile: true });
      }
      return settleWins(
        state,
        verdict.winners.map(w => ({ seat: w.seat, winUid: discardUid, isQiangGang: isKakan, afterKong })),
        discarderSeat,
        false
      );
    }

    if (isKakan) {
      // Robbing the kong passed -> finish kakan & wind payout & tail draw!
      const p = state.players[discarderSeat];
      const meld = p.melds.find(m => m.kind === 'pong' && m.tile === T.tileType(discardUid));
      if (meld) {
        meld.kind = 'kong';
        meld.uids.push(discardUid);
        meld.addedUid = discardUid;
      }
      settleGang(state, 'kakan', discarderSeat, T.tileType(discardUid), null);
      return drawKongReplacement(state, discarderSeat);
    }

    if (verdict.type === 'pass') {
      return drawNextTileForSeat(state, nextActiveSeat(state, discarderSeat));
    }

    const winner = verdict.winners[0];
    const wp = state.players[winner.seat];
    const wAct = winner.action;
    const dList = state.players[discarderSeat].discards;
    if (dList.length) dList[dList.length - 1].claimed = true;
    wp.missedWinFan = null;

    if (wAct.type === 'kong') {
      const used = wp.hand.filter(u => T.tileType(u) === T.tileType(discardUid)).slice(0, 3);
      wp.hand = wp.hand.filter(u => !used.includes(u));
      wp.melds.push({ kind: 'kong', tile: T.tileType(discardUid), uids: [...used, discardUid], fromSeat: discarderSeat, calledUid: discardUid });
      settleGang(state, 'mingkong', winner.seat, T.tileType(discardUid), discarderSeat);
      return drawKongReplacement(state, winner.seat);
    }

    if (wAct.type === 'pong') {
      const used = wp.hand.filter(u => T.tileType(u) === T.tileType(discardUid)).slice(0, 2);
      wp.hand = wp.hand.filter(u => !used.includes(u));
      wp.melds.push({ kind: 'pong', tile: T.tileType(discardUid), uids: [...used, discardUid], fromSeat: discarderSeat, calledUid: discardUid });
      state.log.push({ type: 'pong', seat: winner.seat, from: discarderSeat, tileType: T.tileType(discardUid) });
    }

    state.currentTurn = winner.seat;
    state.turnPhase = 'discard';
    state.lastDiscard = null;
    state.lastDrawnUid = null;
    state.pendingClaims = {};
    state.claimDeclarations = {};
    state.justDrewFromKong = false;
    state.afterKongDiscardPending = false;
    return state;
  }

  // Strict Information Isolation filter shared by P2P host and stress tests.
  function sanitizeStateForPlayer(state, targetSeat) {
    const copy = cloneState(state);
    copy.seed = 0;
    copy.wall = [];
    copy.undoStack = [];
    copy.redoStack = [];
    copy.seenReqIds = [];
    if (copy.phase !== 'ended') {
      const setupHidden = copy.phase === 'swap' || copy.phase === 'dingque';
      copy.lastDrawnUid = copy.currentTurn === targetSeat ? copy.lastDrawnUid : null;
      copy.players.forEach((p, idx) => {
        if (idx !== targetSeat) {
          p.hand = p.hand.map(() => -1);
          p.swapSelected = null;
          p.missedWinFan = null;
          if (setupHidden) p.voidSuit = -1;
          p.melds = p.melds.map(m => (m.kind === 'ankan' ? Object.assign({}, m, { uids: [] }) : m));
        }
      });
      copy.pendingClaims = (targetSeat >= 0 && copy.pendingClaims && copy.pendingClaims[targetSeat])
        ? { [targetSeat]: copy.pendingClaims[targetSeat] }
        : {};
      copy.claimDeclarations = (targetSeat >= 0 && copy.claimDeclarations && copy.claimDeclarations[targetSeat])
        ? { [targetSeat]: copy.claimDeclarations[targetSeat] }
        : {};
      if (Array.isArray(copy.log)) {
        copy.log = copy.log.map(ev => (ev && ev.type === 'draw' && ev.seat !== targetSeat)
          ? { type: 'draw', seat: ev.seat }
          : ev);
      }
    }
    return copy;
  }

  // ---- Plaintext Record Serialization / Restore (#ioDialog) ----
  function exportRecordText(state) {
    const payload = {
      rules: state.rules,
      seed: state.seed,
      opening: state.opening || null,
      initialDealerSeat: state.initialDealerSeat ?? 0,
      dealerSeat: state.dealerSeat,
      handNumber: state.handNumber,
      scores: state.scores,
      handDeltas: state.handDeltas,
      wall: state.wall,
      wallStart: state.wallStart,
      wallEnd: state.wallEnd,
      players: state.players,
      phase: state.phase,
      swapOffset: state.swapOffset,
      swapDirActual: state.swapDirActual,
      currentTurn: state.currentTurn,
      turnPhase: state.turnPhase,
      lastDrawnUid: state.lastDrawnUid,
      lastDiscard: state.lastDiscard,
      pendingClaims: state.pendingClaims,
      claimDeclarations: state.claimDeclarations,
      justDrewFromKong: state.justDrewFromKong,
      afterKongDiscardPending: state.afterKongDiscardPending,
      turnCount: state.turnCount,
      winCount: state.winCount,
      seq: state.seq || 0,
      controllerEpoch: state.controllerEpoch || 0,
      seenReqIds: Array.isArray(state.seenReqIds) ? state.seenReqIds.slice(-128) : [],
      gangEvents: state.gangEvents,
      winEvents: state.winEvents,
      drawAudit: state.drawAudit,
      log: state.log,
      result: state.result
    };
    const header = [
      'SICHUAN-MAHJONG-RECORD v1',
      `# Hand ${state.handNumber} | Cap ${state.rules.fanCap || 'None'} | Swap3 ${state.rules.swapThree ? state.swapDirActual : 'Off'} | Winners ${state.winCount}`,
      `# Events: ${state.log.length} | Phase: ${state.phase}`,
      JSON.stringify(payload)
    ];
    return header.join('\n');
  }

  function importRecordText(text) {
    const lines = String(text || '').trim().split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (!lines.length || !lines[0].startsWith('SICHUAN-MAHJONG-RECORD v1')) {
      throw new Error('Invalid record header (expected SICHUAN-MAHJONG-RECORD v1)');
    }
    const jsonLine = lines.find(l => l.startsWith('{'));
    if (!jsonLine) throw new Error('Missing record payload');
    let data;
    try { data = JSON.parse(jsonLine); } catch { throw new Error('Malformed record JSON'); }
    if (!Array.isArray(data.players) || data.players.length !== 4 || !Array.isArray(data.wall)) {
      throw new Error('Corrupted record structure');
    }
    data.rules = normalizeRules(data.rules);
    data.seq = Number.isInteger(data.seq) ? data.seq : 0;
    data.controllerEpoch = Number.isInteger(data.controllerEpoch) ? data.controllerEpoch : 0;
    data.seenReqIds = Array.isArray(data.seenReqIds) ? data.seenReqIds.slice(-128) : [];
    data._scoreCommitted = data.phase === 'ended';
    data.undoStack = [];
    data.redoStack = [];
    data.cryptoProof = null;
    data.puzzleId = null;
    return data;
  }

  // ---- Curated Sichuan Bloody Battle Puzzles (何切 / 定缺 / 清一色 / 七對 / 防守) ----
  function pickUidsFromCodes(codes, usedSet) {
    const used = usedSet || new Set();
    const out = [];
    for (const code of codes) {
      const t = T.parseTileCode(code);
      if (t < 0 || t >= 27) throw new Error('Bad Sichuan puzzle tile code: ' + code);
      const start = t * 4;
      let picked = -1;
      for (let u = start; u < start + 4; u++) {
        if (!used.has(u)) { picked = u; break; }
      }
      if (picked < 0) throw new Error('Puzzle tile exhausted: ' + code);
      used.add(picked);
      out.push(picked);
    }
    return out;
  }

  const PUZZLES = [
    {
      id: 'sc1-clear-void',
      category: 'dingque',
      titleKey: 'pz1Title',
      descKey: 'pz1Desc',
      voidSuit: 2, // 缺條
      hand: ['1m', '2m', '3m', '4m', '5m', '6m', '2p', '3p', '4p', '6p', '7p', '8p', '9p', '3s'],
      bestDiscards: ['3s'],
      discardsBySeat: { 1: ['1s'], 2: ['9s'], 3: ['5m'] },
      voidBySeat: [2, 0, 1, 2]
    },
    {
      id: 'sc2-heqie-sanmen',
      category: 'heqie',
      titleKey: 'pz2Title',
      descKey: 'pz2Desc',
      voidSuit: 2,
      hand: ['2m', '3m', '4m', '5m', '6m', '7m', '8m', '2p', '3p', '4p', '6p', '6p', '6p', '9p'],
      bestDiscards: ['9p'],
      discardsBySeat: { 1: ['1s', '2s'], 2: ['9s'], 3: ['4s'] },
      voidBySeat: [2, 0, 1, 2]
    },
    {
      id: 'sc3-qingyise-tenpai',
      category: 'tenpai',
      titleKey: 'pz3Title',
      descKey: 'pz3Desc',
      voidSuit: 0,
      hand: ['1p', '1p', '1p', '2p', '3p', '4p', '5p', '6p', '7p', '8p', '8p', '8p', '9p', '3s'],
      bestDiscards: ['3s'],
      discardsBySeat: { 1: ['1m'], 2: ['9m'], 3: ['5s'] },
      voidBySeat: [0, 2, 1, 0]
    },
    {
      id: 'sc4-qidu-dragon',
      category: 'tenpai',
      titleKey: 'pz4Title',
      descKey: 'pz4Desc',
      voidSuit: 2,
      hand: ['1m', '1m', '2m', '2m', '5m', '5m', '5m', '5m', '3p', '3p', '7p', '7p', '8p', '9p'],
      bestDiscards: ['9p', '8p'],
      discardsBySeat: { 1: ['4s'], 2: ['6s'], 3: ['2s'] },
      voidBySeat: [2, 0, 1, 2]
    },
    {
      id: 'sc5-jiangdui-258',
      category: 'heqie',
      titleKey: 'pz5Title',
      descKey: 'pz5Desc',
      voidSuit: 0,
      hand: ['2p', '2p', '2p', '5p', '5p', '5p', '8p', '8p', '2s', '2s', '2s', '5s', '5s', '9s'],
      bestDiscards: ['9s'],
      discardsBySeat: { 1: ['3m'], 2: ['7m'], 3: ['1s'] },
      voidBySeat: [0, 1, 2, 0]
    },
    {
      id: 'sc6-defense-void',
      category: 'defense',
      titleKey: 'pz6Title',
      descKey: 'pz6Desc',
      voidSuit: 0,
      hand: ['2p', '3p', '4p', '5p', '6p', '7p', '3s', '4s', '5s', '6s', '7s', '8s', '9s', '1m'],
      bestDiscards: ['1m'],
      discardsBySeat: { 1: ['2m', '5m', '1p'], 2: ['4p', '6p', '9s'], 3: ['3s', '7s'] },
      voidBySeat: [0, 0, 1, 0]
    },
    {
      id: 'sc7-yaojiu-push',
      category: 'heqie',
      titleKey: 'pz7Title',
      descKey: 'pz7Desc',
      voidSuit: 1,
      hand: ['1m', '2m', '3m', '7m', '8m', '9m', '1s', '2s', '3s', '7s', '8s', '9s', '9s', '5s'],
      bestDiscards: ['5s'],
      discardsBySeat: { 1: ['2p'], 2: ['6p'], 3: ['8p'] },
      voidBySeat: [1, 0, 2, 1]
    },
    {
      id: 'sc8-avoid-pig',
      category: 'dingque',
      titleKey: 'pz8Title',
      descKey: 'pz8Desc',
      voidSuit: 1,
      hand: ['2m', '3m', '4m', '5m', '6m', '7m', '2s', '3s', '4s', '6s', '7s', '8s', '5s', '8p'],
      bestDiscards: ['8p'],
      discardsBySeat: { 1: ['1p', '3p', '4p', '6p'], 2: ['2p', '5p', '7p'], 3: ['9p'] },
      voidBySeat: [1, 2, 0, 1]
    }
  ];

  function createPuzzleState(puzzleId, baseRules) {
    const pz = PUZZLES.find(p => p.id === puzzleId);
    if (!pz) throw new Error('Unknown puzzle: ' + puzzleId);
    const rules = normalizeRules(Object.assign({}, baseRules, { swapThree: false }));
    const used = new Set();
    const players = [0, 1, 2, 3].map(makeInitialPlayer);
    players[0].hand = T.sortTiles(pickUidsFromCodes(pz.hand, used), pz.voidSuit);
    for (let s = 0; s < 4; s++) players[s].voidSuit = pz.voidBySeat ? pz.voidBySeat[s] : ((pz.voidSuit + s) % 3);
    if (pz.discardsBySeat) {
      for (const [seatStr, codes] of Object.entries(pz.discardsBySeat)) {
        const s = Number(seatStr);
        const uids = pickUidsFromCodes(codes, used);
        players[s].discards = uids.map(u => ({ uid: u, claimed: false }));
      }
    }
    const remaining = [];
    for (let u = 0; u < 108; u++) if (!used.has(u)) remaining.push(u);
    const shuffled = shuffleArray(remaining, createRng(pz.id.length * 991 + 17));
    let ptr = 0;
    for (let s = 1; s < 4; s++) {
      for (let i = 0; i < 13; i++) players[s].hand.push(shuffled[ptr++]);
      players[s].hand = T.sortTiles(players[s].hand, players[s].voidSuit);
    }
    const wall = shuffled.slice(ptr);
    return {
      rules,
      seed: 17,
      dealerSeat: 0,
      handNumber: 1,
      scores: [0, 0, 0, 0],
      handDeltas: [0, 0, 0, 0],
      wall,
      wallStart: 0,
      wallEnd: wall.length,
      players,
      phase: 'playing',
      swapOffset: 0,
      swapDirActual: 'none',
      currentTurn: 0,
      turnPhase: 'discard',
      lastDrawnUid: players[0].hand[players[0].hand.length - 1],
      lastDiscard: null,
      pendingClaims: {},
      claimDeclarations: {},
      justDrewFromKong: false,
      afterKongDiscardPending: false,
      turnCount: 3,
      winCount: 0,
      seq: 0,
      controllerEpoch: 0,
      seenReqIds: [],
      gangEvents: [],
      winEvents: [],
      drawAudit: null,
      log: [{ type: 'puzzle', id: pz.id }],
      result: null,
      cryptoProof: null,
      puzzleId: pz.id,
      undoStack: [],
      redoStack: []
    };
  }

  const api = {
    DEFAULT_RULES,
    RULE_PRESETS,
    PUZZLES,
    wallOpening,
    validTablePoint,
    normalizeRules,
    detectPreset,
    encodeRules,
    decodeRules,
    createRng,
    shuffleArray,
    countsFromUids,
    countsFromTypes,
    cloneState,
    hasVoidTile,
    hasVoidInCounts,
    hasVoidInMelds,
    resolveSwapOffset,
    swapOffsetToDir,
    isValidSwapSelection,
    findStandardDecompositions,
    checkSevenPairs,
    canWinCounts,
    getWaitsForCounts,
    countRoots,
    fanPayment,
    scoreHand,
    computeMaxWaitScore,
    activeSeats,
    nextActiveSeat,
    getLegalClaimsForSeat,
    arbitrateClaims,
    getSelfActions,
    createNewHand,
    createPuzzleState,
    undoState,
    redoState,
    submitSwapSelection,
    submitDingque,
    applyDiscard,
    applySelfAction,
    submitClaimDeclaration,
    sanitizeStateForPlayer,
    exportRecordText,
    importRecordText
  };

  root.ScmjCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
