// 1,000-game headless state-machine & invariant stress test (KNOWN_BUGS.md #1~#11)
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Invariants, runStressTest } from '../../webapp-kit/tools/shared-invariants.mjs';

const require = createRequire(import.meta.url);
const T = require('../mahjong-tiles.js');
const C = require('../scmj-core.js');
const AI = require('../scmj-ai.js');
const P2P = require('../p2p-net.js');
const MP = require('../mental-poker.js');

const SECRET_KEYS = [
  'holeCards', 'hand', 'seed', 'deck', 'wall', 'stock',
  'uraInd', 'rinshan', 'swapSelected'
];

function check108Bijection(state) {
  const all = [];
  for (let i = state.wallStart; i < state.wallEnd; i++) all.push(state.wall[i]);
  for (const p of state.players) {
    all.push(...p.hand);
    for (const m of p.melds) all.push(...m.uids);
    for (const d of p.discards) if (!d.claimed) all.push(d.uid);
  }
  if (state.lastDiscard && state.lastDiscard.isKakan) all.push(state.lastDiscard.uid);
  assert.equal(all.length, 108, `[108守恆] expected 108 tiles, got ${all.length}`);
  const seen = new Set(all);
  assert.equal(seen.size, 108, '[108守恆] duplicate tile uid detected');
  for (const u of seen) {
    assert.ok(Number.isInteger(u) && u >= 0 && u < 108, `[108守恆] out-of-range uid ${u}`);
  }
}

function getActor(state) {
  if (state.phase === 'swap') {
    for (let s = 0; s < 4; s++) if (!state.players[s].swapSelected) return s;
  }
  if (state.phase === 'dingque') {
    for (let s = 0; s < 4; s++) if (state.players[s].voidSuit < 0) return s;
  }
  if (state.turnPhase === 'claim') {
    const waiters = Object.keys(state.pendingClaims).map(Number)
      .filter(s => !state.claimDeclarations[s]);
    if (waiters.length > 0) return waiters[0];
  }
  return state.currentTurn;
}

