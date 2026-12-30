import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Synthetic end-of-hand records exercise display only. Scores are not adjudicated here.
function showResult(mode) {
  const C = window.ScmjCore;
  const h = C.createNewHand({seed:4,dealerSeat:0,rules:{swapThree:false}});
  [2,2,2,0].forEach((s,i)=>C.submitDingque(h,i,s));
  h.phase = 'ended';
  h.turnPhase = 'ended';
  const self = mode === 'self' || mode === 'eight';
  const from = self ? null : 1;
  const uid = mode === 'self' ? 0 : mode === 'legacy' ? undefined : mode === 'seven' ? 136 : mode === 'eight' ? 143 : 56;
  const robbed = mode === 'rob';
  const seats = mode === 'multi' ? [2,3] : mode === 'draw' ? [] : [2];
  const deltas = [0,0,0,0];
  const type = self ? 'zimo' : 'ron';
  const winners = seats.map((seat,i) => {
    const p = h.players[seat];
    // Keep a second copy in hand to catch code that filters by face instead of UID.
    if (mode === 'self') p.hand.splice(0,2,0,1);
    if (uid != null && uid < 136) p.hand = p.hand.filter(u => u !== uid);
    if (mode === 'self') p.hand.splice(1,0,uid);

    const items = robbed ? [{key:'qianggang',fan:1,tai:1,han:1}] : [];
    const w = {seat,order:i+1,fromSeat:from,type,winUid:uid,items,cappedFan:1,rawFan:1,payPerLoser:2,deltas};
    p.hasWon = true; p.winOrder=i+1; p.winResult=w;
    return w;
  });
  if (mode==='prior') {
    const p=h.players[3], w={...winners[0],seat:3,type:'zimo',fromSeat:null,winUid:p.hand[0],order:2};
    p.hasWon=true; p.winOrder=2; p.winResult=w; winners.push(w);
  }
  h.winEvents = winners; h.winCount = winners.length;
  h.result = {type:mode==='draw'||mode==='prior'?'draw':'win',winEvents:winners,gangEvents:[],deltas};
  for (const w of winners) h.log.push({type:w.type || type,seat:w.seat,uid:w.winUid,from:w.fromSeat ?? from,tai:3,fan:8,pay:2});
  document.getElementById('ioTextarea').value = C.exportRecordText(h);
  document.getElementById('ioImportBtn').click();
  const root=document.querySelector('#roundResult:not([hidden])');
  if (!root) throw Error('Record not loaded '+document.getElementById('ioStatus').textContent);
  const box=root.querySelector('#winningPlays');
  const q=sel=>box.querySelector(sel);
  const row=root.querySelectorAll('.sd-row')[2];
  const label=q('.win-name')?.textContent;
  const face=q('.win-picture');
  const rect=face?.getBoundingClientRect();
  return {
    recorded: document.querySelector('#moveLog')?.textContent.includes(label),
    visible:!box.hidden, count:box.children.length, uid:q('.winning-play')?.dataset.uid,
    source:q('.win-source .win-seat')?.textContent, action:q('.win-target .win-role')?.textContent,
    sourceRole:q('.win-source .win-role')?.textContent, targets:box.querySelectorAll('.win-target strong').length,
    label, seats:[...root.querySelectorAll('.sd-head')].map(e=>e.textContent),
    correctWinner:row.querySelector('.sd-head').textContent.includes(q('.win-target strong')?.textContent.replace(/^#\d+ /,'') || '-'),
    marked:root.querySelectorAll('.sd-tiles .winning-tile').length,
    size:row.querySelectorAll('.sd-tiles .mj-tile-sm').length, expected:h.players[2].hand.length+(h.players[2].flowers?.length||0),
    visibleTile:!!face?.querySelector('svg') && rect.width>=40 && rect.bottom<innerHeight &&
      face.contains(document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2)),
    overflow:box.scrollWidth>box.clientWidth+1
  };
}

export async function checkWins({url,openTab,watchErrors}) {
  for (const offline of [false,true]) {
    const {client:c}=await openTab((offline?pathToFileURL(resolve('offline.html')).href:url)+'?lang=zh-TW');
    watchErrors(c,'wins');
    await new Promise(r=>setTimeout(r,450));
    for(const [width,height] of offline?[[390,844]]:[[1280,800],[390,844],[320,568]]) {
      await c.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<960});
      for (const mode of ['self','ron','multi','rob','prior','legacy','draw']) {
        const info=await c.eval('('+showResult+')('+JSON.stringify(mode)+')');
        const msg=width+' '+mode+' '+JSON.stringify(info);
        if (mode==='draw'||mode==='legacy') {
          assert.ok(!info.visible && !info.marked,msg);
          continue;
        }
        assert.ok(info.visible && info.visibleTile && !info.overflow && info.label && info.correctWinner,msg);
        assert.ok(info.recorded,msg);
        assert.equal(info.marked,mode==='multi'||mode==='prior'?2:1,msg);
        assert.equal(info.targets,info.marked,msg);
        assert.equal(info.count,mode==='prior'?2:1,msg);
        if (mode==='self'||mode==='eight') {
          assert.ok(!info.source && info.size===info.expected,msg);
          if (mode==='self') assert.ok(info.uid==='0' && info.action==='自摸',msg);
        } else {
          assert.ok(info.seats[1].includes(info.source) && info.size===info.expected+1,msg);
          if (mode==='rob') assert.match(info.action,/搶槓/,msg);
          else assert.equal(info.sourceRole,mode==='seven'?'花牌來源':'放槍',msg);
        }
        if (!offline && process.env.MJ_SHOTS && width===390 && ['self','ron','multi'].includes(mode)) {
          const {data}=await c.send('Page.captureScreenshot',{format:'png'});
          await writeFile(join(process.env.MJ_SHOTS,'sichuan-win-'+mode+'.png'),Buffer.from(data,'base64'));
        }
      }
    }
    c.close();
  }
}
