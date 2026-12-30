/*
 * Sichuan Bloody Battle Mahjong — Main Application Controller.
 * Covers:
 *   - 4 Play Modes: Solo vs AI, Pass & Play (anti-peek curtain covering Swap/Dingque/Play),
 *     Online P2P (WebRTC / BroadcastChannel + Spectator), Curated Puzzles
 *   - Interactive Swap-Three (same-suit 3 tiles) & Mandatory Dingque (void suit badges on every seat)
 *   - Bloody Battle loop (winners settle & lock; continues until 3 win or wall=0)
 *   - Real-time Wind & Rain kong payouts + Flower Pig / Max Wait / Tax Refund audit overlay
 *   - Two-tap discard anti-misclick + river/meld matching-tile highlight + void tile warnings
 *   - 27-Tile tracker matrix + "◎ Eval" (Swap-3, Dingque, discard shanten/ukeire/void-aware risk)
 *   - Undo/Forward rule (instant vs AI; consent dialog vs human)
 *   - 108-tile Mental Poker SRA proof badge + #ioDialog + Share QR SVG + 18 locales + fatal escape hatch
 * MIT License (c) 2026 TaiOne.
 */
(() => {
  'use strict';

  const T = window.MahjongTiles;
  const C = window.ScmjCore;
  const AI = window.ScmjAI;
  const MP = window.MentalPoker;
  const P2P = window.ScmjP2P || null;

  const STORAGE_KEY = 'sichuan-mahjong:state:v1';
  const SCHEMA_VERSION = 1;
  const RTL_LANGS = new Set(['ar']);

  function loadPrefs() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const obj = JSON.parse(raw);
      if (!obj || obj.schemaVersion !== SCHEMA_VERSION) return null;
      return obj;
    } catch {
      return null;
    }
  }

  function savePrefs() {
    try {
      const payload = {
        schemaVersion: SCHEMA_VERSION,
        lang: prefs.lang,
        felt: prefs.felt,
        shellTheme: prefs.shellTheme,
        shellCustomColor: prefs.shellCustomColor,
        showIndex: prefs.showIndex,
        pace: prefs.pace,
        aiLevel: prefs.aiLevel,
        rules: prefs.rules,
        scoresSolo: prefs.scoresSolo,
        scoresMulti: prefs.scoresMulti
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch { /* ignore storage errors */ }
  }

  const saved = loadPrefs();
  const prefs = {
    lang: saved?.lang || 'auto',
    felt: saved?.felt || 'pine',
    shellTheme: saved?.shellTheme || 'warm',
    shellCustomColor: saved?.shellCustomColor || '#e6dfd3',
    showIndex: saved?.showIndex !== undefined ? Boolean(saved.showIndex) : true,
    pace: ['normal', 'slow', 'fast'].includes(saved?.pace) ? saved.pace : 'normal',
    aiLevel: saved?.aiLevel >= 1 && saved?.aiLevel <= 6 ? Number(saved.aiLevel) : 3,
    rules: C.normalizeRules(saved?.rules || C.DEFAULT_RULES),
    scoresSolo: Array.isArray(saved?.scoresSolo) && saved.scoresSolo.length === 4 ? saved.scoresSolo : [0, 0, 0, 0],
    scoresMulti: Array.isArray(saved?.scoresMulti) && saved.scoresMulti.length === 4 ? saved.scoresMulti : [0, 0, 0, 0]
  };

  let state = null;
  let playMode = 'solo'; // 'solo' | 'local' | 'p2p'
  let seatTypes = ['human', 'ai', 'ai', 'ai'];
  let seatLevels = [3, 3, 3, 3];
  let assistPolicy = 'off'; // 'off' | 'all' | 'seat0'
  let evalEnabled = false;
  let viewingSeat = 0;
  let selectedTileUid = null;
  let swapDraft = [];
  let hintedTileUid = null;
  let activeTab = 'table';
  let activeSideTab = 'tracker';
  let aiTimer = null;
  let toastTimer = null;
  let visualTimer = null;
  let lastVisualRoundKey = '';
  let lastVisualLogLen = 0;
  let activeDiscardPop = null;
  let activeCallout = null;
  let freshMeldRef = null;
  let lastActionWasMeld = false;
  let pendingUndoResolver = null;
  let pendingUndoDecliner = null;
  let resultDismissed = false;
  let newRoundArmed = false;
  let newRoundArmTimer = null;
  let activeTransport = null;
  let controllerEpoch = 0;
  let syncSeq = 0;
  let lastRemoteSyncSeq = -1;
  let p2pRole = 'player';
  let p2pRoomCode = null;
  let p2pSeat = 0;
  let p2pConnectedPeers = 0;
  const p2pPeers = new Map(); // host-only: peerId -> { seat, role }
  let currentRoundProof = null;

  const $ = id => document.getElementById(id);

  function getActiveLang() {
    if (prefs.lang && prefs.lang !== 'auto' && messages[prefs.lang]) return prefs.lang;
    return detectLanguage(navigator.languages, navigator.language);
  }

  function t(key, vars) {
    const lang = getActiveLang();
    const dict = messages[lang] || messages.en;
    let str = dict[key] !== undefined ? dict[key] : (messages.en[key] !== undefined ? messages.en[key] : key);
    if (vars) {
      for (const [k, v] of Object.entries(vars)) str = str.replaceAll('{' + k + '}', String(v));
    }
    return str;
  }

  function suitName(s) {
    return t(s === 0 ? 'suitMan' : s === 1 ? 'suitPin' : 'suitSou');
  }

  function showToast(msg) {
    const el = $('appToast');
    if (!el) return;
    el.textContent = msg;
    try {
      if (typeof el.showPopover === 'function') {
        if (!el.matches(':popover-open')) el.showPopover();
      } else {
        el.hidden = false;
      }
    } catch {
      el.hidden = false;
    }
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      try {
        if (typeof el.hidePopover === 'function' && el.matches(':popover-open')) el.hidePopover();
        else el.hidden = true;
      } catch {
        el.hidden = true;
      }
    }, 1900);
  }

  const SHELL_PRESETS = {
    warm: { tone: 'light', bg: '#f4f1e8' },
    parchment: { tone: 'light', bg: '#ded8ca' },
    moss: { tone: 'light', bg: '#d1ddd5' },
    stone: { tone: 'light', bg: '#d7dcd9' },
    pineDark: { tone: 'dark', bg: '#17211d' },
    walnut: { tone: 'dark', bg: '#1e1b18' }
  };
  const SHELL_CUSTOM_VARS = ['--bg', '--surface', '--surface-2', '--line', '--ink', '--muted', '--accent', '--accent-ink', '--danger'];

  function parseHexColor(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return null;
    const v = parseInt(m[1], 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  }
  function rgbToHex(rgb) {
    return '#' + rgb.map(n => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')).join('');
  }
  function mixRgb(a, b, ratio) {
    return [a[0] + (b[0] - a[0]) * ratio, a[1] + (b[1] - a[1]) * ratio, a[2] + (b[2] - a[2]) * ratio];
  }
  function relLum(rgb) {
    const f = c => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
  }
  function contrastRatio(a, b) {
    const l1 = relLum(a), l2 = relLum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }
  function applyShellTheme() {
    const root = document.documentElement;
    const theme = prefs.shellTheme || 'warm';
    const customHex = parseHexColor(prefs.shellCustomColor) ? prefs.shellCustomColor : '#e6dfd3';
    for (const v of SHELL_CUSTOM_VARS) root.style.removeProperty(v);
    let metaBg = '#f4f1e8';
    if (theme === 'custom') {
      const bg = parseHexColor(customHex);
      const isDark = relLum(bg) < 0.25;
      const white = [255, 255, 255];
      const black = [0, 0, 0];
      const surface = isDark ? mixRgb(bg, white, 0.065) : mixRgb(bg, white, relLum(bg) > 0.78 ? 0.55 : 0.28);
      const surface2 = isDark ? mixRgb(bg, white, 0.13) : mixRgb(bg, black, 0.075);
      const line = isDark ? mixRgb(bg, white, 0.26) : mixRgb(bg, black, 0.18);
      let ink = isDark ? [237, 244, 240] : [22, 24, 21];
      if (contrastRatio(ink, bg) < 7 || contrastRatio(ink, surface) < 7) {
        ink = contrastRatio(white, bg) >= contrastRatio(black, bg) ? white : black;
      }
      const tone = relLum(ink) > 0.5 ? 'dark' : 'light';
      let muted = mixRgb(ink, surface, 0.28);
      if (contrastRatio(muted, surface) < 4.8) muted = mixRgb(ink, surface, 0.16);
      root.dataset.shell = 'custom';
      root.dataset.themeTone = tone;
      root.style.setProperty('--bg', rgbToHex(bg));
      root.style.setProperty('--surface', rgbToHex(surface));
      root.style.setProperty('--surface-2', rgbToHex(surface2));
      root.style.setProperty('--line', rgbToHex(line));
      root.style.setProperty('--ink', rgbToHex(ink));
      root.style.setProperty('--muted', rgbToHex(muted));
      root.style.setProperty('--accent', tone === 'dark' ? '#83d4ad' : '#254a3c');
      root.style.setProperty('--accent-ink', tone === 'dark' ? '#102019' : '#f7f9f8');
      root.style.setProperty('--danger', tone === 'dark' ? '#ff8a80' : '#a8261c');
      metaBg = rgbToHex(bg);
    } else {
      const preset = SHELL_PRESETS[theme] || SHELL_PRESETS.warm;
      root.dataset.shell = SHELL_PRESETS[theme] ? theme : 'warm';
      root.dataset.themeTone = preset.tone;
      metaBg = preset.bg;
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', metaBg);
    const activeKey = theme === 'custom' ? 'custom' : (SHELL_PRESETS[theme] ? theme : 'warm');
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      const on = btn.dataset.swatch === activeKey;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-checked', String(on));
    });
    const customWrap = $('helpShellColor')?.closest('.shell-swatch-custom');
    if (customWrap) customWrap.classList.toggle('active', activeKey === 'custom');
    const customInp = $('helpShellColor');
    if (customInp) customInp.value = customHex;
  }

  function applyThemeAndIndex() {
    document.documentElement.dataset.felt = prefs.felt || 'pine';
    const hfs = $('helpFeltSelect');
    if (hfs) hfs.value = prefs.felt;
    const hit = $('helpIndexToggle');
    if (hit) hit.checked = prefs.showIndex;
    const hps = $('helpPaceSelect');
    if (hps) hps.value = prefs.pace || 'normal';
    applyShellTheme();
  }

  function getPaceConfig() {
    if (prefs.pace === 'slow') return { discard: 1500, claim: 1000, afterMeld: 1700, pop: 1500, callout: 1800 };
    if (prefs.pace === 'fast') return { discard: 340, claim: 240, afterMeld: 420, pop: 650, callout: 800 };
    return { discard: 1000, claim: 720, afterMeld: 1250, pop: 1050, callout: 1350 };
  }

  function clearVisualTimer() {
    if (visualTimer) { clearTimeout(visualTimer); visualTimer = null; }
  }

  function applyLanguage() {
    const lang = getActiveLang();
    document.documentElement.lang = lang;
    document.documentElement.dir = RTL_LANGS.has(lang) ? 'rtl' : 'ltr';
    document.title = t('appTitle');

    document.querySelectorAll('[data-text]').forEach(el => {
      const k = el.dataset.text;
      if (!k) return;
      if (k.startsWith('help') && k !== 'help') {
        el.innerHTML = t(k).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      } else {
        el.textContent = t(k);
      }
    });

    const verEl = $('version');
    if (verEl && typeof RELEASE === 'string') verEl.textContent = RELEASE + ' by TaiOne';

    const fb = $('feedbackLink');
    if (fb && typeof RELEASE === 'string') {
      fb.setAttribute('href', 'https://peterkuo.github.io/webApps/feedback/?app=sichuan-mahjong&v=' +
        encodeURIComponent(RELEASE) + '&lang=' + encodeURIComponent(lang));
    }

    const langSel = $('language');
    if (langSel) {
      if (langSel.options.length === 0) {
        const autoOpt = document.createElement('option');
        autoOpt.value = 'auto';
        langSel.append(autoOpt);
        for (const [code, dict] of Object.entries(messages)) {
          const opt = document.createElement('option');
          opt.value = code;
          opt.textContent = dict.name;
          langSel.append(opt);
        }
      }
      langSel.options[0].textContent = t('auto');
      langSel.value = prefs.lang;
    }

    const lvSel = $('levelSelect');
    if (lvSel) {
      if (lvSel.options.length === 0) {
        for (let lv = 1; lv <= 6; lv++) {
          const opt = document.createElement('option');
          opt.value = String(lv);
          lvSel.append(opt);
        }
      }
      for (let i = 0; i < 6; i++) lvSel.options[i].textContent = t('aiLevel', { n: i + 1 });
      lvSel.value = String(prefs.aiLevel);
    }

    const closeBtn = $('resultDismissBtn');
    if (closeBtn) closeBtn.setAttribute('aria-label', t('close'));

    const swatchKeys = {
      warm: 'shellWarm',
      parchment: 'shellParchment',
      moss: 'shellMoss',
      stone: 'shellStone',
      pineDark: 'shellPineDark',
      walnut: 'shellWalnut'
    };
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      const label = t(swatchKeys[btn.dataset.swatch] || 'shellWarm');
      if (label) { btn.setAttribute('aria-label', label); btn.title = label; }
    });
    const shellGrp = $('helpShellSwatches');
    if (shellGrp) shellGrp.setAttribute('aria-label', t('shellTheme'));
    const customLabel = $('helpShellColor')?.closest('.shell-swatch-custom');
    if (customLabel) customLabel.title = t('shellCustom');
    const customInp = $('helpShellColor');
    if (customInp) customInp.setAttribute('aria-label', t('shellCustom'));

    renderModeBadge();
    renderAll();
  }

  function renderModeBadge() {
    const b = $('modeBadge');
    if (b) {
      if (state && state.puzzleId) b.textContent = t('modePuzzle');
      else if (playMode === 'p2p') b.textContent = p2pRole === 'spectator' ? t('modeSpectate') : t('modeP2P');
      else if (playMode === 'local') b.textContent = t('modeLocal');
      else b.textContent = t('modeSolo');
    }
    const lvSel = $('levelSelect');
    if (lvSel) lvSel.hidden = playMode !== 'solo';
  }

  function seatCompassName(seat) {
    return [t('south'), t('west'), t('north'), t('east')][seat] || t('seatLabel', { n: seat + 1 });
  }

  function seatDisplayName(seat) {
    const dir = seatCompassName(seat);
    if (playMode === 'p2p') {
      if (p2pRole === 'spectator') return dir;
      if (seat === p2pSeat) return t('seatYou', { seat: dir });
      return dir;
    }
    if (playMode === 'local') return dir;
    return seat === 0 ? t('seatYou', { seat: dir }) : dir;
  }

  function isHumanSeat(seat) {
    if (playMode === 'p2p') return seatTypes[seat] === 'human';
    if (playMode === 'local') return seatTypes[seat] === 'human';
    return seat === 0;
  }

  function isLocalControlSeat(seat) {
    if (waitingForStart && activeTransport) return false;
    if (playMode === 'p2p') return p2pRole !== 'spectator' && seat === p2pSeat && seatTypes[seat] === 'human';
    return isHumanSeat(seat);
  }

  function getActiveScores() {
    return playMode === 'solo' ? prefs.scoresSolo : prefs.scoresMulti;
  }

  function isEvalAllowedForSeat(seat) {
    if (playMode === 'solo') return true;
    if (assistPolicy === 'all') return true;
    if (assistPolicy === 'seat0' && seat === 0) return true;
    return false;
  }

  function shortTileLabel(tIdx) {
    const lang = getActiveLang();
    if (lang === 'zh-TW' || lang === 'zh-CN' || lang === 'ja') return T.tileLabel(tIdx, true);
    return T.tileCode(tIdx);
  }

  function clearAiTimer() {
    if (aiTimer) { clearTimeout(aiTimer); aiTimer = null; }
  }

  function disarmNewRound() {
    newRoundArmed = false;
    if (newRoundArmTimer) { clearTimeout(newRoundArmTimer); newRoundArmTimer = null; }
    const btn = $('newRoundBtn');
    if (btn) {
      btn.classList.remove('confirm-arm');
      btn.textContent = t('newRound');
    }
  }

  function requestNewRound() {
    const inProgress = Boolean(state && state.phase !== 'ended' && (state.turnCount > 0 || state.phase === 'dingque'));
    if (!inProgress || newRoundArmed) {
      disarmNewRound();
      startNewHand({ rules: prefs.rules });
      return;
    }
    newRoundArmed = true;
    const btn = $('newRoundBtn');
    if (btn) {
      btn.classList.add('confirm-arm');
      btn.textContent = t('confirmNewBtn');
    }
    showToast(t('confirmNewRound'));
    if (newRoundArmTimer) clearTimeout(newRoundArmTimer);
    newRoundArmTimer = setTimeout(disarmNewRound, 3200);
  }

  function cleanup(opts) {
    const o = opts || {};
    controllerEpoch++;
    if (state) state.controllerEpoch = controllerEpoch;
    clearAiTimer();
    clearVisualTimer();
    disarmNewRound();
    pendingUndoResolver = null;
    pendingUndoDecliner = null;
    if (!o.keepToast && toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
    if (!o.keepTransport) {
      if (activeTransport) {
        try {
          if (o.voluntary) activeTransport.leaveVoluntarily();
          else activeTransport.close();
        } catch { /* ignore */ }
        activeTransport = null;
      }
      p2pPeers.clear();
      p2pConnectedPeers = 0;
      lastRemoteSyncSeq = -1;
    }
  }

  function isP2PGuest() {
    return playMode === 'p2p' && activeTransport && !activeTransport.isHost;
  }

  function sendToHost(payload) {
    if (activeTransport && activeTransport.hostPeerId) {
      activeTransport.sendTo(activeTransport.hostPeerId, payload);
    }
  }

  function startNewHand(opts) {
    if (playMode === 'p2p' && activeTransport && !activeTransport.isHost) { showToast(t('waitHost')); return; }
    stopThrow();
    cleanup({ keepTransport: true, keepToast: true });
    const o = { ...opts };
    const continuing = o.keepScores && state;
    const initialDealerSeat = continuing ? (state.initialDealerSeat ?? 0) : drawIndex(4);
    if (!continuing) o.dealerSeat = initialDealerSeat;
    selectedTileUid = null;
    swapDraft = [];
    hintedTileUid = null;
    resultDismissed = false;
    currentRoundProof = null;

    const rules = C.normalizeRules(o.rules || prefs.rules);
    prefs.rules = rules;

    let wall = o.wall || null;
    let cryptoProof = null;
    if (!wall && o.useCrypto) {
      const mp = MP.runFullProtocol(['P0', 'P1', 'P2', 'P3'], { deckSize: 108, handSize: 13, dealerSeat: o.dealerSeat || 0 });
      const proof = mp.buildProofBundle();
      const verified = MP.verifyProofBundle(proof);
      if (verified.ok) {
        wall = verified.deckOrder;
        currentRoundProof = proof;
        cryptoProof = { verified: true, deckSize: 108, version: proof.version };
      }
    }

    const baseScores = o.keepScores && state ? state.scores.slice() : [0, 0, 0, 0];
    state = C.createNewHand({
      initialDealerSeat,
      deferDeal: true,
      rules,
      dealerSeat: o.dealerSeat != null ? o.dealerSeat : 0,
      handNumber: o.handNumber != null ? o.handNumber : 1,
      scores: baseScores,
      seed: o.seed,
      wall,
      cryptoProof
    });

    viewingSeat = playMode === 'p2p' ? p2pSeat : 0;
    $('passCurtain').hidden = true;
    if (playMode === 'local') viewingSeat = isHumanSeat(state.dealerSeat) ? state.dealerSeat : Math.max(0, seatTypes.indexOf('human'));
    setMobileTab('table');

    savePrefs();
    renderModeBadge();
    syncVisualCuesFromState();
    syncAllP2PPeers();
    renderAll();
    scheduleAiIfNeeded();
  }

  function showPassCurtain(seat) {
    const c = $('passCurtain');
    if (!c) return;
    $('curtainTitle').textContent = t('passCurtainTitle', { name: seatCompassName(seat) + ' · ' + t('seatLabel', { n: seat + 1 }) });
    $('curtainDesc').textContent = t('passCurtainDesc');
    c.hidden = false;
  }

  function hidePassCurtain() {
    const c = $('passCurtain');
    if (c) c.hidden = true;
  }

  function renderMeldHtml(m, opts) {
    const o = opts || {};
    const sizeCls = o.sizeClass || 'mj-tile-sm';
    const calledUid = m.calledUid !== undefined ? m.calledUid
      : (m.kind !== 'ankan' && m.fromSeat !== undefined && Array.isArray(m.uids) && m.uids.length ? m.uids[m.uids.length - 1] : null);
    const tiles = m.kind === 'ankan'
      ? [0, 1, 2, 3].map((idx) => '<span class="meld-tile ' + sizeCls + '">' + ((idx === 1 || idx === 2)
          ? T.renderTileSvg(m.tile, { isType: true, showIndex: prefs.showIndex })
          : T.renderTileSvg(0, { faceDown: true })) + '</span>')
      : m.uids.map(u => {
          const isCalled = calledUid !== null && u === calledUid;
          return '<span class="meld-tile ' + sizeCls + (isCalled ? ' called-tile' : '') + '">' +
            T.renderTileSvg(u, { showIndex: prefs.showIndex }) + '</span>';
        });
    const freshCls = o.isFresh ? ' meld-fresh' : '';
    return '<div class="meld-group' + freshCls + '" data-meld-type="' + m.tile + '">' + tiles.join('') + '</div>';
  }

  function hasLocalHumanClaimPending() {
    return Boolean(state && state.phase === 'playing' && state.turnPhase === 'claim' &&
      state.pendingClaims && state.pendingClaims[viewingSeat] && !state.claimDeclarations[viewingSeat] && isLocalControlSeat(viewingSeat));
  }

  function syncVisualCuesFromState() {
    if (!state) { clearVisualTimer(); activeDiscardPop = null; activeCallout = null; freshMeldRef = null; lastActionWasMeld = false; return; }
    const rKey = `${state.seed}:${state.handNumber}:${state.dealerSeat}:${state.puzzleId || ''}`;
    const logLen = Array.isArray(state.log) ? state.log.length : 0;
    if (rKey !== lastVisualRoundKey || logLen < lastVisualLogLen) {
      lastVisualRoundKey = rKey;
      lastVisualLogLen = logLen;
      activeDiscardPop = null;
      activeCallout = null;
      freshMeldRef = null;
      lastActionWasMeld = false;
      clearVisualTimer();
      return;
    }
    if (logLen === lastVisualLogLen) return;
    const newEvents = state.log.slice(lastVisualLogLen);
    lastVisualLogLen = logLen;
    const now = Date.now();
    const pace = getPaceConfig();
    let changed = false;

    for (const ev of newEvents) {
      if (!ev || !ev.type) continue;
      if (ev.type === 'discard') {
        // A rapid discard ends the previous meld preview, not the exposed meld.
        if (activeCallout?.meld) activeCallout = null;
        freshMeldRef = null;
        activeDiscardPop = { seat: ev.seat, uid: ev.uid, tileType: T.tileType(ev.uid), at: now };
        lastActionWasMeld = false;
        changed = true;
      } else if (ev.type === 'pong' || ev.type === 'mingkong' || ev.type === 'ankan' || ev.type === 'kakan') {
        const pl = state.players[ev.seat];
        const mIdx = pl && pl.melds.length ? pl.melds.length - 1 : -1;
        const mObj = mIdx >= 0 ? pl.melds[mIdx] : null;
        const kindCss = ev.type === 'pong' ? 'pong' : 'kong';
        const stampKey = ev.type === 'ankan' ? 'actAnkan' : (ev.type === 'kakan' ? 'actKakan' : (ev.type === 'mingkong' ? 'kong' : 'pong'));
        activeCallout = { seat: ev.seat, kind: kindCss, stampKey, meld: mObj, at: now, persistent: false };
        if (mIdx >= 0) freshMeldRef = { seat: ev.seat, index: mIdx, at: now };
        activeDiscardPop = null;
        lastActionWasMeld = true;
        changed = true;
      } else if (ev.type === 'zimo' || ev.type === 'ron') {
        activeCallout = { seat: ev.seat, kind: 'hu', stampKey: ev.type === 'zimo' ? 'zimo' : 'hu', meld: null, at: now, persistent: state.phase === 'ended' };
        activeDiscardPop = null;
        lastActionWasMeld = true;
        changed = true;
      }
    }

    if (changed) {
      clearVisualTimer();
      const waitMs = Math.max(pace.pop, pace.callout);
      visualTimer = setTimeout(() => {
        const tNow = Date.now();
        let needRender = false;
        if (activeDiscardPop && !hasLocalHumanClaimPending() && (tNow - activeDiscardPop.at >= pace.pop - 40)) {
          activeDiscardPop = null;
          needRender = true;
        }
        if (activeCallout && !activeCallout.persistent && (tNow - activeCallout.at >= pace.callout - 40)) {
          activeCallout = null;
          freshMeldRef = null;
          needRender = true;
        }
        if (needRender) renderVisualOverlays();
      }, waitMs);
    }
  }

  function renderVisualOverlays() {
    const popEl = $('discardPop');
    if (popEl) {
      const holdClaim = hasLocalHumanClaimPending() && state.lastDiscard && !state.lastDiscard.isKakan;
      const pop = holdClaim
        ? { seat: state.lastDiscard.seat, uid: state.lastDiscard.uid, tileType: T.tileType(state.lastDiscard.uid) }
        : activeDiscardPop;
      if (pop && state && state.phase === 'playing') {
        const rel = (pop.seat - viewingSeat + 4) % 4;
        popEl.className = 'discard-pop pos-' + rel;
        popEl.innerHTML =
          '<div class="discard-pop-tile">' + T.renderTileSvg(pop.uid, { showIndex: prefs.showIndex }) + '</div>' +
          '<div class="discard-pop-label">' + seatDisplayName(pop.seat) + ' · ' + shortTileLabel(pop.tileType) + '</div>';
        popEl.hidden = false;
      } else {
        popEl.hidden = true;
      }
    }
    for (let rel = 0; rel < 4; rel++) {
      const el = $('seat' + rel + 'Callout');
      if (!el) continue;
      const seat = state ? (viewingSeat + rel) % 4 : -1;
      if (activeCallout && activeCallout.seat === seat) {
        const stampText = t(activeCallout.stampKey);
        const meldHtml = activeCallout.meld
          ? '<div class="callout-meld">' + renderMeldHtml(activeCallout.meld, { sizeClass: 'callout-tile' }) + '</div>'
          : '';
        el.className = 'seat-callout pos-' + rel;
        el.innerHTML = '<span class="callout-stamp kind-' + activeCallout.kind + '">' + stampText + '</span>' + meldHtml;
        el.hidden = false;
      } else {
        el.hidden = true;
      }
    }
  }

  function swapDirLabel(dir) {
    if (dir === 'ccw') return t('dirCcw');
    if (dir === 'across') return t('dirAcross');
    return t('dirCw');
  }

  function renderTable() {
    if (!state) return;
    const remWall = Math.max(0, state.wallEnd - state.wallStart);
    const rules = state.rules;
    const capTxt = rules.fanCap > 0 ? t('capTag', { n: rules.fanCap }) : t('capNone');
    const swapTxt = rules.swapThree ? t('swapTag') : t('noSwapTag');
    $('ruleTag').textContent = `108 · ${capTxt} · ${swapTxt} · ${rules.basePts}`;
    $('wallMeta').textContent = t('guideWall', { n: remWall });

    const cb = $('cryptoBadge');
    if (cb) {
      if (state.cryptoProof && state.cryptoProof.verified) {
        cb.hidden = false;
        cb.textContent = t('cryptoVerified', { n: 108 });
      } else {
        cb.hidden = true;
      }
    }

    $('compassPhase').textContent = state.phase === 'swap' ? t('phaseSwapShort')
      : state.phase === 'dingque' ? t('phaseDingqueShort')
      : t('phasePlayShort');
    $('compassWall').textContent = String(remWall);
    $('compassWon').textContent = `${state.winCount}/3`;

    const tb = $('turnBanner');
    if (state.phase === 'ended') {
      tb.textContent = state.result?.type === 'draw' ? t('drawGame') : t('roundComplete');
    } else if (state.phase === 'swap') {
      tb.textContent = t('phaseSwapBanner', { dir: swapDirLabel(state.swapDirActual) });
    } else if (state.phase === 'dingque') {
      tb.textContent = t('phaseDingqueBanner');
    } else if (state.turnPhase === 'claim') {
      tb.textContent = t('waitingClaim');
    } else if (state.currentTurn === viewingSeat && isLocalControlSeat(viewingSeat) && !state.players[viewingSeat].hasWon) {
      tb.textContent = t('yourTurn');
    } else {
      tb.textContent = t('seatTurn', { name: seatDisplayName(state.currentTurn) });
    }

    const hlType = selectedTileUid !== null ? T.tileType(selectedTileUid) : -1;
    const hideOtherVoids = state.phase === 'swap' || state.phase === 'dingque';

    for (let rel = 0; rel < 4; rel++) {
      const seat = (viewingSeat + rel) % 4;
      const pl = state.players[seat];
      const isTurn = state.phase === 'playing' && state.turnPhase === 'discard' && state.currentTurn === seat && !pl.hasWon;

      const nameEl = $('seat' + rel + 'Name');
      const roleEl = $('seat' + rel + 'Role');
      const dealEl = $('seat' + rel + 'Dealer');
      const voidEl = $('seat' + rel + 'Void');
      const wonEl = $('seat' + rel + 'Won');
      const marker = $('seat' + rel + 'Break');
      marker.hidden = state.phase === 'opening' || state.opening?.side !== seat;
      marker.textContent = marker.hidden ? '' : t('guideBreak');
      const scEl = $('seat' + rel + 'Score');

      if (nameEl) nameEl.textContent = seatDisplayName(seat);
      if (roleEl) roleEl.textContent = isHumanSeat(seat) ? t('human') : t('aiLevel', { n: seatLevels[seat] });
      if (dealEl) {
        dealEl.hidden = seat !== state.dealerSeat;
        dealEl.textContent = t('dealerMark');
      }
      if (voidEl) {
        const showVoid = pl.voidSuit >= 0 && (seat === viewingSeat || !hideOtherVoids);
        voidEl.hidden = !showVoid;
        if (showVoid) {
          voidEl.className = 'void-badge suit-' + pl.voidSuit;
          voidEl.textContent = t('voidMark', { suit: suitName(pl.voidSuit) });
        }
      }
      if (wonEl) {
        wonEl.hidden = !pl.hasWon;
        if (pl.hasWon && pl.winResult) {
          wonEl.textContent = t('wonMark', { n: pl.winOrder, fan: pl.winResult.cappedFan });
        }
      }
      if (scEl) scEl.textContent = (state.scores[seat] >= 0 ? '+' : '') + state.scores[seat];

      const seatBox = $('seat' + rel);
      if (seatBox) {
        seatBox.classList.toggle('active-turn', isTurn);
        seatBox.classList.toggle('has-won', pl.hasWon);
      }

      const meldBox = rel === 0 ? $('selfMelds') : $('seat' + rel + 'Melds');
      if (meldBox) {
        meldBox.innerHTML = pl.melds.map((m, idx) =>
          renderMeldHtml(m, { isFresh: Boolean(freshMeldRef && freshMeldRef.seat === seat && freshMeldRef.index === idx) })
        ).join('');
      }

      if (rel > 0) {
        const backs = $('seat' + rel + 'Backs');
        if (backs) {
          if (pl.hasWon) {
            backs.innerHTML = pl.hand.slice(0, 6).map(u => '<span class="mj-tile-sm">' + T.renderTileSvg(u, { showIndex: prefs.showIndex }) + '</span>').join('');
          } else {
            backs.innerHTML = Array.from({ length: pl.hand.length }, () => T.renderMiniBackSvg()).join('');
          }
        }
        const bc = $('seat' + rel + 'BackCount');
        if (bc) {
          bc.innerHTML = T.renderMiniBackSvg() + '<span>×' + pl.hand.length + '</span>';
        }
      }

      const rEl = $('river' + rel);
      if (rEl) {
        rEl.innerHTML = pl.discards.map((d, idx) => {
          const dt = T.tileType(d.uid);
          const isLast = state.lastDiscard && state.lastDiscard.seat === seat && idx === pl.discards.length - 1 && !state.lastDiscard.isKakan;
          const isHl = hlType >= 0 && dt === hlType;
          const cls = ['river-tile'];
          if (d.claimed) cls.push('claimed');
          if (d.ronTile) cls.push('ron-tile');
          if (isLast) cls.push('last-discard');
          if (isHl) cls.push('highlight');
          return '<div class="' + cls.join(' ') + '">' + T.renderTileSvg(d.uid, { showIndex: prefs.showIndex }) + '</div>';
        }).join('');
      }
    }

    const pb = $('puzzleBanner');
    if (pb) {
      if (state.puzzleId) {
        const pz = C.PUZZLES.find(p => p.id === state.puzzleId);
        pb.hidden = false;
        $('puzzleTitle').textContent = pz ? t(pz.titleKey) : state.puzzleId;
      } else {
        pb.hidden = true;
      }
    }

    renderSetupBars();
    renderSelfHand();
    renderActionsAndClaims();
    renderVisualOverlays();
    renderRoundResult();
    if (!riverFrame) riverFrame = requestAnimationFrame(() => {
      riverFrame = 0;
      fitRivers();
    });
  }

  // One scale for all four rivers. Top and bottom span the full width,
  // while the two side stacks share their row with the compass.
  let riverFrame = 0;
  function fitRivers() {
    const arena = document.querySelector('.center-arena');
    if (!arena.clientHeight) return;
    const hubHeight = arena.querySelector('.compass-hub').getBoundingClientRect().height;
    const full = $('river0').getBoundingClientRect().width;
    const side = Math.min($('river1').getBoundingClientRect().width, $('river3').getBoundingClientRect().width);
    const box = getComputedStyle(arena);
    const height = arena.clientHeight - 2 * (parseFloat(box.paddingTop) + parseFloat(box.rowGap)) - 1;
    const gap = parseFloat(getComputedStyle($('river0')).columnGap);
    const counts = [0, 1, 2, 3].map(i => $('river' + i).childElementCount);
    const cap = innerWidth < 960 ? 26 : Math.min(42, Math.max(33, innerWidth * .0285));
    let width = Math.floor(Math.min(cap, side));
    function stack(n, space) {
      const columns = Math.max(1, Math.floor((space + gap) / (width + gap)));
      const rows = Math.ceil(n / columns);
      return rows * (width * 4 / 3 + gap) - (rows ? gap : 0);
    }
    for (; width > 1; width--) {
      const middle = Math.max(hubHeight, stack(Math.max(counts[1], counts[3]), side));
      if (stack(counts[0], full) + middle + stack(counts[2], full) <= height) break;
    }
    arena.style.setProperty('--river-size', width + 'px');
  }

  function renderSetupBars() {
    const swapBar = $('swapBar');
    const dqBar = $('dingqueBar');
    const me = state.players[viewingSeat];
    const inSwap = state.phase === 'swap' && isLocalControlSeat(viewingSeat) && !me.swapSelected;
    const inDq = state.phase === 'dingque' && isLocalControlSeat(viewingSeat) && me.voidSuit < 0;

    swapBar.hidden = !inSwap;
    if (inSwap) {
      $('swapInfo').textContent = t('swapPrompt', { count: swapDraft.length, dir: swapDirLabel(state.swapDirActual) });
      $('swapConfirmBtn').disabled = !C.isValidSwapSelection(me.hand, swapDraft);
    }

    dqBar.hidden = !inDq;
    if (inDq) {
      const cnt = [0, 0, 0];
      for (const u of me.hand) cnt[T.suitOfUid(u)]++;
      const rec = AI.chooseDingqueSuit(me.hand, 6);
      for (let s = 0; s < 3; s++) {
        const b = $('dqBtn' + s);
        b.textContent = `${t('voidMark', { suit: suitName(s) })} (${cnt[s]})${s === rec ? ' ★' : ''}`;
        b.classList.toggle('recommended', s === rec);
      }
    }
  }

  function renderSelfHand() {
    const container = $('playerHand');
    if (!container || !state) return;
    const pl = state.players[viewingSeat];
    const hand = pl.hand.slice();
    const isMyDiscard = state.phase === 'playing' && state.turnPhase === 'discard' &&
      state.currentTurn === viewingSeat && isLocalControlSeat(viewingSeat) && !pl.hasWon;

    let drawnUid = null;
    if (isMyDiscard && state.lastDrawnUid != null && hand.includes(state.lastDrawnUid)) {
      drawnUid = state.lastDrawnUid;
      const idx = hand.indexOf(drawnUid);
      hand.splice(idx, 1);
      hand.push(drawnUid);
    }

    const isMobile = window.matchMedia('(max-width: 959px)').matches;
    const showEval = evalEnabled && isEvalAllowedForSeat(viewingSeat);
    let evalMap = null;
    if (showEval && isMyDiscard) {
      const pub = AI.makePublicView(state, viewingSeat);
      const ev = AI.evaluateHand(pub, prefs.aiLevel);
      evalMap = new Map(ev.candidates.map(c => [c.tileType, c]));
    }

    const inSwap = state.phase === 'swap' && isLocalControlSeat(viewingSeat) && !pl.swapSelected;
    function buildBtn(uid, isDrawn) {
      const tt = T.tileType(uid);
      const isVoid = pl.voidSuit >= 0 && T.suitOfType(tt) === pl.voidSuit;
      const cls = ['tile-btn'];
      if (inSwap && swapDraft.includes(uid)) cls.push('swap-picked');
      else if (uid === selectedTileUid) cls.push('selected');
      if (uid === hintedTileUid) cls.push('hinted');
      if (isDrawn) cls.push('drawn-gap');
      if (isVoid) cls.push('void-tile');
      let badge = '';
      if (evalMap && evalMap.has(tt)) {
        const info = evalMap.get(tt);
        badge = '<span class="risk-dot ' + info.riskLevel + '" aria-hidden="true"></span>';
      }
      const aria = shortTileLabel(tt) + (isVoid ? ' (void)' : '');
      return '<button type="button" class="' + cls.join(' ') + '" data-uid="' + uid + '" aria-label="' + aria + '">' +
        T.renderTileSvg(uid, { showIndex: prefs.showIndex }) + badge + '</button>';
    }

    if (isMobile && hand.length > 8) {
      const splitAt = Math.ceil((hand.length - (drawnUid !== null ? 1 : 0)) / 2);
      const row1 = hand.slice(0, splitAt);
      const row2 = hand.slice(splitAt);
      container.innerHTML =
        '<div class="hand-row">' + row1.map(u => buildBtn(u, false)).join('') + '</div>' +
        '<div class="hand-row">' + row2.map(u => buildBtn(u, u === drawnUid)).join('') + '</div>';
    } else {
      container.innerHTML = '<div class="hand-row">' + hand.map(u => buildBtn(u, u === drawnUid)).join('') + '</div>';
    }

    container.querySelectorAll('.tile-btn').forEach(btn => {
      btn.addEventListener('click', () => onTileClick(Number(btn.dataset.uid)));
    });

    const strip = $('tilePreviewStrip');
    if (strip) {
      if (inSwap) {
        strip.textContent = t('swapTapHint', { count: swapDraft.length });
      } else if (pl.hasWon) {
        strip.textContent = t('alreadyWonWait');
      } else if (selectedTileUid !== null) {
        const tt = T.tileType(selectedTileUid);
        let msg = shortTileLabel(tt) + ' · ' + t('tapAgainToDiscard');
        if (evalMap && evalMap.has(tt)) {
          const c = evalMap.get(tt);
          const shStr = c.shanten <= -1 ? t('shantenWin') : c.shanten === 0 ? t('shantenTenpai') : t('shantenN', { n: c.shanten });
          msg = `${shortTileLabel(tt)} · ${c.isVoid ? t('adviceVoid') : shStr} · +${c.ukeireCount} · ${riskLabel(c.riskLevel)}`;
        }
        strip.textContent = msg;
      } else {
        strip.textContent = '';
      }
    }
  }

  function onTileClick(uid) {
    if (!state) return;
    const me = state.players[viewingSeat];
    // Handle Swap-Three selection (3 distinct tiles of SAME suit)
    if (state.phase === 'swap' && isLocalControlSeat(viewingSeat) && !me.swapSelected) {
      const idx = swapDraft.indexOf(uid);
      if (idx >= 0) {
        swapDraft.splice(idx, 1);
      } else {
        if (swapDraft.length > 0 && T.suitOfUid(swapDraft[0]) !== T.suitOfUid(uid)) {
          swapDraft = [uid]; // switch suit smoothly
          showToast(t('swapSuitSwitched'));
        } else if (swapDraft.length < 3) {
          swapDraft.push(uid);
        } else {
          showToast(t('swapMaxThree'));
        }
      }
      renderTable();
      return;
    }

    if (state.phase !== 'playing' || me.hasWon) return;
    const isMyDiscard = state.turnPhase === 'discard' && state.currentTurn === viewingSeat && isLocalControlSeat(viewingSeat);
    if (!isMyDiscard) {
      selectedTileUid = selectedTileUid === uid ? null : uid;
      renderTable();
      return;
    }
    if (selectedTileUid === uid) performHumanDiscard(uid);
    else { selectedTileUid = uid; renderTable(); }
  }

  function performHumanDiscard(uid) {
    if (!state || state.phase !== 'playing' || state.turnPhase !== 'discard' || state.currentTurn !== viewingSeat) return;
    if (state.puzzleId) {
      const pz = C.PUZZLES.find(p => p.id === state.puzzleId);
      const code = T.tileCode(T.tileType(uid));
      if (pz && pz.bestDiscards.includes(code)) showToast(t('puzzleSolved'));
      else showToast(t('puzzleTryAgain'));
    }
    if (isP2PGuest()) {
      sendToHost({ type: 'action_discard', seat: viewingSeat, uid });
      selectedTileUid = null;
      hintedTileUid = null;
      renderTable();
      return;
    }
    try {
      C.applyDiscard(state, viewingSeat, uid);
      selectedTileUid = null;
      hintedTileUid = null;
      afterStateChange();
    } catch (err) {
      showToast(err.message);
    }
  }

  function renderActionsAndClaims() {
    const me = state?.players[viewingSeat];
    const canActSelf = Boolean(state && state.phase === 'playing' && state.turnPhase === 'discard' &&
      state.currentTurn === viewingSeat && isLocalControlSeat(viewingSeat) && !me.hasWon);

    $('clearSelBtn').disabled = selectedTileUid === null && swapDraft.length === 0;

    const selfActs = canActSelf ? C.getSelfActions(state, viewingSeat) : [];
    const hasZimo = selfActs.some(a => a.type === 'zimo');
    const kongAct = selfActs.find(a => a.type === 'ankan' || a.type === 'kakan');

    $('zimoBtn').hidden = !hasZimo;
    $('kongSelfBtn').hidden = !kongAct;
    if (kongAct) $('kongSelfBtn').textContent = t('kong') + ' ' + shortTileLabel(kongAct.tileType);

    // Claim bar: Hu / Kong / Pong / Pass (NO Chi in Sichuan!)
    const cb = $('claimBar');
    const hasPending = state && state.phase === 'playing' && state.turnPhase === 'claim' &&
      state.pendingClaims[viewingSeat] && !state.claimDeclarations[viewingSeat] && isLocalControlSeat(viewingSeat);

    if (!hasPending) {
      cb.hidden = true;
      cb.innerHTML = '';
    } else {
      cb.hidden = false;
      const list = state.pendingClaims[viewingSeat];
      const dt = T.tileType(state.lastDiscard.uid);
      const btns = [];
      if (list.some(c => c.type === 'hu')) {
        const huInfo = list.find(c => c.type === 'hu');
        btns.push('<button type="button" class="claim-btn hu" data-claim="hu">' + t('hu') + ' ' + shortTileLabel(dt) + ' (' + t('fanCount', { n: huInfo.fan }) + ')</button>');
      }
      if (list.some(c => c.type === 'kong')) {
        btns.push('<button type="button" class="claim-btn kong" data-claim="kong">' + t('kong') + ' ' + shortTileLabel(dt) + '</button>');
      }
      if (list.some(c => c.type === 'pong')) {
        btns.push('<button type="button" class="claim-btn pong" data-claim="pong">' + t('pong') + ' ' + shortTileLabel(dt) + '</button>');
      }
      btns.push('<button type="button" class="claim-btn" data-claim="pass">' + t('pass') + '</button>');
      cb.innerHTML = btns.join('');
      cb.querySelectorAll('.claim-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          const kind = btn.dataset.claim;
          const chosen = kind === 'pass' ? { type: 'pass' } : list.find(c => c.type === kind);
          submitHumanClaim(chosen);
        });
      });
    }

    const canUndo = Boolean(state && state.undoStack && state.undoStack.length > 0);
    const canRedo = Boolean(state && state.redoStack && state.redoStack.length > 0);
    const canUndoBtn = playMode === 'p2p' && isP2PGuest() ? Boolean(state && state.phase !== 'ended') : canUndo;
    $('undoBtn').disabled = !canUndoBtn;
    $('redoBtn').disabled = !canRedo;
    const mobUndo = $('mobUndoBtn');
    if (mobUndo) mobUndo.disabled = !canUndoBtn;

    const reopenBtn = $('reopenResultBtn');
    if (reopenBtn) reopenBtn.hidden = !(state && state.phase === 'ended' && resultDismissed);
    const recResBtn = $('recordResultBtn');
    if (recResBtn) recResBtn.hidden = !(state && state.phase === 'ended');
  }

  function submitHumanClaim(action) {
    if (!state || state.phase !== 'playing' || state.turnPhase !== 'claim') return;
    if (!state.pendingClaims[viewingSeat] || state.claimDeclarations[viewingSeat]) return;
    if (isP2PGuest()) {
      sendToHost({ type: 'action_claim', seat: viewingSeat, action });
      return;
    }
    try {
      C.submitClaimDeclaration(state, viewingSeat, action);
      afterStateChange();
    } catch (err) {
      showToast(err.message);
    }
  }

  function renderSidePanels() {
    if (!state) return;

    const sbGrid = $('scoreboardGrid');
    const persistentScores = getActiveScores();
    sbGrid.innerHTML = [0, 1, 2, 3].map(s => {
      const val = state.scores[s];
      const cls = val > 0 ? 'pos' : val < 0 ? 'neg' : '';
      return '<div class="sb-cell"><span class="sb-name">' + seatDisplayName(s) + '</span>' +
        '<span class="sb-val ' + cls + '" dir="ltr">' + (val >= 0 ? '+' : '') + val + '</span></div>';
    }).join('');
    $('scoreScopeNote').textContent = (playMode === 'solo' ? t('scoreSolo') : t('scoreMulti')) +
      ' · Total: ' + persistentScores.map(n => (n >= 0 ? '+' : '') + n).join(' / ');

    // 27-Tile Tracker Matrix (萬 / 筒 / 條)
    const pub = AI.makePublicView(state, viewingSeat);
    const vis = AI.getVisibleCounts(pub);
    const handCounts = C.countsFromUids(pub.myHand);
    const myVoid = state.players[viewingSeat].voidSuit;
    let totalRem = 0;
    const rows = [[0, 8], [9, 17], [18, 26]];
    $('tileMatrix').innerHTML = rows.map(([a, b], suitIdx) => {
      const rowCls = suitIdx === myVoid ? 'tm-row void-suit-row' : 'tm-row';
      const cells = [];
      for (let tt = a; tt <= b; tt++) {
        const rem = Math.max(0, 4 - vis[tt]);
        totalRem += rem;
        const cCls = ['tm-cell', rem === 0 ? 'rem-zero' : rem === 1 ? 'rem-low' : 'rem-full'];
        if (handCounts[tt] > 0) cCls.push('in-hand');
        cells.push('<div class="' + cCls.join(' ') + '"><span class="tm-lbl">' + shortTileLabel(tt) +
          '</span><span class="tm-cnt">' + rem + '</span></div>');
      }
      return '<div class="' + rowCls + '">' + cells.join('') + '</div>';
    }).join('');
    $('trackerSummary').textContent = `${totalRem} / 108`;

    const waitsEl = $('waitsSummary');
    if (waitsEl && state.phase === 'opening') {
      waitsEl.textContent = waitingForStart ? t('waitHost') : t('rollDice') + ' · ' + seatDisplayName(rollerSeat());
    } else if (waitsEl) {
      const pl = state.players[viewingSeat];
      if (pl.hasWon) {
        waitsEl.textContent = t('alreadyWonWait');
      } else if (pl.voidSuit >= 0 && C.hasVoidTile(pl.hand, pl.voidSuit)) {
        waitsEl.textContent = t('mustClearVoid', { suit: suitName(pl.voidSuit) });
      } else if (pl.hand.length % 3 === 1 && pl.voidSuit >= 0) {
        const waits = C.getWaitsForCounts(handCounts, pl.melds.length, pl.voidSuit);
        waitsEl.textContent = waits.length > 0
          ? t('waitsLabel') + ': ' + waits.map(w => `${shortTileLabel(w)}(${Math.max(0, 4 - vis[w])})`).join(' ')
          : t('noWaits');
      } else {
        const sh = AI.calculateShanten(handCounts, pl.melds.length, pl.voidSuit);
        waitsEl.textContent = sh <= -1 ? t('shantenWin') : sh === 0 ? t('shantenTenpai') : t('shantenN', { n: sh });
      }
    }

    const logEl = $('moveLog');
    if (logEl) {
      logEl.innerHTML = state.log.slice(-80).map(ev => {
        const who = ev.seat != null ? '<span class="log-seat">' + seatDisplayName(ev.seat) + '</span>' : '';
        if (ev.type === 'deal') return '<li>#' + ev.handNumber + ' · ' + seatDisplayName(ev.dealerSeat) + ' ' + t('dealerMark') + '</li>';
        if (ev.type === 'swap_done') return '<li>⇄ ' + swapDirLabel(ev.dir) + '</li>';
        if (ev.type === 'dingque_done') return '<li>◎ ' + ev.suits.map((su, idx) => seatDisplayName(idx) + ':' + suitName(su)).join(' ') + '</li>';
        if (ev.type === 'draw') return '<li>' + who + '↗</li>';
        if (ev.type === 'discard') return '<li>' + who + shortTileLabel(T.tileType(ev.uid)) + '</li>';
        if (ev.type === 'pong') return '<li>' + who + t('pong') + ' ' + shortTileLabel(ev.tileType) + '</li>';
        if (ev.type === 'mingkong' || ev.type === 'ankan' || ev.type === 'kakan') {
          const totalPay = Array.isArray(ev.payers) ? ev.payers.reduce((acc, py) => acc + (py.amount || 0), 0) : 0;
          const payStr = totalPay > 0 ? ' (+' + totalPay + ')' : '';
          return '<li>' + who + t('kong_' + ev.type) + ' ' + shortTileLabel(ev.tileType) + payStr + '</li>';
        }
        if (ev.type === 'zimo' || ev.type === 'ron') {
          const tile = Number.isInteger(ev.uid) ? '<b>' + shortTileLabel(T.tileType(ev.uid)) + '</b>' : '';
          const source = ev.type === 'ron' && Number.isInteger(ev.from) ? seatDisplayName(ev.from) + ' → ' : '';
          const action = t(ev.type === 'zimo' ? 'zimo' : 'hu');
          return '<li>' + source + tile + (tile ? ' · ' : '') + who + action + ' ' + t('fanCount', { n: ev.fan }) + ' (+' + ev.pay + ')</li>';
        }
        if (ev.type === 'draw_game') {
          const items = ['<li>' + t('drawGame') + '</li>'];
          const audit = ev.refunds || ev.flowerPigTransfers || ev.daJiaoTransfers ? ev : (state.drawAudit || {});
          if (Array.isArray(audit.refunds)) {
            for (const rf of audit.refunds) {
              items.push('<li>' + t('logRefund') + ': ' + seatDisplayName(rf.seat) + ' (-' + rf.total + ')</li>');
            }
          }
          if (Array.isArray(audit.flowerPigTransfers)) {
            for (const tr of audit.flowerPigTransfers) {
              items.push('<li>' + t('logFlowerPig') + ': ' + seatDisplayName(tr.from) + ' → ' + seatDisplayName(tr.to) + ' (' + tr.amount + ')</li>');
            }
          }
          if (Array.isArray(audit.daJiaoTransfers)) {
            for (const tr of audit.daJiaoTransfers) {
              items.push('<li>' + t('logDaJiao') + ': ' + seatDisplayName(tr.from) + ' → ' + seatDisplayName(tr.to) + ' (' + tr.amount + ')</li>');
            }
          }
          return items.join('');
        }
        return '<li>' + ev.type + '</li>';
      }).join('');
      logEl.scrollTop = logEl.scrollHeight;
    }

    renderEvalPanel();
  }

  function riskLabel(level) {
    if (level === 'safe') return t('riskSafe');
    if (level === 'low') return t('riskLow');
    if (level === 'mid') return t('riskMid');
    return t('riskHigh');
  }

  function adviceLabel(adv) {
    if (adv === 'shedVoid') return t('adviceVoid');
    if (adv === 'push') return t('advicePush');
    if (adv === 'fold') return t('adviceFold');
    return t('adviceBal');
  }

  function renderEvalPanel() {
    const allowed = isEvalAllowedForSeat(viewingSeat);
    const active = evalEnabled && allowed;
    $('evalToggleBtn').setAttribute('aria-pressed', String(active));
    const pill = $('evalStatusTag');
    pill.classList.toggle('on', active);
    pill.setAttribute('aria-pressed', String(active));
    pill.disabled = !allowed;
    pill.textContent = !allowed ? t('evalLocked') : active ? t('evalOn') : t('evalOff');

    const body = $('evalBody');
    if (!active) {
      body.innerHTML = '<p class="eval-empty">' + t('evalPrompt') + '</p>';
      return;
    }
    const pl = state.players[viewingSeat];
    if (state.phase === 'swap') {
      const rec = AI.chooseSwapThree(pl.hand, 6);
      body.innerHTML = '<div class="eval-summary"><span>' + t('phaseSwapShort') + '</span><span>' +
        rec.map(u => shortTileLabel(T.tileType(u))).join(' ') + '</span></div>';
      return;
    }
    if (state.phase === 'dingque') {
      const rec = AI.chooseDingqueSuit(pl.hand, 6);
      body.innerHTML = '<div class="eval-summary"><span>' + t('phaseDingqueShort') + '</span><span>' +
        t('voidMark', { suit: suitName(rec) }) + '</span></div>';
      return;
    }
    if (pl.hasWon) {
      body.innerHTML = '<p class="eval-empty">' + t('alreadyWonWait') + '</p>';
      return;
    }

    const pub = AI.makePublicView(state, viewingSeat);
    if (pl.hand.length % 3 !== 2) {
      const sh = AI.calculateShanten(C.countsFromUids(pl.hand), pl.melds.length, pl.voidSuit);
      const vis = AI.getVisibleCounts(pub);
      const waits = sh === 0 ? C.getWaitsForCounts(C.countsFromUids(pl.hand), pl.melds.length, pl.voidSuit) : [];
      body.innerHTML = '<div class="eval-summary"><span>' +
        (sh <= 0 ? t('shantenTenpai') : t('shantenN', { n: sh })) + '</span>' +
        '<span>' + (waits.length ? waits.map(w => `${shortTileLabel(w)}(${Math.max(0, 4 - vis[w])})`).join(' ') : '') + '</span></div>';
      return;
    }

    const ev = AI.evaluateHand(pub, prefs.aiLevel);
    const shStr = ev.shanten <= -1 ? t('shantenWin') : ev.shanten === 0 ? t('shantenTenpai') : t('shantenN', { n: ev.shanten });
    const rows = ev.candidates.slice(0, 8).map((c, idx) => {
      const cSh = c.isVoid ? '缺' : c.shanten <= -1 ? t('shantenWin') : c.shanten === 0 ? t('shantenTenpai') : String(c.shanten);
      return '<tr class="' + (idx === 0 ? 'top-pick' : '') + '">' +
        '<td><button type="button" class="eval-pick-btn" data-eval-uid="' + c.sampleUid + '">' + shortTileLabel(c.tileType) + '</button></td>' +
        '<td>' + cSh + '</td>' +
        '<td>' + c.ukeireCount + ' (' + c.ukeireKinds + ')</td>' +
        '<td><span class="risk-pill ' + c.riskLevel + '">' + riskLabel(c.riskLevel) + '</span></td>' +
        '<td>' + adviceLabel(c.advice) + '</td></tr>';
    }).join('');

    body.innerHTML =
      '<div class="eval-summary"><span>' + shStr + '</span><span>' + adviceLabel(ev.posture) + '</span></div>' +
      '<table class="eval-table"><thead><tr><th>' + t('colTile') + '</th><th>' + t('colShanten') + '</th><th>' +
      t('colUkeire') + '</th><th>' + t('colRisk') + '</th><th>' + t('colAdvice') + '</th></tr></thead><tbody>' +
      rows + '</tbody></table>';

    body.querySelectorAll('.eval-pick-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        selectedTileUid = Number(btn.dataset.evalUid);
        setMobileTab('table');
        renderTable();
      });
    });
  }

  function renderFanBox(we) {
    const tags = we.items.map(it => {
      const lbl = it.key === 'gen' ? t('fan_gen', { n: it.n || 1 }) : t('fan_' + it.key);
      return '<span class="tai-tag">' + lbl + ' +' + it.fan + '</span>';
    }).join('');
    const winSource = we.type === 'zimo' ? t('zimo') : t('fromSeat', { name: seatDisplayName(we.fromSeat) });
    return '<div class="tai-box"><strong>#' + we.order + ' ' + seatDisplayName(we.seat) + ' · ' + winSource + ' · ' +
      t('fanCount', { n: we.cappedFan }) + (we.rawFan > we.cappedFan ? ' (' + t('cappedFrom', { n: we.rawFan }) + ')' : '') +
      '</strong><div class="tai-tags">' + tags + '</div></div>';
  }

  // Use the recorded physical tile, including UID 0. A sorted hand cannot tell us what was drawn.
  function renderWinningPlays(res) {
    const box = $('winningPlays');
    box.replaceChildren();
    const bySeat = new Map();
    const plays = new Map();
    for (const w of res.winEvents || []) {
      const uid = w.winUid;
      if (!Number.isInteger(uid) || uid < 0 || uid >= 108) continue;
      const self = w.type === 'zimo';
      const from = self ? null : w.fromSeat;
      if (!self && !state.players[from]) continue;
      bySeat.set(w.seat, uid);
      // One physical discard may be claimed by several players.
      if (!plays.has(uid)) plays.set(uid, { from, winners: [] });
      plays.get(uid).winners.push(w);
    }
    box.hidden = plays.size === 0;
    for (const [uid, { from, winners }] of plays) {
      const self = from === null;
      const robbed = !self && (state.log?.some(e => e.uid === uid && e.seat === from && e.type === 'kakan_try') ||
        winners.some(w => w.items.some(item => item.key === 'qianggang')));
      const row = document.createElement('div');
      row.className = 'winning-play' + (self ? ' self-draw' : '');
      row.dataset.uid = uid;
      const add = (parent, tag, cls, text) => {
        const el = document.createElement(tag);
        el.className = cls;
        if (text != null) el.textContent = text;
        parent.append(el);
        return el;
      };
      const arrow = () => add(row, 'span', 'win-arrow', document.documentElement.dir === 'rtl' ? '←' : '→').setAttribute('aria-hidden', 'true');
      let action = self ? t('zimo') : t('hu');
      if (robbed) action = t('fan_qianggang');
      if (!self) {
        const source = add(row, 'div', 'win-source');
        add(source, 'span', 'win-role', robbed ? t('kong') : t('winDiscarder'));
        add(source, 'strong', 'win-seat', seatDisplayName(from));
        arrow();
      }
      const tile = add(row, 'div', 'win-face');
      add(tile, 'span', 'win-picture').innerHTML = T.renderTileSvg(uid, { showIndex: prefs.showIndex });
      add(tile, 'b', 'win-name', shortTileLabel(T.tileType(uid)));
      if (!self) arrow();
      const target = add(row, 'div', 'win-target');
      add(target, 'span', 'win-role', action);
      for (const w of winners) add(target, 'strong', 'win-seat', '#' + w.order + ' ' + seatDisplayName(w.seat));
      box.append(row);
    }
    return bySeat;
  }

  function showdownTiles(pl, uid) {
    const show = u => T.renderTileSvg(u, { showIndex: prefs.showIndex });
    const rest = pl.hand.filter(u => u !== uid);
    const tiles = rest.map(u => '<span class="mj-tile-sm">' + show(u) + '</span>').join('');
    return uid == null ? tiles : tiles + '<span class="mj-tile-sm winning-tile">' + show(uid) + '</span>';
  }

  let lastShownResult = null;
  function renderRoundResult() {
    const ov = $('roundResult');
    if (!state || state.phase !== 'ended' || !state.result || resultDismissed) {
      ov.hidden = true;
      return;
    }
    ov.hidden = false;
    const res = state.result;
    const wins = renderWinningPlays(res);
    if (lastShownResult !== res) {
      ov.querySelector('.result-card').scrollTop = 0;
      lastShownResult = res;
    }
    $('resultHeadline').textContent = res.type === 'draw' ? t('drawGame') : t('roundComplete');
    $('resultSub').textContent = t('winnersSummary', { count: res.winEvents.length, gangs: res.gangEvents.length });

    const rc = $('resultCrypto');
    if (currentRoundProof) {
      const check = MP.verifyProofBundle(currentRoundProof);
      rc.hidden = false;
      rc.textContent = check.ok ? t('cryptoVerified', { n: 108 }) : t('cryptoFailed');
    } else {
      rc.hidden = true;
    }

    $('resultBreakdown').innerHTML = res.winEvents.map(renderFanBox).join('');

    const aud = $('resultAudit');
    if (res.drawAudit) {
      const lines = [];
      if (res.drawAudit.flowerPigs.length) {
        lines.push(t('auditFlowerPig', { names: res.drawAudit.flowerPigs.map(seatDisplayName).join(', ') }));
      }
      if (res.drawAudit.tenpaiSeats.length) {
        lines.push(t('auditTenpai', { names: res.drawAudit.tenpaiSeats.map(seatDisplayName).join(', ') }));
      }
      if (res.drawAudit.refunds.length) {
        lines.push(t('auditRefund', { count: res.drawAudit.refunds.length }));
      }
      aud.hidden = lines.length === 0;
      aud.innerHTML = lines.map(l => '<div>' + l + '</div>').join('');
    } else {
      aud.hidden = true;
      aud.innerHTML = '';
    }

    $('resultScores').innerHTML = [0, 1, 2, 3].map(s => {
      const d = res.deltas[s];
      const cls = d > 0 ? 'pos' : d < 0 ? 'neg' : '';
      return '<div class="res-sc-cell"><span>' + seatDisplayName(s) + '</span>' +
        '<span class="res-sc-delta ' + cls + '" dir="ltr">' + (d >= 0 ? '+' : '') + d + '</span></div>';
    }).join('');

    $('showdownHands').innerHTML = [0, 1, 2, 3].map(s => {
      const pl = state.players[s];
      const meldsHtml = pl.melds.map(renderMeldHtml).join('');
      const handHtml = showdownTiles(pl, wins.get(s));
      return '<div class="sd-row"><div class="sd-head">' + seatDisplayName(s) +
        (pl.voidSuit >= 0 ? ' · ' + t('voidMark', { suit: suitName(pl.voidSuit) }) : '') +
        (pl.hasWon ? ' · ' + t('wonMark', { n: pl.winOrder, fan: pl.winResult.cappedFan }) : '') +
        '</div><div class="sd-tiles">' + meldsHtml + handHtml + '</div></div>';
    }).join('');
  }

  function findNextLocalHumanActor() {
    if (!state || state.phase === 'ended') return null;
    if (state.phase === 'swap') {
      for (let s = 0; s < 4; s++) if (isHumanSeat(s) && !state.players[s].swapSelected) return s;
      return null;
    }
    if (state.phase === 'dingque') {
      for (let s = 0; s < 4; s++) if (isHumanSeat(s) && state.players[s].voidSuit < 0) return s;
      return null;
    }
    if (state.turnPhase === 'claim') {
      const w = Object.keys(state.pendingClaims).map(Number).filter(s => !state.claimDeclarations[s] && isHumanSeat(s));
      return w.length ? w[0] : null;
    }
    if (state.turnPhase === 'discard' && isHumanSeat(state.currentTurn) && !state.players[state.currentTurn].hasWon) {
      return state.currentTurn;
    }
    return null;
  }

  function afterStateChange() {
    if (state.phase === 'ended' && state.result && !state._scoreCommitted) {
      state._scoreCommitted = true;
      const bucket = playMode === 'solo' ? prefs.scoresSolo : prefs.scoresMulti;
      for (let s = 0; s < 4; s++) bucket[s] += state.result.deltas[s];
      savePrefs();
    }

    if (playMode === 'local' && state.phase !== 'ended') {
      const nextH = findNextLocalHumanActor();
      if (nextH !== null && nextH !== viewingSeat) {
        viewingSeat = nextH;
        selectedTileUid = null;
        swapDraft = [];
        showPassCurtain(viewingSeat);
      }
    }

    syncVisualCuesFromState();
    syncAllP2PPeers();
    renderAll();
    scheduleAiIfNeeded();
  }

  function scheduleAiIfNeeded() {
    if (state?.phase === 'opening' || (waitingForStart && activeTransport)) return;
    clearAiTimer();
    if (!state || state.phase === 'ended') return;
    if (playMode === 'p2p' && activeTransport && !activeTransport.isHost) return;

    const epoch = controllerEpoch;
    const snapState = state;
    const expectedPhase = state.phase;
    const expectedTurnPhase = state.turnPhase;
    const expectedTurn = state.currentTurn;
    const isStale = () => (
      epoch !== controllerEpoch ||
      state !== snapState ||
      !state ||
      state.phase !== expectedPhase ||
      state.turnPhase !== expectedTurnPhase ||
      (expectedTurnPhase === 'discard' && state.currentTurn !== expectedTurn)
    );

    if (state.phase === 'swap') {
      const aiSeats = [0, 1, 2, 3].filter(s => !isHumanSeat(s) && !state.players[s].swapSelected);
      if (aiSeats.length > 0) {
        aiTimer = setTimeout(() => {
          aiTimer = null;
          if (isStale()) return;
          for (const s of aiSeats) {
            if (state.phase !== 'swap' || isHumanSeat(s) || state.players[s].swapSelected) continue;
            const pick = AI.chooseSwapThree(state.players[s].hand, seatLevels[s]);
            C.submitSwapSelection(state, s, pick, { skipUndo: true });
          }
          renderAll();
          if (state.phase !== 'swap') afterStateChange();
        }, 120);
      }
      return;
    }

    if (state.phase === 'dingque') {
      const aiSeats = [0, 1, 2, 3].filter(s => !isHumanSeat(s) && state.players[s].voidSuit < 0);
      if (aiSeats.length > 0) {
        aiTimer = setTimeout(() => {
          aiTimer = null;
          if (isStale()) return;
          for (const s of aiSeats) {
            if (state.phase !== 'dingque' || isHumanSeat(s) || state.players[s].voidSuit >= 0) continue;
            const suit = AI.chooseDingqueSuit(state.players[s].hand, seatLevels[s]);
            C.submitDingque(state, s, suit, { skipUndo: true });
          }
          renderAll();
          if (state.phase !== 'dingque') afterStateChange();
        }, 120);
      }
      return;
    }

    const pace = getPaceConfig();
    if (state.turnPhase === 'claim') {
      const aiWaiters = Object.keys(state.pendingClaims).map(Number)
        .filter(s => !state.claimDeclarations[s] && !isHumanSeat(s));
      if (aiWaiters.length > 0) {
        const delayMs = hasLocalHumanClaimPending() ? 220 : pace.claim;
        aiTimer = setTimeout(() => {
          aiTimer = null;
          if (isStale()) return;
          for (const s of aiWaiters) {
            if (isHumanSeat(s) || state.claimDeclarations[s]) continue;
            const pub = AI.makePublicView(state, s);
            const chosen = AI.chooseClaim(pub, state.pendingClaims[s], seatLevels[s]);
            C.submitClaimDeclaration(state, s, chosen, { skipUndo: true });
            if (state.phase !== 'playing' || state.turnPhase !== 'claim') break;
          }
          afterStateChange();
        }, delayMs);
      }
      return;
    }

    if (state.turnPhase === 'discard' && !isHumanSeat(state.currentTurn) && !state.players[state.currentTurn].hasWon) {
      const delayMs = lastActionWasMeld ? pace.afterMeld : pace.discard;
      aiTimer = setTimeout(() => {
        aiTimer = null;
        if (isStale() || isHumanSeat(state.currentTurn)) return;
        const s = state.currentTurn;
        const pub = AI.makePublicView(state, s);
        const selfActs = C.getSelfActions(state, s);
        const choice = AI.chooseSelfAction(pub, selfActs, seatLevels[s]);
        if (choice && choice.type === 'zimo') {
          C.applySelfAction(state, s, { type: 'zimo' }, { skipUndo: true });
        } else if (choice && (choice.type === 'ankan' || choice.type === 'kakan')) {
          C.applySelfAction(state, s, choice, { skipUndo: true });
        } else {
          const uid = AI.pickDiscard(pub, seatLevels[s]);
          C.applyDiscard(state, s, uid, { skipUndo: true });
        }
        afterStateChange();
      }, delayMs);
    }
  }

  function renderAll() {
    if (state) { renderOpening(); renderThrow(); }
    renderTable();
    renderSidePanels();
  }

  function setMobileTab(tab) {
    activeTab = tab;
    const ws = $('workspace');
    if (ws) ws.dataset.tab = tab;
    document.querySelectorAll('.mobile-tabs .tab-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tabTarget === tab);
    });
    if (tab === 'eval' && isEvalAllowedForSeat(viewingSeat) && !evalEnabled) {
      evalEnabled = true;
    }
    if (tab !== 'table') setSideTab(tab);
    renderAll();
  }

  function setSideTab(tab) {
    activeSideTab = tab;
    const ps = $('paneSide');
    if (ps) ps.dataset.sideTab = tab;
    document.querySelectorAll('.side-tab-btn').forEach(btn => {
      const on = btn.dataset.sideTarget === tab;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-selected', String(on));
    });
  }

  function handleUndo() {
    if (!state) return;
    if (playMode === 'p2p' && activeTransport) {
      if (!activeTransport.isHost) {
        if (p2pRole === 'spectator') return;
        sendToHost({ type: 'action_undo_req', seat: viewingSeat });
        showToast(t('undoWaitingPeer'));
        return;
      }
      if (!state.undoStack.length) { showToast(t('undoEmpty')); return; }
      const humanPeers = [...p2pPeers.entries()].filter(([, info]) => info.role === 'player');
      if (humanPeers.length === 0) {
        const prev = C.undoState(state);
        if (prev) { controllerEpoch++; clearAiTimer(); state = prev; state.controllerEpoch = controllerEpoch; selectedTileUid = null; swapDraft = []; syncAllP2PPeers(); renderAll(); }
        return;
      }
      activeTransport.sendTo(humanPeers[0][0], { type: 'undo_req', fromSeat: 0 });
      showToast(t('undoWaitingPeer'));
      return;
    }
    if (!state.undoStack.length) { showToast(t('undoEmpty')); return; }
    if (playMode !== 'solo') {
      const dlg = $('undoReqDialog');
      $('undoReqDesc').textContent = t('undoRequestDesc', { name: seatDisplayName(viewingSeat) });
      pendingUndoResolver = () => {
        const prev = C.undoState(state);
        if (prev) { state = prev; selectedTileUid = null; swapDraft = []; showToast(t('undoAccepted')); renderAll(); }
      };
      pendingUndoDecliner = null;
      dlg.showModal();
      return;
    }
    const prev = C.undoState(state);
    if (prev) { controllerEpoch++; clearAiTimer(); state = prev; state.controllerEpoch = controllerEpoch; selectedTileUid = null; swapDraft = []; renderAll(); }
  }

  function handleRedo() {
    if (!state || !state.redoStack.length) { showToast(t('redoEmpty')); return; }
    const next = C.redoState(state);
    if (next) {
      controllerEpoch++;
      clearAiTimer();
      state = next;
      state.controllerEpoch = controllerEpoch;
      selectedTileUid = null;
      swapDraft = [];
      renderAll();
      // Resume only at the live end of solo history. Earlier positions stay paused.
      if (playMode === 'solo' && !state.redoStack.length && !state.puzzleId) scheduleAiIfNeeded();
    }
  }

  function toggleEval() {
    if (!isEvalAllowedForSeat(viewingSeat)) { showToast(t('evalLocked')); return; }
    evalEnabled = !evalEnabled;
    if (evalEnabled) {
      setSideTab('eval');
      if (window.matchMedia('(max-width: 959px)').matches) setMobileTab('eval');
    }
    renderAll();
  }

  function buildShareUrl() {
    const base = location.protocol === 'file:'
      ? 'https://peterkuo.github.io/sichuan-mahjong/'
      : location.origin + location.pathname;
    const lang = getActiveLang();
    const params = ['rules=' + encodeURIComponent(C.encodeRules(state.rules))];
    if (state.puzzleId) params.push('puzzle=' + encodeURIComponent(state.puzzleId));
    if (p2pRoomCode && playMode === 'p2p') params.push('room=' + encodeURIComponent(p2pRoomCode));
    return `${base}?lang=${encodeURIComponent(lang)}#${params.join('&')}`;
  }

  function openShareDialog() {
    const url = buildShareUrl();
    $('shareUrlInput').value = url;
    $('shareDesc').textContent = t('shareDesc');
    const qrBox = $('shareQrBox');
    try { qrBox.innerHTML = QrEncode(url, 'L').toSvg({ pixelSize: 180, margin: 2 }); }
    catch { qrBox.textContent = url; }
    const nat = $('shareNativeBtn');
    if (nat) nat.hidden = typeof navigator.share !== 'function';
    $('shareDialog').showModal();
  }

  function openPuzzleDialog() {
    const list = $('puzzleList');
    list.innerHTML = C.PUZZLES.map(pz =>
      '<div class="puzzle-item"><div class="puzzle-meta"><h4>' + t(pz.titleKey) + '</h4><p>' + t(pz.descKey) + '</p></div>' +
      '<button type="button" class="act-btn primary" data-pz-id="' + pz.id + '">' + t('applyStart') + '</button></div>'
    ).join('');
    list.querySelectorAll('[data-pz-id]').forEach(btn => {
      btn.addEventListener('click', () => { loadPuzzle(btn.dataset.pzId); $('puzzleDialog').close(); });
    });
    $('puzzleDialog').showModal();
  }

  function loadPuzzle(puzzleId) {
    cleanup({ keepToast: true });
    playMode = 'solo';
    seatTypes = ['human', 'ai', 'ai', 'ai'];
    state = C.createPuzzleState(puzzleId, prefs.rules);
    viewingSeat = 0;
    selectedTileUid = null;
    swapDraft = [];
    hintedTileUid = null;
    const closeBtn = $('resultDismissBtn');
    if (closeBtn) closeBtn.setAttribute('aria-label', t('close'));

    renderModeBadge();
    renderAll();
  }

  function syncModeDialogFromState() {
    const r = state ? state.rules : prefs.rules;
    $('rZimoBonus').value = r.zimoBonus;
    updatePointPreview();
    $('rSwapDir').value = r.swapDir;
    fillPoints(r);
    $('rSwapThree').checked = r.swapThree;
    $('rMultiRon').checked = r.multiRon;
    $('rGangTaxRefund').checked = r.gangTaxRefund;
    $('assistPolicySelect').value = assistPolicy;

    document.querySelectorAll('#modeSegRow .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === playMode));
    const preset = C.detectPreset(r);
    document.querySelectorAll('#presetSegRow .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.preset === preset));
    $('p2pLobbyBox').hidden = playMode !== 'p2p';
    renderSeatConfigBox();
  }

  function renderSeatConfigBox() {
    const box = $('seatConfigBox');
    box.innerHTML = [0, 1, 2, 3].map(s =>
      '<div class="seat-cfg-row"><span>' + seatCompassName(s) + ' · ' + t('seatLabel', { n: s + 1 }) + '</span>' +
      '<select class="ctrl-select" data-seat-type="' + s + '">' +
      '<option value="human"' + (seatTypes[s] === 'human' ? ' selected' : '') + '>' + t('human') + '</option>' +
      '<option value="ai"' + (seatTypes[s] === 'ai' ? ' selected' : '') + '>' + t('ai') + '</option></select>' +
      '<select class="ctrl-select" data-seat-lv="' + s + '">' +
      [1, 2, 3, 4, 5, 6].map(lv => '<option value="' + lv + '"' + (seatLevels[s] === lv ? ' selected' : '') + '>Lv.' + lv + '</option>').join('') +
      '</select></div>'
    ).join('');
  }

  function readRulesFromDialog() {
    return C.normalizeRules({
      swapThree: $('rSwapThree').checked,
      swapDir: $('rSwapDir').value,
      multiRon: $('rMultiRon').checked,
      fanCap: pointDraft().fanCap,
      zimoBonus: $('rZimoBonus').value,
      gangTaxRefund: $('rGangTaxRefund').checked,
      basePts: pointDraft().basePts
    });
  }

  function syncAllP2PPeers() {
    if (playMode !== 'p2p' || !activeTransport || !activeTransport.isHost || !state) return;
    const seqNum = ++syncSeq;
    for (const [peerId, info] of p2pPeers) {
      const targetSeat = info.role === 'spectator' ? -1 : info.seat;
      activeTransport.sendTo(peerId, {
        type: 'sync_state',
        waitingForStart,
        syncSeq: seqNum,
        state: makeSanitizedSnapshotForSeat(state, targetSeat),
        assignedSeat: info.seat,
        role: info.role,
        seatTypes: seatTypes.slice()
      });
    }
  }

  function startP2P(opts) {
    if (opts.isHost && !$('modeDialog').open) syncModeDialogFromState();
    if (opts.isHost && !updatePointPreview(true)) return;
    announcedPoints = '';
    if (!P2P) { showToast(t('onlineOnly')); return; }
    cleanup({ keepToast: true });
    stopThrow();
    playMode = 'p2p';
    p2pRole = opts.role || 'player';
    p2pRoomCode = P2P.normalizeRoomCode(opts.roomCode) || P2P.genRoomCode();
    p2pSeat = opts.isHost ? 0 : (opts.role === 'spectator' ? 0 : -1);
    p2pConnectedPeers = 0;
    lastRemoteSyncSeq = -1;
    if (opts.isHost) seatTypes = ['human', 'ai', 'ai', 'ai'];

    const transport = new P2P.PeerTransport({
      mode: opts.mode || $('p2pTransportSelect').value || 'webrtc',
      roomCode: p2pRoomCode,
      isHost: Boolean(opts.isHost),
      role: p2pRole,
      onStatus: (status, info) => {
        const box = $('p2pRoomInfo');
        box.hidden = false;
        $('p2pLeaveRow').hidden = false;
        box.textContent = t('roomStatus', { code: p2pRoomCode, role: p2pRole, count: p2pConnectedPeers }) + ' · ' + status + (info ? ' (' + info + ')' : '');
      },
      onPeerJoin: (peerId, role, hello = {}) => {
        if (transport.isHost && state) {
          if (p2pPeers.has(peerId)) return;
          let assignedSeat = -1;
          let assignedRole = role === 'spectator' ? 'spectator' : 'player';
          if (assignedRole === 'player') {
            const occupied = new Set([...p2pPeers.values()].filter(p => p.role === 'player' && p.seat >= 1).map(p => p.seat));
            assignedSeat = availableSeat(occupied, hello.reconnectToken);
            if (assignedSeat < 1) assignedRole = 'spectator';
            else {
              seatTypes[assignedSeat] = 'human';
              controllerEpoch++;
              state.controllerEpoch = controllerEpoch;
              clearAiTimer();
            }
          }
          p2pPeers.set(peerId, { seat: assignedSeat, role: assignedRole });
          p2pConnectedPeers = p2pPeers.size;
          syncAllP2PPeers();
          renderAll();
          scheduleAiIfNeeded();
        } else {
          p2pConnectedPeers++;
        }
        const box = $('p2pRoomInfo');
        box.hidden = false;
        box.textContent = t('roomStatus', { code: p2pRoomCode, role: p2pRole, count: p2pConnectedPeers });
      },
      onPeerLeave: (peerId) => {
        if (transport.isHost && peerId && p2pPeers.has(peerId)) {
          const info = p2pPeers.get(peerId);
          p2pPeers.delete(peerId);
          p2pConnectedPeers = p2pPeers.size;
          if (info && info.role === 'player' && info.seat >= 1) {
            seatTypes[info.seat] = 'ai';
            controllerEpoch++;
            if (state) state.controllerEpoch = controllerEpoch;
            clearAiTimer();
            syncAllP2PPeers();
            renderAll();
            scheduleAiIfNeeded();
          }
        } else {
          p2pConnectedPeers = Math.max(0, p2pConnectedPeers - 1);
        }
        $('p2pRoomInfo').textContent = t('roomStatus', { code: p2pRoomCode, role: p2pRole, count: p2pConnectedPeers });
      },
      onMessage: (msg, fromPeer) => handleP2PMessage(msg, fromPeer)
    });
    prepareSeats(Boolean(opts.isHost));
    activeTransport = transport;
    transport.start();
    lockTablePoints(true);
    if (opts.isHost) startNewHand({ rules: readRulesFromDialog(), useCrypto: true });
    const closeBtn = $('resultDismissBtn');
    if (closeBtn) closeBtn.setAttribute('aria-label', t('close'));

    renderModeBadge();
    renderAll();
  }

  function makeSanitizedSnapshotForSeat(st, targetSeat) {
    const snapshot = C.sanitizeStateForPlayer(st, targetSeat);
    if (st.phase === 'opening' && thrownDice()) snapshot.throwElapsed = performance.now() - throwStart;
    return snapshot;
  }

  function makeSanitizedSnapshotForSpectator(st) {
    return C.sanitizeStateForPlayer(st, -1);
  }

  function handleP2PMessage(msg, fromPeer) {
    if (waitingForStart && activeTransport?.isHost) return;
    if (!msg || !msg.type) return;
    if (msg.type === 'roll_dice') {
      const peer = p2pPeers.get(fromPeer);
      if (activeTransport?.isHost && state?.phase === 'opening' &&
          peer?.role === 'player' && peer.seat === rollerSeat() && isHumanSeat(peer.seat) &&
          msg.throwId === state.throwId) beginThrow();
      return;
    }
    if (state?.phase === 'opening' && msg.type !== 'sync_state') return;
    if (msg.type === 'sync_state' && msg.state) {
      if (activeTransport?.isHost) return;
      if (activeTransport && activeTransport.isHost) return;
      if (typeof msg.syncSeq === 'number') {
        if (!Number.isInteger(msg.syncSeq) || msg.syncSeq <= lastRemoteSyncSeq) return;
        lastRemoteSyncSeq = msg.syncSeq;
      }
      const wasWaiting = waitingForStart;
      waitingForStart = Boolean(msg.waitingForStart);
      state = msg.state;
      if (wasWaiting && !waitingForStart) { $('pointNotice').close(); $('modeDialog').close(); }
      if (Array.isArray(msg.seatTypes) && msg.seatTypes.length === 4) seatTypes = msg.seatTypes.slice();
      if (msg.role === 'spectator' || msg.assignedSeat === -1) {
        p2pRole = 'spectator';
        p2pSeat = 0;
      } else if (typeof msg.assignedSeat === 'number' && msg.assignedSeat >= 0) {
        p2pRole = 'player';
        p2pSeat = msg.assignedSeat;
      }
      viewingSeat = p2pSeat;
      syncVisualCuesFromState();
      renderModeBadge();
      showRoomPoints(state.rules);
      if (state.phase === 'opening' && !waitingForStart) setMobileTab('table');
      renderAll();
      return;
    }
    if (msg.type === 'undo_req' && activeTransport && !activeTransport.isHost) {
      const dlg = $('undoReqDialog');
      $('undoReqDesc').textContent = t('undoRequestDesc', { name: seatDisplayName(msg.fromSeat || 0) });
      pendingUndoResolver = () => { sendToHost({ type: 'undo_resp', seat: p2pSeat, accepted: true }); };
      pendingUndoDecliner = () => { sendToHost({ type: 'undo_resp', seat: p2pSeat, accepted: false }); };
      if (dlg && !dlg.open) dlg.showModal();
      return;
    }
    if (msg.type === 'undo_declined' && activeTransport && !activeTransport.isHost) {
      showToast(t('undoDeclined'));
      return;
    }
    if (!activeTransport || !activeTransport.isHost || !state || !fromPeer) return;
    const info = p2pPeers.get(fromPeer);
    if (!info || info.role !== 'player' || info.seat !== msg.seat) return;
    if (msg.type === 'action_undo_req') {
      if (!state.undoStack.length) { activeTransport.sendTo(fromPeer, { type: 'undo_declined' }); return; }
      const dlg = $('undoReqDialog');
      $('undoReqDesc').textContent = t('undoRequestDesc', { name: seatDisplayName(msg.seat) });
      pendingUndoResolver = () => {
        const prev = C.undoState(state);
        if (prev) { state = prev; selectedTileUid = null; swapDraft = []; showToast(t('undoAccepted')); syncAllP2PPeers(); renderAll(); }
      };
      pendingUndoDecliner = () => { activeTransport.sendTo(fromPeer, { type: 'undo_declined' }); };
      if (dlg && !dlg.open) dlg.showModal();
      return;
    }
    if (msg.type === 'undo_resp') {
      if (msg.accepted && state.undoStack.length) {
        const prev = C.undoState(state);
        if (prev) { controllerEpoch++; clearAiTimer(); state = prev; state.controllerEpoch = controllerEpoch; selectedTileUid = null; swapDraft = []; showToast(t('undoAccepted')); syncAllP2PPeers(); renderAll(); }
      } else {
        showToast(t('undoDeclined'));
      }
      return;
    }
    if (msg.type === 'action_swap' && Array.isArray(msg.uids)) {
      try { C.submitSwapSelection(state, msg.seat, msg.uids, { skipUndo: true }); afterStateChange(); } catch { /* ignore */ }
      return;
    }
    if (msg.type === 'action_dingque' && msg.suit != null) {
      try { C.submitDingque(state, msg.seat, msg.suit, { skipUndo: true }); afterStateChange(); } catch { /* ignore */ }
      return;
    }
    if (msg.type === 'action_self' && msg.action) {
      try { C.applySelfAction(state, msg.seat, msg.action, { skipUndo: true }); afterStateChange(); } catch { /* ignore */ }
      return;
    }
    if (msg.type === 'action_discard' && msg.uid != null) {
      try { C.applyDiscard(state, msg.seat, msg.uid, { skipUndo: true }); afterStateChange(); } catch { /* ignore */ }
      return;
    }
    if (msg.type === 'action_claim') {
      try { C.submitClaimDeclaration(state, msg.seat, msg.action, { skipUndo: true }); afterStateChange(); } catch { /* ignore */ }
    }
  }

  // Draft points are isolated from the hand until a new game or room starts.
  const pointFields = ["basePts","fanCap"];
  let announcedPoints = '';
  function pointDraft() {
    const values = {};
    for (const key of pointFields) values[key] = $('points-' + key).valueAsNumber;
    return values;
  }

  function pointExample(values) {
    const rules = { ...values, zimoBonus: values.zimoBonus ?? $('rZimoBonus').value };
    const ron = C.fanPayment(3, false, rules);
    const draw = C.fanPayment(3 + Number(rules.zimoBonus === 'fan'), true, rules);
    return t('pointRon') + ' · ' + values.basePts + ' × 2^' + ron.cappedFan + ' = ' + ron.payPerLoser +
      '\n' + t('pointDraw') + ' · ' + t('pointEach') + ' ' + draw.payPerLoser +
      '\n' + t('pointCap') + ' · 0 = ' + t('pointUnlimited');
  }

  function updatePointPreview(report = false) {
    const values = pointDraft();
    const first = pointFields.find(key => !C.validTablePoint(key, values[key]));
    for (const key of pointFields) {
      const input = $('points-' + key);
      input.setAttribute('aria-invalid', String(!C.validTablePoint(key, values[key])));
    }
    $('pointPicks').querySelectorAll('button').forEach(btn => {
      btn.setAttribute('aria-pressed', String(btn.dataset.values === pointFields.map(k => values[k]).join('/')));
    });
    if (first) {
      const input = $('points-' + first);
      $('pointPreview').textContent = input.labels[0].querySelector('span').textContent + ' · ' +
        t('pointInteger') + ' (' + input.min + '–' + input.max + (input.step > 1 ? ', ×' + input.step : '') + ')';
      if (report) {
        input.scrollIntoView({block: 'center'});
        input.focus({preventScroll: true});
        input.reportValidity();
      }
      return false;
    }
    $('pointPreview').textContent = t('pointExample') + ' · ' + pointExample(values);
    return true;
  }

  function fillPoints(rules) {
    for (const key of pointFields) $('points-' + key).value = rules[key];
    updatePointPreview();
  }

  let waitingForStart = false;
  let guestSeats = [];
  const returningSeats = new Map();

  function drawIndex(n) {
    const value = new Uint32Array(1);
    do { crypto.getRandomValues(value); } while (value[0] >= Math.floor(4294967296 / n) * n);
    return value[0] % n;
  }

  // The host alone cuts the wall. The public animation contains no concealed tiles.
  let autoRollTimer = null, throwTimer = null, throwKey = '', throwSkipped = false;
  let throwStart = 0;
  const isTableHost = () => playMode !== 'p2p' || activeTransport?.isHost;
  const rollerSeat = () => state.dealerSeat;
  const rollDuration = () => 4250;

  function stopThrow() {
    clearTimeout(autoRollTimer);
    clearTimeout(throwTimer);
    autoRollTimer = throwTimer = null;
    throwKey = '';
    throwSkipped = false;
    $('throwStage').hidden = true;
  }

  function beginThrow() {
    if (!isTableHost() || waitingForStart || state.phase !== 'opening' || state.opening) return;
    const dice = rollDice();
    state.opening = C.wallOpening(dice, state.wall.length, state.dealerSeat);
    throwStart = performance.now();
    syncAllP2PPeers();
    renderAll();
  }

  function finishThrow() {
    if (!isTableHost() || state.phase !== 'opening') return;
    stopThrow();
    const table = state;
    if (!table.opening) return;
    state = C.createNewHand({ ...table, dice: table.opening.dice });
    state.controllerEpoch = table.controllerEpoch;
    state.swapDirActual = table.swapDirActual;
    state.swapOffset = table.swapOffset;
    state.log[0].swapDir = table.swapDirActual;
    if (playMode === 'local') {
      viewingSeat = findNextLocalHumanActor() ?? viewingSeat;
      if (isHumanSeat(viewingSeat)) showPassCurtain(viewingSeat);
    }
    afterStateChange();
  }

  function makeDice(values) {
    const pips = ['', '5', '19', '159', '1379', '13579', '134679'];
    return values.map(front => {
      const top = [0,2,3,1,1,3,2][front];
      const right = [0,3,1,2,5,6,4][front];
      const faces = [front, 7 - front, top, 7 - top, right, 7 - right];
      return '<div class="toss"><div class="cube">' + faces.map(n =>
        '<span class="die-face d' + n + '">' + Array.from(pips[n], k =>
          '<i style="grid-area:' + (1 + Math.floor((k - 1) / 3)) + '/' + (1 + (k - 1) % 3) + '"></i>').join('') +
        '</span>').join('') + '</div></div>';
    }).join('');
  }

  function throwSummary() {
    return t('pointDealer') + ' · ' + seatDisplayName(state.dealerSeat);
  }

  function thrownDice() {
    return state.opening?.dice;
  }

  function paintThrow(ms) {
    const o = state.opening, dice = thrownDice();
    const roller = rollerSeat();
    const total = dice ? dice.reduce((sum, n) => sum+n, 0) : 0;
    const countEnd = 2150;
    const counting = dice && ms >= 1000 && ms < countEnd;
    const reveal = o && ms >= countEnd;
    const packet = reveal ? Math.max(0, Math.min(17, Math.floor((ms - rollDuration() + 1190) / 65) + 1)) : 0;
    const step = counting ? Math.min(total, 1 + Math.floor((ms - 1000) * total / (countEnd - 1000))) : 1;
    const active = reveal ? (packet ? (state.dealerSeat + packet - 1) % 4 : o.side)
      : (roller + step - 1) % 4;
    for (let rel = 0; rel < 4; rel++) {
      const seat = (viewingSeat + rel) % 4;
      const chip = $('throwSeat' + rel);
      chip.classList.toggle('lit', seat === active);
      chip.classList.toggle('east', Boolean(reveal && seat === o.side));
      const offset = (seat - state.dealerSeat + 4) % 4;
      const taken = Math.min(12, 4 * Math.floor((packet + 3 - offset) / 4))
        + Number(packet > 12 + offset) + Number(packet === 17 && !offset);
      const name = (seat === state.dealerSeat ? t('dealerMark') + ' · ' : '') +
        seatDisplayName(seat) + (taken ? ' ×' + taken : '');
      if (chip.textContent !== name) chip.textContent = name;
      const rack = $('throwRack' + rel);
      if (rack.childElementCount !== taken) rack.innerHTML = '<i></i>'.repeat(taken);
    }
    const button = $('throwButton');
    button.hidden = !dice ? !isLocalControlSeat(roller) : throwSkipped || ms >= rollDuration();
    button.textContent = t(dice ? 'skipRoll' : 'rollDice');
    $('throwTotal').textContent = dice && ms >= 1000 ?
      dice.join(' + ') + ' = ' + total
      : t('pointDealer') + ' · ' + seatDisplayName(state.dealerSeat);
    $('throwStatus').textContent = packet ? t('dealTiles') : reveal
      ? t('wallBreak').split('·')[0].trim() + ' · ' + openSeatName(o.side) + ' − ' + o.skip
      : counting ? step + ' / ' + total
      : seatDisplayName(roller) + ' · ' + (isHumanSeat(roller) ? t('human') : t('ai'));
    const summary = reveal ? throwSummary() : !dice && button.hidden ? t('rollDice') + ' …' : '';
    if ($('throwSummary').textContent !== summary) $('throwSummary').textContent = summary;
    $('throwStage').classList.toggle('settled', throwSkipped);
  }

  function renderThrow() {
    if (state.phase !== 'opening' || waitingForStart || (!isTableHost() && !announcedPoints)) {
      if (throwKey) stopThrow();
      return;
    }
    const dice = thrownDice();
    const key = state.throwId + (dice ? '-roll' : '-ready');
    if (key !== throwKey) {
      stopThrow();
      throwKey = key;
      $('throwStage').hidden = false;
      $('throwDice').classList.toggle('rolling', Boolean(dice));
      $('throwDice').innerHTML = makeDice(dice || [1, 4]);
      if (dice && !isTableHost()) {
        const elapsed = Math.min(rollDuration(), Math.max(0, state.throwElapsed || 0));
        throwStart = performance.now() - elapsed;
        for (const animation of $('throwDice').getAnimations({ subtree: true })) animation.currentTime = elapsed;
      }
    }
    clearTimeout(autoRollTimer);
    clearTimeout(throwTimer);
    if (!dice) {
      paintThrow(0);
      if (isTableHost() && !isHumanSeat(rollerSeat())) autoRollTimer = setTimeout(beginThrow, 350);
      return;
    }
    function tick() {
      if (key !== throwKey) return;
      const ms = performance.now() - throwStart;
      if (ms >= rollDuration() && isTableHost()) { finishThrow(); return; }
      if (!throwSkipped) paintThrow(ms);
      if (ms < rollDuration()) throwTimer = setTimeout(tick, 30);
    }
    tick();
  }

  function handleThrowClick() {
    if (state.phase !== 'opening' || waitingForStart) return;
    if (thrownDice()) {
      if (isTableHost() && !p2pPeers.size) finishThrow();
      else { throwSkipped = true; paintThrow(rollDuration()); }
    } else if (isLocalControlSeat(rollerSeat())) {
      if (isTableHost()) beginThrow();
      else activeTransport.sendTo(activeTransport.hostPeerId, { type: 'roll_dice', throwId: state.throwId });
    }
  }

  function rollDice() {
    return Array.from({ length: 2 }, () => drawIndex(6) + 1);
  }

  function prepareSeats(host) {
    returningSeats.clear();
    guestSeats = [1, 2, 3];
    for (let i = guestSeats.length - 1; i > 0; i--) {
      const j = drawIndex(i + 1);
      [guestSeats[i], guestSeats[j]] = [guestSeats[j], guestSeats[i]];
    }
    waitingForStart = host;
    $('roomBegin').hidden = !host;
  }

  function availableSeat(occupied, token) {
    const previous = token && returningSeats.get(token);
    const seat = previous && !occupied.has(previous) ? previous : guestSeats.find(n => !occupied.has(n));
    if (seat && token && returningSeats.size < 64) returningSeats.set(token, seat);
    return seat ?? -1;
  }

  function openSeatName(seat) {
    return seatCompassName(seat);
  }

  function openingText(compact = false) {
    const o = state?.opening;
    if (state?.phase === 'opening') return '';
    if (!o || !Array.isArray(o.dice)) return '';
    const total = o.dice.reduce((sum, n) => sum + n, 0);
    const first = openSeatName(o.firstSeat) + ' #' + o.firstStack;
    if (compact) {
      const value = total;
      if (getActiveLang() === 'zh-TW') return value + '點 · ' + openSeatName(o.firstSeat) + '第' + o.firstStack + '墩';
      if (getActiveLang() === 'zh-CN') return value + '点 · ' + openSeatName(o.firstSeat) + '第' + o.firstStack + '墩';
      return value + ' · ' + first;
    }
    return t('pointDealer') + ' · ' + seatDisplayName(state.dealerSeat) + '\n' +
      o.dice.join('+') + ' = ' + total + '\n' + t('wallBreak') + ' · ' + openSeatName(o.side) + ' − ' + o.skip +
      '\n' + t('firstStack') + ' · ' + first;
  }

  function renderWindGuide() {
    const guide = $('windGuide');
    guide.hidden = state.phase === 'opening';
    if (guide.hidden) return;
    const zh = getActiveLang().startsWith('zh');
    const spectator = playMode === 'p2p' && p2pRole === 'spectator';
    const side = state.opening?.side;
    const rel = Number.isInteger(side) ? (side - viewingSeat + 4) % 4 : null;
    const pos = t(spectator ? 'guidePositions' : 'guideSides').split('|')[rel];
    const title = zh ? '第' + state.handNumber + '手' : '#' + state.handNumber;
    const wall = rel === null ? t('guideBreak') + (zh ? '未知' : ' —') : (zh ? pos : '') + t('guideBreak');
    guide.textContent = title;
    const cap = state.rules.fanCap ? t('capTag', { n: state.rules.fanCap }) : t('capNone');
    const fan = zh ? '番' : 'F';
    const bonus = state.rules.zimoBonus;
    const draw = bonus === 'fan' ? '+1' + fan : bonus === 'base' ? (zh ? '+1底' : t('zimoBase')) : '+0';
    const labels = [[t('guideRoot'), '+1' + fan], [t('guideDraw'), draw]];
    const breakInfo = zh || rel === null ? wall : wall + ' ' + pos;
    const info = labels.map(pair => pair.join(' ')).join(' · ');
    guide.dataset.details = title + ' · ' + breakInfo + '\n' + cap + ' · ' + info;
    if (zh) guide.dataset.details += getActiveLang() === 'zh-TW'
      ? '\n四張同牌算一根，龍七對已包含第一根。'
      : '\n四张同牌算一根，龙七对已包含第一根。';
    guide.setAttribute('aria-label', guide.dataset.details);
  }

  function renderOpening() {
    renderWindGuide();
    const el = $('openingInfo');
    const text = openingText(true);
    el.hidden = !text;
    el.textContent = text;
    el.title = openingText();
    el.setAttribute('aria-label', el.title || t('wallBreak'));
    $('roomBegin').hidden = !(waitingForStart && activeTransport?.isHost);
    $('roomWait').hidden = !(waitingForStart && activeTransport && !activeTransport.isHost);
  }

  function bindOpening() {
    $('throwButton').addEventListener('click', handleThrowClick);
    $('openingInfo').addEventListener('click', () => showPointDetails(state.rules));
    $('windGuide').addEventListener('click', () => showPointDetails(state.rules));
    $('roomBegin').addEventListener('click', () => {
      if (!activeTransport?.isHost || !waitingForStart) return;
      waitingForStart = false;
      $('modeDialog').close();
      syncAllP2PPeers();
      renderAll();
      scheduleAiIfNeeded();
    });
    for (const id of ['disconnectBtn', 'leaveToAiBtn']) {
      $(id)?.addEventListener('click', () => {
        prepareSeats(false);
        if (state?.phase !== 'opening') return;
        const pending = state;
        stopThrow();
        // A guest has no private wall. Start a fresh solo hand after the room closes.
        queueMicrotask(() => {
          if (state !== pending || playMode !== 'solo' || activeTransport) return;
          p2pSeat = viewingSeat = 0;
          p2pRole = 'player';
          seatTypes = ['human', 'ai', 'ai', 'ai'];
          startNewHand({ rules: prefs.rules });
        });
      });
    }
  }



  function bindTablePoints() {
    bindOpening();
    const riverObserver = new ResizeObserver(fitRivers);
    riverObserver.observe(document.querySelector('.center-arena'));
    riverObserver.observe(document.querySelector('.compass-hub'));
    $('ruleTag').addEventListener('click', () => { if (state) showPointDetails(state.rules); });
    const changed = () => {
      updatePointPreview();
      document.querySelectorAll('#presetSegRow .seg-btn').forEach(btn => btn.classList.remove('active'));
    };
    $('pointCard').addEventListener('input', changed);
    $('pointPicks').querySelectorAll('button').forEach(btn => {
      btn.addEventListener('click', () => {
        const fields = btn.dataset.values.split('/');
        pointFields.forEach((key, i) => { $('points-' + key).value = fields[i]; });
        changed();
      });
    });
    $('pointAccept').addEventListener('click', () => $('pointNotice').close());
    for (const id of ['disconnectBtn', 'leaveToAiBtn']) {
      $(id)?.addEventListener('click', () => {
        announcedPoints = '';
        lockTablePoints(false);
      });
    }
  }

  function lockTablePoints(locked) {
    $('pointCard').disabled = locked;
    $('createRoomBtn').disabled = locked;
    $('applyModeBtn').disabled = locked;
    document.querySelectorAll('#presetSegRow button').forEach(b => { b.disabled = locked; });
  }

  function pointGuide(rules) {
    return $('ruleTag').textContent;
  }

  function showPointDetails(rules) {
    const guide = $('windGuide');
    const summary = guide.hidden ? '' : guide.dataset.details + '\n\n';
    $('pointTerms').textContent = summary + (openingText() ? openingText() + '\n\n' : '') + pointFields.map(key => {
      const label = $('points-' + key).labels[0].querySelector('span').textContent;
      return label + ' ' + rules[key];
    }).join(' · ') + '\n' + t('pointExample') + ' · ' + pointExample(rules) + '\n\n' + pointGuide(rules);
    if (!$('pointNotice').open) $('pointNotice').showModal();
  }

  function showRoomPoints(rules) {
    const signature = C.encodeRules(rules);
    if (signature === announcedPoints) return;
    announcedPoints = signature;
    fillPoints(rules);
    lockTablePoints(true);
    showPointDetails(rules);
  }


  function wireEvents() {
    bindTablePoints();
    $('rZimoBonus').addEventListener('change', () => updatePointPreview());
    $('language').addEventListener('change', e => { prefs.lang = e.target.value; savePrefs(); applyLanguage(); });
    $('levelSelect').addEventListener('change', e => {
      const lv = Number(e.target.value);
      prefs.aiLevel = lv; seatLevels = [lv, lv, lv, lv]; savePrefs(); renderAll();
    });
    $('shareBtn').addEventListener('click', openShareDialog);
    $('resultShareBtn').addEventListener('click', openShareDialog);
    $('help').addEventListener('click', () => $('helpDialog').showModal());

    $('swapRecBtn').addEventListener('click', () => {
      if (!state || state.phase !== 'swap') return;
      swapDraft = AI.chooseSwapThree(state.players[viewingSeat].hand, 6);
      renderTable();
    });
    $('swapConfirmBtn').addEventListener('click', () => {
      if (!state || state.phase !== 'swap' || state.players[viewingSeat].swapSelected) return;
      if (isP2PGuest()) {
        if (!C.isValidSwapSelection(state.players[viewingSeat].hand, swapDraft)) return;
        sendToHost({ type: 'action_swap', seat: viewingSeat, uids: swapDraft.slice() });
        swapDraft = [];
        renderTable();
        return;
      }
      try {
        C.submitSwapSelection(state, viewingSeat, swapDraft);
        swapDraft = [];
        afterStateChange();
      } catch (err) { showToast(err.message); }
    });
    for (let s = 0; s < 3; s++) {
      $('dqBtn' + s).addEventListener('click', () => {
        if (!state || state.phase !== 'dingque' || state.players[viewingSeat].voidSuit >= 0) return;
        if (isP2PGuest()) {
          sendToHost({ type: 'action_dingque', seat: viewingSeat, suit: s });
          return;
        }
        try {
          C.submitDingque(state, viewingSeat, s);
          afterStateChange();
        } catch (err) { showToast(err.message); }
      });
    }

    $('zimoBtn').addEventListener('click', () => {
      if (!state || state.phase !== 'playing' || state.turnPhase !== 'discard' || state.currentTurn !== viewingSeat) return;
      if (isP2PGuest()) {
        sendToHost({ type: 'action_self', seat: viewingSeat, action: { type: 'zimo' } });
        return;
      }
      try { C.applySelfAction(state, viewingSeat, { type: 'zimo' }); afterStateChange(); }
      catch (err) { showToast(err.message); }
    });
    $('kongSelfBtn').addEventListener('click', () => {
      if (!state || state.phase !== 'playing' || state.turnPhase !== 'discard' || state.currentTurn !== viewingSeat) return;
      const acts = C.getSelfActions(state, viewingSeat);
      const kong = acts.find(a => a.type === 'ankan' || a.type === 'kakan');
      if (!kong) return;
      if (isP2PGuest()) {
        sendToHost({ type: 'action_self', seat: viewingSeat, action: kong });
        selectedTileUid = null;
        return;
      }
      try { C.applySelfAction(state, viewingSeat, kong); selectedTileUid = null; afterStateChange(); }
      catch (err) { showToast(err.message); }
    });
    $('puzzleHintBtn').addEventListener('click', () => {
      const pz = state && state.puzzleId ? C.PUZZLES.find(p => p.id === state.puzzleId) : null;
      if (pz) showToast(t('puzzleHintMsg', { tiles: pz.bestDiscards.join(' / ') }));
    });
    $('clearSelBtn').addEventListener('click', () => {
      selectedTileUid = null; swapDraft = []; hintedTileUid = null; renderTable();
    });

    $('undoBtn').addEventListener('click', handleUndo);
    $('redoBtn').addEventListener('click', handleRedo);
    $('mobUndoBtn').addEventListener('click', handleUndo);
    $('evalToggleBtn').addEventListener('click', toggleEval);
    $('evalStatusTag').addEventListener('click', toggleEval);
    $('modeBadge').addEventListener('click', () => { syncModeDialogFromState(); $('modeDialog').showModal(); });
    $('newRoundBtn').addEventListener('click', requestNewRound);
    $('resultNextBtn').addEventListener('click', () => {
      const r = state.result || {};
      startNewHand({
        rules: prefs.rules,
        dealerSeat: r.nextDealerSeat != null ? r.nextDealerSeat : 0,
        handNumber: r.nextHandNumber || 1,
        keepScores: true
      });
    });
    $('resultDismissBtn').addEventListener('click', () => {
      resultDismissed = true;
      $('roundResult').hidden = true;
      renderActionsAndClaims();
    });
    $('resultReplayBtn').addEventListener('click', () => {
      resultDismissed = true;
      $('roundResult').hidden = true;
      setSideTab('record');
      if (window.matchMedia('(max-width: 959px)').matches) setMobileTab('record');
      else renderAll();
    });
    const reopenResult = () => {
      if (!state || state.phase !== 'ended') return;
      resultDismissed = false;
      setMobileTab('table');
      renderAll();
    };
    $('reopenResultBtn').addEventListener('click', reopenResult);
    $('recordResultBtn').addEventListener('click', reopenResult);

    $('modeBtn').addEventListener('click', () => { syncModeDialogFromState(); $('modeDialog').showModal(); });
    $('mobModeBtn').addEventListener('click', () => { syncModeDialogFromState(); $('modeDialog').showModal(); });

    document.querySelectorAll('#modeSegRow .seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const m = btn.dataset.mode;
        document.querySelectorAll('#modeSegRow .seg-btn').forEach(b => b.classList.toggle('active', b === btn));
        $('p2pLobbyBox').hidden = m !== 'p2p';
      });
    });

    document.querySelectorAll('#presetSegRow .seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const p = C.RULE_PRESETS[btn.dataset.preset];
        if (!p) return;
        $('rZimoBonus').value = p.zimoBonus;
        updatePointPreview();
        $('rSwapDir').value = p.swapDir;
        fillPoints(p);
        $('rSwapThree').checked = p.swapThree;
        $('rMultiRon').checked = p.multiRon;
        $('rGangTaxRefund').checked = p.gangTaxRefund;
        document.querySelectorAll('#presetSegRow .seg-btn').forEach(b => b.classList.toggle('active', b === btn));
      });
    });

    $('applyModeBtn').addEventListener('click', () => {
      if (!document.querySelector('#modeSegRow [data-mode="puzzle"].active') && !updatePointPreview(true)) return;
      const modeBtnActive = document.querySelector('#modeSegRow .seg-btn.active');
      playMode = modeBtnActive ? modeBtnActive.dataset.mode : 'solo';
      assistPolicy = $('assistPolicySelect').value;
      document.querySelectorAll('[data-seat-type]').forEach(sel => { seatTypes[Number(sel.dataset.seatType)] = sel.value; });
      document.querySelectorAll('[data-seat-lv]').forEach(sel => { seatLevels[Number(sel.dataset.seatLv)] = Number(sel.value); });
      if (playMode === 'solo') seatTypes = ['human', 'ai', 'ai', 'ai'];
      const rules = readRulesFromDialog();
      applyThemeAndIndex();
      $('modeDialog').close();
      startNewHand({ rules });
    });

    $('createRoomBtn').addEventListener('click', () => startP2P({ isHost: true, role: 'player' }));
    $('joinRoomBtn').addEventListener('click', () => startP2P({ isHost: false, roomCode: $('joinRoomInput').value, role: 'player' }));
    $('spectateBtn').addEventListener('click', () => startP2P({ isHost: false, roomCode: $('joinRoomInput').value, role: 'spectator' }));
    if ($('p2pInviteBtn')) {
      $('p2pInviteBtn').addEventListener('click', () => {
        $('modeDialog').close();
        openShareDialog();
      });
    }
    $('leaveToAiBtn').addEventListener('click', () => {
      cleanup({ voluntary: true, keepToast: true });
      playMode = 'solo'; p2pRole = 'player'; p2pSeat = 0; p2pRoomCode = null; viewingSeat = 0;
      seatTypes = ['human', 'ai', 'ai', 'ai'];
      $('p2pRoomInfo').hidden = true; $('p2pLeaveRow').hidden = true;
      renderModeBadge(); renderAll(); scheduleAiIfNeeded();
    });
    $('disconnectBtn').addEventListener('click', () => {
      cleanup({ keepToast: true });
      playMode = 'solo'; p2pRole = 'player'; p2pSeat = 0; p2pRoomCode = null; viewingSeat = 0;
      seatTypes = ['human', 'ai', 'ai', 'ai'];
      $('p2pRoomInfo').hidden = true; $('p2pLeaveRow').hidden = true;
      renderModeBadge(); renderAll();
    });

    $('resetScoreBtn').addEventListener('click', () => {
      if (playMode === 'solo') prefs.scoresSolo = [0, 0, 0, 0];
      else prefs.scoresMulti = [0, 0, 0, 0];
      if (state) state.scores = [0, 0, 0, 0];
      savePrefs(); showToast(t('scoresReset')); renderAll();
    });

    $('ioBtn').addEventListener('click', () => {
      $('ioTextarea').value = state && state.phase !== 'opening' ? C.exportRecordText(state) : '';
      $('ioStatus').textContent = ''; $('ioDialog').showModal();
    });
    $('ioCopyBtn').addEventListener('click', async () => {
      try { await copyWithFallback($('ioTextarea').value); showToast(t('copied')); }
      catch { $('ioTextarea').select(); }
    });
    $('ioDownloadBtn').addEventListener('click', () => {
      const blob = new Blob([$('ioTextarea').value], { type: 'text/plain;charset=utf-8' });
      const a = document.createElement('a');
      a.setAttribute('href', URL.createObjectURL(blob));
      a.download = 'sichuan-mahjong-record.txt';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.getAttribute('href')), 1500);
    });
    $('ioImportBtn').addEventListener('click', () => {
      try {
        const loaded = C.importRecordText($('ioTextarea').value);
        controllerEpoch++; clearAiTimer(); state = loaded; state.controllerEpoch = controllerEpoch; selectedTileUid = null; swapDraft = [];
        // Never carry the previous discard overlay into an imported position.
        lastVisualRoundKey = '';
        syncVisualCuesFromState();
        $('ioStatus').textContent = t('ioLoaded'); renderAll(); $('ioDialog').close();
      } catch (err) { $('ioStatus').textContent = t('ioError') + ' ' + err.message; }
    });

    $('puzzleBtn').addEventListener('click', openPuzzleDialog);
    $('shareCopyLinkBtn').addEventListener('click', async () => {
      try { await copyWithFallback($('shareUrlInput').value); showToast(t('copied')); }
      catch { $('shareUrlInput').select(); }
    });
    $('shareCopyRecordBtn').addEventListener('click', async () => {
      try { await copyWithFallback(C.exportRecordText(state)); showToast(t('copied')); }
      catch { showToast(t('copyFailed')); }
    });
    $('shareNativeBtn').addEventListener('click', async () => {
      try { if (navigator.share) await navigator.share({ title: t('appTitle'), url: $('shareUrlInput').value }); } catch { /* cancel */ }
    });

    $('curtainRevealBtn').addEventListener('click', () => { hidePassCurtain(); renderAll(); });
    $('undoAcceptBtn').addEventListener('click', () => {
      $('undoReqDialog').close();
      pendingUndoDecliner = null;
      if (pendingUndoResolver) {
        const fn = pendingUndoResolver;
        pendingUndoResolver = null;
        controllerEpoch++; clearAiTimer();
        fn();
        if (state) state.controllerEpoch = controllerEpoch;
      }
    });
    $('undoDeclineBtn').addEventListener('click', () => {
      $('undoReqDialog').close();
      pendingUndoResolver = null;
      if (pendingUndoDecliner) {
        const fn = pendingUndoDecliner;
        pendingUndoDecliner = null;
        fn();
      }
      showToast(t('undoDeclined'));
    });

    $('helpFeltSelect').addEventListener('change', e => { prefs.felt = e.target.value; savePrefs(); applyThemeAndIndex(); });
    $('helpIndexToggle').addEventListener('change', e => { prefs.showIndex = e.target.checked; savePrefs(); applyThemeAndIndex(); renderAll(); });
    $('helpPaceSelect')?.addEventListener('change', e => {
      prefs.pace = ['normal', 'slow', 'fast'].includes(e.target.value) ? e.target.value : 'normal';
      savePrefs();
      applyThemeAndIndex();
    });
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      btn.addEventListener('click', () => {
        prefs.shellTheme = btn.dataset.swatch;
        savePrefs();
        applyShellTheme();
      });
    });
    if ($('helpShellColor')) {
      $('helpShellColor').addEventListener('input', e => {
        prefs.shellTheme = 'custom';
        prefs.shellCustomColor = e.target.value;
        savePrefs();
        applyShellTheme();
      });
    }

    document.querySelectorAll('.side-tab-btn').forEach(btn => btn.addEventListener('click', () => setSideTab(btn.dataset.sideTarget)));
    document.querySelectorAll('.mobile-tabs .tab-btn').forEach(btn => btn.addEventListener('click', () => setMobileTab(btn.dataset.tabTarget)));
    document.querySelectorAll('[data-close]').forEach(btn => {
      btn.addEventListener('click', () => { const dlg = $(btn.dataset.close); if (dlg && dlg.open) dlg.close(); });
    });

    document.addEventListener('keydown', e => {
      if (e.key === '?' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target?.tagName)) {
        const hd = $('helpDialog'); if (hd && !hd.open) hd.showModal();
      }
      if (e.key === 'Escape') document.querySelectorAll('dialog[open]').forEach(d => d.close());
    });

    $('fatalResetBtn').addEventListener('click', () => {
      try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
      $('fatalOverlay').hidden = true; startNewHand({ rules: C.DEFAULT_RULES });
    });
    $('fatalReloadBtn').addEventListener('click', () => {
      $('fatalOverlay').hidden = true; startNewHand({ rules: prefs.rules });
    });
  }

  function handleFatal(err) {
    const ov = $('fatalOverlay'); if (!ov) return;
    $('fatalMsg').textContent = err && err.message ? err.message : String(err);
    ov.hidden = false;
  }

  window.addEventListener('error', e => handleFatal(e.error || e.message));
  window.addEventListener('unhandledrejection', e => handleFatal(e.reason));
  window.addEventListener('pagehide', () => cleanup());

  window.scmjCanReload = () => !state || state.phase === 'ended' || state.turnCount === 0;

  // Controlled inspection API (no cheating hooks!)
  window.ScmjApp = {
    getState: () => ({
      phase: state?.phase,
      turnPhase: state?.turnPhase,
      currentTurn: state?.currentTurn,
      handCount: state?.players[viewingSeat]?.hand.length || 0,
      voidSuit: state?.players[viewingSeat]?.voidSuit,
      selected: selectedTileUid,
      swapDraftLen: swapDraft.length,
      winCount: state?.winCount || 0,
      room: p2pRoomCode,
      dealerSeat: state?.dealerSeat,
      opening: state?.opening ? { ...state.opening, dice: state.opening.dice.slice() } : null,
      roller: state?.phase === 'opening' ? rollerSeat() : null,
      p2pSeat,
      p2pRole,
      seatTypes: seatTypes.slice(),
      wallArrayLen: state?.wall?.length || 0,
      ownValidTileCount: state?.players[viewingSeat]?.hand.filter(u => u >= 0).length || 0,
      otherConcealedNonMaskedCount: state ? state.players.reduce((acc, p, idx) => acc + (idx === viewingSeat ? 0 : p.hand.filter(u => u >= 0).length), 0) : 0,
      puzzleId: state?.puzzleId || null,
      wallRemaining: state ? Math.max(0, state.wallEnd - state.wallStart) : 0,
      undoDepth: state?.undoStack.length || 0,
      redoDepth: state?.redoStack.length || 0
    }),
    loadPuzzle,
    startLocalP2P: opts => startP2P(Object.assign({ mode: 'local' }, opts)),
    setTab: setMobileTab
  };

  function parseInitialRoute() {
    const sp = new URLSearchParams(location.search);
    const qlang = sp.get('lang');
    if (qlang && messages[qlang]) prefs.lang = qlang;
    const hash = new URLSearchParams(location.hash.replace(/^#/, ''));
    if (hash.has('rules')) prefs.rules = C.decodeRules(hash.get('rules'));
    return { puzzle: hash.get('puzzle'), room: hash.get('room') };
  }

  function init() {
    const route = parseInitialRoute();
    applyThemeAndIndex();
    wireEvents();
    if (route.puzzle && C.PUZZLES.some(p => p.id === route.puzzle)) loadPuzzle(route.puzzle);
    else startNewHand({ rules: prefs.rules });
    applyLanguage();
    if (route.room && P2P) {
      const code = P2P.normalizeRoomCode(route.room);
      if (code) {
        playMode = 'p2p';
        syncModeDialogFromState();
        const inp = $('joinRoomInput');
        if (inp) inp.value = code;
        const dlg = $('modeDialog');
        if (dlg && !dlg.open) dlg.showModal();
        showToast(t('roomPrefilled', { code }));
      }
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();

async function copyWithFallback(text) {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    // Clipboard access can be unavailable even on a secure origin.
  }
  const active = document.activeElement;
  const field = document.createElement('textarea');
  field.readOnly = true;
  field.value = text;
  field.style.cssText = 'position:fixed;inset:0 auto auto 0;opacity:0;font-size:16px';
  (active?.closest('dialog[open]') || document.body).append(field);
  try {
    field.focus({ preventScroll: true });
    field.select();
    if (!document.execCommand('copy')) throw new Error('Copy unavailable');
  } finally {
    field.remove();
    active?.focus({ preventScroll: true });
  }
}
