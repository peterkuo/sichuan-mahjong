// Gate 2: Property-Based Invariants, 108-Tile Bijection, Zero-Sum, Undo/Forward & AI Isolation
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const T = require('../mahjong-tiles.js');
const C = require('../scmj-core.js');
const AI = require('../scmj-ai.js');

function checkConservation(st, label) {
  const all = [];
  for (let i = st.wallStart; i < st.wallEnd; i++) all.push(st.wall[i]);
  for (const p of st.players) {
    all.push(...p.hand);
    for (const m of p.melds) all.push(...m.uids);
    for (const d of p.discards) if (!d.claimed) all.push(d.uid);
    if (Array.isArray(p.swapSelected)) { /* still inside p.hand during swap */ }
  }
  if (st.lastDiscard && st.lastDiscard.isKakan) all.push(st.lastDiscard.uid);
  const seen = new Set(all);
  assert.equal(all.length, 108, `${label}: expected 108 total tiles, got ${all.length}`);
  assert.equal(seen.size, 108, `${label}: duplicate tiles detected!`);
  for (const u of seen) assert.ok(u >= 0 && u < 108, `${label}: out-of-range uid ${u}`);
  // Zero-sum score conservation!
  const sum = st.scores.reduce((a, b) => a + b, 0);
  assert.equal(sum, 0, `${label}: scores not zero-sum! sum=${sum}`);
}

function checkIsolation(st, seat) {
  const pub = AI.makePublicView(st, seat);
  assert.equal(pub.wall, undefined, 'AI view MUST NOT expose wall!');
  assert.equal(pub.wallStart, undefined);
  assert.equal(pub.wallEnd, undefined);
  for (const pl of pub.players) {
    assert.equal(pl.hand, undefined, 'AI view MUST NOT expose opponent hand array!');
    assert.equal(pl.swapSelected, undefined, 'AI view MUST NOT expose swap selection!');
    for (const m of pl.melds) {
      if (m.kind === 'ankan') assert.equal(m.uids.length, 0, 'Opponent ankan uids must stay hidden');
    }
  }
}