const adapter = {
  createGame(seed) {
    const rules = {
      swapThree: seed % 3 !== 0,
      swapDir: ['clockwise', 'ccw', 'across', 'random'][seed % 4],
      multiRon: seed % 2 === 0,
      fanCap: [3, 4, 5, 0][seed % 4],
      zimoBonus: ['fan', 'base', 'none'][seed % 3],
      gangTaxRefund: seed % 2 === 0,
      basePts: [5, 10, 20, 50][seed % 4]
    };
    return C.createNewHand({
      seed,
      dealerSeat: seed % 4,
      handNumber: (seed % 8) + 1,
      rules
    });
  },

  isGameOver(state) {
    return state.phase === 'ended';
  },

  getTotalResources(state) {
    return state.scores.reduce((sum, v) => sum + v, 0);
  },

  getCurrentActor: getActor,

  generateRandomAction(state, actorId, stepSeed) {
    const rng = C.createRng(stepSeed);
    const level = 1 + (stepSeed % 6);
    if (state.phase === 'swap') {
      return {
        kind: 'swap',
        seat: actorId,
        uids: AI.chooseSwapThree(state.players[actorId].hand, level, rng)
      };
    }
    if (state.phase === 'dingque') {
      return {
        kind: 'dingque',
        seat: actorId,
        suit: AI.chooseDingqueSuit(state.players[actorId].hand, level, rng)
      };
    }
    if (state.turnPhase === 'claim') {
      const pub = AI.makePublicView(state, actorId);
      const legal = state.pendingClaims[actorId] || [];
      const chosen = AI.chooseClaim(pub, legal, level, rng);
      return { kind: 'claim', seat: actorId, action: chosen };
    }
    const pub = AI.makePublicView(state, actorId);
    const selfActs = C.getSelfActions(state, actorId);
    const pickedSelf = AI.chooseSelfAction(pub, selfActs, level, rng);
    if (pickedSelf && (pickedSelf.type === 'zimo' || pickedSelf.type === 'ankan' || pickedSelf.type === 'kakan')) {
      return { kind: 'self', seat: actorId, action: pickedSelf };
    }
    return {
      kind: 'discard',
      seat: actorId,
      uid: AI.pickDiscard(pub, level, rng)
    };
  },

  applyAction(state, action) {
    const next = C.cloneState(state);
    const opts = { skipUndo: true };
    if (action.reqId !== undefined) opts.reqId = action.reqId;
    if (action.seq !== undefined) opts.seq = action.seq;
    if (action.controllerEpoch !== undefined) opts.controllerEpoch = action.controllerEpoch;

    if (action.kind === 'swap') return C.submitSwapSelection(next, action.seat, action.uids, opts);
    if (action.kind === 'dingque') return C.submitDingque(next, action.seat, action.suit, opts);
    if (action.kind === 'claim') return C.submitClaimDeclaration(next, action.seat, action.action, opts);
    if (action.kind === 'self') return C.applySelfAction(next, action.seat, action.action, opts);
    if (action.kind === 'discard') return C.applyDiscard(next, action.seat, action.uid, opts);
    throw new Error('Unknown action kind: ' + action.kind);
  },

  simulateReconnectTakeover(state, actorId) {
    const next = C.cloneState(state);
    const oldEpoch = next.controllerEpoch || 0;
    next.controllerEpoch = oldEpoch + 1;
    // Verify stale AI action tagged with oldEpoch is strictly dropped
    const probe = adapter.generateRandomAction(next, actorId, (next.seed || 1) + (next.seq || 0) + 99);
    const before = adapter.serialize(next);
    const afterStale = adapter.applyAction(next, { ...probe, controllerEpoch: oldEpoch });
    assert.equal(adapter.serialize(afterStale), before, '[#3 controllerEpoch] stale epoch action leaked through!');
    return next;
  },

  serialize(state) {
    return JSON.stringify(state);
  },

  deserialize(raw) {
    return JSON.parse(raw);
  },

  sanitizeStateForPlayer(state, targetPlayerId) {
    const out = C.sanitizeStateForPlayer(state, targetPlayerId);
    if (state.phase === 'ended') {
      // Round-end showdown legitimately reveals hands in Mahjong; verify global secrets stay scrubbed.
      assert.equal(out.seed, 0, '[#8 資訊隔離] 終局快照仍洩漏 seed');
      assert.deepEqual(out.wall, [], '[#8 資訊隔離] 終局快照仍洩漏 wall');
      out.players = out.players.map((p, idx) => (
        idx === targetPlayerId ? p : Object.assign({}, p, { hand: p.hand.map(() => -1) })
      ));
    }
    return out;
  },

  deriveUIState(state, actorId) {
    return AI.makePublicView(state, actorId);
  },

  checkCustomInvariants(state) {
    check108Bijection(state);
    if (state.phase === 'playing') {
      if (state.turnPhase === 'discard') {
        assert.equal(state.players[state.currentTurn].hasWon, false, '[#1 狀態機] 已胡牌玩家不應再獲得回合');
      }
      if (state.turnPhase === 'claim') {
        for (const [seatStr, list] of Object.entries(state.pendingClaims)) {
          const s = Number(seatStr);
          assert.equal(state.players[s].hasWon, false, '[#1 狀態機] 已胡牌玩家不應再搶牌');
          assert.equal(list.some(c => c.type === 'chi'), false, '[四川憲法] 嚴禁出現吃牌選項');
        }
      }
      // Verify spectator view leaks nothing during active play
      const specView = C.sanitizeStateForPlayer(state, -1);
      Invariants.checkInfoIsolation(specView, -1, SECRET_KEYS);
      assert.equal(specView.lastDrawnUid, null, '[#8 資訊隔離] 觀戰快照洩漏 lastDrawnUid');
      assert.equal(Object.keys(specView.pendingClaims).length, 0, '[#8 資訊隔離] 觀戰快照洩漏 pendingClaims');
      assert.equal(specView.log.some(ev => ev && ev.type === 'draw' && ev.uid !== undefined), false, '[#8 資訊隔離] 觀戰日誌洩漏摸牌 uid');
    }
    for (const p of state.players) {
      if (p.hasWon) {
        assert.equal(C.hasVoidTile(p.hand, p.voidSuit), false, '[定缺憲法] 胡牌手牌不可含缺門');
        assert.equal(C.hasVoidInMelds(p.melds, p.voidSuit), false, '[定缺憲法] 胡牌副露不可含缺門');
      }
    }
    if (state.phase === 'ended' && state.seed % 10 === 0) {
      const txt = C.exportRecordText(state);
      const back = C.importRecordText(txt);
      assert.deepEqual(back.wall, state.wall, '[#6 牌譜往返] wall 不一致');
      assert.deepEqual(back.scores, state.scores, '[#6 牌譜往返] scores 不一致');
      assert.equal(back.phase, 'ended', '[#6 牌譜往返] phase 不一致');
      assert.equal(back._scoreCommitted, true, '[#6 牌譜往返] ended 牌譜匯入必標記 _scoreCommitted');
    }
  },

  cleanup(state) {
    if (state) {
      state.undoStack = [];
      state.redoStack = [];
      state.seenReqIds = [];
    }
  }
};

