// Gate 3: Duplicate 4-Seat Rotated AI Calibration (L1..L6) + Curated Sichuan Puzzle Regression
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const T = require('../mahjong-tiles.js');
const C = require('../scmj-core.js');
const AI = require('../scmj-ai.js');

function playOneHand(wall, levels, seed, rules) {
  const rng = C.createRng(seed);
  const st = C.createNewHand({ wall, rules, dealerSeat: 0, seed });
  if (st.phase === 'swap') {
    for (let s = 0; s < 4; s++) C.submitSwapSelection(st, s, AI.chooseSwapThree(st.players[s].hand, levels[s], rng), { skipUndo: true });
  }
  for (let s = 0; s < 4; s++) C.submitDingque(st, s, AI.chooseDingqueSuit(st.players[s].hand, levels[s], rng), { skipUndo: true });

  let steps = 0;
  while (st.phase === 'playing' && steps++ < 360) {
    if (st.turnPhase === 'discard') {
      const s = st.currentTurn;
      const pub = AI.makePublicView(st, s);
      const acts = C.getSelfActions(st, s);
      const pickAct = AI.chooseSelfAction(pub, acts, levels[s], rng);
      if (pickAct && pickAct.type === 'zimo') C.applySelfAction(st, s, { type: 'zimo' }, { skipUndo: true });
      else if (pickAct && (pickAct.type === 'ankan' || pickAct.type === 'kakan')) C.applySelfAction(st, s, pickAct, { skipUndo: true });
      else C.applyDiscard(st, s, AI.pickDiscard(pub, levels[s], rng), { skipUndo: true });
    } else if (st.turnPhase === 'claim') {
      const waiters = Object.keys(st.pendingClaims).map(Number).filter(s => !st.claimDeclarations[s]);
      for (const s of waiters) {
        const pub = AI.makePublicView(st, s);
        const cl = AI.chooseClaim(pub, st.pendingClaims[s], levels[s], rng);
        C.submitClaimDeclaration(st, s, cl, { skipUndo: true });
        if (st.phase !== 'playing' || st.turnPhase !== 'claim') break;
      }
    }
  }
  return st.result || { deltas: [0, 0, 0, 0], winEvents: [] };
}

function runDuplicateMatchup(lowLv, highLv, deals = 16) {
  const rules = C.RULE_PRESETS.chengduClassic;
  let highPts = 0, highWins = 0, lowWins = 0, hands = 0;
  for (let d = 0; d < deals; d++) {
    const baseWall = C.shuffleArray(T.buildSichuanDeckUids(), C.createRng(8000 + d * 131));
    for (let seat = 0; seat < 4; seat++) {
      const levels = [lowLv, lowLv, lowLv, lowLv];
      levels[seat] = highLv;
      const res = playOneHand(baseWall, levels, 4000 + d * 17 + seat, rules);
      highPts += res.deltas[seat];
      if (res.winEvents.some(w => w.seat === seat)) highWins++;
      if (res.winEvents.some(w => w.seat !== seat)) lowWins++;
      hands++;
    }
  }
  return { hands, avgHighPts: Number((highPts / hands).toFixed(1)), highWins, lowWins };
}

const dealsIdx = process.argv.indexOf('--deals');
const deals = dealsIdx >= 0 ? Math.max(4, Number(process.argv[dealsIdx + 1]) || 16) : 16;

// 1. Tactical Puzzle Regression (L6 must solve 100% of curated Sichuan puzzles!)
let pzPass = 0;
for (const pz of C.PUZZLES) {
  const st = C.createPuzzleState(pz.id, C.RULE_PRESETS.noSwapFast);
  const pub = AI.makePublicView(st, 0);
  const pickedUid = AI.pickDiscard(pub, 6, C.createRng(42));
  const code = T.tileCode(T.tileType(pickedUid));
  assert.ok(pz.bestDiscards.includes(code), `Puzzle ${pz.id} failed: L6 picked ${code}, expected [${pz.bestDiscards.join(',')}]`);
  pzPass++;
}

// 2. Duplicate Monotonic Calibration Ladder
const pairs = [[1, 3], [2, 4], [3, 6]];
const summary = [];
for (const [lo, hi] of pairs) {
  const r = runDuplicateMatchup(lo, hi, deals);
  summary.push(`L${hi} vs 3xL${lo}: ${r.avgHighPts >= 0 ? '+' : ''}${r.avgHighPts} pts/hand (wins ${r.highWins} vs ${r.lowWins})`);
  assert.ok(r.avgHighPts > 0 || r.highWins >= Math.floor(r.lowWins / 3),
    `Calibration failed: L${hi} did not outperform L${lo} (${JSON.stringify(r)})`);
}

console.log(`PASS calibrate-levels (${deals * 4} duplicate hands/pair): ${summary.join(' | ')} | puzzles=${pzPass}/${C.PUZZLES.length}`);