let fullGames = 0, totalWins = 0, totalDraws = 0, totalGangs = 0;
for (let g = 0; g < 160; g++) {
  const rng = C.createRng(10000 + g * 37);
  const swapThree = g % 3 !== 0;
  const st = C.createNewHand({
    seed: 10000 + g * 37,
    dealerSeat: g % 4,
    rules: {
      swapThree,
      swapDir: ['clockwise', 'ccw', 'across', 'random'][g % 4],
      multiRon: g % 2 === 0,
      fanCap: [3, 4, 5, 0][g % 4],
      zimoBonus: ['fan', 'base', 'none'][g % 3],
      gangTaxRefund: g % 2 === 0,
      basePts: 10
    }
  });
  checkConservation(st, `g${g}-init`);

  if (st.phase === 'swap') {
    for (let s = 0; s < 4; s++) {
      checkIsolation(st, s);
      const pick = AI.chooseSwapThree(st.players[s].hand, 3 + (s % 4), rng);
      assert.ok(C.isValidSwapSelection(st.players[s].hand, pick));
      C.submitSwapSelection(st, s, pick, { skipUndo: true });
    }
    assert.equal(st.phase, 'dingque');
    checkConservation(st, `g${g}-after-swap`);
  }

  for (let s = 0; s < 4; s++) {
    const suit = AI.chooseDingqueSuit(st.players[s].hand, 3 + (s % 4), rng);
    C.submitDingque(st, s, suit, { skipUndo: true });
  }
  assert.equal(st.phase, 'playing');

  let steps = 0;
  while (st.phase === 'playing' && steps++ < 400) {
    if (st.turnPhase === 'discard') {
      const s = st.currentTurn;
      assert.equal(st.players[s].hasWon, false, 'Already-won player must never receive turn!');
      checkIsolation(st, s);
      const pub = AI.makePublicView(st, s);
      const acts = C.getSelfActions(st, s);
      const pickAct = AI.chooseSelfAction(pub, acts, 3 + (s % 4), rng);
      if (pickAct && pickAct.type === 'zimo') C.applySelfAction(st, s, { type: 'zimo' }, { skipUndo: true });
      else if (pickAct && (pickAct.type === 'ankan' || pickAct.type === 'kakan')) C.applySelfAction(st, s, pickAct, { skipUndo: true });
      else C.applyDiscard(st, s, AI.pickDiscard(pub, 3 + (s % 4), rng), { skipUndo: true });
    } else if (st.turnPhase === 'claim') {
      const waiters = Object.keys(st.pendingClaims).map(Number).filter(s => !st.claimDeclarations[s]);
      for (const s of waiters) {
        assert.equal(st.players[s].hasWon, false, 'Already-won player must never receive claim!');
        assert.equal(st.pendingClaims[s].some(c => c.type === 'chi'), false, 'Chi MUST NEVER exist in Sichuan!');
        const pub = AI.makePublicView(st, s);
        const cl = AI.chooseClaim(pub, st.pendingClaims[s], 3 + (s % 4), rng);
        C.submitClaimDeclaration(st, s, cl, { skipUndo: true });
        if (st.phase !== 'playing' || st.turnPhase !== 'claim') break;
      }
    }
    checkConservation(st, `g${g}-step${steps}`);
  }

  assert.equal(st.phase, 'ended', `g${g} failed to terminate!`);
  assert.throws(() => C.applyDiscard(st, st.currentTurn, st.players[st.currentTurn].hand[0]), 'Terminal lock broken!');
  totalWins += st.winCount;
  totalGangs += st.gangEvents.length;
  if (st.result.type === 'draw') totalDraws++;
  fullGames++;
}

// Undo/Forward strict symmetry check (including setup phases!)
{
  let st = C.createNewHand({ seed: 777, rules: { swapThree: true } });
  // Four individual swaps, four suit selections and a discard are nine undoable actions.
  const snapshot = () => JSON.stringify({
    phase: st.phase, turn: st.currentTurn, wallStart: st.wallStart, scores: st.scores,
    seats: st.players.map(p => [p.hand, p.swapSelected, p.voidSuit, p.discards])
  });
  const steps = [snapshot()];
  for (let s = 0; s < 4; s++) {
    C.submitSwapSelection(st, s, AI.chooseSwapThree(st.players[s].hand, 6));
    steps.push(snapshot());
  }
  for (let s = 0; s < 4; s++) {
    C.submitDingque(st, s, AI.chooseDingqueSuit(st.players[s].hand, 6));
    steps.push(snapshot());
  }
  assert.equal(st.phase, 'playing');
  const d0 = st.players[st.currentTurn].hand[0];
  C.applyDiscard(st, st.currentTurn, d0);
  steps.push(snapshot());
  assert.equal(st.undoStack.length, 9);
  for (let i = 8; i >= 0; i--) {
    st = C.undoState(st);
    assert.equal(snapshot(), steps[i], 'Undo must restore step ' + i);
  }
  for (let i = 1; i <= 9; i++) {
    st = C.redoState(st);
    assert.equal(snapshot(), steps[i], 'Redo must restore step ' + i);
  }
}

// Record export/import roundtrip
{
  const st = C.createNewHand({ seed: 555 });
  const txt = C.exportRecordText(st);
  const back = C.importRecordText(txt);
  assert.deepEqual(back.wall, st.wall);
  assert.deepEqual(back.scores, st.scores);
  assert.equal(back.phase, st.phase);
}

console.log(`PASS properties: ${fullGames} games (wins=${totalWins}, draws=${totalDraws}, gangs=${totalGangs}), 108-bijection=OK, zero-sum=OK, undo/fwd=OK, isolation=OK, io=OK`);
