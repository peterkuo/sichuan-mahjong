// node tools/test-e2e-edge.mjs --rivers
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
import { checkClaimTargets } from '../../webapp-kit/tools/mahjong-claims.mjs';

function loadPosition(count, claim) {
  const C = window.ScmjCore;
  const h = C.createNewHand({seed:4, dealerSeat:claim?3:0, initialDealerSeat:3, rules:{swapThree:false},
    ...(claim?{}:{dice:[2,4]})});
  [2,2,2,0].forEach((suit,i)=>C.submitDingque(h,i,suit));
  // Add a visible pong on the opposite seat and use distinct wall tiles for layout stress.
  const other = h.players[2];
  const [a,b,called] = claim ? [48,51,49] : [56,57,59];
  const wall = h.wall.slice(h.wallStart,h.wallEnd);
  const take = uid => {
    const index = wall.indexOf(uid);
    if (index < 0) throw Error('Missing fixture tile ' + uid);
    return wall.splice(index,1)[0];
  };
  const draw = () => take(wall.find(u => u<136));
  other.hand = other.hand.filter(uid=>uid!==a && uid!==b);
  const firstDiscard = other.hand.pop();
  other.melds.push({kind:'pong',tile:Math.floor(a/4),fromSeat:1,uids:[a,b,take(called)],calledUid:called});
  for (const p of h.players) {
    for (let i = 0; i < count; i++) {
      const taken = p.seat===1 && i===0;
      p.discards.push({uid:taken?called:(p===other && i===0 ? firstDiscard : draw()),claimed:taken});
    }
  }
  const used = h.wall.slice(h.wallStart,h.wallEnd).filter(u=>!wall.includes(u));
  h.wall.splice(h.wallStart,used.length+wall.length,...used,...wall);
  h.wallStart += used.length;
  if (claim) C.applyDiscard(h,3,47);
  document.getElementById('ioTextarea').value = C.exportRecordText(h);
  document.getElementById('ioImportBtn').click();
}

function inspectTable() {
  const arena = document.querySelector('.center-arena').getBoundingClientRect();
  const tiles = [...document.querySelectorAll('.river-tile')];
  const pop = document.querySelector('#discardPop:not([hidden]) .discard-pop-tile')?.getBoundingClientRect();
  const fits = el => {
    const r = el.getBoundingClientRect();
    const box = el.parentElement.getBoundingClientRect();
    if (innerWidth < 960 && pop && r.left < pop.right && r.right > pop.left &&
        r.top < pop.bottom && r.bottom > pop.top) return false;
    return [arena,box].every(b => r.top >= b.top - .5 && r.bottom <= b.bottom + .5 &&
      r.left >= b.left - .5 && r.right <= b.right + .5);
  };
  return {
    round:document.querySelector('#windGuide').textContent,
    tiles:tiles.length, width:tiles[0]?.offsetWidth, height:arena.height,
    overflow:tiles.filter(t => !fits(t)).length,
    scroll:[...document.querySelectorAll('.river')].some(r => r.scrollHeight > r.clientHeight + 1 || r.scrollWidth > r.clientWidth + 1),
    marker:document.querySelector('.seat-break:not([hidden])')?.id,
    pop:!!pop && pop.width > 0 && pop.height > 0,
    actions:[...document.querySelectorAll('[data-claim]')].map(b=>b.dataset.claim)
  };
}

// Inspect paint order, including overlays that normally ignore pointer events.
function inspectDiscard() {
  const pop = document.querySelector('#discardPop:not([hidden])');
  const face = pop?.querySelector('.discard-pop-tile');
  if (!face) return 'No enlarged discard';
  const badge = document.querySelector('#seat0Callout');
  const probe = document.createElement('style');
  probe.textContent = '.discard-pop, .seat-callout { pointer-events: auto !important; }';
  document.head.append(probe);
  try {
    const r = face.getBoundingClientRect();
    for (const x of [.1,.5,.9]) for (const y of [.1,.5,.9]) {
      const px = r.left + r.width*x, py = r.top + r.height*y;
      const top = document.elementFromPoint(px,py);
      if (!pop.contains(top)) return 'Covered at '+px+','+py+' by '+(top?.outerHTML.slice(0,120) ?? 'outside');
    }
    if (!badge.hidden && badge.querySelector('.callout-meld')) return 'Stale meld after discard';
    if (+getComputedStyle(pop).zIndex <= +getComputedStyle(badge).zIndex) return 'Meld above discard';
    if (!document.querySelector('#selfMelds .meld-group')) return 'Missing permanent meld';
    if (document.querySelector('#selfMelds .meld-fresh')) return 'Stale meld highlight';
    return 'visible';
  } finally {
    probe.remove();
  }
}