// Targeted boundary & regression assertions before the 1,000-game run
{
  // 1. Setup double-submit idempotency
  const st = C.createNewHand({ seed: 101, rules: { swapThree: true } });
  const p0Pick = AI.chooseSwapThree(st.players[0].hand, 6);
  C.submitSwapSelection(st, 0, p0Pick);
  const alt = st.players[0].hand.filter(u => !p0Pick.includes(u) && T.suitOfUid(u) === T.suitOfUid(p0Pick[0]));
  if (alt.length >= 1) {
    const mutated = [p0Pick[0], p0Pick[1], alt[0]];
    C.submitSwapSelection(st, 0, mutated);
    assert.deepEqual(st.players[0].swapSelected, p0Pick, 'Swap-3 double submit must be ignored');
  }
  for (let s = 1; s < 4; s++) C.submitSwapSelection(st, s, AI.chooseSwapThree(st.players[s].hand, 6));
  assert.equal(st.phase, 'dingque');
  C.submitDingque(st, 0, 2);
  C.submitDingque(st, 0, 0);
  assert.equal(st.players[0].voidSuit, 2, 'Dingque double submit must be ignored');

  // 2. Claim double-submit & spoofed illegal claim rejection
  const clSt = C.createNewHand({ seed: 202, rules: { swapThree: false, multiRon: true } });
  clSt.phase = 'playing'; clSt.turnPhase = 'discard';
  clSt.players[0].voidSuit = 1;
  clSt.players[1].voidSuit = 2;
  clSt.players[2].voidSuit = 0;
  clSt.players[3].voidSuit = 0;
  clSt.players[1].hand = [0, 1, 36, 37, 38, 40, 41, 42, 44, 45, 46, 48, 56]; // 4p+6p cannot win on 1m
  clSt.players[0].hand = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
  const used = new Set([...clSt.players[0].hand, ...clSt.players[1].hand]);
  const rest = Array.from({ length: 108 }, (_, i) => i).filter(u => !used.has(u));
  clSt.players[2].hand = rest.slice(0, 13);
  clSt.players[3].hand = rest.slice(13, 26);
  clSt.wall = rest.slice(26); clSt.wallStart = 0; clSt.wallEnd = clSt.wall.length;
  clSt.currentTurn = 0;
  C.applyDiscard(clSt, 0, 2);
  assert.equal(clSt.turnPhase, 'claim');
  assert.equal(clSt.pendingClaims[1].some(c => c.type === 'hu'), false);
  assert.throws(() => C.submitClaimDeclaration(clSt, 1, { type: 'hu' }), 'Spoofed hu claim must throw');
  C.submitClaimDeclaration(clSt, 1, { type: 'pass' });
  assert.equal(clSt.turnPhase, 'discard', 'After single waiter passes, game must resume discard');

  // 3. Kakan multi-ron rob-the-kong conservation & zero-sum
  const kSt = C.createNewHand({ seed: 303, rules: { swapThree: false, multiRon: true, basePts: 10, fanCap: 4 } });
  kSt.phase = 'playing'; kSt.turnPhase = 'discard';
  kSt.players.forEach(p => { p.voidSuit = 2; });
  kSt.players[0].melds = [{ kind: 'pong', tile: 4, uids: [16, 17, 18], fromSeat: 1 }]; // 5m pong
  kSt.players[0].hand = [19, 24, 25, 26, 28, 29, 30, 32, 33, 34, 36]; // 4th 5m + 7m/8m/9m/1p (disjoint from win13)
  const win13 = '1m 2m 3m 4m 6m 2p 3p 4p 6p 7p 8p 9p 9p'.split(' ').map(c => T.parseTileCode(c));
  const pickUnique = (types, ban) => {
    const out = [];
    for (const ty of types) {
      let found = -1;
      for (let u = ty * 4; u < ty * 4 + 4; u++) if (!ban.has(u)) { found = u; break; }
      assert.ok(found >= 0, 'tile exhausted for type ' + ty); ban.add(found); out.push(found);
    }
    return out;
  };
  const ban = new Set([...kSt.players[0].hand, 16, 17, 18]);
  kSt.players[1].hand = pickUnique(win13, ban);
  kSt.players[2].hand = pickUnique(win13, ban);
  const rem = Array.from({ length: 108 }, (_, i) => i).filter(u => !ban.has(u));
  kSt.players[3].hand = rem.slice(0, 13);
  kSt.wall = rem.slice(13); kSt.wallStart = 0; kSt.wallEnd = kSt.wall.length;
  kSt.currentTurn = 0;
  check108Bijection(kSt);
  C.applySelfAction(kSt, 0, { type: 'kakan', tileType: 4 });
  assert.equal(kSt.turnPhase, 'claim');
  assert.ok(kSt.pendingClaims[1]?.some(c => c.type === 'hu'));
  assert.ok(kSt.pendingClaims[2]?.some(c => c.type === 'hu'));
  C.submitClaimDeclaration(kSt, 1, { type: 'hu' });
  C.submitClaimDeclaration(kSt, 2, { type: 'hu' });
  assert.equal(kSt.winCount, 2);
  assert.equal(kSt.scores.reduce((a, b) => a + b, 0), 0);
  check108Bijection(kSt);

  // 4. PeerTransport NaN / non-integer seq rejection & cleanup
  const tr = new P2P.PeerTransport({ mode: 'local', roomCode: 'QA01', isHost: true });
  assert.equal(tr._validateEnvelope({ roomCode: 'QA01', msgId: 'a:1', fromPeer: 'p1', seq: NaN }), false);
  assert.equal(tr._validateEnvelope({ roomCode: 'QA01', msgId: 'a:2', fromPeer: 'p1', seq: 1.5 }), false);
  assert.equal(tr._validateEnvelope({ roomCode: 'QA01', msgId: 'a:3', fromPeer: 'p1', seq: 1 }), true);
  assert.equal(tr._validateEnvelope({ roomCode: 'QA01', msgId: 'a:4', fromPeer: 'p1', seq: 1 }), false);
  tr.close();
  assert.equal(tr.seenMsgIds.size, 0);
  assert.equal(tr.lastSeqByPeer.size, 0);

  // 5. MentalPoker spectator privacy
  assert.equal(MP.sanitizeForSpectator({ type: 'mp_swap_private', uids: [0, 4, 8] }), null);
  assert.equal(MP.sanitizeForSpectator({ type: 'mp_hand_private', hand: [1, 2] }), null);

  // 6. Undo/redo keeps seq & controllerEpoch monotonic
  let uSt = C.createNewHand({ seed: 404, rules: { swapThree: false } });
  for (let s = 0; s < 4; s++) C.submitDingque(uSt, s, s % 3);
  uSt.controllerEpoch = 5;
  C.applyDiscard(uSt, uSt.currentTurn, uSt.players[uSt.currentTurn].hand[0], { reqId: 'u-r1' });
  const seqAfter = uSt.seq;
  uSt = C.undoState(uSt);
  assert.equal(uSt.seq, seqAfter);
  assert.equal(uSt.controllerEpoch, 5);
  assert.ok(uSt.seenReqIds.includes('u-r1'));
}

runStressTest(adapter, {
  games: 1000,
  maxActionsPerGame: 360,
  baseSeed: 2026,
  allowedStates: ['swap', 'dingque', 'playing', 'ended'],
  allowNegativeChips: true,
  maxHeapGrowthMB: 50,
  secretKeys: SECRET_KEYS,
  label: 'sichuan-mahjong'
});
