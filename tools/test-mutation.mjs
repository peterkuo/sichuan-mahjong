// Gate 4: Isolated Targeted Mutation Testing (12 P0/P1 Mutants -> require 100% KILLED)
import assert from 'node:assert/strict';
import { cpSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const MUTANTS = [
  {
    id: 'M01-void-check-off', file: 'scmj-core.js',
    find: 'if (hasVoidInCounts(counts27, voidSuit)) return false;',
    replace: 'if (false) return false;',
    verify(m) {
      const C = m('./scmj-core.js');
      const T = m('./mahjong-tiles.js');
      const ts = '1m 2m 3m 4m 5m 6m 2p 3p 4p 6p 7p 8p 5s 5s'.split(' ').map(c => T.parseTileCode(c));
      assert.equal(C.canWinCounts(C.countsFromTypes(ts), 0, 2), false);
    }
  },
  {
    id: 'M02-multi-ron-broken', file: 'scmj-core.js',
    find: 'winners: r.multiRon ? huClaims : [huClaims[0]]',
    replace: 'winners: [huClaims[0]]',
    verify(m) {
      const C = m('./scmj-core.js');
      const res = C.arbitrateClaims([{ seat: 1, action: { type: 'hu' } }, { seat: 2, action: { type: 'hu' } }], 0, { multiRon: true });
      assert.equal(res.winners.length, 2);
    }
  },
  {
    id: 'M03-fan-cap-broken', file: 'scmj-core.js',
    find: 'const cappedFan = rules.fanCap > 0 ? Math.min(rawFan, rules.fanCap) : rawFan;',
    replace: 'const cappedFan = rawFan;',
    verify(m) {
      const C = m('./scmj-core.js');
      const T = m('./mahjong-tiles.js');
      const ts = '1p 1p 2p 2p 3p 3p 4p 4p 6p 6p 7p 7p 9p 9p'.split(' ').map(c => T.parseTileCode(c));
      assert.equal(C.scoreHand({ handTypes: ts, voidSuit: 0, rules: { fanCap: 3, basePts: 10 } }).cappedFan, 3);
    }
  },
  {
    id: 'M04-dragon-7pairs-wrong', file: 'scmj-core.js',
    find: "add('longqidu', 3); // 龍七對 (3番, includes 1st root)",
    replace: "add('longqidu', 2);",
    verify(m) {
      const C = m('./scmj-core.js');
      const T = m('./mahjong-tiles.js');
      const ts = '1m 1m 1m 1m 3m 3m 5m 5m 2p 2p 4p 4p 8p 8p'.split(' ').map(c => T.parseTileCode(c));
      assert.equal(C.scoreHand({ handTypes: ts, voidSuit: 2, rules: { fanCap: 5 } }).cappedFan, 3);
    }
  },
  {
    id: 'M05-jiangdui-missing', file: 'scmj-core.js',
    find: "add('jiangdui', 3);",
    replace: "add('jiangdui', 1);",
    verify(m) {
      const C = m('./scmj-core.js');
      const T = m('./mahjong-tiles.js');
      const ts = '2m 2m 2m 5m 5m 5m 8p 8p 8p 2p 2p 2p 5p 5p'.split(' ').map(c => T.parseTileCode(c));
      assert.equal(C.scoreHand({ handTypes: ts, voidSuit: 2, rules: { fanCap: 5 } }).cappedFan, 3);
    }
  },
  {
    id: 'M06-root-missing', file: 'scmj-core.js',
    find: "if (totalRoots > 0) add('gen', totalRoots, { n: totalRoots });",
    replace: '/* removed */',
    verify(m) {
      const C = m('./scmj-core.js');
      const T = m('./mahjong-tiles.js');
      const ts = '1m 1m 1m 1m 2m 3m 2p 3p 4p 6p 7p 8p 5p 5p'.split(' ').map(c => T.parseTileCode(c));
      assert.ok(C.scoreHand({ handTypes: ts, voidSuit: 2, rules: { fanCap: 5 } }).rawFan >= 1);
    }
  },
  {
    id: 'M07-void-kong-allowed', file: 'scmj-core.js',
    find: 'if (T.suitOfType(dt) === p.voidSuit) return claims;',
    replace: '/* allow void kong */',
    verify(m) {
      const C = m('./scmj-core.js');
      const st = C.createNewHand({ seed: 1, rules: { swapThree: false } });
      st.phase = 'playing'; st.turnPhase = 'discard';
      st.players[1].voidSuit = 0; st.players[1].hand = [0, 1, 2, 36, 37, 38, 40, 41, 42, 44, 45, 46, 48];
      assert.equal(C.getLegalClaimsForSeat(st, 1, 3, 0, false).length, 0);
    }
  },
  {
    id: 'M08-direct-kong-zero', file: 'scmj-core.js',
    find: 'const amt = 2 * base;',
    replace: 'const amt = 0;',
    verify(m) {
      const C = m('./scmj-core.js');
      const st = C.createNewHand({ seed: 2, rules: { swapThree: false, basePts: 10 } });
      st.phase = 'playing'; st.turnPhase = 'discard';
      st.players.forEach((p, s) => { p.voidSuit = s % 3; });
      st.players[1].voidSuit = 2; st.players[1].hand = [0, 1, 2, 36, 37, 38, 40, 41, 42, 44, 45, 46, 48];
      st.players[0].hand = [3, 4, 5, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59];
      st.wall = Array.from({ length: 108 }, (_, i) => i).filter(u => ![...st.players[0].hand, ...st.players[1].hand].includes(u));
      st.wallStart = 0; st.wallEnd = st.wall.length;
      st.currentTurn = 0;
      C.applyDiscard(st, 0, 3);
      C.submitClaimDeclaration(st, 1, st.pendingClaims[1].find(c => c.type === 'kong'));
      assert.equal(st.scores[1], 20);
    }
  },
  {
    id: 'M09-swap-same-suit-loose', file: 'scmj-core.js',
    find: 'return suits.size === 1;',
    replace: 'return true;',
    verify(m) {
      const C = m('./scmj-core.js');
      assert.equal(C.isValidSwapSelection([0, 36, 72, 1], [0, 36, 72]), false);
    }
  },
  {
    id: 'M10-missed-win-ignored', file: 'scmj-core.js',
    find: 'const blockedByPass = p.missedWinFan !== null && sc.cappedFan <= p.missedWinFan;',
    replace: 'const blockedByPass = false;',
    verify(m) {
      const C = m('./scmj-core.js');
      const T = m('./mahjong-tiles.js');
      const st = C.createNewHand({ seed: 3, rules: { swapThree: false } });
      st.phase = 'playing'; st.turnPhase = 'discard';
      st.players[1].voidSuit = 2; st.players[1].missedWinFan = 0;
      st.players[1].hand = '1m 2m 3m 4m 5m 6m 2p 3p 4p 6p 7p 8p 5p'.split(' ').map(c => T.parseTileCode(c) * 4);
      assert.equal(C.getLegalClaimsForSeat(st, 1, T.parseTileCode('5p') * 4 + 1, 0, false).some(c => c.type === 'hu'), false);
    }
  },
  {
    id: 'M11-ai-leak-wall', file: 'scmj-ai.js',
    find: 'return {',
    replace: 'return { wall: state.wall,',
    verify(m) {
      const C = m('./scmj-core.js');
      const AI = m('./scmj-ai.js');
      const st = C.createNewHand({ seed: 4 });
      assert.equal(AI.makePublicView(st, 0).wall, undefined);
    }
  },
  {
    id: 'M12-spectator-leak-swap', file: 'mental-poker.js',
    find: "msg.type === 'mp_swap_private'",
    replace: 'false',
    verify(m) {
      const MP = m('./mental-poker.js');
      assert.equal(MP.sanitizeForSpectator({ type: 'mp_swap_private', uids: [0, 1, 2] }), null);
    }
  }
];

let killed = 0;
for (const mut of MUTANTS) {
  const dir = mkdtempSync(join(tmpdir(), 'scmj-mut-'));
  try {
    for (const f of ['mahjong-tiles.js', 'mental-poker.js', 'scmj-core.js', 'scmj-ai.js']) {
      cpSync(f, join(dir, f));
    }
    const target = join(dir, mut.file);
    const src = readFileSync(target, 'utf8');
    assert.ok(src.includes(mut.find), `Mutant anchor missing for ${mut.id}`);
    writeFileSync(target, src.replace(mut.find, mut.replace));
    const req = createRequire(import.meta.url);
    const loadMut = rel => {
      const full = join(dir, rel.replace(/^\.\//, ''));
      delete req.cache[full];
      return req(full);
    };
    let survived = false;
    try {
      mut.verify(loadMut);
      survived = true;
    } catch {
      killed++;
    }
    assert.equal(survived, false, `MUTANT SURVIVED: ${mut.id}`);
  } finally {
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

console.log(`PASS mutation: ${killed}/${MUTANTS.length} mutants KILLED (100%)`);
