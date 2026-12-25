/*
 * Sichuan Bloody Battle Mahjong AI, Exact 13-Tile Dingque Shanten, Ukeire,
 * Void-Aware Defense Risk & "◎ Eval" Engine.
 * Strict information isolation: AI ONLY sees makePublicView(state, seat).
 * Zero peeking at wall order, opponents' concealed hands, or hidden swap selections!
 * Levels L1..L6 calibrated via Duplicate 4-seat rotation (tools/calibrate-levels.mjs).
 * Pure JS, zero external dependencies. MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const T = (typeof module !== 'undefined' && module.exports && typeof require === 'function')
    ? require('./mahjong-tiles.js')
    : root.MahjongTiles;
  const C = (typeof module !== 'undefined' && module.exports && typeof require === 'function')
    ? require('./scmj-core.js')
    : root.ScmjCore;

  // Strict Information Isolation Filter: NEVER exposes wall order, opponents' hands, or hidden swap choices!
  function makePublicView(state, seat) {
    const p = state.players[seat];
    const setupHidden = state.phase === 'swap' || state.phase === 'dingque';
    return {
      seat,
      rules: Object.assign({}, state.rules),
      phase: state.phase,
      dealerSeat: state.dealerSeat,
      handNumber: state.handNumber,
      wallRemaining: Math.max(0, state.wallEnd - state.wallStart),
      turnCount: state.turnCount,
      turnPhase: state.turnPhase,
      currentTurn: state.currentTurn,
      lastDrawnUid: state.currentTurn === seat ? state.lastDrawnUid : null,
      lastDiscard: state.lastDiscard ? Object.assign({}, state.lastDiscard) : null,
      justDrewFromKong: state.currentTurn === seat ? state.justDrewFromKong : false,
      myHand: p.hand.slice(),
      myVoidSuit: p.voidSuit,
      myHasWon: p.hasWon,
      myMissedWinFan: p.missedWinFan,
      players: state.players.map((pl, idx) => ({
        seat: idx,
        handCount: pl.hand.length,
        hasWon: pl.hasWon,
        voidSuit: (idx === seat || !setupHidden) ? pl.voidSuit : -1,
        melds: pl.melds.map(m => ({
          kind: m.kind,
          tile: m.tile,
          uids: m.kind === 'ankan' ? [] : m.uids.slice(),
          fromSeat: m.fromSeat
        })),
        discards: pl.discards.map(d => ({ uid: d.uid, claimed: d.claimed }))
      }))
    };
  }

  function getVisibleCounts(pubView) {
    const vis = new Int8Array(27);
    for (const u of pubView.myHand) {
      const t = T.tileType(u);
      if (t >= 0 && t < 27) vis[t]++;
    }
    for (const pl of pubView.players) {
      for (const d of pl.discards) {
        const t = T.tileType(d.uid);
        if (t >= 0 && t < 27) vis[t]++;
      }
      for (const m of pl.melds) {
        if (m.kind === 'ankan') {
          if (pl.seat === pubView.seat) vis[m.tile] += 4;
        } else {
          for (const u of m.uids) {
            const t = T.tileType(u);
            if (t >= 0 && t < 27) vis[t]++;
          }
        }
      }
    }
    return vis;
  }

  // ---- Smart Swap-Three & Dingque Selection ----
  function suitCohesionScore(counts27, suit) {
    const base = suit * 9;
    let total = 0, score = 0;
    for (let r = 0; r < 9; r++) {
      const c = counts27[base + r];
      total += c;
      if (c === 4) score += 10;
      else if (c === 3) score += 7.5;
      else if (c === 2) score += 3.8;
      else if (c === 1) score += 0.9;
      if (c > 0 && r >= 2 && r <= 6) score += 0.25 * c;
      if (r <= 7 && c > 0 && counts27[base + r + 1] > 0) score += 1.4;
      if (r <= 6 && c > 0 && counts27[base + r + 2] > 0) score += 0.85;
    }
    return { total, score };
  }

  function tileKeepValue(counts27, t) {
    const r = t % 9;
    const base = t - r;
    const c = counts27[t];
    let val = c === 4 ? 100 : c === 3 ? 65 : c === 2 ? 32 : 0;
    if (r >= 2 && r <= 6) val += 5;
    else if (r === 1 || r === 7) val += 2.5;
    if (r > 0 && counts27[base + r - 1] > 0) val += 14;
    if (r < 8 && counts27[base + r + 1] > 0) val += 14;
    if (r > 1 && counts27[base + r - 2] > 0) val += 7;
    if (r < 7 && counts27[base + r + 2] > 0) val += 7;
    return val;
  }

  function chooseSwapThree(handUids, level, rng) {
    const lv = Math.max(1, Math.min(6, Number(level) || 3));
    const r = rng || Math.random;
    const bySuit = [[], [], []];
    for (const u of handUids) bySuit[T.suitOfUid(u)].push(u);
    const eligible = [0, 1, 2].filter(s => bySuit[s].length >= 3);
    if (eligible.length === 0) return handUids.slice(0, 3);

    if (lv === 1 && r() < 0.55) {
      const s = eligible[Math.floor(r() * eligible.length)];
      return bySuit[s].slice(0, 3);
    }

    const counts = C.countsFromUids(handUids);
    eligible.sort((a, b) => {
      const sa = suitCohesionScore(counts, a);
      const sb = suitCohesionScore(counts, b);
      // Prefer shedding weakest suit that has at least 3 tiles
      if (sa.total !== sb.total && lv >= 3) return sa.total - sb.total;
      return sa.score - sb.score;
    });

    const targetSuit = eligible[0];
    const pool = bySuit[targetSuit].slice();
    // Iteratively drop the 3 lowest-keep-value tiles (updating counts after each pick)
    const chosen = [];
    const temp = Int8Array.from(counts);
    while (chosen.length < 3 && pool.length > 0) {
      let bestIdx = 0, bestVal = Infinity;
      for (let i = 0; i < pool.length; i++) {
        const v = tileKeepValue(temp, T.tileType(pool[i]));
        if (v < bestVal) { bestVal = v; bestIdx = i; }
      }
      const picked = pool.splice(bestIdx, 1)[0];
      chosen.push(picked);
      temp[T.tileType(picked)]--;
    }
    return chosen;
  }

  function chooseDingqueSuit(handUids, level, rng) {
    const lv = Math.max(1, Math.min(6, Number(level) || 3));
    const r = rng || Math.random;
    if (lv === 1 && r() < 0.45) {
      return Math.floor(r() * 3);
    }
    const counts = C.countsFromUids(handUids);
    const ranked = [0, 1, 2].map(suit => {
      const st = suitCohesionScore(counts, suit);
      return { suit, total: st.total, score: st.score };
    }).sort((a, b) => {
      if (lv <= 2) return a.total - b.total;
      if (Math.abs(a.total - b.total) >= 2) return a.total - b.total;
      return a.score - b.score;
    });
    return ranked[0].suit;
  }

  // ---- Fast Exact 13-Tile Pareto Shanten (4 melds + 1 pair + 7 pairs / 龍七對) ----
  const suitCache = new Map();

  function suitKey(arr) {
    let k = 0;
    for (let i = 0; i < 9; i++) k = k * 5 + arr[i];
    return k;
  }

  function solveSuitRaw(arr, idx, melds, taatsu, best) {
    while (idx < 9 && arr[idx] === 0) idx++;
    if (idx >= 9) {
      const prev = best[melds];
      if (prev === undefined || taatsu > prev) best[melds] = taatsu;
      return;
    }
    const c = arr[idx];
    if (c < 3) {
      const saved = arr[idx]; arr[idx] = 0;
      solveSuitRaw(arr, idx + 1, melds, taatsu, best);
      arr[idx] = saved;
    }
    if (c >= 3) {
      arr[idx] -= 3;
      solveSuitRaw(arr, idx, melds + 1, taatsu, best);
      arr[idx] += 3;
    }
    if (idx <= 6 && arr[idx] >= 1 && arr[idx + 1] >= 1 && arr[idx + 2] >= 1) {
      arr[idx]--; arr[idx + 1]--; arr[idx + 2]--;
      solveSuitRaw(arr, idx, melds + 1, taatsu, best);
      arr[idx]++; arr[idx + 1]++; arr[idx + 2]++;
    }
    if (c >= 2) {
      arr[idx] -= 2;
      solveSuitRaw(arr, idx, melds, taatsu + 1, best);
      arr[idx] += 2;
    }
    if (idx <= 7 && arr[idx] >= 1 && arr[idx + 1] >= 1) {
      arr[idx]--; arr[idx + 1]--;
      solveSuitRaw(arr, idx, melds, taatsu + 1, best);
      arr[idx]++; arr[idx + 1]++;
    }
    if (idx <= 6 && arr[idx] >= 1 && arr[idx + 2] >= 1) {
      arr[idx]--; arr[idx + 2]--;
      solveSuitRaw(arr, idx, melds, taatsu + 1, best);
      arr[idx]++; arr[idx + 2]++;
    }
  }

  function getSuitFrontiers(arr) {
    const k = suitKey(arr);
    const cached = suitCache.get(k);
    if (cached) return cached;
    const best = {};
    solveSuitRaw(arr.slice(), 0, 0, 0, best);
    const pairs = Object.keys(best).map(m => [Number(m), best[m]]);
    if (suitCache.size < 25000) suitCache.set(k, pairs);
    return pairs;
  }

  function stripVoidCounts(counts27, voidSuit) {
    const clean = Int8Array.from(counts27);
    let voidCount = 0;
    if (voidSuit === 0 || voidSuit === 1 || voidSuit === 2) {
      const base = voidSuit * 9;
      for (let i = base; i < base + 9; i++) {
        voidCount += clean[i];
        clean[i] = 0;
      }
    }
    return { clean, voidCount };
  }

  function computeStandardShantenNoPair(clean, targetMelds) {
    const s0 = getSuitFrontiers([clean[0], clean[1], clean[2], clean[3], clean[4], clean[5], clean[6], clean[7], clean[8]]);
    const s1 = getSuitFrontiers([clean[9], clean[10], clean[11], clean[12], clean[13], clean[14], clean[15], clean[16], clean[17]]);
    const s2 = getSuitFrontiers([clean[18], clean[19], clean[20], clean[21], clean[22], clean[23], clean[24], clean[25], clean[26]]);
    let bestSh = 2 * targetMelds;
    for (let i = 0; i < s0.length; i++) {
      const m0 = s0[i][0], t0 = s0[i][1];
      for (let j = 0; j < s1.length; j++) {
        const m1 = s1[j][0], t1 = s1[j][1];
        for (let k = 0; k < s2.length; k++) {
          const m = m0 + m1 + s2[k][0];
          const t = Math.min(targetMelds - m, t0 + t1 + s2[k][1]);
          const sh = 2 * (targetMelds - m) - t;
          if (sh < bestSh) bestSh = sh;
        }
      }
    }
    return bestSh;
  }

  function calculateStandardShanten(counts27, openMeldsCount, voidSuit) {
    const targetMelds = 4 - openMeldsCount;
    if (targetMelds < 0) return 10;
    const { clean, voidCount } = stripVoidCounts(counts27, voidSuit);
    let minSh = computeStandardShantenNoPair(clean, targetMelds);
    for (let i = 0; i < 27; i++) {
      if (clean[i] >= 2) {
        clean[i] -= 2;
        const sh = computeStandardShantenNoPair(clean, targetMelds) - 1;
        clean[i] += 2;
        if (sh < minSh) minSh = sh;
      }
    }
    return voidCount > 0 ? minSh + voidCount : minSh;
  }

  function calculateSevenPairsShanten(counts27, openMeldsCount, voidSuit) {
    if (openMeldsCount !== 0) return 99;
    const { clean, voidCount } = stripVoidCounts(counts27, voidSuit);
    let pairs = 0;
    for (let i = 0; i < 27; i++) pairs += Math.floor(clean[i] / 2);
    // Sichuan 4-of-a-kind counts as 2 pairs (龍七對)
    return 6 - Math.min(7, pairs) + voidCount;
  }

  function calculateShanten(counts27, openMeldsCount, voidSuit) {
    return Math.min(
      calculateStandardShanten(counts27, openMeldsCount, voidSuit),
      calculateSevenPairsShanten(counts27, openMeldsCount, voidSuit)
    );
  }

  function calculateUkeire(counts27, openMeldsCount, visibleCounts, voidSuit) {
    const curSh = calculateShanten(counts27, openMeldsCount, voidSuit);
    if (curSh <= -1) return { shanten: -1, kinds: [], count: 0 };
    const kinds = [];
    let count = 0;
    const c = Int8Array.from(counts27);
    for (let t = 0; t < 27; t++) {
      if (T.suitOfType(t) === voidSuit) continue;
      const rem = Math.max(0, 4 - visibleCounts[t]);
      if (rem <= 0 || c[t] >= 4) continue;
      c[t]++;
      const nextSh = calculateShanten(c, openMeldsCount, voidSuit);
      c[t]--;
      if (nextSh < curSh) {
        kinds.push({ tileType: t, remaining: rem });
        count += rem;
      }
    }
    return { shanten: curSh, kinds, count };
  }

  // ---- Void-Suit-Aware Defense Risk Estimator ----
  function estimateDanger(tileType, pubView) {
    const vis = getVisibleCounts(pubView);
    const suit = T.suitOfType(tileType);
    const r = tileType % 9;
    const baseSuit = tileType - r;
    const tags = [];
    let maxOppDanger = 0;
    let activeOpps = 0;

    for (const pl of pubView.players) {
      if (pl.seat === pubView.seat || pl.hasWon) continue;
      activeOpps++;
      // Sichuan huge insight: opponent CANNOT win on their void suit!
      if (pl.voidSuit === suit) {
        if (!tags.includes('oppVoid')) tags.push('oppVoid');
        continue;
      }
      const riverTypes = pl.discards.map(d => T.tileType(d.uid));
      if (riverTypes.includes(tileType)) {
        if (!tags.includes('genbutsu')) tags.push('genbutsu');
        continue;
      }

      const melds = pl.melds.length;
      const riverLen = pl.discards.length;
      let threat = 0.14;
      if (melds >= 3) threat = 0.85;
      else if (melds === 2) threat = 0.56;
      else if (riverLen >= 9) threat = 0.65;
      else if (riverLen >= 6) threat = 0.42;
      else if (riverLen >= 4) threat = 0.25;

      let base = (r === 0 || r === 8) ? 26 : (r === 1 || r === 7) ? 36 : (r === 2 || r === 6) ? 46 : 54;

      // Suji
      const sujiL = r >= 3 && riverTypes.includes(baseSuit + r - 3);
      const sujiR = r <= 5 && riverTypes.includes(baseSuit + r + 3);
      if ((r <= 2 && sujiR) || (r >= 6 && sujiL) || (sujiL && sujiR)) {
        base *= 0.44;
        if (!tags.includes('suji')) tags.push('suji');
      } else if (sujiL || sujiR) {
        base *= 0.72;
        if (!tags.includes('suji')) tags.push('suji');
      }

      // Kabe / No-Chance
      let blocks = 0;
      if (r >= 1 && vis[baseSuit + r - 1] >= 4) blocks++;
      if (r <= 7 && vis[baseSuit + r + 1] >= 4) blocks++;
      if (blocks >= 2) { base *= 0.28; if (!tags.includes('kabe')) tags.push('kabe'); }
      else if (blocks === 1) { base *= 0.68; if (!tags.includes('kabe')) tags.push('kabe'); }

      if (vis[tileType] >= 3) base *= 0.35;

      const d = Math.round(Math.min(100, base * (0.4 + threat * 1.1)));
      if (d > maxOppDanger) maxOppDanger = d;
    }

    if (activeOpps === 0) maxOppDanger = 0;
    const riskLevel = maxOppDanger <= 5 ? 'safe'
      : maxOppDanger <= 24 ? 'low'
      : maxOppDanger <= 50 ? 'mid' : 'high';
    return { score: maxOppDanger, level: riskLevel, tags };
  }

  // ---- Sichuan Fan Potential Heuristic (清一色 / 對對胡 / 七對 / 將對 / 根) ----
  function estimateFanPotential(counts27, pubView) {
    const me = pubView.players[pubView.seat];
    const voidSuit = me.voidSuit;
    let score = 0;
    const suitCnt = [0, 0, 0];
    let pairs = 0, triplets = 0, fours = 0, t258 = 0, termGroups = 0, totalNonVoid = 0;

    for (let i = 0; i < 27; i++) {
      const c = counts27[i];
      if (c <= 0) continue;
      const s = T.suitOfType(i);
      if (s === voidSuit) continue;
      const r = (i % 9) + 1;
      suitCnt[s] += c;
      totalNonVoid += c;
      if (c >= 4) { fours++; triplets++; }
      else if (c === 3) triplets++;
      else if (c === 2) pairs++;
      if (r === 2 || r === 5 || r === 8) t258 += c;
      if (r === 1 || r === 9) termGroups += c;
    }
    for (const m of me.melds) {
      const s = T.suitOfType(m.tile);
      suitCnt[s] += 3;
      totalNonVoid += 3;
      triplets++;
      const r = (m.tile % 9) + 1;
      if (r === 2 || r === 5 || r === 8) t258 += 3;
      if (r === 1 || r === 9) termGroups += 3;
    }

    const maxSuit = Math.max(suitCnt[0], suitCnt[1], suitCnt[2]);
    if (totalNonVoid > 0 && maxSuit >= totalNonVoid - 1) score += 3.2; // strong 清一色
    else if (maxSuit >= 9) score += 1.4;
    if (triplets >= 3) score += 1.5; // 對對胡
    if (me.melds.length === 0 && pairs >= 4) score += 1.6; // 七對
    if (fours >= 1) score += 1.8 * fours; // 根 / 龍七對
    if (t258 >= 10 && triplets >= 2) score += 1.5; // 將對
    if (termGroups >= 8) score += 0.8; // 帶么九 potential
    return score;
  }

  // ---- Evaluate All Discard Candidates ("◎ 評估" + AI Decision Core) ----
  function evaluateDiscards(pubView, level) {
    const lv = Math.max(1, Math.min(6, Number(level) || 6));
    const me = pubView.players[pubView.seat];
    const voidSuit = me.voidSuit;
    const vis = getVisibleCounts(pubView);
    const counts = C.countsFromUids(pubView.myHand || []);
    const openMelds = me.melds.length;
    const myShBefore = calculateShanten(counts, openMelds, voidSuit);

    let maxThreat = 0;
    for (const pl of pubView.players) {
      if (pl.seat === pubView.seat || pl.hasWon) continue;
      if (pl.melds.length >= 3) maxThreat = Math.max(maxThreat, 0.85);
      else if (pl.melds.length === 2) maxThreat = Math.max(maxThreat, 0.56);
      else if (pl.discards.length >= 9) maxThreat = Math.max(maxThreat, 0.65);
    }

    const hasAnyVoid = C.hasVoidInCounts(counts, voidSuit);
    const endgameDraw = pubView.wallRemaining <= 16;

    const candidates = [];
    const seen = new Set();
    for (const uid of pubView.myHand) {
      const t = T.tileType(uid);
      if (seen.has(t)) continue;
      seen.add(t);
      const sampleUid = (pubView.lastDrawnUid != null && T.tileType(pubView.lastDrawnUid) === t && pubView.myHand.includes(pubView.lastDrawnUid))
        ? pubView.lastDrawnUid
        : uid;
      const isVoidTile = T.suitOfType(t) === voidSuit;

      counts[t]--;
      const uk = calculateUkeire(counts, openMelds, vis, voidSuit);
      const fanPot = estimateFanPotential(counts, pubView);
      const danger = estimateDanger(t, pubView);
      counts[t]++;

      const shPenalty = uk.shanten * 1000;
      const ukeireGain = uk.count * (lv >= 3 ? 18 : 8);
      const fanGain = lv >= 4 ? fanPot * 9 : 0;

      // Void-suit tiles MUST be shed first (strictly mandatory for L3+ to avoid Flower Pig!)
      const voidPriority = (hasAnyVoid && isVoidTile && lv >= 2) ? 2400 : 0;

      // Late-game 查叫 priority: L6 pushes hard to reach tenpai before wall hits 0!
      const tenpaiPush = (lv >= 6 && endgameDraw && uk.shanten === 0) ? 280 : 0;

      // Dynamic danger penalty (never paralyze early development; fold safely when threatened & far away)
      const activeThreat = Math.max(0, maxThreat - 0.45);
      const dangerWeight = lv >= 6
        ? (uk.shanten === 0 ? 0.35 : uk.shanten === 1 ? 1.15 : 2.9) * (activeThreat * 1.9 + (maxThreat >= 0.85 ? 0.45 : 0))
        : lv >= 5
          ? (uk.shanten === 0 ? 0.25 : uk.shanten === 1 ? 0.8 : 2.1) * (activeThreat * 1.45)
          : lv >= 4
            ? 0.2 * activeThreat
            : 0;
      const dangerPenalty = isVoidTile ? danger.score * 0.05 : danger.score * dangerWeight;

      // Tie-breaker: drop isolated edge tiles first, keep flexible middle connectors
      const r = t % 9;
      const edgeBonus = (lv >= 5 && !isVoidTile) ? ((r === 0 || r === 8) ? 3.2 : (r === 1 || r === 7) ? 1.1 : 0) : 0;

      let ev = voidPriority - shPenalty + ukeireGain + fanGain + tenpaiPush + edgeBonus - dangerPenalty;
      let advice = 'balance';
      if (isVoidTile) advice = 'shedVoid';
      else if (maxThreat >= 0.72 && uk.shanten >= 2 && danger.level === 'safe') { advice = 'fold'; if (lv >= 5) ev += 500; }
      else if (uk.shanten === 0 && uk.count >= 2) advice = 'push';
      else if (maxThreat >= 0.72 && uk.shanten >= 2 && danger.level === 'high') advice = 'fold';
      else if (uk.shanten <= 1 && danger.level !== 'high') advice = 'push';

      candidates.push({
        tileType: t,
        sampleUid,
        isVoid: isVoidTile,
        shanten: uk.shanten,
        ukeireKinds: uk.kinds.length,
        ukeireCount: uk.count,
        waits: uk.kinds,
        fanPotential: Number(fanPot.toFixed(2)),
        riskScore: danger.score,
        riskLevel: danger.level,
        riskTags: danger.tags,
        advice,
        ev: Number(ev.toFixed(1))
      });
    }

    candidates.sort((a, b) => b.ev - a.ev);
    return {
      shanten: myShBefore,
      hasVoid: hasAnyVoid,
      maxThreat: Number(maxThreat.toFixed(2)),
      posture: hasAnyVoid ? 'shedVoid' : (maxThreat >= 0.72 && myShBefore >= 2) ? 'fold' : (myShBefore <= 0 ? 'push' : 'balance'),
      candidates
    };
  }

  function pickDiscard(pubView, level, rng) {
    const lv = Math.max(1, Math.min(6, Number(level) || 3));
    const r = rng || Math.random;
    const evalRes = evaluateDiscards(pubView, lv);
    const list = evalRes.candidates;
    if (list.length === 0) return pubView.myHand[0];

    if (lv === 1) {
      if (r() < 0.55) return list[Math.floor(r() * list.length)].sampleUid;
      const top = list.slice(0, Math.min(4, list.length));
      return top[Math.floor(r() * top.length)].sampleUid;
    }
    if (lv === 2) {
      if (r() < 0.25) {
        const top = list.slice(0, Math.min(3, list.length));
        return top[Math.floor(r() * top.length)].sampleUid;
      }
      return list[0].sampleUid;
    }
    if (lv === 3) {
      // Pure void-first + shanten + ukeire
      const pure = list.slice().sort((a, b) => {
        if (a.isVoid !== b.isVoid) return a.isVoid ? -1 : 1;
        return (a.shanten - b.shanten) || (b.ukeireCount - a.ukeireCount);
      });
      return pure[0].sampleUid;
    }
    return list[0].sampleUid;
  }

  function chooseSelfAction(pubView, selfActions, level, rng) {
    const lv = Math.max(1, Math.min(6, Number(level) || 3));
    const r = rng || Math.random;
    const zimo = selfActions.find(a => a.type === 'zimo');
    if (zimo) return zimo;

    const kongAct = selfActions.find(a => a.type === 'ankan' || a.type === 'kakan');
    if (kongAct) {
      const me = pubView.players[pubView.seat];
      const counts = C.countsFromUids(pubView.myHand);
      const mySh = calculateShanten(counts, me.melds.length, me.voidSuit);
      if (lv <= 2) {
        if (r() < 0.65) return kongAct;
      } else if (lv >= 4) {
        // Avoid kakan right into late-game high threat (搶槓胡)
        const lateThreat = pubView.wallRemaining <= 14 && pubView.players.some(pl => pl.seat !== pubView.seat && !pl.hasWon && pl.melds.length >= 2);
        if (lateThreat && kongAct.type === 'kakan') return null;
        const nextC = Int8Array.from(counts);
        if (kongAct.type === 'ankan') nextC[kongAct.tileType] = 0;
        else nextC[kongAct.tileType] -= 1;
        const nextSh = calculateShanten(nextC, me.melds.length + 1, me.voidSuit);
        if (nextSh <= mySh) return kongAct;
      } else {
        return kongAct;
      }
    }
    return null;
  }

  function chooseClaim(pubView, legalClaims, level, rng) {
    const lv = Math.max(1, Math.min(6, Number(level) || 3));
    const r = rng || Math.random;
    const hu = legalClaims.find(c => c.type === 'hu');
    if (hu) return hu; // Never miss Ron

    if (lv === 1) {
      if (r() < 0.45 && legalClaims.length) return legalClaims[Math.floor(r() * legalClaims.length)];
      return { type: 'pass' };
    }

    const me = pubView.players[pubView.seat];
    const counts = C.countsFromUids(pubView.myHand);
    const vis = getVisibleCounts(pubView);
    const openBefore = me.melds.length;
    const shBefore = calculateShanten(counts, openBefore, me.voidSuit);
    const oppThreat = pubView.players.some(pl => pl.seat !== pubView.seat && !pl.hasWon && pl.melds.length >= 3);

    let bestClaim = { type: 'pass' };
    let bestGain = 0;

    for (const cl of legalClaims) {
      if (cl.type === 'pass') continue;
      const nextC = Int8Array.from(counts);
      if (cl.type === 'kong') {
        nextC[cl.tileType] -= 3;
        if (oppThreat && lv >= 5 && pubView.wallRemaining <= 10) continue;
      } else if (cl.type === 'pong') {
        nextC[cl.tileType] -= 2;
      } else continue;

      let shAfter = calculateShanten(nextC, openBefore + 1, me.voidSuit);
      if (cl.type === 'pong') {
        let minD = 99;
        for (let t = 0; t < 27; t++) {
          if (nextC[t] <= 0) continue;
          nextC[t]--;
          const dSh = calculateShanten(nextC, openBefore + 1, me.voidSuit);
          nextC[t]++;
          if (dSh < minD) minD = dSh;
        }
        shAfter = minD;
      }

      const gain = shBefore - shAfter;
      if (lv === 2) {
        if (gain >= 0 && r() < 0.55) { bestClaim = cl; break; }
      } else if (lv === 3) {
        if (gain > bestGain || (cl.type === 'kong' && gain >= 0 && bestGain < 0.2)) {
          bestGain = gain + (cl.type === 'kong' ? 0.2 : 0);
          bestClaim = cl;
        }
      } else {
        // L4-L6: fast Bloody Battle calling + wind/rain kong income + preserve 7-pairs/flush!
        let score = gain * 100;
        if (cl.type === 'kong') score += 95; // direct 2x base + extra fan root!
        if (shAfter <= 0) score += 85;       // jump to tenpai!
        if (lv >= 5 && cl.type === 'pong' && openBefore === 0) {
          let pairs = 0;
          for (let i = 0; i < 27; i++) pairs += Math.floor(counts[i] / 2);
          if (pairs >= 5) score -= 110; // protect Seven Pairs / Dragon Seven Pairs!
        }
        if (lv >= 5 && cl.type === 'pong' && shAfter < shBefore) {
          let bestUk = 0;
          for (let t = 0; t < 27; t++) {
            if (nextC[t] <= 0) continue;
            nextC[t]--;
            const uk = calculateUkeire(nextC, openBefore + 1, vis, me.voidSuit);
            nextC[t]++;
            if (uk.shanten === shAfter && uk.count > bestUk) bestUk = uk.count;
          }
          score += bestUk * 1.8;
        }
        if (score >= 70 && score > bestGain) {
          bestGain = score;
          bestClaim = cl;
        }
      }
    }
    return bestClaim;
  }

  function evaluateHand(pubView, level) {
    return evaluateDiscards(pubView, level || 6);
  }

  const api = {
    makePublicView,
    getVisibleCounts,
    chooseSwapThree,
    chooseDingqueSuit,
    calculateStandardShanten,
    calculateSevenPairsShanten,
    calculateShanten,
    calculateUkeire,
    estimateDanger,
    estimateFanPotential,
    evaluateDiscards,
    evaluateHand,
    pickDiscard,
    chooseSelfAction,
    chooseClaim
  };

  root.ScmjAI = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
