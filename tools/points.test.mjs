// Virtual point settings must survive sharing, starting a hand and importing a record.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const C = createRequire(import.meta.url)('../scmj-core.js');

function roundTrip(input) {
  const rules = C.normalizeRules(input);
  for (const [key, value] of Object.entries(input)) assert.equal(rules[key], value);
  assert.deepEqual(C.decodeRules(C.encodeRules(rules)), rules);
  const hand = C.createNewHand({ rules, seed: 123 });
  const replay = C.importRecordText(C.exportRecordText(hand));
  assert.deepEqual(replay.rules, rules);
  return replay.rules;
}

function reject(key, values) {
  for (const value of values) {
    assert.equal(C.validTablePoint(key, value), false);
    assert.equal(C.normalizeRules({ [key]: value })[key], C.DEFAULT_RULES[key]);
  }
}

for (const basePts of [1, 5, 10, 20, 50, 99999]) roundTrip({ basePts });
reject('basePts', [0, -1, 1.5, 100000, NaN, Infinity, null]);
reject('fanCap', [-1, 1.5, 13, NaN, Infinity, null]);
const rules = roundTrip({ basePts: 17, fanCap: 2 });
assert.equal(C.fanPayment(3, false, rules).payPerLoser, 68);
assert.equal(C.fanPayment(3, true, { ...rules, zimoBonus: 'base' }).payPerLoser, 85);
assert.equal(C.fanPayment(3, false, roundTrip({ basePts: 17, fanCap: 0 })).payPerLoser, 136);
assert.equal(C.fanPayment(4, true, roundTrip({ basePts: 17, fanCap: 6 })).payPerLoser, 272);

// Total 6 selects South. Count clockwise from the right, then take two stacks.
const dice = [2,4];
const size = 108;
const opening = C.wallOpening(dice, size, 2);
assert.equal(opening.side, 3);
assert.equal(opening.offset, 86);
assert.throws(() => C.wallOpening([0, 7], size, 0), RangeError);
const wall = Array.from({ length: size }, (_, i) => i);
const table = C.createNewHand({ wall, dice, seed: 456, dealerSeat: 2, initialDealerSeat: 2 });
assert.deepEqual(table.opening, opening);
assert.equal(table.wall.length, 108);
assert.equal(table.wall[0], wall[opening.offset]);
assert.equal(table.players[2].hand.length, 13 + 1);
assert.equal(table.players[3].hand.length, 13);
const savedTable = C.importRecordText(C.exportRecordText(table));
assert.deepEqual((savedTable.state ?? savedTable).opening, opening);
assert.deepEqual((savedTable.state ?? savedTable).wall, table.wall);

const pending = C.createNewHand({ wall, deferDeal: true, dealerSeat: 2, initialDealerSeat: 2 });
assert.equal(pending.phase, 'opening');
assert.ok(pending.throwId);
assert.ok(pending.players.every(player => player.hand.length === 0));
assert.deepEqual(pending.wall, wall);
