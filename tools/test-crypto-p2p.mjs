// Gate 5: Mental Poker 108-Tile SRA Wall, Encrypted Swap-Three, P2P Guard & Arbitration
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const MP = require('../mental-poker.js');
const P2P = require('../p2p-net.js');
const C = require('../scmj-core.js');

const start = Date.now();

// 1. 108-tile SRA shuffle, deal (14/13/13/13), front draw, dead-wall draw & post-round verify
{
  const mp = MP.runFullProtocol(['P0', 'P1', 'P2', 'P3'], { deckSize: 108, handSize: 13, dealerSeat: 0, dealerExtra: true });
  const hands = mp.dealHands();
  assert.equal(hands.P0.length, 14);
  assert.equal(hands.P1.length, 13);
  assert.equal(hands.P2.length, 13);
  assert.equal(hands.P3.length, 13);
  assert.equal(mp.remainingWallCount(), 108 - 53);

  const front = mp.drawNextPrivateTile('P1');
  const dead = mp.drawFromDeadWall('P0');
  assert.ok(front && dead);
  assert.equal(mp.remainingWallCount(), 108 - 53 - 2);
  const all = [...hands.P0, ...hands.P1, ...hands.P2, ...hands.P3, front.tile, dead.tile];
  assert.equal(new Set(all).size, all.length, 'No duplicate tiles across hands/front/dead-wall');
  for (const u of all) assert.ok(u >= 0 && u < 108);

  const proof = mp.buildProofBundle();
  const ver = MP.verifyProofBundle(proof);
  assert.equal(ver.ok, true, '108-tile SRA verify failed: ' + ver.errors.join(', '));
  assert.equal(ver.deckOrder.length, 108);
  assert.equal(new Set(ver.deckOrder).size, 108);

  // Tamper tests
  const tampered = JSON.parse(JSON.stringify(proof));
  tampered.relockTranscript[1][0] = tampered.relockTranscript[1][1];
  assert.equal(MP.verifyProofBundle(tampered).ok, false);

  const badKey = JSON.parse(JSON.stringify(proof));
  badKey.participants[0].outerKey.d = '12345';
  assert.equal(MP.verifyProofBundle(badKey).ok, false);

  const badPrime = JSON.parse(JSON.stringify(proof));
  badPrime.primeHex = 'ff';
  assert.equal(MP.verifyProofBundle(badPrime).ok, false);
}

// 2. Encrypted Swap-Three commitment envelope verification
{
  const env = MP.createSwapEnvelope(0, 1, [0, 4, 8]);
  assert.equal(MP.verifySwapEnvelope(env), true);
  // Mixed suits must FAIL
  assert.equal(MP.verifySwapEnvelope(MP.createSwapEnvelope(0, 1, [0, 36, 72])), false);
  // Tampered uid must FAIL
  const bad = Object.assign({}, env, { uids: [0, 4, 12] });
  assert.equal(MP.verifySwapEnvelope(bad), false);
}

// 3. Simultaneous Dingque / Claim commitment binding
{
  const c1 = MP.createClaimCommitment({ voidSuit: 2 });
  assert.equal(MP.verifyClaimCommitment(c1.commit, { voidSuit: 2 }, c1.nonce), true);
  assert.equal(MP.verifyClaimCommitment(c1.commit, { voidSuit: 0 }, c1.nonce), false);
  assert.equal(MP.verifyClaimCommitment(c1.commit, { voidSuit: 2 }, 'deadbeef'), false);
}

// 4. Spectator zero-leakage filter
{
  assert.equal(MP.sanitizeForSpectator({ type: 'mp_card_key', scope: 'private', d: 'abc' }), null);
  assert.equal(MP.sanitizeForSpectator({ type: 'mp_hand_private', hand: [1, 2, 3] }), null);
  assert.equal(MP.sanitizeForSpectator({ type: 'mp_swap_private', uids: [0, 4, 8] }), null);
  assert.equal(MP.sanitizeForSpectator({ type: 'dingque_reveal', phase: 'pending', suit: 1 }), null);
  assert.ok(MP.sanitizeForSpectator({ type: 'action_discard', seat: 0, uid: 12 }));
}

// 5. P2P envelope replay & out-of-order rejection
{
  const tr = new P2P.PeerTransport({ mode: 'local', roomCode: 'SC88', isHost: true });
  const m1 = { roomCode: 'SC88', msgId: 'p1:1:a', fromPeer: 'p1', seq: 1, type: 'action_discard' };
  const wrongRoom = { roomCode: 'XXXX', msgId: 'p1:2:b', fromPeer: 'p1', seq: 2, type: 'action_discard' };
  const outOrder = { roomCode: 'SC88', msgId: 'p1:3:c', fromPeer: 'p1', seq: 1, type: 'action_discard' };
  const m2 = { roomCode: 'SC88', msgId: 'p1:4:d', fromPeer: 'p1', seq: 2, type: 'action_discard' };
  assert.equal(tr._validateEnvelope(m1), true);
  assert.equal(tr._validateEnvelope(m1), false);
  assert.equal(tr._validateEnvelope(wrongRoom), false);
  assert.equal(tr._validateEnvelope(outOrder), false);
  assert.equal(tr._validateEnvelope(m2), true);
}

// 6. Arbitration: Hu > Kong/Pong, Multi-Ron (no Chi)
{
  const d = [
    { seat: 1, action: { type: 'pong' } },
    { seat: 2, action: { type: 'hu' } },
    { seat: 3, action: { type: 'hu' } }
  ];
  const rMulti = C.arbitrateClaims(d, 0, { multiRon: true });
  assert.equal(rMulti.type, 'hu');
  assert.equal(rMulti.winners.length, 2);
  const rSingle = C.arbitrateClaims(d, 0, { multiRon: false });
  assert.equal(rSingle.winners.length, 1);
  assert.equal(rSingle.winners[0].seat, 2);
  assert.equal(C.arbitrateClaims(d.slice(0, 1), 0, {}).type, 'pong');
}

console.log(`PASS crypto-p2p (${Date.now() - start}ms): SRA-108=OK, tamper-reject=OK, swap-envelope=OK, spectator-filter=OK, replay-guard=OK, multi-ron-arb=OK`);
