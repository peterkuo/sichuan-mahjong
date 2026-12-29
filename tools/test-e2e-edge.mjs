// Gate 6: Real Headless Chrome CDP Dual-Viewport, Swap-3/Dingque Flow, P2P, Offline, Chaos & Liveness
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, join } from 'node:path';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAllowedPreviewFile } from './preview.mjs';

const CHROME_PATHS = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
];
const BROWSER = CHROME_PATHS.find(p => existsSync(p));
if (!BROWSER) throw new Error('No Chromium/Chrome binary found for E2E.');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml'
};

function startStaticServer(rootDir) {
  const server = createServer(async (req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    const file = p === '/' ? 'index.html' : p.slice(1);
    if (isAllowedPreviewFile(file)) {
      try {
        const data = await readFile(join(rootDir, file));
        res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(data);
        return;
      } catch { /* fallthrough */ }
    }
    res.writeHead(404).end();
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r({ server, url: `http://127.0.0.1:${server.address().port}/` })));
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { res, rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('Eval error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result?.value;
  }
  close() { try { this.ws.close(); } catch { /* ignore */ } }
}

const wait = ms => new Promise(r => setTimeout(r, ms));
const rootDir = resolve('.');
const { server, url } = await startStaticServer(rootDir);
const userData = mkdtempSync(join(tmpdir(), 'scmj-edge-'));
const debugPort = 9400 + Math.floor(Math.random() * 400);
const proc = spawn(BROWSER, [
  '--headless=new', '--disable-gpu', '--no-sandbox',
  `--remote-debugging-port=${debugPort}`,
  `--user-data-dir=${userData}`,
  'about:blank'
], { stdio: 'ignore' });

async function getJSON(u) {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(u); if (r.ok) return r.json(); } catch { /* retry */ }
    await wait(150);
  }
  throw new Error('CDP endpoint timeout: ' + u);
}

// Check the actual random start before loading a player-dealer record for discard and layout tests.
async function checkOpening(client) {
  for (let i = 0; i < 80; i++) {
    if (await client.eval(`Boolean(window.ScmjApp?.getState().phase && document.querySelector('#playerHand .tile-btn'))`)) break;
    await wait(100);
  }
  const start = await client.eval(`(() => {
    const state = window.ScmjApp.getState();
    return { seat: state.dealerSeat, actual: state.handCount, count: document.querySelectorAll('#playerHand .tile-btn').length };
  })()`);
  assert.ok(Number.isInteger(start.seat) && start.seat >= 0 && start.seat < 4);
  if (start.actual != null) assert.equal(start.count, start.actual);
  assert.ok([13, 14].includes(start.count), "Invalid solo hand size");
  if (start.seat === 0) assert.equal(start.count, 14);
}

async function loadDealerRecord(client) {
  await checkOpening(client);
  const dealer = await client.eval(`(() => {
    const core = window.ScmjCore;
    const hand = core.createNewHand({ seed: 251, dealerSeat: 0, initialDealerSeat: 0 });
    document.getElementById('ioTextarea').value = core.exportRecordText(hand);
    document.getElementById('ioImportBtn').click();
    return window.ScmjApp.getState().dealerSeat;
  })()`);
  assert.equal(dealer, 0, 'Imported dealer must not be redrawn');
}