export async function checkTable({url, openTab, watchErrors}) {
  for (const offline of [false,true]) {
    const page = offline ? pathToFileURL(resolve('offline.html')).href : url;
    const { client:c } = await openTab(page+'?lang=zh-TW');
    watchErrors(c,'river');
    await c.send('Emulation.setTouchEmulationEnabled',{enabled:true});
    await wait(500);
    async function tap([x,y]) {
      await c.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
      await c.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      await wait(110);
    }
    async function load(count,claim) {
      await c.eval(`(${loadPosition})(${count},${claim})`);
      await c.eval('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))');
      return c.eval(`(${inspectTable})()`);
    }
    const state = () => c.eval('ScmjApp.getState()');
    const check = (selector,n) => c.eval(`(${checkClaimTargets})([...document.querySelectorAll('${selector}')],${n})`);
    const screenshot = async title => {
      if (offline || !process.env.MJ_SHOTS) return;
      const {data} = await c.send('Page.captureScreenshot',{format:'png'});
      await writeFile(join(process.env.MJ_SHOTS,'sichuan-table-'+title+'.png'),Buffer.from(data,'base64'));
    };
    const sizes = offline ? [[320,568],[844,390]] :
      [[1280,720],[1280,800],[390,844],[360,640],[320,568],[844,390],[568,320]];
    for (const [width,height] of sizes) {
      await c.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<960});
      const tag = width+'x'+height;
      for (const n of [11,13]) {
        const info = await load(n,false);
        if (n===11 || width===1280) await screenshot(tag+(n===11?'':'-late'));
        console.log(tag,n,info.width,info.height);
        assert.equal(info.round,'第1手');
        assert.equal(info.pop,false,'Previous discard cue leaked after import');
        assert.equal(info.marker,'seat1Break');
        assert.equal(info.tiles,4*n);
        assert.ok(!info.overflow && !info.scroll && info.width>1,tag+JSON.stringify(info));
      }
      for (const [action,meldType] of [['pong',11],['pass',null]]) {
        const info = await load(12,true);
        assert.deepEqual(info.actions,['pong','pass']);
        assert.ok(info.pop && !info.overflow && !info.scroll && info.width>=5,tag+JSON.stringify(info));
        if (action==='pong') await screenshot(tag+'-claim');
        const buttons = await check('#claimBar button',2);
        await tap(buttons[info.actions.indexOf(action)][4]);
        const s = await state();
        assert.equal(s.currentTurn,0);
        assert.equal(s.turnPhase,'discard');
        assert.equal(await c.eval("document.querySelector('#selfMelds .meld-group')?.dataset.meldType ?? null"),
          meldType===null ? null : String(meldType));
        assert.equal(await c.eval("document.querySelector('#claimBar').hidden"),true);
        if (action !== 'pass') {
          // Discard before the previous chi/pong animation would normally finish.
          const hand = '#playerHand .tile-btn';
          const points = await check(hand,s.handCount);
          const pick = await c.eval(`[...document.querySelectorAll('#playerHand .tile-btn')].findIndex(b =>
            !b.disabled && (!document.querySelector('#playerHand .void-tile') || b.matches('.void-tile')))`);
          assert.ok(pick >= 0);
          await tap(points[pick][4]);
          await tap((await check(hand+'.selected',1))[0][4]);
          const visible = await c.eval(`(${inspectDiscard})()`);
          assert.equal(visible,'visible',tag+' '+action+' '+visible);
        } else {
          const hand = '#playerHand .tile-btn';
          const points = await check(hand,s.handCount);
          // Two copies of the same tile have different physical IDs. Changing copies only reselects.
          const copies = await c.eval("Array.from(document.querySelectorAll('#playerHand .tile-btn'), b => Number(b.dataset.uid))");
          const first = copies.indexOf(45), second = copies.indexOf(46);
          assert.ok(first>=0 && second>=0);
          await tap(points[first][4]);
          const a = await state();
          assert.ok(a.selected===45 && a.handCount===s.handCount);
          await tap(points[second][4]);
          const b = await state();
          assert.ok(b.selected===46 && b.handCount===s.handCount);
          await tap((await check(hand+'.selected',1))[0][4]);
          assert.equal((await state()).handCount,s.handCount-1);
        }
      }
    }
    c.close();
  }
}