async function openTab(targetUrl) {
  const res = await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(targetUrl)}`, { method: 'PUT' });
  const info = await res.json();
  const c = new CDPClient(info.webSocketDebuggerUrl);
  await c.ready;
  await c.send('Runtime.enable');
  await c.send('Page.enable');
  await c.send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => {});
  await c.send('Page.setDownloadBehavior', { behavior: 'deny' }).catch(() => {});
  return { client: c, id: info.id };
}

try {
  await getJSON(`http://127.0.0.1:${debugPort}/json/version`);
  const errors = [];
  function watchErrors(client, label) {
    client.ws.addEventListener('message', ev => {
      const m = JSON.parse(ev.data);
      if (m.method === 'Runtime.exceptionThrown') errors.push(`[${label}] exception: ${m.params?.exceptionDetails?.text}`);
      if (m.method === 'Runtime.consoleAPICalled' && m.params?.type === 'error') errors.push(`[${label}] console.error: ${JSON.stringify(m.params.args)}`);
    });
  }

  // ---- 1. Desktop 1280x800: Swap-3 -> Dingque -> Two-Tap Discard -> Undo/Forward -> Eval -> QR -> IO -> Liveness ----
  const desk = await openTab(url + '?lang=zh-TW');
  watchErrors(desk.client, 'desktop');
  await desk.client.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await wait(700);
  await loadDealerRecord(desk.client);

  const dInfo = await desk.client.eval(`({
    lang: document.documentElement.lang,
    version: document.getElementById('version')?.textContent,
    overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    hasSide: getComputedStyle(document.querySelector('.pane-side')).display !== 'none',
    mobileTabsHidden: getComputedStyle(document.querySelector('.mobile-tabs')).display === 'none',
    tableTop: document.querySelector('.pane-table').getBoundingClientRect().top,
    topbarTop: document.querySelector('.topbar').getBoundingClientRect().top,
    topbarRightOfTable: document.querySelector('.topbar').getBoundingClientRect().left >= document.querySelector('.pane-table').getBoundingClientRect().right - 2,
    tileWidth: document.querySelector('#playerHand .tile-btn').getBoundingClientRect().width,
    seat0Text: document.getElementById('seat0Name')?.textContent,
    sb0Text: document.querySelector('#scoreboardGrid .sb-name')?.textContent,
    evalPillTag: document.getElementById('evalStatusTag')?.tagName,
    handSvgCount: document.querySelectorAll('#playerHand svg.mj-svg').length,
    undoText: document.getElementById('undoBtn')?.textContent,
    fwdText: document.getElementById('redoBtn')?.textContent,
    trackerCells: document.querySelectorAll('#tileMatrix .tm-cell').length,
    phase: window.ScmjApp.getState().phase,
    swapBarVisible: !document.getElementById('swapBar').hidden,
    moreAppsHref: document.getElementById('moreAppsLink')?.href,
    feedbackHref: document.getElementById('feedbackLink')?.href
  })`);
  assert.equal(dInfo.lang, 'zh-TW');
  assert.match(dInfo.version, /^v\d{3,} by TaiOne$/);
  assert.equal(dInfo.overflow, false, 'Desktop horizontal overflow!');
  assert.equal(dInfo.hasSide, true);
  assert.equal(dInfo.mobileTabsHidden, true);
  assert.ok(Math.abs(dInfo.tableTop - dInfo.topbarTop) <= 6, `Desktop table must align with top edge of topbar (tableTop=${dInfo.tableTop}, topbarTop=${dInfo.topbarTop})`);
  assert.equal(dInfo.topbarRightOfTable, true, 'Desktop topbar must be tucked inside right sidebar');
  assert.ok(dInfo.tileWidth >= 52, `Desktop hand tile width (${dInfo.tileWidth}px) should scale up generously`);
  assert.match(dInfo.seat0Text, /南家/, 'Player seat must show compass direction (南家（你）)');
  assert.match(dInfo.sb0Text, /南家/, 'Scoreboard must show player compass direction');
  assert.equal(dInfo.evalPillTag, 'BUTTON', '#evalStatusTag must be a real <button>, not a fake <span> pill');
  assert.equal(dInfo.handSvgCount, 14, 'Dealer starts with 14 SVG tiles');
  assert.match(dInfo.undoText, /悔棋/);
  assert.match(dInfo.fwdText, /前進/);
  assert.doesNotMatch(dInfo.fwdText, /重做/);
  assert.equal(dInfo.trackerCells, 27, 'Sichuan tracker must show 27 tile types');
  assert.equal(dInfo.phase, 'swap');
  assert.equal(dInfo.swapBarVisible, true);
  assert.equal(dInfo.moreAppsHref, 'https://peterkuo.github.io/webApps/');
  assert.match(dInfo.feedbackHref, /https:\/\/peterkuo\.github\.io\/webApps\/feedback\/\?app=sichuan-mahjong/);

  // Complete Swap-Three -> verify Undo works in Solo -> Dingque -> verify Undo works in Solo -> Playing flow!
  await desk.client.eval(`document.getElementById('swapRecBtn').click()`);
  await wait(100);
  assert.equal(await desk.client.eval(`window.ScmjApp.getState().swapDraftLen`), 3);
  await desk.client.eval(`document.getElementById('swapConfirmBtn').click()`);
  await wait(350);
  assert.equal(await desk.client.eval(`window.ScmjApp.getState().phase`), 'dingque');
  // Undo after Swap-Three must return to swap phase even after AI auto-submitted!
  await desk.client.eval(`document.getElementById('undoBtn').click()`);
  await wait(120);
  assert.equal(await desk.client.eval(`window.ScmjApp.getState().phase`), 'swap', 'Solo Swap-Three must be undoable!');
  await desk.client.eval(`document.getElementById('redoBtn').click()`);
  await wait(150);
  assert.equal(await desk.client.eval(`window.ScmjApp.getState().phase`), 'dingque');
  await desk.client.eval(`document.getElementById('dqBtn0').click()`);
  await wait(350);
  assert.equal(await desk.client.eval(`window.ScmjApp.getState().phase`), 'playing');
  // Undo after Dingque must return to dingque phase!
  await desk.client.eval(`document.getElementById('undoBtn').click()`);
  await wait(120);
  assert.equal(await desk.client.eval(`window.ScmjApp.getState().phase`), 'dingque', 'Solo Dingque must be undoable!');
  await desk.client.eval(`document.getElementById('redoBtn').click()`);
  await wait(150);
  assert.equal(await desk.client.eval(`window.ScmjApp.getState().phase`), 'playing');

  // Verify void badges visible on all 4 seats
  const voidVisibleCount = await desk.client.eval(`[0,1,2,3].filter(i => !document.getElementById('seat'+i+'Void').hidden).length`);
  assert.equal(voidVisibleCount, 4, 'All 4 seats must display their void suit badge!');

  // Two-tap discard
  await desk.client.eval(`document.querySelector('#playerHand .tile-btn').click()`);
  await wait(100);
  assert.ok(await desk.client.eval(`window.ScmjApp.getState().selected !== null`));
  await desk.client.eval(`document.getElementById('discardBtn').click()`);
  await wait(120);
  const undoD = await desk.client.eval(`window.ScmjApp.getState().undoDepth`);
  assert.ok(undoD >= 1);
  await desk.client.eval(`document.getElementById('undoBtn').click()`);
  await wait(100);
  await desk.client.eval(`document.getElementById('redoBtn').click()`);
  await wait(100);

  // Eval toggle via main toolbar button AND #evalStatusTag pill button
  await desk.client.eval(`document.getElementById('evalToggleBtn').click()`);
  await wait(150);
  assert.equal(await desk.client.eval(`document.getElementById('paneSide').dataset.sideTab`), 'eval');
  assert.equal(await desk.client.eval(`document.getElementById('evalStatusTag').getAttribute('aria-pressed')`), 'true');
  await desk.client.eval(`document.getElementById('evalStatusTag').click()`);
  await wait(100);
  assert.equal(await desk.client.eval(`document.getElementById('evalStatusTag').getAttribute('aria-pressed')`), 'false', '#evalStatusTag click must toggle eval off');
  await desk.client.eval(`document.getElementById('evalStatusTag').click()`);
  await wait(100);
  assert.equal(await desk.client.eval(`document.getElementById('evalStatusTag').getAttribute('aria-pressed')`), 'true', '#evalStatusTag click must toggle eval back on');

  // Hit-test visible hand tiles (ensure zero occlusion)
  const hitCheck = await desk.client.eval(`(() => {
    const btns = [...document.querySelectorAll('#playerHand .tile-btn')];
    const missed = btns.filter(b => {
      const r = b.getBoundingClientRect();
      const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height * 0.72);
      return !el || (el !== b && !b.contains(el));
    });
    return { total: btns.length, missed: missed.length };
  })()`);
  assert.equal(hitCheck.missed, 0, `Hand tile hit-test occluded: ${hitCheck.missed}/${hitCheck.total}`);

  // Mode badge clickable button opens #modeDialog
  await desk.client.eval(`document.getElementById('modeBadge').click()`);
  await wait(80);
  assert.equal(await desk.client.eval(`document.getElementById('modeDialog').open`), true, '#modeBadge must open modeDialog');
  await desk.client.eval(`document.getElementById('modeDialog').close()`);

  // Result overlay × close button dismisses overlay
  await desk.client.eval(`(() => {
    const ov = document.getElementById('roundResult');
    ov.hidden = false;
    document.getElementById('resultDismissBtn').click();
  })()`);
  await wait(80);
  assert.equal(await desk.client.eval(`document.getElementById('roundResult').hidden`), true, '#resultDismissBtn must close roundResult overlay');

  // New Round two-tap confirmation guard during active play (R099)
  const beforeNewPhase = await desk.client.eval(`window.ScmjApp.getState().phase`);
  await desk.client.eval(`document.getElementById('newRoundBtn').click()`);
  await wait(100);
  assert.equal(await desk.client.eval(`window.ScmjApp.getState().phase`), beforeNewPhase, 'First tap on New Round during play must arm confirmation without wiping hand');
  assert.equal(await desk.client.eval(`document.getElementById('newRoundBtn').classList.contains('confirm-arm')`), true);

  // Tile index toggle inside Help dialog (consolidated single source of truth)
  await desk.client.eval(`document.getElementById('help').click()`);
  await wait(80);
  await desk.client.eval(`document.getElementById('helpIndexToggle').click()`);
  await wait(80);
  assert.equal(await desk.client.eval(`document.getElementById('helpIndexToggle').checked`), false);
  await desk.client.eval(`document.getElementById('helpIndexToggle').click()`);
  await desk.client.eval(`document.getElementById('helpDialog').close()`);

  // Share QR SVG
  await desk.client.eval(`document.getElementById('shareBtn').click()`);
  await wait(180);
  const qrCheck = await desk.client.eval(`(() => {
    const svg = document.querySelector('#shareQrBox svg');
    if (!svg) return { ok: false };
    const r = svg.getBoundingClientRect();
    return { ok: r.width >= 100 && r.height >= 100 && !!svg.querySelector('path'), w: r.width, h: r.height };
  })()`);
  assert.equal(qrCheck.ok, true, 'QR <svg> must render visibly');
  await desk.client.eval(`document.getElementById('shareDialog').close()`);

  // #ioDialog export + paste restore
  await desk.client.eval(`document.getElementById('ioBtn').click()`);
  await wait(120);
  assert.match(await desk.client.eval(`document.getElementById('ioTextarea').value`), /^SICHUAN-MAHJONG-RECORD v1/);
  await desk.client.eval(`document.getElementById('ioImportBtn').click()`);
  await wait(120);

  // Dialog Liveness Audit
  for (const [id, expr] of [
    ['puzzleBtn', `document.getElementById('puzzleDialog').open`],
    ['modeBtn', `document.getElementById('modeDialog').open`],
    ['help', `document.getElementById('helpDialog').open`]
  ]) {
    await desk.client.eval(`document.querySelectorAll('dialog[open]').forEach(d=>d.close()); document.getElementById('${id}').click()`);
    await wait(100);
    assert.equal(await desk.client.eval(expr), true, `Button #${id} failed`);
    await desk.client.eval(`document.querySelectorAll('dialog[open]').forEach(d=>d.close())`);
  }

  // Verify Online Lobby lives inside Mode menu and not on solo home screen
  const lobbyCheck = await desk.client.eval(`(() => {
    const homeP2P = [...document.querySelectorAll('.topbar button, .side-toolbar button')].some(b => /p2p|連線/i.test(b.textContent || ''));
    document.getElementById('modeBtn').click();
    const title = document.querySelector('#p2pLobbyBox .p2p-lobby-title')?.textContent || '';
    document.querySelector('#modeSegRow [data-mode="p2p"]').click();
    const vis = !document.getElementById('p2pLobbyBox').hidden;
    document.getElementById('modeDialog').close();
    return { homeP2P, title, vis };
  })()`);
  assert.equal(lobbyCheck.homeP2P, false, 'Solo screen must not expose P2P button outside Mode menu');
  assert.ok(lobbyCheck.title.includes('連線大廳'), 'Mode dialog P2P box must have Online Lobby heading');
  assert.equal(lobbyCheck.vis, true, 'Online Lobby must open when P2P mode is selected');

  // Verify R163 eye-care shell theme swatches + dark-mode tracker separation + custom color contrast
  await desk.client.eval(`document.getElementById('sideTabTracker').click(); document.getElementById('help').click();`);
  await wait(120);
  const darkCheck = await desk.client.eval(`(() => {
    document.querySelector('#helpShellSwatches [data-swatch="pineDark"]').click();
    const cs = getComputedStyle(document.documentElement);
    const cellBg = getComputedStyle(document.querySelector('#tileMatrix .tm-cell')).backgroundColor;
    const tileRectFill = document.querySelector('#playerHand svg.mj-svg rect')?.getAttribute('fill');
    return { shell: document.documentElement.dataset.shell, tone: document.documentElement.dataset.themeTone, bg: cs.getPropertyValue('--bg').trim(), cellBg, tileRectFill };
  })()`);
  assert.equal(darkCheck.shell, 'pineDark');
  assert.equal(darkCheck.tone, 'dark');
  assert.equal(darkCheck.bg, '#17211d');
  assert.notEqual(darkCheck.cellBg, 'rgb(255, 255, 255)', 'Dark mode 27-tile tracker cell must not stay pure white');
  assert.ok(darkCheck.tileRectFill && darkCheck.tileRectFill !== '#17211d', 'Mahjong tile face must remain light high-contrast');
  await desk.client.eval(`(() => {
    const inp = document.getElementById('helpShellColor');
    inp.value = '#334433';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const customTone = await desk.client.eval(`({ shell: document.documentElement.dataset.shell, tone: document.documentElement.dataset.themeTone })`);
  assert.equal(customTone.shell, 'custom');
  assert.equal(customTone.tone, 'dark');
  await desk.client.eval(`document.querySelector('#helpShellSwatches [data-swatch="warm"]').click(); document.getElementById('helpDialog').close();`);

  // ---- 2. Mobile 390x844: 2-row hand, 4 tabs, 0px overflow ----
  const mob = await openTab(url + '?lang=zh-TW');
  watchErrors(mob.client, 'mobile');
  await mob.client.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await wait(650);
  await loadDealerRecord(mob.client);
  await mob.client.eval(`window.ScmjApp.loadPuzzle('sc1-clear-void')`);
  await wait(200);
  const mobHand = await mob.client.eval(`({
    rows: document.querySelectorAll('#playerHand .hand-row').length,
    tiles: document.querySelectorAll('#playerHand .tile-btn').length,
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    actMinH: Math.min(...[...document.querySelectorAll('.hand-actions .act-btn')].filter(b => !b.hidden).map(b => b.getBoundingClientRect().height)),
    tabMinH: Math.min(...[...document.querySelectorAll('.mobile-tabs .tab-btn')].map(b => b.getBoundingClientRect().height)),
    iconMinH: Math.min(...[...document.querySelectorAll('.topbar .icon-btn')].map(b => b.getBoundingClientRect().height))
  })`);
  assert.equal(mobHand.rows, 2, 'Mobile 14-tile hand must render in 2 rows!');
  assert.equal(mobHand.tiles, 14);
  assert.ok(mobHand.overflow <= 0, `Mobile overflow: ${mobHand.overflow}px`);
  assert.ok(mobHand.actMinH >= 44, `Mobile .act-btn height ${mobHand.actMinH} < 44px`);
  assert.ok(mobHand.tabMinH >= 44, `Mobile .tab-btn height ${mobHand.tabMinH} < 44px`);
  assert.ok(mobHand.iconMinH >= 44, `Mobile .icon-btn height ${mobHand.iconMinH} < 44px`);

  for (const tabId of ['tabTracker', 'tabRecord', 'tabEval', 'tabTable']) {
    await mob.client.eval(`document.getElementById('${tabId}').click()`);
    await wait(120);
    const ov = await mob.client.eval(`document.documentElement.scrollWidth - window.innerWidth`);
    assert.ok(ov <= 0, `Mobile ${tabId} overflow: ${ov}px`);
  }

  // ---- 3. Corrupted localStorage resilience ----
  await mob.client.eval(`localStorage.setItem('sichuan-mahjong:state:v1', '{BROKEN_JSON!!!'); location.reload()`);
  await wait(550);
  assert.equal(await mob.client.eval(`!document.getElementById('fatalOverlay').hidden`), false);

  // ---- 4. Extreme locales: de (longest) & ar (RTL) ----
  for (const [loc, expectDir] of [['de', 'ltr'], ['ar', 'rtl']]) {
    const lt = await openTab(url + '?lang=' + loc);
    watchErrors(lt.client, 'locale-' + loc);
    await lt.client.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await wait(450);
    const lInfo = await lt.client.eval(`({ dir: document.documentElement.dir, overflow: document.documentElement.scrollWidth - window.innerWidth })`);
    assert.equal(lInfo.dir, expectDir);
    assert.ok(lInfo.overflow <= 0, `Locale ${loc} overflow: ${lInfo.overflow}px`);
    lt.client.close();
  }

  // ---- 5. Multi-tab local P2P (Host + Guest1 + Guest2 + Spectator) ----
  const host = await openTab(url + '?lang=en');
  const guest = await openTab(url + '?lang=en');
  const guest2 = await openTab(url + '?lang=en');
  const spec = await openTab(url + '?lang=en');
  watchErrors(host.client, 'p2p-host');
  watchErrors(guest.client, 'p2p-guest1');
  watchErrors(guest2.client, 'p2p-guest2');
  watchErrors(spec.client, 'p2p-spec');
  await wait(450);
  await host.client.eval(`window.ScmjApp.startLocalP2P({ isHost: true, roomCode: 'SC77', role: 'player' })`);
  await wait(1100);
  await guest.client.eval(`window.ScmjApp.startLocalP2P({ isHost: false, roomCode: 'SC77', role: 'player' })`);
  await wait(450);
  await guest2.client.eval(`window.ScmjApp.startLocalP2P({ isHost: false, roomCode: 'SC77', role: 'player' })`);
  await wait(450);
  await spec.client.eval(`window.ScmjApp.startLocalP2P({ isHost: false, roomCode: 'SC77', role: 'spectator' })`);
  await wait(500);
  const hSt = await host.client.eval(`window.ScmjApp.getState()`);
  const gSt = await guest.client.eval(`window.ScmjApp.getState()`);
  const g2St = await guest2.client.eval(`window.ScmjApp.getState()`);
  const spSt = await spec.client.eval(`window.ScmjApp.getState()`);
  assert.equal(hSt.room, 'SC77');
  assert.equal(gSt.room, 'SC77');
  for (const [tab, player] of [[guest, gSt], [guest2, g2St]]) {
    const who = await tab.client.eval("document.getElementById('seat0Name')?.textContent");
    assert.equal(who, ['South', 'West', 'North', 'East'][player.p2pSeat] + ' (You)');
  }
  const drawnSeats = [0, gSt.p2pSeat, g2St.p2pSeat];
  assert.equal(new Set(drawnSeats).size, 3, 'Three distinct human seats');
  assert.ok(drawnSeats.every(n => Number.isInteger(n) && n >= 0 && n < 4));
  assert.deepEqual(hSt.seatTypes, [0, 1, 2, 3].map(n => drawnSeats.includes(n) ? 'human' : 'ai'));
  assert.equal(gSt.ownValidTileCount, 13 + Number(gSt.p2pSeat === hSt.dealerSeat), 'Dealer receives the extra tile');
  assert.equal(g2St.ownValidTileCount, 13 + Number(g2St.p2pSeat === hSt.dealerSeat), 'Dealer receives the extra tile');
  assert.equal(gSt.otherConcealedNonMaskedCount, 0, 'Guest 1 must NEVER receive other concealed tiles');
  assert.equal(g2St.otherConcealedNonMaskedCount, 0, 'Guest 2 must NEVER receive other concealed tiles');
  assert.equal(gSt.wallArrayLen, 0, 'Guest 1 must NEVER receive wall tiles');
  assert.equal(g2St.wallArrayLen, 0, 'Guest 2 must NEVER receive wall tiles');
  assert.equal(spSt.p2pRole, 'spectator');
  assert.equal(spSt.ownValidTileCount, 0, 'Spectator must NEVER receive concealed tiles');
  assert.equal(spSt.otherConcealedNonMaskedCount, 0, 'Spectator must NEVER receive other concealed tiles');
  assert.equal(spSt.wallArrayLen, 0, 'Spectator must NEVER receive wall tiles');

  // ---- 5b. #room= deep link prefill check ----
  const roomTab = await openTab(url + '?lang=zh-TW#room=ab12');
  watchErrors(roomTab.client, 'room-deeplink');
  await wait(450);
  const roomDeep = await roomTab.client.eval(`({
    dialogOpen: document.getElementById('modeDialog').open,
    roomVal: document.getElementById('joinRoomInput').value,
    lobbyVisible: !document.getElementById('p2pLobbyBox').hidden
  })`);
  assert.equal(roomDeep.dialogOpen, true, '#room= deep link must open mode dialog');
  assert.equal(roomDeep.roomVal, 'AB12', '#room= deep link must prefill normalized room code');
  assert.equal(roomDeep.lobbyVisible, true, '#room= deep link must show P2P lobby');
  roomTab.client.close();

  // ---- 6. Standalone offline.html (file://) check ----
  const offUrl = 'file:///' + join(rootDir, 'offline.html').replaceAll('\\', '/');
  const off = await openTab(offUrl);
  watchErrors(off.client, 'offline');
  await wait(450);
  await loadDealerRecord(off.client);
  assert.equal(await off.client.eval(`document.querySelectorAll('#playerHand svg.mj-svg').length`), 14);

  assert.equal(errors.length, 0, 'Browser errors detected:\n' + errors.join('\n'));
  console.log(`PASS e2e-edge: desktop(1280x800)=0px, mobile(390x844)=${mobHand.overflow}px (2-row 14 tiles, 4 tabs), swap3+dingque=OK, voidBadges=4/4, qr=${qrCheck.w}x${qrCheck.h}, undo/redo/io=OK, liveness=OK, chaos-ls=OK, de/ar=OK, p2p-4tab-privacy=OK, offline-file=OK, errors=0`);
  desk.client.close(); mob.client.close(); host.client.close(); guest.client.close(); guest2.client.close(); spec.client.close(); off.client.close();
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  try { proc.kill('SIGKILL'); } catch { /* ignore */ }
  server.close();
  await wait(250);
  try { rmSync(userData, { recursive: true, force: true }); } catch { /* ignore */ }
  process.exit(process.exitCode || 0);
}
