(function () {
  'use strict';

  const Data = window.ChessTourneyData;
  const Engine = window.ChessTourneyEngine;
  const Replay = window.ChessTourneyReplay;
  const Cloud = window.ChessTourneyCloud;
  const STORAGE_KEY = 'chess_tournament_7p_v1';
  const SESSION_KEY = 'chess_tournament_session_code_v1';
  const SOUND_KEY = 'chess_tournament_sound_v1';
  const IS_CLOUD = Cloud && Cloud.isConfigured();
  const IS_LOCAL_ENV =
    window.location.protocol === 'file:' ||
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1' ||
    /^192\.168\./.test(window.location.hostname);

  let state = IS_CLOUD ? Engine.createEmptyState() : loadLocalState();
  let currentSession = null;
  let lastCloudUpdatedAt = '';
  let cloudPollTimerId = null;
  let isCloudSaving = false;
  let activeTab = 'standings';
  let sliderInitialized = false;
  let leaveTimerId = null;
  let activeRoundFilter = 'all';
  let crosstableSort = 'rank';
  let openRuleIds = new Set(Data.RULES.map(function (r) { return r.id; }));
  let openDrawerMatchIds = new Set();
  let modalMatchId = null;
  let profileModalPlayer = null;
  let watchState = null; // { matchId, parsedPgn, ply, flipped, timerId }
  let soundEnabled = loadSoundPref();
  let audioCtx = null;
  let prevCompletedCount = 0;
  let knightClicks = 0;
  let syncFetchedGames = [];
  let syncPendingCandidates = [];
  let syncSelectedIds = new Set();

  const TAB_ORDER = ['standings', 'schedule', 'crosstable', 'rules'];
  const elTabsNav = document.getElementById('primary-tabs');
  const elTabSlider = document.getElementById('tab-slider');

  const elLoginScreen = document.getElementById('login-screen');
  const elLoginRosterStrip = document.getElementById('login-roster-strip');
  const elLoginForm = document.getElementById('login-form');
  const elLoginInput = document.getElementById('login-code-input');
  const elLoginError = document.getElementById('login-error');
  const elLoginSubmitBtn = document.getElementById('login-submit-btn');
  const elLocalSetupBox = document.getElementById('local-setup-box');
  const elBtnLocalPreview = document.getElementById('btn-local-preview');
  const elAppShell = document.getElementById('app-shell');

  const elPodiumStage = document.getElementById('podium-stage');
  const elSessionBadge = document.getElementById('session-badge');
  const elBtnAccess = document.getElementById('btn-access');
  const elBtnSound = document.getElementById('btn-sound');
  const elBtnReset = document.getElementById('btn-reset');
  const elBtnGoMatches = document.getElementById('btn-go-matches');
  const elBtnSyncChessCom = document.getElementById('btn-sync-chesscom');

  const elProfileModalBackdrop = document.getElementById('profile-modal-backdrop');
  const elProfileModalShell = document.getElementById('profile-modal-shell');

  const elSyncModalBackdrop = document.getElementById('sync-modal-backdrop');
  const elSyncModalStatus = document.getElementById('sync-modal-status');
  const elSyncConfigForm = document.getElementById('sync-config-form');
  const elSyncStartInput = document.getElementById('sync-start-input');
  const elSyncUsernamesList = document.getElementById('sync-usernames-list');
  const elSyncPreviewWrap = document.getElementById('sync-preview-wrap');
  const elSyncPreviewCount = document.getElementById('sync-preview-count');
  const elSyncPreviewList = document.getElementById('sync-preview-list');
  const elSyncIgnoredBar = document.getElementById('sync-ignored-bar');
  const elSyncIgnoredText = document.getElementById('sync-ignored-text');
  const elBtnClearIgnored = document.getElementById('btn-clear-ignored');
  const elSyncResultMsg = document.getElementById('sync-result-msg');
  const elBtnRunSync = document.getElementById('btn-run-sync');
  const elBtnApproveSync = document.getElementById('btn-approve-sync');

  const elStandingsNote = document.getElementById('standings-note');
  const elStandingsTbody = document.getElementById('standings-tbody');
  const elStandingsGamesWrap = document.getElementById('standings-games-wrap');
  const elStandingsGamesList = document.getElementById('standings-games-list');
  const elRoundFilterBar = document.getElementById('round-filter-bar');
  const elScheduleContainer = document.getElementById('schedule-rounds-container');
  const elCrosstableTable = document.getElementById('crosstable-table');
  const elCrosstableHint = document.getElementById('crosstable-hint');
  const elRulesList = document.getElementById('rules-list');
  const elToggleRulesBtn = document.getElementById('btn-toggle-rules');

  const elAccessModalBackdrop = document.getElementById('access-modal-backdrop');
  const elAccessEditorCount = document.getElementById('access-editor-count');
  const elAccessPlayersList = document.getElementById('access-players-list');
  const elVisitorCodeForm = document.getElementById('visitor-code-form');
  const elVisitorCodeInput = document.getElementById('visitor-code-input');
  const elHostCodeForm = document.getElementById('host-code-form');
  const elHostCodeInput = document.getElementById('host-code-input');

  const elMatchModalBackdrop = document.getElementById('match-modal-backdrop');
  const elMatchModalTitle = document.getElementById('match-modal-title');
  const elMatchModalBody = document.getElementById('match-modal-body');

  const elWatchModalBackdrop = document.getElementById('watch-modal-backdrop');
  const elWatchModalTitle = document.getElementById('watch-modal-title');
  const elWatchModalSub = document.getElementById('watch-modal-sub');
  const elWatchExtLink = document.getElementById('watch-ext-link');
  const elWatchModalBody = document.getElementById('watch-modal-body');

  const elResetModalBackdrop = document.getElementById('reset-modal-backdrop');
  const elToastRegion = document.getElementById('toast-region');

  // -------------------------------------------------------------------------
  // Persistence, Cloud Sync & Session
  // -------------------------------------------------------------------------
  function loadLocalState() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return Engine.createEmptyState();
      return Engine.normalizeState(JSON.parse(raw));
    } catch (_) {
      return Engine.createEmptyState();
    }
  }

  function saveState() {
    if (IS_CLOUD) {
      pushStateToCloud();
      return;
    }
    try {
      // Never persist private access codes in localStorage if cloud mode is used
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_) {
      showToast('Could not save to localStorage.', 'error');
    }
  }

  async function pushStateToCloud() {
    if (!IS_CLOUD || !currentSession || !currentSession.canEdit) return;
    isCloudSaving = true;
    try {
      const res = await Cloud.saveState(currentSession.code, state.matches, state.sync);
      if (res && res.updatedAt) {
        lastCloudUpdatedAt = res.updatedAt;
      }
    } catch (err) {
      showToast('Save failed: ' + (err && err.message ? err.message : 'network error'), 'error');
      pollCloudOnce(true);
    } finally {
      isCloudSaving = false;
    }
  }

  async function pollCloudOnce(forceRender) {
    if (!IS_CLOUD || !currentSession || !currentSession.code || isCloudSaving) return;
    try {
      const res = await Cloud.signInAndLoad(currentSession.code);
      if (!res || !res.valid) {
        stopCloudPolling();
        currentSession = null;
        saveSessionCode('');
        renderAll();
        showToast('Your access code is no longer valid.', 'error');
        return;
      }

      const prevRole = currentSession.role;
      const prevEdit = currentSession.canEdit;
      currentSession = Object.assign({}, res.session, { code: currentSession.code });

      const changed =
        forceRender ||
        (res.updatedAt && res.updatedAt !== lastCloudUpdatedAt) ||
        prevRole !== currentSession.role ||
        prevEdit !== currentSession.canEdit;

      if (changed) {
        lastCloudUpdatedAt = res.updatedAt || lastCloudUpdatedAt;
        const preservedAccess = state.access;
        state = Engine.normalizeState({
          version: 3,
          matches: res.matches || {},
          sync: res.sync && Object.keys(res.sync).length > 0 ? res.sync : state.sync,
        });
        state.access = preservedAccess;
        // Skip re-rendering Matches while user has an inline URL/PGN drawer open to avoid wiping typing
        if (openDrawerMatchIds.size === 0) {
          renderAll();
        } else {
          renderAuthChrome();
          const computed = Engine.computeStandings(state);
          renderStandings(computed);
          renderCrosstable(computed);
        }
      }
    } catch (_) {
      // Transient offline hiccup; retry on next poll
    }
  }

  function startCloudPolling() {
    stopCloudPolling();
    if (!IS_CLOUD) return;
    const ms = Cloud.getConfig().pollMs;
    cloudPollTimerId = window.setInterval(function () {
      if (!document.hidden) {
        pollCloudOnce(false);
      }
    }, ms);
  }

  function stopCloudPolling() {
    if (cloudPollTimerId) {
      window.clearInterval(cloudPollTimerId);
      cloudPollTimerId = null;
    }
  }

  function getSavedSessionCode() {
    try {
      return window.localStorage.getItem(SESSION_KEY) || '';
    } catch (_) {
      return '';
    }
  }

  function saveSessionCode(code) {
    try {
      if (code) window.localStorage.setItem(SESSION_KEY, code);
      else window.localStorage.removeItem(SESSION_KEY);
    } catch (_) {
      // Ignore storage errors
    }
  }

  function canEdit() {
    return !!(currentSession && currentSession.canEdit);
  }

  function canManageAccess() {
    return !!(currentSession && currentSession.canManageAccess);
  }

  function refreshSession() {
    if (!currentSession || IS_CLOUD) return;
    if (currentSession.localPreview) return;
    const auth = Engine.authenticateCode(state.access, currentSession.code);
    if (auth.valid) {
      currentSession = auth;
    } else {
      currentSession = null;
      saveSessionCode('');
    }
  }

  function loadSoundPref() {
    try {
      const saved = window.localStorage.getItem(SOUND_KEY);
      return saved === null ? true : saved === '1';
    } catch (_) {
      return true;
    }
  }

  function renderSoundButton() {
    if (!elBtnSound) return;
    elBtnSound.textContent = soundEnabled ? '🔊' : '🔇';
    elBtnSound.classList.toggle('is-muted', !soundEnabled);
    elBtnSound.title = soundEnabled ? 'Mute chess sounds' : 'Unmute chess sounds';
  }

  function getAudioContext() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!audioCtx) audioCtx = new AudioCtx();
    return audioCtx;
  }

  function unlockAudio() {
    try {
      const ctx = getAudioContext();
      if (ctx && ctx.state === 'suspended') {
        ctx.resume().catch(function () {});
      }
    } catch (_) {}
  }

  function synthChessSound(ctx, kind) {
    const now = ctx.currentTime + 0.005;

    if (kind === 'click' || kind === 'tab' || kind === 'open' || kind === 'close') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';

      if (kind === 'click') {
        osc.frequency.setValueAtTime(520, now);
        osc.frequency.exponentialRampToValueAtTime(210, now + 0.032);
        gain.gain.setValueAtTime(0.24, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.038);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.042);
      } else if (kind === 'tab') {
        osc.frequency.setValueAtTime(360, now);
        osc.frequency.exponentialRampToValueAtTime(480, now + 0.055);
        gain.gain.setValueAtTime(0.22, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.068);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.072);
      } else if (kind === 'open') {
        osc.frequency.setValueAtTime(340, now);
        osc.frequency.exponentialRampToValueAtTime(540, now + 0.075);
        gain.gain.setValueAtTime(0.26, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.095);
      } else {
        osc.frequency.setValueAtTime(420, now);
        osc.frequency.exponentialRampToValueAtTime(240, now + 0.06);
        gain.gain.setValueAtTime(0.22, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.075);
      }
      return;
    }

    if (kind === 'move' || kind === 'capture') {
      const isCapture = kind === 'capture';

      // Layer 1: Crisp wooden click transient (bandpass-filtered noise burst)
      const dur = isCapture ? 0.055 : 0.04;
      const bufSize = Math.max(1, Math.floor(ctx.sampleRate * dur));
      const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < bufSize; i++) {
        const env = Math.pow(1 - i / bufSize, 2.2);
        data[i] = (Math.random() * 2 - 1) * env;
      }
      const noise = ctx.createBufferSource();
      noise.buffer = buf;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(isCapture ? 950 : 1450, now);
      filter.Q.setValueAtTime(1.6, now);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(isCapture ? 0.85 : 0.65, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + dur);

      noise.connect(filter);
      filter.connect(nGain);
      nGain.connect(ctx.destination);
      noise.start(now);
      noise.stop(now + dur + 0.01);

      // Layer 2: Resonant wooden board body thock
      const osc = ctx.createOscillator();
      const oGain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(isCapture ? 240 : 340, now);
      osc.frequency.exponentialRampToValueAtTime(isCapture ? 72 : 105, now + 0.085);
      oGain.gain.setValueAtTime(isCapture ? 0.65 : 0.5, now);
      oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);

      osc.connect(oGain);
      oGain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.1);
      return;
    }

    if (kind === 'check') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(740, now);
      osc.frequency.exponentialRampToValueAtTime(520, now + 0.14);
      gain.gain.setValueAtTime(0.38, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.17);
      return;
    }

    if (kind === 'win' || kind === 'draw' || kind === 'fanfare') {
      const notes =
        kind === 'fanfare'
          ? [523.25, 659.25, 783.99, 1046.5]
          : kind === 'win'
          ? [440, 587.33]
          : [392, 349.23];
      notes.forEach(function (freq, i) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const t = now + i * 0.085;
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, t);
        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(0.32, t + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.3);
      });
    }
  }

  function playChessSound(kind) {
    if (!soundEnabled) return;
    try {
      const ctx = getAudioContext();
      if (!ctx) return;
      if (ctx.state === 'suspended') {
        ctx
          .resume()
          .then(function () {
            synthChessSound(ctx, kind);
          })
          .catch(function () {});
      } else {
        synthChessSound(ctx, kind);
      }
    } catch (_) {
      // Ignore audio errors on restricted devices
    }
  }

  function launchConfetti() {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.className = 'confetti-canvas';
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    document.body.appendChild(canvas);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      canvas.remove();
      return;
    }

    const palette = ['#81b64c', '#a3d160', '#eeeed2', '#e7be67', '#ffffff'];
    const pieces = [];
    for (let i = 0; i < 90; i++) {
      pieces.push({
        x: canvas.width * (0.15 + Math.random() * 0.7),
        y: -15 - Math.random() * 140,
        vx: (Math.random() - 0.5) * 6,
        vy: 3 + Math.random() * 4.5,
        size: 5 + Math.random() * 5,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 0.22,
        color: palette[i % palette.length],
      });
    }

    const start = performance.now();
    function tick(now) {
      const elapsed = now - start;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const alpha = elapsed > 1600 ? Math.max(0, 1 - (elapsed - 1600) / 700) : 1;
      ctx.globalAlpha = alpha;
      pieces.forEach(function (p) {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.08;
        p.rot += p.vrot;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.6);
        ctx.restore();
      });
      if (elapsed < 2300) {
        window.requestAnimationFrame(tick);
      } else {
        canvas.remove();
      }
    }
    window.requestAnimationFrame(tick);
  }

  function setMatchResult(matchId, result) {
    if (!canEdit()) return;
    if (!Engine.MATCH_BY_ID[matchId]) return;
    state.matches[matchId].result = result;
    if (!result) {
      state.matches[matchId].synced = false;
      playChessSound('move');
    } else if (result === '0.5-0.5') {
      playChessSound('draw');
    } else {
      playChessSound('win');
    }
    saveState();
    renderAll();
  }

  function setMatchMedia(matchId, rawUrl, rawPgn) {
    if (!canEdit()) return { ok: false, error: 'View-only access.' };
    if (!Engine.MATCH_BY_ID[matchId]) return { ok: false, error: 'Unknown match.' };

    const trimmedUrl = (rawUrl || '').trim();
    const trimmedPgn = (rawPgn || '').trim();
    let cleanUrl = '';

    if (trimmedUrl) {
      cleanUrl = Engine.sanitizeUrl(trimmedUrl);
      if (!cleanUrl) {
        return { ok: false, error: 'Enter a valid Chess.com / game URL or embed code.' };
      }
    }

    if (trimmedPgn) {
      const check = Replay.parsePgn(trimmedPgn);
      if (!check.valid) {
        return { ok: false, error: 'PGN error: ' + check.error };
      }
      if (!cleanUrl) {
        cleanUrl = Engine.extractLinkFromPgn(trimmedPgn);
      }
    }

    state.matches[matchId].url = cleanUrl;
    state.matches[matchId].pgn = trimmedPgn;
    openDrawerMatchIds.delete(matchId);
    saveState();
    renderAll();
    return { ok: true };
  }

  function buildWatchControl(match, entry) {
    const linkInfo = entry.url ? Engine.parseGameLink(entry.url) : null;
    const hasPgn = !!entry.pgn;
    const hasEmbed = !!(linkInfo && linkInfo.embedUrl);

    if (hasPgn || hasEmbed) {
      const btn = el('button', 'watch-btn', '▶ Watch');
      btn.type = 'button';
      btn.title = 'Watch match replay';
      btn.addEventListener('click', function () {
        openWatchModal(match.id);
      });
      return btn;
    }

    if (linkInfo) {
      const label = linkInfo.provider === 'chesscom' ? 'Chess.com ↗' : linkInfo.label + ' ↗';
      const a = el('a', 'watch-btn', label);
      a.href = linkInfo.watchUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.title = 'Watch on ' + linkInfo.label + ': ' + linkInfo.watchUrl;
      return a;
    }

    return null;
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function makeAvatar(playerName, sizeClass) {
    const src = Data.PLAYER_AVATARS && Data.PLAYER_AVATARS[playerName];
    if (!src) return null;
    const img = document.createElement('img');
    img.src = src;
    img.alt = playerName;
    img.className = 'avatar' + (sizeClass ? ' ' + sizeClass : '');
    img.loading = 'lazy';
    return img;
  }

  function showToast(message, type) {
    const t = el('div', 'toast' + (type ? ' is-' + type : ''), message);
    elToastRegion.appendChild(t);
    window.setTimeout(function () {
      t.remove();
    }, 2800);
  }

  function copyText(text, successMsg) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(
        function () { showToast(successMsg, 'success'); },
        function () { fallbackCopy(text, successMsg); }
      );
    } else {
      fallbackCopy(text, successMsg);
    }
  }

  function fallbackCopy(text, successMsg) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      showToast(successMsg, 'success');
    } catch (_) {
      showToast('Copy failed — copy the code manually.', 'error');
    }
    ta.remove();
  }

  function buildResultPicker(match) {
    const result = state.matches[match.id].result;
    const picker = el('div', 'result-picker');
    picker.setAttribute('role', 'group');
    picker.setAttribute('aria-label', match.white + ' vs ' + match.black);

    const opts = [
      { value: '1-0', label: '1-0', title: match.white + ' (White) wins' },
      { value: '0.5-0.5', label: '½-½', title: 'Draw', draw: true },
      { value: '0-1', label: '0-1', title: match.black + ' (Black) wins' },
    ];

    opts.forEach(function (opt) {
      const selected = result === opt.value;
      const btn = el(
        'button',
        'res-btn' + (opt.draw ? ' is-draw' : '') + (selected ? ' is-selected' : ''),
        opt.label
      );
      btn.type = 'button';
      btn.title = opt.title;
      btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
      btn.addEventListener('click', function () {
        setMatchResult(match.id, selected ? null : opt.value);
      });
      picker.appendChild(btn);
    });

    return picker;
  }

  // -------------------------------------------------------------------------
  // Render Auth Chrome & Role Permissions
  // -------------------------------------------------------------------------
  function renderAuthChrome() {
    if (!currentSession) {
      elAppShell.hidden = true;
      elLoginScreen.hidden = false;
      elLocalSetupBox.hidden = IS_CLOUD || !IS_LOCAL_ENV;
      elAccessModalBackdrop.hidden = true;
      elSyncModalBackdrop.hidden = true;
      elProfileModalBackdrop.hidden = true;
      elMatchModalBackdrop.hidden = true;
      elResetModalBackdrop.hidden = true;
      sliderInitialized = false;
      if (elTabSlider) elTabSlider.classList.remove('is-ready');
      closeWatchModal();
      return;
    }

    elLoginScreen.hidden = true;
    elAppShell.hidden = false;
    if (!sliderInitialized) {
      window.requestAnimationFrame(function () {
        positionTabSlider(true);
        sliderInitialized = true;
      });
    }

    const editable = canEdit();
    const isHost = canManageAccess();

    elSessionBadge.textContent = '';
    if (currentSession.player) {
      const av = makeAvatar(currentSession.player, 'avatar-sm');
      if (av) elSessionBadge.appendChild(av);
    }
    const dotClass = isHost ? 'role-dot is-host' : editable ? 'role-dot is-editor' : 'role-dot';
    elSessionBadge.appendChild(el('span', dotClass));
    const badgeText =
      currentSession.role === 'host'
        ? 'Host'
        : currentSession.role === 'visitor'
        ? 'Visitor'
        : currentSession.label + ' · ' + currentSession.roleLabel;
    elSessionBadge.appendChild(document.createTextNode(badgeText));

    elBtnAccess.hidden = !isHost;
    elBtnReset.hidden = !editable;
    elBtnSyncChessCom.hidden = !editable;
    elBtnGoMatches.textContent = editable ? 'Enter results ›' : 'View matches ›';
    elCrosstableHint.textContent = editable
      ? 'Click any cell to edit result or game link.'
      : 'Click any cell to view match details.';
  }

  function renderRosterAvatars(container) {
    if (!container) return;
    container.textContent = '';
    Data.PLAYERS.forEach(function (player) {
      const src = Data.PLAYER_AVATARS && Data.PLAYER_AVATARS[player];
      if (!src) return;
      const wrap = el('span', 'roster-avatar-wrap');
      wrap.title = player;
      const img = document.createElement('img');
      img.src = src;
      img.alt = player;
      wrap.appendChild(img);
      container.appendChild(wrap);
    });
  }

  function renderPodiumStage(computed) {
    if (!elPodiumStage) return;
    elPodiumStage.textContent = '';

    // Pre-tournament (0/21): clean editorial hero + all 7 participant avatars
    if (computed.completedMatches === 0) {
      const hero = el('div', 'hero-roster');
      const copy = el('div', 'hero-roster-copy');
      copy.appendChild(el('h2', null, '7-Player Chess Cup'));
      copy.appendChild(
        el('p', null, 'Single Round-Robin · 7 Rounds · 10+0 Rapid · Ready for Round 1')
      );
      const avatars = el('div', 'roster-avatars');
      renderRosterAvatars(avatars);
      hero.appendChild(copy);
      hero.appendChild(avatars);
      elPodiumStage.appendChild(hero);
      return;
    }

    // Active / Finished (>= 1/21): Top-3 Championship Podium (2nd | 1st | 3rd)
    const top3 = computed.standings.slice(0, 3);
    const displayOrder = [
      { row: top3[1], cls: 'is-second', fallbackLabel: '2nd' },
      { row: top3[0], cls: 'is-first', fallbackLabel: '1st' },
      { row: top3[2], cls: 'is-third', fallbackLabel: '3rd' },
    ];

    const grid = el('div', 'podium-grid');
    displayOrder.forEach(function (slot) {
      if (!slot.row) return;
      const r = slot.row;
      const prof = Engine.computePlayerProfile(state, r.player);
      const card = el('div', 'podium-card ' + slot.cls);
      card.setAttribute('role', 'button');
      card.tabIndex = 0;
      card.title = 'Click to view ' + r.player + "'s profile & matches";
      card.addEventListener('click', function () {
        openProfileModal(r.player);
      });
      card.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openProfileModal(r.player);
        }
      });

      if (slot.cls === 'is-first' && r.points > 0) {
        card.appendChild(el('span', 'podium-crown', '♛'));
      }

      const rankText = r.isTiedRank ? 'T-' + r.rank : '#' + r.rank;
      card.appendChild(el('span', 'podium-place', rankText));

      const src = Data.PLAYER_AVATARS && Data.PLAYER_AVATARS[r.player];
      if (src) {
        const img = document.createElement('img');
        img.src = src;
        img.alt = r.player;
        img.className = 'podium-avatar';
        card.appendChild(img);
      }

      const nameRow = el('span', 'podium-name', r.player);
      if (prof.winStreak >= 2) {
        const streak = el('span', 'streak-badge', '🔥' + prof.winStreak);
        streak.title = prof.winStreak + '-game win streak';
        nameRow.appendChild(streak);
      }
      card.appendChild(nameRow);
      card.appendChild(
        el('span', 'podium-pts', Engine.formatPoints(r.points) + (r.points === 1 ? ' pt' : ' pts'))
      );
      card.appendChild(
        el('span', 'podium-rec', r.wins + 'W · ' + r.draws + 'D · ' + r.losses + 'L')
      );
      grid.appendChild(card);
    });

    elPodiumStage.appendChild(grid);
  }

  // -------------------------------------------------------------------------
  // Render Standings
  // -------------------------------------------------------------------------
  function renderStandings(computed) {
    renderPodiumStage(computed);
    elStandingsTbody.textContent = '';

    const leaders = computed.standings.filter(function (r) { return r.rank === 1; });

    if (computed.completedMatches === computed.totalMatches) {
      elStandingsNote.hidden = false;
      if (leaders.length > 1) {
        elStandingsNote.className = 'status-note is-playoff';
        elStandingsNote.textContent =
          'All 21 matches complete — ' +
          leaders.map(function (r) { return r.player; }).join(' & ') +
          ' tied for 1st. Play a 3+2 Blitz Playoff.';
      } else {
        elStandingsNote.className = 'status-note is-win';
        elStandingsNote.textContent =
          'Tournament complete — ' +
          leaders[0].player +
          ' wins 1st place with ' +
          Engine.formatPoints(leaders[0].points) +
          ' pts.';
      }
    } else if (computed.hasPlayoffTies) {
      elStandingsNote.hidden = false;
      elStandingsNote.className = 'status-note is-playoff';
      elStandingsNote.textContent =
        'Tied players marked "3+2 Blitz Playoff Needed" are not yet separated by Head-to-Head.';
    } else {
      elStandingsNote.hidden = true;
      elStandingsNote.textContent = '';
    }

    computed.standings.forEach(function (row) {
      const tr = el('tr', row.medal ? 'row-' + row.medal : '');

      const tdRank = el('td', 'c-rank');
      const rankLabel = row.isTiedRank ? 'T-' + row.rank : String(row.rank);
      tdRank.appendChild(
        el('span', 'rank-num' + (row.medal ? ' medal-' + row.medal : ''), rankLabel)
      );
      tr.appendChild(tdRank);

      const tdPlayer = el('td', 'c-player');
      const pProf = Engine.computePlayerProfile(state, row.player);
      const pBtn = el('button', 'player-name-btn');
      pBtn.type = 'button';
      pBtn.title = 'View ' + row.player + "'s profile & schedule";
      pBtn.addEventListener('click', function () {
        openProfileModal(row.player);
      });
      const pAv = makeAvatar(row.player, 'avatar-md');
      if (pAv) pBtn.appendChild(pAv);
      const pText = el('span', 'player-text-stack');
      const pMain = el('span', 'player-main-name', row.player);
      if (pProf.winStreak >= 2) {
        const sBadge = el('span', 'streak-badge', '🔥' + pProf.winStreak);
        sBadge.title = pProf.winStreak + '-game win streak';
        pMain.appendChild(sBadge);
      }
      pText.appendChild(pMain);
      pText.appendChild(
        el(
          'span',
          'mobile-wdl',
          row.played + 'P · ' + row.wins + 'W-' + row.draws + 'D-' + row.losses + 'L'
        )
      );
      pBtn.appendChild(pText);
      tdPlayer.appendChild(pBtn);
      tr.appendChild(tdPlayer);
      tr.appendChild(el('td', 'c-stat', row.played));
      tr.appendChild(el('td', 'c-stat', row.wins));
      tr.appendChild(el('td', 'c-stat', row.draws));
      tr.appendChild(el('td', 'c-stat', row.losses));
      tr.appendChild(el('td', 'c-pts', Engine.formatPoints(row.points)));

      const tdTb = el('td', 'c-tb');
      if (row.tiebreakerStatus === 'playoff') {
        tdTb.appendChild(el('span', 'tb-pill tb-pill-playoff', '3+2 Blitz Playoff Needed'));
        if (row.tiebreakerDetail) {
          tdTb.appendChild(el('span', 'tb-sub', row.tiebreakerDetail));
        }
      } else if (row.tiebreakerStatus === 'h2h') {
        tdTb.appendChild(el('span', 'tb-pill tb-pill-h2h', 'H2H'));
        if (row.tiebreakerDetail) {
          tdTb.appendChild(el('span', 'tb-sub', row.tiebreakerDetail));
        }
      } else {
        tdTb.appendChild(el('span', 'tb-sub', '—'));
      }
      tr.appendChild(tdTb);

      elStandingsTbody.appendChild(tr);
    });

    // Show recorded watchable games right below Standings whenever any link/PGN exists
    const watchable = Data.ALL_MATCHES.filter(function (m) {
      const e = state.matches[m.id];
      return !!(e && (e.url || e.pgn));
    });

    elStandingsGamesList.textContent = '';
    if (watchable.length === 0) {
      elStandingsGamesWrap.hidden = true;
    } else {
      elStandingsGamesWrap.hidden = false;
      watchable.forEach(function (m) {
        const entry = state.matches[m.id];
        const row = el('div', 'recent-game-row');

        const info = el('div', 'recent-game-info');
        info.appendChild(el('span', 'recent-round-tag', 'R' + m.round));
        const wAv = makeAvatar(m.white, 'avatar-sm');
        if (wAv) info.appendChild(wAv);
        info.appendChild(el('span', 'recent-pairing', m.white + ' vs ' + m.black));
        const bAv = makeAvatar(m.black, 'avatar-sm');
        if (bAv) info.appendChild(bAv);
        if (entry.result) {
          info.appendChild(el('span', 'recent-score', Engine.formatResultLabel(entry.result)));
        }

        row.appendChild(info);
        const watchBtn = buildWatchControl(m, entry);
        if (watchBtn) row.appendChild(watchBtn);
        elStandingsGamesList.appendChild(row);
      });
    }
  }

  // -------------------------------------------------------------------------
  // Render Matches
  // -------------------------------------------------------------------------
  function buildMatchRow(match) {
    const editable = canEdit();
    const entry = state.matches[match.id];
    const result = entry.result;
    const savedUrl = entry.url;
    const isDrawerOpen = editable && openDrawerMatchIds.has(match.id);

    const row = el('div', 'match-row');
    const main = el('div', 'match-main');

    const whiteSide = el(
      'div',
      'player-side is-white' +
        (result === '1-0' ? ' is-winner' : result === '0-1' ? ' is-loser' : '')
    );
    whiteSide.appendChild(el('span', 'p-name', match.white));
    const wAv = makeAvatar(match.white);
    if (wAv) whiteSide.appendChild(wAv);
    whiteSide.appendChild(el('i', 'sq sq-w'));
    whiteSide.title = match.white + ' (White)';

    const centerControl = editable
      ? buildResultPicker(match)
      : el(
          'span',
          'score-readonly' + (result ? ' has-score' : ''),
          result ? Engine.formatResultLabel(result) : 'vs'
        );

    const blackSide = el(
      'div',
      'player-side is-black' +
        (result === '0-1' ? ' is-winner' : result === '1-0' ? ' is-loser' : '')
    );
    blackSide.appendChild(el('i', 'sq sq-b'));
    const bAv = makeAvatar(match.black);
    if (bAv) blackSide.appendChild(bAv);
    blackSide.appendChild(el('span', 'p-name', match.black));
    blackSide.title = match.black + ' (Black)';

    const actions = el('div', 'row-actions');
    if (entry.synced && entry.result) {
      const tag = el('span', 'synced-tag', 'Synced');
      tag.title = 'Locked from Chess.com — click × to unlock/resync';
      actions.appendChild(tag);
    }
    const watchControl = buildWatchControl(match, entry);
    if (watchControl) {
      actions.appendChild(watchControl);
    }

    if (editable) {
      const hasMedia = !!(savedUrl || entry.pgn);
      const toggleBtn = el('button', 'link-chip', isDrawerOpen ? 'Done' : hasMedia ? 'Edit' : '+ Chess.com');
      toggleBtn.type = 'button';
      toggleBtn.title = 'Attach Chess.com game link, embed, or PGN';
      toggleBtn.addEventListener('click', function () {
        if (openDrawerMatchIds.has(match.id)) openDrawerMatchIds.delete(match.id);
        else openDrawerMatchIds.add(match.id);
        renderSchedule();
      });
      actions.appendChild(toggleBtn);

      if (result) {
        const clearBtn = el('button', 'clear-x', '×');
        clearBtn.type = 'button';
        clearBtn.title = 'Clear result';
        clearBtn.setAttribute('aria-label', 'Clear result for ' + match.white + ' vs ' + match.black);
        clearBtn.addEventListener('click', function () {
          setMatchResult(match.id, null);
        });
        actions.appendChild(clearBtn);
      }
    }

    main.appendChild(whiteSide);
    main.appendChild(centerControl);
    main.appendChild(blackSide);
    main.appendChild(actions);
    row.appendChild(main);

    if (isDrawerOpen) {
      const drawer = el('form', 'match-drawer');

      const scoreInput = el('input', 'inline-input score-input');
      scoreInput.type = 'text';
      scoreInput.placeholder = 'Score (1-0, ½-½)';
      scoreInput.value = result ? Engine.formatResultLabel(result) : '';
      scoreInput.setAttribute('aria-label', 'Direct score');

      const urlInput = el('input', 'inline-input url-input');
      urlInput.type = 'text';
      urlInput.placeholder = 'Chess.com game link or embed URL...';
      urlInput.value = savedUrl || '';
      urlInput.setAttribute('aria-label', 'Chess.com game URL');

      const saveBtn = el('button', 'primary-btn', 'Save');
      saveBtn.type = 'submit';

      const pgnInput = el('textarea', 'drawer-pgn');
      pgnInput.placeholder = 'Optional: Paste Chess.com PGN (Share → PGN → Copy) to watch move-by-move right here';
      pgnInput.value = entry.pgn || '';
      pgnInput.setAttribute('aria-label', 'Chess.com PGN');

      const err = el('p', 'inline-err');
      err.hidden = true;

      drawer.appendChild(scoreInput);
      drawer.appendChild(urlInput);
      drawer.appendChild(saveBtn);

      if (savedUrl || entry.pgn) {
        const rmBtn = el('button', 'tool-btn tool-btn-danger', 'Clear game');
        rmBtn.type = 'button';
        rmBtn.addEventListener('click', function () {
          setMatchMedia(match.id, '', '');
        });
        drawer.appendChild(rmBtn);
      }

      drawer.appendChild(pgnInput);
      drawer.appendChild(err);

      drawer.addEventListener('submit', function (e) {
        e.preventDefault();
        scoreInput.classList.remove('is-invalid');
        urlInput.classList.remove('is-invalid');
        pgnInput.classList.remove('is-invalid');
        err.hidden = true;

        const parsedScore = Engine.parseScoreInput(scoreInput.value);
        if (!parsedScore.valid) {
          scoreInput.classList.add('is-invalid');
          err.textContent = 'Invalid score. Use 1-0, ½-½, 0-1, or leave blank.';
          err.hidden = false;
          return;
        }
        const mediaRes = setMatchMedia(match.id, urlInput.value, pgnInput.value);
        if (!mediaRes.ok) {
          if (mediaRes.error.indexOf('PGN') === 0) pgnInput.classList.add('is-invalid');
          else urlInput.classList.add('is-invalid');
          err.textContent = mediaRes.error;
          err.hidden = false;
          return;
        }
        state.matches[match.id].result = parsedScore.value;
        saveState();
        renderAll();
        showToast('Match saved.', 'success');
      });

      row.appendChild(drawer);
    }

    return row;
  }

  function renderSchedule() {
    elRoundFilterBar.textContent = '';

    const allBtn = el('button', 'r-pill' + (activeRoundFilter === 'all' ? ' is-active' : ''), 'All');
    allBtn.type = 'button';
    allBtn.addEventListener('click', function () {
      activeRoundFilter = 'all';
      renderSchedule();
    });
    elRoundFilterBar.appendChild(allBtn);

    Data.ROUNDS.forEach(function (r) {
      const done = r.matches.every(function (m) { return !!state.matches[m.id].result; });
      const btn = el(
        'button',
        'r-pill' + (activeRoundFilter === r.round ? ' is-active' : '') + (done ? ' is-done' : ''),
        'R' + r.round
      );
      btn.type = 'button';
      btn.addEventListener('click', function () {
        activeRoundFilter = r.round;
        renderSchedule();
      });
      elRoundFilterBar.appendChild(btn);
    });

    elScheduleContainer.textContent = '';
    const rounds =
      activeRoundFilter === 'all'
        ? Data.ROUNDS
        : Data.ROUNDS.filter(function (r) { return r.round === activeRoundFilter; });

    rounds.forEach(function (r) {
      const card = el('section', 'round-card');
      const bar = el('div', 'round-bar');
      bar.appendChild(el('span', 'round-name', 'Round ' + r.round));

      const bye = el('span', 'round-bye');
      bye.appendChild(document.createTextNode('Bye:'));
      const byeAv = makeAvatar(r.bye, 'avatar-sm');
      if (byeAv) bye.appendChild(byeAv);
      bye.appendChild(el('strong', null, r.bye));
      bar.appendChild(bye);

      card.appendChild(bar);
      r.matches.forEach(function (m) {
        card.appendChild(buildMatchRow(m));
      });

      elScheduleContainer.appendChild(card);
    });
  }

  // -------------------------------------------------------------------------
  // Render Crosstable
  // -------------------------------------------------------------------------
  function renderCrosstable(computed) {
    elCrosstableTable.textContent = '';

    const ptsByPlayer = {};
    computed.standings.forEach(function (row) {
      ptsByPlayer[row.player] = row.points;
    });

    const players =
      crosstableSort === 'rank'
        ? computed.standings.map(function (r) { return r.player; })
        : Data.PLAYERS.slice();

    const thead = document.createElement('thead');
    const hRow = document.createElement('tr');
    hRow.appendChild(el('th', 'ct-corner', 'Player'));
    players.forEach(function (p) {
      hRow.appendChild(el('th', null, p));
    });
    hRow.appendChild(el('th', null, 'Pts'));
    thead.appendChild(hRow);
    elCrosstableTable.appendChild(thead);

    const tbody = document.createElement('tbody');
    players.forEach(function (rowP) {
      const tr = document.createElement('tr');
      const thP = el('th', 'ct-player');
      const ctInline = el('span', 'player-inline');
      const ctAv = makeAvatar(rowP, 'avatar-sm');
      if (ctAv) ctInline.appendChild(ctAv);
      ctInline.appendChild(el('span', null, rowP));
      thP.appendChild(ctInline);
      tr.appendChild(thP);

      players.forEach(function (colP) {
        if (rowP === colP) {
          tr.appendChild(el('td', 'ct-diag', '—'));
          return;
        }
        const cell = computed.matrix[rowP][colP];
        const td = el('td', 'ct-cell');
        const btn = el('button', 'ct-btn');
        btn.type = 'button';
        btn.title = rowP + ' vs ' + colP + ' (Round ' + cell.round + ')';

        let text = '·';
        let cls = 'ct-val empty';
        if (cell.score === 1) { text = '1'; cls = 'ct-val win'; }
        else if (cell.score === 0.5) { text = '½'; cls = 'ct-val draw'; }
        else if (cell.score === 0) { text = '0'; cls = 'ct-val loss'; }

        btn.appendChild(el('span', cls, text));

        const sub = el('span', 'ct-sub');
        sub.appendChild(el('i', 'sq ' + (cell.color === 'white' ? 'sq-w' : 'sq-b')));
        sub.appendChild(document.createTextNode('R' + cell.round));
        btn.appendChild(sub);

        btn.addEventListener('click', function () {
          openMatchModal(cell.matchId);
        });

        td.appendChild(btn);
        tr.appendChild(td);
      });

      tr.appendChild(el('td', 'ct-pts', Engine.formatPoints(ptsByPlayer[rowP])));
      tbody.appendChild(tr);
    });

    elCrosstableTable.appendChild(tbody);
  }

  // -------------------------------------------------------------------------
  // Render Rules
  // -------------------------------------------------------------------------
  function renderRules() {
    elRulesList.textContent = '';

    Data.RULES.forEach(function (rule) {
      const open = openRuleIds.has(rule.id);
      const item = el('div', 'rule-item');

      const btn = el('button', 'rule-btn');
      btn.type = 'button';
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');

      const head = el('div', 'rule-head');
      head.appendChild(el('span', 'rule-title', rule.title));
      head.appendChild(el('span', 'rule-short', rule.summary));

      btn.appendChild(head);
      btn.appendChild(el('span', 'rule-caret', open ? '▾' : '▸'));

      btn.addEventListener('click', function () {
        if (openRuleIds.has(rule.id)) openRuleIds.delete(rule.id);
        else openRuleIds.add(rule.id);
        renderRules();
      });

      const body = el('div', 'rule-body', rule.detail);
      body.hidden = !open;

      item.appendChild(btn);
      item.appendChild(body);
      elRulesList.appendChild(item);
    });

    elToggleRulesBtn.textContent =
      openRuleIds.size === Data.RULES.length ? 'Collapse all' : 'Expand all';
  }

  async function persistHostAccessUpdate(nextAccess, nextHostSessionCode, successToast) {
    if (IS_CLOUD) {
      try {
        await Cloud.hostUpdateAccess(currentSession.code, nextAccess);
        state.access = nextAccess;
        if (nextHostSessionCode) {
          currentSession.code = nextHostSessionCode;
          saveSessionCode(nextHostSessionCode);
        }
        renderAccessModal();
        if (successToast) showToast(successToast, 'success');
      } catch (err) {
        showToast(
          'Could not update access: ' + (err && err.message ? err.message : 'server error'),
          'error'
        );
        renderAccessModal();
      }
      return;
    }
    state.access = nextAccess;
    if (nextHostSessionCode) {
      currentSession.code = nextHostSessionCode;
      saveSessionCode(nextHostSessionCode);
    }
    saveState();
    renderAccessModal();
    if (successToast) showToast(successToast, 'success');
  }

  // -------------------------------------------------------------------------
  // Render Host Access Modal
  // -------------------------------------------------------------------------
  function renderAccessModal() {
    if (!canManageAccess()) {
      elAccessModalBackdrop.hidden = true;
      return;
    }

    const access = state.access;
    const editorCount = access.editors.length;
    elAccessEditorCount.textContent =
      editorCount + ' / ' + Engine.MAX_EDITORS + ' editors selected';
    elVisitorCodeInput.value = access.visitorCode;
    elHostCodeInput.value = access.hostCode;
    elAccessPlayersList.textContent = '';

    Data.PLAYERS.forEach(function (player) {
      const isEditor = access.editors.indexOf(player) !== -1;
      const lockedOut = !isEditor && editorCount >= Engine.MAX_EDITORS;
      const code = access.playerCodes[player];

      const row = el('div', 'access-row');

      const pCell = el('div', 'access-player');
      const accAv = makeAvatar(player, 'avatar-md');
      if (accAv) pCell.appendChild(accAv);
      pCell.appendChild(el('span', null, player));
      if (isEditor) {
        pCell.appendChild(el('span', 'role-tag is-editor', 'Editor'));
      }
      pCell.appendChild(el('span', 'role-tag', 'Participant'));

      const codeWrap = el('div', 'access-code-wrap');
      codeWrap.appendChild(el('span', 'code-chip', code || '—'));

      const copyBtn = el('button', 'tool-btn', 'Copy');
      copyBtn.type = 'button';
      copyBtn.addEventListener('click', function () {
        copyText(
          player + ' (' + (isEditor ? 'Editor · Participant' : 'Participant') + '): ' + code,
          'Copied ' + player + "'s code."
        );
      });

      const regenBtn = el('button', 'tool-btn', 'New');
      regenBtn.type = 'button';
      regenBtn.title = 'Generate a new code for ' + player;
      regenBtn.addEventListener('click', function () {
        const used = new Set([state.access.hostCode, state.access.visitorCode]);
        Data.PLAYERS.forEach(function (other) {
          used.add(state.access.playerCodes[other]);
        });
        const nextAccess = Engine.normalizeAccess(state.access);
        nextAccess.playerCodes[player] = Engine.generatePlayerCode(player, used);
        persistHostAccessUpdate(nextAccess, null, 'Generated new code for ' + player + '.');
      });

      codeWrap.appendChild(copyBtn);
      codeWrap.appendChild(regenBtn);

      const label = el('label', 'editor-check' + (lockedOut ? ' is-disabled' : ''));
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = isEditor;
      cb.disabled = lockedOut;
      cb.setAttribute('aria-label', 'Allow ' + player + ' to edit results');
      cb.addEventListener('change', function () {
        const res = Engine.toggleEditorPermission(state.access, player);
        if (!res.ok) {
          showToast(res.reason, 'error');
          renderAccessModal();
          return;
        }
        persistHostAccessUpdate(res.access, null, null);
      });

      label.appendChild(cb);
      label.appendChild(document.createTextNode('Can edit'));

      row.appendChild(pCell);
      row.appendChild(codeWrap);
      row.appendChild(label);
      elAccessPlayersList.appendChild(row);
    });
  }

  // -------------------------------------------------------------------------
  // Match Quick-Edit / View Modal
  // -------------------------------------------------------------------------
  function renderMatchModal() {
    if (!modalMatchId) {
      elMatchModalBackdrop.hidden = true;
      return;
    }
    const match = Engine.MATCH_BY_ID[modalMatchId];
    if (!match) {
      elMatchModalBackdrop.hidden = true;
      return;
    }

    const editable = canEdit();
    const entry = state.matches[match.id];
    elMatchModalTitle.textContent = 'Round ' + match.round + ' Match';
    elMatchModalBody.textContent = '';

    const pairing = el('div', 'modal-pairing');
    const w = el('span', 'player-side');
    w.appendChild(el('i', 'sq sq-w'));
    const mwAv = makeAvatar(match.white);
    if (mwAv) w.appendChild(mwAv);
    w.appendChild(el('span', null, match.white));
    const b = el('span', 'player-side');
    b.appendChild(el('span', null, match.black));
    const mbAv = makeAvatar(match.black);
    if (mbAv) b.appendChild(mbAv);
    b.appendChild(el('i', 'sq sq-b'));
    pairing.appendChild(w);
    pairing.appendChild(el('span', 'tb-sub', 'vs'));
    pairing.appendChild(b);
    elMatchModalBody.appendChild(pairing);

    if (!editable) {
      const infoField = el('div', 'modal-field');
      infoField.appendChild(el('span', 'modal-label', 'Result'));
      infoField.appendChild(
        el(
          'span',
          'score-readonly' + (entry.result ? ' has-score' : ''),
          Engine.formatResultLabel(entry.result)
        )
      );
      elMatchModalBody.appendChild(infoField);

      const watchBtn = buildWatchControl(match, entry);
      if (watchBtn) {
        elMatchModalBody.appendChild(watchBtn);
      }

      elMatchModalBody.appendChild(
        el(
          'p',
          'modal-text',
          'View-only access. Only the ' + Engine.MAX_EDITORS + ' assigned editors can change results.'
        )
      );
      elMatchModalBackdrop.hidden = false;
      return;
    }

    const resField = el('div', 'modal-field');
    resField.appendChild(el('span', 'modal-label', 'Result'));
    const rowBtns = el('div', 'modal-row');
    rowBtns.appendChild(buildResultPicker(match));
    if (entry.result) {
      const clearBtn = el('button', 'tool-btn', 'Clear');
      clearBtn.type = 'button';
      clearBtn.addEventListener('click', function () {
        setMatchResult(match.id, null);
      });
      rowBtns.appendChild(clearBtn);
    }
    resField.appendChild(rowBtns);
    elMatchModalBody.appendChild(resField);

    const form = el('form', 'modal-field');
    form.appendChild(el('label', 'modal-label', 'Chess.com link or embed URL'));

    const urlInput = el('input', 'inline-input');
    urlInput.type = 'text';
    urlInput.placeholder = 'https://www.chess.com/game/live/...';
    urlInput.value = entry.url || '';

    form.appendChild(urlInput);
    form.appendChild(el('label', 'modal-label', 'Optional PGN (for in-app board replay)'));

    const pgnInput = el('textarea', 'drawer-pgn');
    pgnInput.placeholder = 'Paste Chess.com PGN (Share → PGN → Copy)';
    pgnInput.value = entry.pgn || '';
    form.appendChild(pgnInput);

    const err = el('p', 'inline-err');
    err.hidden = true;
    form.appendChild(err);

    const foot = el('div', 'modal-row');
    const saveBtn = el('button', 'primary-btn', 'Save game');
    saveBtn.type = 'submit';
    foot.appendChild(saveBtn);

    const watchBtn = buildWatchControl(match, entry);
    if (watchBtn) {
      foot.appendChild(watchBtn);
    }

    form.appendChild(foot);

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      urlInput.classList.remove('is-invalid');
      pgnInput.classList.remove('is-invalid');
      err.hidden = true;
      const res = setMatchMedia(match.id, urlInput.value, pgnInput.value);
      if (!res.ok) {
        if (res.error.indexOf('PGN') === 0) pgnInput.classList.add('is-invalid');
        else urlInput.classList.add('is-invalid');
        err.textContent = res.error;
        err.hidden = false;
      } else {
        showToast('Game replay saved.', 'success');
      }
    });

    elMatchModalBody.appendChild(form);
    elMatchModalBackdrop.hidden = false;
  }

  // -------------------------------------------------------------------------
  // Watch Match Modal (Chess.com Embed or Interactive PGN Board)
  // -------------------------------------------------------------------------
  function stopWatchAutoplay() {
    if (watchState && watchState.timerId) {
      window.clearInterval(watchState.timerId);
      watchState.timerId = null;
    }
  }

  function closeWatchModal() {
    stopWatchAutoplay();
    watchState = null;
    elWatchModalBackdrop.hidden = true;
    elWatchModalBody.textContent = '';
  }

  function openWatchModal(matchId) {
    const match = Engine.MATCH_BY_ID[matchId];
    if (!match) return;
    const entry = state.matches[matchId];
    const linkInfo = entry.url ? Engine.parseGameLink(entry.url) : null;

    stopWatchAutoplay();
    closeMatchModal();

    elWatchModalTitle.textContent =
      'Round ' + match.round + ': ' + match.white + ' vs ' + match.black;
    elWatchModalSub.textContent = entry.result
      ? 'Result: ' + Engine.formatResultLabel(entry.result)
      : 'Game Replay';

    if (linkInfo) {
      elWatchExtLink.href = linkInfo.watchUrl;
      elWatchExtLink.textContent = 'Open on ' + linkInfo.label + ' ↗';
      elWatchExtLink.hidden = false;
    } else {
      elWatchExtLink.hidden = true;
    }

    if (entry.pgn) {
      const parsed = Replay.parsePgn(entry.pgn);
      if (parsed.valid) {
        watchState = {
          matchId: matchId,
          match: match,
          parsedPgn: parsed,
          ply: 0,
          flipped: false,
          timerId: null,
        };
        renderPgnReplayBody();
        elWatchModalBackdrop.hidden = false;
        return;
      }
    }

    if (linkInfo && linkInfo.embedUrl) {
      watchState = { matchId: matchId, match: match, parsedPgn: null };
      elWatchModalBody.textContent = '';
      const frame = document.createElement('iframe');
      frame.className = 'embed-frame';
      frame.src = linkInfo.embedUrl;
      frame.title = match.white + ' vs ' + match.black + ' replay';
      frame.setAttribute('loading', 'lazy');
      frame.setAttribute('allowtransparency', 'true');
      elWatchModalBody.appendChild(frame);
      elWatchModalBackdrop.hidden = false;
      return;
    }

    if (linkInfo) {
      window.open(linkInfo.watchUrl, '_blank', 'noopener,noreferrer');
    }
  }

  function renderPgnReplayBody() {
    if (!watchState || !watchState.parsedPgn) return;
    const parsed = watchState.parsedPgn;
    const frame = parsed.frames[watchState.ply];
    const match = watchState.match;
    const flipped = watchState.flipped;
    const maxPly = parsed.frames.length - 1;
    const files = 'abcdefgh';

    elWatchModalBody.textContent = '';
    const layout = el('div', 'replay-layout');

    // Left: Board + Controls
    const boardCol = el('div', 'replay-board-col');

    const topName = flipped ? match.white : match.black;
    const topPlayer = el('div', 'board-player-bar');
    topPlayer.appendChild(el('i', 'sq ' + (flipped ? 'sq-w' : 'sq-b')));
    const topAv = makeAvatar(topName, 'avatar-sm');
    if (topAv) topPlayer.appendChild(topAv);
    topPlayer.appendChild(el('span', null, topName));
    boardCol.appendChild(topPlayer);

    const boardEl = el('div', 'chess-board');
    boardEl.setAttribute('aria-label', 'Chess replay board');

    for (let vr = 0; vr < 8; vr++) {
      for (let vc = 0; vc < 8; vc++) {
        const r = flipped ? 7 - vr : vr;
        const c = flipped ? 7 - vc : vc;
        const idx = r * 8 + c;
        const isLight = (r + c) % 2 === 0;
        const isLast = idx === frame.from || idx === frame.to;

        const sq = el(
          'div',
          'cb-sq ' + (isLight ? 'is-light' : 'is-dark') + (isLast ? ' is-last' : '')
        );

        if (vc === 0) {
          sq.appendChild(el('span', 'cb-coord cb-coord-rank', String(8 - r)));
        }
        if (vr === 7) {
          sq.appendChild(el('span', 'cb-coord cb-coord-file', files[c]));
        }

        const piece = frame.board[idx];
        if (piece) {
          const isW = piece === piece.toUpperCase();
          sq.appendChild(
            el('span', 'cb-piece ' + (isW ? 'is-w' : 'is-b'), Replay.PIECE_GLYPHS[piece])
          );
        }

        boardEl.appendChild(sq);
      }
    }
    boardCol.appendChild(boardEl);

    const botName = flipped ? match.black : match.white;
    const botPlayer = el('div', 'board-player-bar');
    botPlayer.appendChild(el('i', 'sq ' + (flipped ? 'sq-b' : 'sq-w')));
    const botAv = makeAvatar(botName, 'avatar-sm');
    if (botAv) botPlayer.appendChild(botAv);
    botPlayer.appendChild(el('span', null, botName));
    boardCol.appendChild(botPlayer);

    // Playback controls
    const controls = el('div', 'replay-controls');
    const nav = el('div', 'replay-nav');

    function makeNavBtn(label, title, disabled, onClick, extraCls) {
      const b = el('button', 'replay-btn' + (extraCls ? ' ' + extraCls : ''), label);
      b.type = 'button';
      b.title = title;
      b.disabled = disabled;
      b.addEventListener('click', onClick);
      return b;
    }

    nav.appendChild(
      makeNavBtn('⏮', 'Start', watchState.ply === 0, function () {
        stopWatchAutoplay();
        watchState.ply = 0;
        renderPgnReplayBody();
      })
    );
    nav.appendChild(
      makeNavBtn('◀', 'Previous move (Left Arrow)', watchState.ply === 0, function () {
        stopWatchAutoplay();
        watchState.ply = Math.max(0, watchState.ply - 1);
        playChessSound('move');
        renderPgnReplayBody();
      })
    );

    const isPlaying = !!watchState.timerId;
    nav.appendChild(
      makeNavBtn(
        isPlaying ? '❚❚' : '▶',
        isPlaying ? 'Pause' : 'Auto-play',
        false,
        function () {
          if (watchState.timerId) {
            stopWatchAutoplay();
            renderPgnReplayBody();
          } else {
            if (watchState.ply >= maxPly) watchState.ply = 0;
            watchState.timerId = window.setInterval(function () {
              if (!watchState || watchState.ply >= maxPly) {
                stopWatchAutoplay();
                renderPgnReplayBody();
                return;
              }
              watchState.ply++;
              const nextSan = watchState.parsedPgn.frames[watchState.ply].san || '';
              playChessSound(
                nextSan.indexOf('+') !== -1 || nextSan.indexOf('#') !== -1
                  ? 'check'
                  : nextSan.indexOf('x') !== -1
                  ? 'capture'
                  : 'move'
              );
              renderPgnReplayBody();
            }, 900);
            renderPgnReplayBody();
          }
        },
        isPlaying ? 'is-playing' : ''
      )
    );

    nav.appendChild(
      makeNavBtn('▶', 'Next move (Right Arrow)', watchState.ply >= maxPly, function () {
        stopWatchAutoplay();
        watchState.ply = Math.min(maxPly, watchState.ply + 1);
        const nextSan = watchState.parsedPgn.frames[watchState.ply].san || '';
        playChessSound(
          nextSan.indexOf('+') !== -1 || nextSan.indexOf('#') !== -1
            ? 'check'
            : nextSan.indexOf('x') !== -1
            ? 'capture'
            : 'move'
        );
        renderPgnReplayBody();
      })
    );
    nav.appendChild(
      makeNavBtn('⏭', 'End', watchState.ply >= maxPly, function () {
        stopWatchAutoplay();
        watchState.ply = maxPly;
        renderPgnReplayBody();
      })
    );

    const flipBtn = makeNavBtn('⇅ Flip', 'Flip board', false, function () {
      watchState.flipped = !watchState.flipped;
      renderPgnReplayBody();
    });

    controls.appendChild(nav);
    controls.appendChild(flipBtn);
    boardCol.appendChild(controls);

    // Right: Move List
    const movesPanel = el('div', 'replay-moves-panel');
    movesPanel.appendChild(
      el('p', 'replay-moves-head', 'Moves (' + watchState.ply + '/' + maxPly + ')')
    );
    const grid = el('div', 'moves-grid');

    for (let i = 0; i < parsed.moves.length; i += 2) {
      const moveNumber = Math.floor(i / 2) + 1;
      grid.appendChild(el('span', 'move-num', moveNumber + '.'));

      const wPly = i + 1;
      const wBtn = el(
        'button',
        'move-ply' + (watchState.ply === wPly ? ' is-active' : ''),
        parsed.moves[i]
      );
      wBtn.type = 'button';
      wBtn.addEventListener('click', function () {
        stopWatchAutoplay();
        watchState.ply = wPly;
        const san = parsed.moves[i] || '';
        playChessSound(
          san.indexOf('+') !== -1 || san.indexOf('#') !== -1
            ? 'check'
            : san.indexOf('x') !== -1
            ? 'capture'
            : 'move'
        );
        renderPgnReplayBody();
      });
      grid.appendChild(wBtn);

      if (i + 1 < parsed.moves.length) {
        const bPly = i + 2;
        const bBtn = el(
          'button',
          'move-ply' + (watchState.ply === bPly ? ' is-active' : ''),
          parsed.moves[i + 1]
        );
        bBtn.type = 'button';
        bBtn.addEventListener('click', function () {
          stopWatchAutoplay();
          watchState.ply = bPly;
          const san = parsed.moves[i + 1] || '';
          playChessSound(
            san.indexOf('+') !== -1 || san.indexOf('#') !== -1
              ? 'check'
              : san.indexOf('x') !== -1
              ? 'capture'
              : 'move'
          );
          renderPgnReplayBody();
        });
        grid.appendChild(bBtn);
      } else {
        grid.appendChild(el('span', null, ''));
      }
    }

    movesPanel.appendChild(grid);

    layout.appendChild(boardCol);
    layout.appendChild(movesPanel);
    elWatchModalBody.appendChild(layout);
  }

  // -------------------------------------------------------------------------
  // Player Profile Card Modal
  // -------------------------------------------------------------------------
  function openProfileModal(playerName) {
    profileModalPlayer = playerName;
    playChessSound('open');
    renderProfileModal();
  }

  function closeProfileModal() {
    if (profileModalPlayer) playChessSound('close');
    profileModalPlayer = null;
    elProfileModalBackdrop.hidden = true;
  }

  function renderProfileModal() {
    if (!profileModalPlayer) {
      elProfileModalBackdrop.hidden = true;
      return;
    }
    const computed = Engine.computeStandings(state);
    const standing = computed.standings.find(function (r) {
      return r.player === profileModalPlayer;
    });
    const prof = Engine.computePlayerProfile(state, profileModalPlayer);
    if (!standing) return;

    elProfileModalShell.textContent = '';

    // 1. Dark Sculpted Hero Card (Points | Ringed Portrait | Rank + Twin White/Black Pills)
    const hero = el('div', 'profile-hero-card');

    const closeBtn = el('button', 'profile-close-circle', '‹');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close player card');
    closeBtn.addEventListener('click', closeProfileModal);
    hero.appendChild(closeBtn);

    if (standing.rank === 1 && standing.points > 0) {
      hero.appendChild(el('span', 'profile-hero-crown', '♛ Leader'));
    } else if (prof.winStreak >= 2) {
      hero.appendChild(el('span', 'profile-hero-crown', '🔥 ' + prof.winStreak + ' Streak'));
    }

    const trio = el('div', 'profile-top-trio');

    const ptsMetric = el('div', 'profile-metric');
    ptsMetric.appendChild(el('span', 'profile-metric-val', Engine.formatPoints(standing.points)));
    ptsMetric.appendChild(el('span', 'profile-metric-lbl', 'points'));

    const ring = el('div', 'profile-avatar-ring');
    const src = Data.PLAYER_AVATARS && Data.PLAYER_AVATARS[profileModalPlayer];
    if (src) {
      const img = document.createElement('img');
      img.src = src;
      img.alt = profileModalPlayer;
      ring.appendChild(img);
    }

    const rankMetric = el('div', 'profile-metric');
    const rankStr = standing.isTiedRank ? 'T-' + standing.rank : '#' + standing.rank;
    rankMetric.appendChild(el('span', 'profile-metric-val', rankStr));
    rankMetric.appendChild(el('span', 'profile-metric-lbl', 'rank'));

    trio.appendChild(ptsMetric);
    trio.appendChild(ring);
    trio.appendChild(rankMetric);
    hero.appendChild(trio);

    const titleRow = el('div', 'profile-title-row');
    const h2 = el('h2', null, profileModalPlayer);
    h2.id = 'profile-modal-title';
    titleRow.appendChild(h2);
    const isEditorPlayer = Engine.DEFAULT_EDITORS.indexOf(profileModalPlayer) !== -1;
    if (isEditorPlayer) {
      const check = el('span', 'profile-verified', '✓');
      check.title = 'Editor · Participant';
      titleRow.appendChild(check);
    }
    hero.appendChild(titleRow);

    const bioText =
      (isEditorPlayer ? 'Editor · Participant' : 'Participant') +
      ' | ' +
      standing.wins +
      'W · ' +
      standing.draws +
      'D · ' +
      standing.losses +
      'L | Bye R' +
      prof.byeRound;
    hero.appendChild(el('p', 'profile-bio', bioText));

    const pillRow = el('div', 'profile-pill-row');
    const whitePill = el('span', 'profile-outline-pill');
    whitePill.appendChild(el('i', 'sq sq-w'));
    whitePill.appendChild(
      document.createTextNode('White ' + Engine.formatPoints(prof.whitePts) + '/' + prof.whitePlayed)
    );
    const blackPill = el('span', 'profile-outline-pill');
    blackPill.appendChild(el('i', 'sq sq-b'));
    blackPill.appendChild(
      document.createTextNode('Black ' + Engine.formatPoints(prof.blackPts) + '/' + prof.blackPlayed)
    );
    pillRow.appendChild(whitePill);
    pillRow.appendChild(blackPill);
    hero.appendChild(pillRow);

    elProfileModalShell.appendChild(hero);

    // 2. Two-Column High-Contrast Bento Row (Ivory Form Card + Sage Next-Match Card)
    const bentoRow = el('div', 'profile-bento-row');

    // Left Bento: Light Ivory Form & Score Rate
    const formTile = el('div', 'bento-tile bento-tile-ivory');
    formTile.appendChild(el('span', 'bento-kicker', 'Recent Form'));
    if (prof.form.length === 0) {
      formTile.appendChild(el('span', 'bento-next-sub', 'No games played yet'));
    } else {
      const strip = el('div', 'form-strip');
      prof.form.forEach(function (ch) {
        strip.appendChild(el('span', 'form-dot is-' + ch, ch));
      });
      formTile.appendChild(strip);
    }
    const pct =
      standing.played > 0 ? Math.round((standing.points / standing.played) * 100) + '% score' : '0/6 played';
    formTile.appendChild(el('span', 'bento-dark-pill', pct));

    // Right Bento: Sage Next Match Spotlight
    const nextTile = el('div', 'bento-tile bento-tile-sage');
    const nextMatch = prof.schedule.find(function (item) {
      return item.score === null;
    });

    if (nextMatch) {
      nextTile.appendChild(el('span', 'bento-kicker', 'Next Match'));
      const oppBox = el('div', 'bento-next-opp');
      const oppSrc = Data.PLAYER_AVATARS && Data.PLAYER_AVATARS[nextMatch.opponent];
      if (oppSrc) {
        const oImg = document.createElement('img');
        oImg.src = oppSrc;
        oImg.alt = nextMatch.opponent;
        oppBox.appendChild(oImg);
      }
      const oText = el('div');
      oText.appendChild(el('div', 'bento-next-name', nextMatch.opponent));
      oText.appendChild(
        el('div', 'bento-next-sub', nextMatch.color === 'white' ? 'Plays White ⬜' : 'Plays Black ⬛')
      );
      oppBox.appendChild(oText);
      nextTile.appendChild(oppBox);
      nextTile.appendChild(el('span', 'bento-green-pill', 'Round ' + nextMatch.round));
    } else {
      nextTile.appendChild(el('span', 'bento-kicker', 'Status'));
      nextTile.appendChild(el('div', 'bento-next-name', 'All 6 Complete'));
      nextTile.appendChild(
        el('span', 'bento-green-pill', Engine.formatPoints(standing.points) + ' / 6 pts')
      );
    }

    bentoRow.appendChild(formTile);
    bentoRow.appendChild(nextTile);
    elProfileModalShell.appendChild(bentoRow);

    // 3. Full-Width Schedule Bento Card
    const schedCard = el('div', 'bento-schedule-card');
    const schedHead = el('div', 'bento-schedule-head');
    schedHead.appendChild(el('span', null, 'Tournament Schedule'));
    schedHead.appendChild(el('span', null, standing.played + '/6 played'));
    schedCard.appendChild(schedHead);

    prof.schedule.forEach(function (item) {
      const row = el('div', 'profile-match-row');
      const left = el('div', 'profile-match-left');
      left.appendChild(el('span', 'recent-round-tag', 'R' + item.round));
      left.appendChild(el('i', 'sq ' + (item.color === 'white' ? 'sq-w' : 'sq-b')));
      const oppAv = makeAvatar(item.opponent, 'avatar-sm');
      if (oppAv) left.appendChild(oppAv);
      left.appendChild(el('span', 'recent-pairing', 'vs ' + item.opponent));

      const right = el('div', 'profile-match-right');
      if (item.score !== null) {
        const badgeCh = item.score === 1 ? 'W' : item.score === 0.5 ? 'D' : 'L';
        right.appendChild(el('span', 'form-dot is-' + badgeCh, badgeCh));
      } else {
        right.appendChild(el('span', 'tb-sub', 'Pending'));
      }

      const matchObj = Engine.MATCH_BY_ID[item.matchId];
      const entry = state.matches[item.matchId];
      const watchCtrl = buildWatchControl(matchObj, entry);
      if (watchCtrl) {
        watchCtrl.addEventListener('click', function () {
          closeProfileModal();
        });
        right.appendChild(watchCtrl);
      }

      row.appendChild(left);
      row.appendChild(right);
      schedCard.appendChild(row);
    });

    elProfileModalShell.appendChild(schedCard);
    elProfileModalBackdrop.hidden = false;
  }

  function renderAll() {
    refreshSession();
    renderAuthChrome();
    renderSoundButton();
    if (!currentSession) return;
    const computed = Engine.computeStandings(state);

    // Celebrate with confetti & fanfare the moment the final 21st match completes!
    if (
      prevCompletedCount > 0 &&
      prevCompletedCount < computed.totalMatches &&
      computed.completedMatches === computed.totalMatches
    ) {
      launchConfetti();
      playChessSound('fanfare');
    }
    prevCompletedCount = computed.completedMatches;

    renderStandings(computed);
    renderSchedule();
    renderCrosstable(computed);
    renderRules();
    if (modalMatchId) renderMatchModal();
    if (profileModalPlayer) renderProfileModal();
  }

  // -------------------------------------------------------------------------
  // Tabs (Sliding Pill + Directional Page Transition) & Modals
  // -------------------------------------------------------------------------
  function positionTabSlider(instant) {
    if (!elTabSlider || !elTabsNav || elAppShell.hidden) return;
    const activeBtn = elTabsNav.querySelector('.tab.is-active');
    if (!activeBtn) return;

    if (instant) {
      elTabSlider.classList.add('no-motion');
    }

    elTabSlider.style.width = activeBtn.offsetWidth + 'px';
    elTabSlider.style.transform = 'translate3d(' + activeBtn.offsetLeft + 'px, 0, 0)';
    elTabSlider.classList.add('is-ready');

    if (instant) {
      // Force layout flush before re-enabling transitions
      void elTabSlider.offsetWidth;
      elTabSlider.classList.remove('no-motion');
    }
  }

  function clearPanelAnimations() {
    if (leaveTimerId) {
      window.clearTimeout(leaveTimerId);
      leaveTimerId = null;
    }
    document.querySelectorAll('.panel').forEach(function (p) {
      p.classList.remove(
        'enter-from-right',
        'enter-from-left',
        'is-leaving',
        'leave-to-left',
        'leave-to-right'
      );
      if (p.id !== 'panel-' + activeTab) {
        p.hidden = true;
      }
    });
  }

  function switchTab(tabName) {
    if (tabName === activeTab) {
      positionTabSlider(false);
      return;
    }

    const prevTab = activeTab;
    const prevIdx = TAB_ORDER.indexOf(prevTab);
    const nextIdx = TAB_ORDER.indexOf(tabName);
    const goingRight = nextIdx >= prevIdx;
    const enterClass = goingRight ? 'enter-from-right' : 'enter-from-left';
    const leaveClass = goingRight ? 'leave-to-left' : 'leave-to-right';

    clearPanelAnimations();
    activeTab = tabName;
    playChessSound('tab');

    document.querySelectorAll('.tab').forEach(function (btn) {
      const active = btn.dataset.tab === tabName;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });

    positionTabSlider(false);

    const prevPanel = document.getElementById('panel-' + prevTab);
    const nextPanel = document.getElementById('panel-' + tabName);

    if (prevPanel) {
      prevPanel.hidden = false;
      prevPanel.classList.add('is-leaving', leaveClass);
    }

    if (nextPanel) {
      nextPanel.hidden = false;
      void nextPanel.offsetWidth;
      nextPanel.classList.add(enterClass);
    }

    leaveTimerId = window.setTimeout(function () {
      if (prevPanel && prevTab !== activeTab) {
        prevPanel.hidden = true;
        prevPanel.classList.remove('is-leaving', 'leave-to-left', 'leave-to-right');
      }
      leaveTimerId = null;
    }, 250);
  }

  function openMatchModal(matchId) {
    modalMatchId = matchId;
    playChessSound('open');
    renderMatchModal();
  }

  function closeMatchModal() {
    if (modalMatchId) playChessSound('close');
    modalMatchId = null;
    elMatchModalBackdrop.hidden = true;
  }

  async function openAccessModal() {
    if (!canManageAccess()) return;
    playChessSound('open');
    if (IS_CLOUD) {
      try {
        const remoteAccess = await Cloud.hostGetAccess(currentSession.code);
        state.access = Engine.normalizeAccess(remoteAccess);
      } catch (err) {
        showToast(
          'Could not load access codes: ' + (err && err.message ? err.message : 'server error'),
          'error'
        );
        return;
      }
    }
    renderAccessModal();
    elAccessModalBackdrop.hidden = false;
  }

  function closeAccessModal() {
    elAccessModalBackdrop.hidden = true;
  }

  // -------------------------------------------------------------------------
  // Chess.com Auto-Sync Modal & Live Fetcher
  // -------------------------------------------------------------------------
  function renderSyncModal() {
    if (!canEdit()) {
      elSyncModalBackdrop.hidden = true;
      return;
    }
    const lockedCount = Data.ALL_MATCHES.filter(function (m) {
      return !!(state.matches[m.id] && state.matches[m.id].result);
    }).length;
    const sync = state.sync;
    const lastText = sync.lastSyncedAt
      ? ' · Last sync ' + new Date(sync.lastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      : '';
    elSyncModalStatus.textContent =
      lockedCount + ' / ' + Data.ALL_MATCHES.length + ' matches locked' + lastText;

    elSyncStartInput.value = sync.startDate || '';
    elSyncUsernamesList.textContent = '';

    Data.PLAYERS.forEach(function (player) {
      const row = el('div', 'sync-user-row');
      const left = el('span', 'player-inline');
      const av = makeAvatar(player, 'avatar-sm');
      if (av) left.appendChild(av);
      left.appendChild(el('span', 'access-player', player));

      const input = el('input', 'inline-input sync-user-input');
      input.type = 'text';
      input.placeholder = 'Chess.com username';
      input.dataset.player = player;
      input.value = sync.usernames[player] || '';
      input.spellcheck = false;
      input.setAttribute('aria-label', player + ' Chess.com username');

      row.appendChild(left);
      row.appendChild(input);
      elSyncUsernamesList.appendChild(row);
    });

    const ignoredCount = (sync.ignoredUrls || []).length;
    if (ignoredCount > 0) {
      elSyncIgnoredBar.hidden = false;
      elSyncIgnoredText.textContent =
        ignoredCount +
        ' casual ' +
        (ignoredCount === 1 ? 'game' : 'games') +
        ' ignored from sync.';
    } else {
      elSyncIgnoredBar.hidden = true;
    }

    renderSyncPreview();
  }

  function renderSyncPreview() {
    elSyncPreviewList.textContent = '';

    if (syncPendingCandidates.length === 0) {
      elSyncPreviewWrap.hidden = true;
      elBtnApproveSync.hidden = true;
      return;
    }

    elSyncPreviewWrap.hidden = false;
    elSyncPreviewCount.textContent =
      syncPendingCandidates.length + ' found';

    syncPendingCandidates.forEach(function (u) {
      const row = el('div', 'sync-preview-row');
      const label = el('label', 'sync-preview-main');

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = syncSelectedIds.has(u.matchId);
      cb.addEventListener('change', function () {
        if (cb.checked) syncSelectedIds.add(u.matchId);
        else syncSelectedIds.delete(u.matchId);
        updateApproveButtonLabel();
      });

      const info = el('div');
      const title = el('div', 'sync-preview-title');
      title.appendChild(el('span', 'recent-round-tag', 'R' + u.round));
      title.appendChild(el('span', null, u.white + ' vs ' + u.black));
      title.appendChild(el('span', 'synced-tag', Engine.formatResultLabel(u.result)));

      const when = u.endTime
        ? new Date(u.endTime * 1000).toLocaleString([], {
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          })
        : 'Completed';
      const metaParts = [when, u.timeControl || 'Rapid'];
      if (u.movesCount) metaParts.push(u.movesCount + ' moves');
      const meta = el('div', 'sync-preview-meta', metaParts.join(' · '));

      info.appendChild(title);
      info.appendChild(meta);
      label.appendChild(cb);
      label.appendChild(info);

      const actions = el('div', 'sync-preview-actions');
      if (u.url) {
        const checkA = el('a', 'link-chip has-link', 'Check ↗');
        checkA.href = u.url;
        checkA.target = '_blank';
        checkA.rel = 'noopener noreferrer';
        actions.appendChild(checkA);
      }

      const ignoreBtn = el('button', 'tool-btn tool-btn-danger', 'Ignore');
      ignoreBtn.type = 'button';
      ignoreBtn.title = 'Ignore this game permanently and check for another game';
      ignoreBtn.addEventListener('click', function () {
        if (u.url && state.sync.ignoredUrls.indexOf(u.url) === -1) {
          state.sync.ignoredUrls.push(u.url);
          saveState();
        }
        // Re-evaluate against already-fetched games so any restarted/next game appears right away
        const rematched = Engine.matchChessComGamesToSchedule(state, syncFetchedGames);
        syncPendingCandidates = rematched.updates;
        syncSelectedIds = new Set(
          syncPendingCandidates.map(function (c) { return c.matchId; })
        );
        renderSyncModal();
        showToast('Game ignored.', '');
      });
      actions.appendChild(ignoreBtn);

      row.appendChild(label);
      row.appendChild(actions);
      elSyncPreviewList.appendChild(row);
    });

    updateApproveButtonLabel();
  }

  function updateApproveButtonLabel() {
    const count = syncSelectedIds.size;
    elBtnApproveSync.hidden = syncPendingCandidates.length === 0;
    elBtnApproveSync.disabled = count === 0;
    elBtnApproveSync.textContent = 'Approve & Lock (' + count + ')';
  }

  function approveSelectedSyncMatches() {
    if (!canEdit() || syncSelectedIds.size === 0) return;
    let applied = 0;
    syncPendingCandidates.forEach(function (u) {
      if (!syncSelectedIds.has(u.matchId)) return;
      state.matches[u.matchId] = {
        result: u.result,
        url: u.url,
        pgn: u.pgn,
        synced: true,
      };
      applied++;
    });

    syncPendingCandidates = [];
    syncSelectedIds.clear();
    state.sync.lastSyncedAt = new Date().toISOString();
    saveState();
    renderAll();
    renderSyncModal();

    const msg =
      'Approved and locked ' +
      applied +
      ' tournament ' +
      (applied === 1 ? 'match.' : 'matches.');
    elSyncResultMsg.textContent = msg;
    elSyncResultMsg.hidden = false;
    showToast(msg, 'success');
  }

  function openSyncModal() {
    if (!canEdit()) return;
    playChessSound('open');
    syncPendingCandidates = [];
    syncSelectedIds.clear();
    elSyncResultMsg.hidden = true;
    elSyncResultMsg.textContent = '';
    renderSyncModal();
    elSyncModalBackdrop.hidden = false;
  }

  function closeSyncModal() {
    elSyncModalBackdrop.hidden = true;
  }

  function saveSyncFormIntoState() {
    const nextUsernames = {};
    elSyncUsernamesList.querySelectorAll('input[data-player]').forEach(function (inp) {
      nextUsernames[inp.dataset.player] = inp.value.trim().replace(/^@/, '');
    });
    state.sync = Engine.normalizeSync({
      usernames: nextUsernames,
      startDate: elSyncStartInput.value,
      lastSyncedAt: state.sync.lastSyncedAt,
      ignoredUrls: state.sync.ignoredUrls,
    });
    saveState();
  }

  function getArchiveMonthsSince(startDateStr) {
    const start = new Date(startDateStr);
    const now = new Date();
    const months = [];
    if (isNaN(start.getTime())) {
      months.push({ y: now.getFullYear(), m: now.getMonth() + 1 });
      return months;
    }
    let y = start.getFullYear();
    let m = start.getMonth() + 1;
    const endY = now.getFullYear();
    const endM = now.getMonth() + 1;
    // Cap at 6 months to prevent excessive API calls if user enters a very old year
    let guard = 0;
    while ((y < endY || (y === endY && m <= endM)) && guard < 6) {
      months.push({ y: y, m: m });
      m++;
      if (m > 12) {
        m = 1;
        y++;
      }
      guard++;
    }
    if (months.length === 0) {
      months.push({ y: endY, m: endM });
    }
    return months;
  }

  async function runChessComSync() {
    if (!canEdit()) return;
    saveSyncFormIntoState();

    // Only query players who still have at least 1 unplayed/unlocked match
    const pendingMatches = Data.ALL_MATCHES.filter(function (m) {
      return !(state.matches[m.id] && state.matches[m.id].result);
    });

    if (pendingMatches.length === 0) {
      elSyncResultMsg.textContent = 'All 21 tournament matches are already recorded and locked.';
      elSyncResultMsg.hidden = false;
      showToast('All 21 matches complete & locked.', 'success');
      return;
    }

    const usernamesToFetch = new Set();
    pendingMatches.forEach(function (m) {
      const w = (state.sync.usernames[m.white] || '').trim().toLowerCase();
      const b = (state.sync.usernames[m.black] || '').trim().toLowerCase();
      if (w && b) {
        usernamesToFetch.add(w);
        usernamesToFetch.add(b);
      }
    });

    if (usernamesToFetch.size < 2) {
      elSyncResultMsg.textContent =
        'Enter Chess.com usernames for at least two opponents with a pending match.';
      elSyncResultMsg.hidden = false;
      return;
    }

    elBtnRunSync.disabled = true;
    elBtnRunSync.textContent = 'Syncing…';
    elSyncResultMsg.hidden = true;

    try {
      const months = getArchiveMonthsSince(state.sync.startDate);
      const requests = [];
      usernamesToFetch.forEach(function (uname) {
        months.forEach(function (ym) {
          const mm = ym.m < 10 ? '0' + ym.m : String(ym.m);
          const endpoint =
            'https://api.chess.com/pub/player/' +
            encodeURIComponent(uname) +
            '/games/' +
            ym.y +
            '/' +
            mm;
          requests.push(
            window
              .fetch(endpoint, { headers: { Accept: 'application/json' } })
              .then(function (r) { return r.ok ? r.json() : { games: [] }; })
              .catch(function () { return { games: [] }; })
          );
        });
      });

      const responses = await Promise.all(requests);
      const allGames = [];
      responses.forEach(function (res) {
        if (res && Array.isArray(res.games)) {
          for (let i = 0; i < res.games.length; i++) {
            allGames.push(res.games[i]);
          }
        }
      });

      syncFetchedGames = allGames;
      const matched = Engine.matchChessComGamesToSchedule(state, allGames);
      syncPendingCandidates = matched.updates;
      syncSelectedIds = new Set(
        syncPendingCandidates.map(function (c) { return c.matchId; })
      );

      renderSyncModal();

      if (syncPendingCandidates.length > 0) {
        elSyncResultMsg.hidden = true;
      } else {
        elSyncResultMsg.textContent = 'No new completed Rapid tournament matches found.';
        elSyncResultMsg.hidden = false;
      }
    } catch (_) {
      elSyncResultMsg.textContent = 'Could not reach Chess.com API. Check your internet connection.';
      elSyncResultMsg.hidden = false;
      showToast('Chess.com sync failed.', 'error');
    } finally {
      elBtnRunSync.disabled = false;
      elBtnRunSync.textContent = '↻ Find games';
    }
  }

  // -------------------------------------------------------------------------
  // Events
  // -------------------------------------------------------------------------
  async function performSignIn(rawCode, silent) {
    const cleanCode = Engine.normalizeCode(rawCode);
    if (!cleanCode) return false;

    if (IS_CLOUD) {
      elLoginSubmitBtn.disabled = true;
      try {
        const res = await Cloud.signInAndLoad(cleanCode);
        if (!res || !res.valid) {
          if (!silent) {
            elLoginInput.classList.add('is-invalid');
            elLoginError.textContent = 'Code not recognized. Check with the tournament host.';
            elLoginError.hidden = false;
          }
          return false;
        }
        elLoginInput.classList.remove('is-invalid');
        elLoginError.hidden = true;
        elLoginInput.value = '';

        currentSession = Object.assign({}, res.session, { code: cleanCode });
        lastCloudUpdatedAt = res.updatedAt || '';
        state = Engine.normalizeState({
          version: 3,
          matches: res.matches || {},
          sync: res.sync || {},
        });
        saveSessionCode(cleanCode);
        renderAll();
        startCloudPolling();

        if (!silent) {
          showToast(
            currentSession.role === 'host'
              ? 'Signed in as Host (Admin).'
              : currentSession.role === 'visitor'
              ? 'Signed in as Visitor (View-only).'
              : 'Signed in as ' + currentSession.label + ' (' + currentSession.roleLabel + ').',
            'success'
          );
        }
        return true;
      } catch (_) {
        if (!silent) {
          elLoginError.textContent = 'Could not connect to tournament server. Check internet or config.js.';
          elLoginError.hidden = false;
        }
        return false;
      } finally {
        elLoginSubmitBtn.disabled = false;
      }
    }

    // Offline / unconfigured fallback (no hardcoded codes in JS)
    const auth = Engine.authenticateCode(state.access, cleanCode);
    if (!auth.valid) {
      if (!silent) {
        elLoginInput.classList.add('is-invalid');
        elLoginError.textContent = IS_LOCAL_ENV
          ? 'Connect Supabase in config.js for access codes, or click Preview locally below.'
          : 'Tournament backend not configured yet.';
        elLoginError.hidden = false;
      }
      return false;
    }

    elLoginInput.classList.remove('is-invalid');
    elLoginError.hidden = true;
    elLoginInput.value = '';
    currentSession = auth;
    saveSessionCode(auth.code);
    renderAll();
    return true;
  }

  elLoginForm.addEventListener('submit', function (e) {
    e.preventDefault();
    performSignIn(elLoginInput.value, false);
  });

  if (elBtnLocalPreview) {
    elBtnLocalPreview.addEventListener('click', function () {
      if (IS_CLOUD || !IS_LOCAL_ENV) return;
      currentSession = {
        valid: true,
        localPreview: true,
        role: 'host',
        roleLabel: 'Host',
        label: 'Host (Local)',
        player: null,
        code: '',
        canEdit: true,
        canManageAccess: false,
      };
      renderAll();
      showToast('Offline preview mode — connect Supabase in config.js for live sync & codes.', '');
    });
  }

  elLoginInput.addEventListener('input', function () {
    elLoginInput.classList.remove('is-invalid');
    elLoginError.hidden = true;
  });

  document.getElementById('btn-signout').addEventListener('click', function () {
    stopCloudPolling();
    currentSession = null;
    openDrawerMatchIds.clear();
    if (IS_CLOUD) {
      state.access = Engine.createDefaultAccess();
    }
    saveSessionCode('');
    renderAuthChrome();
    elLoginInput.focus();
  });

  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && IS_CLOUD && currentSession) {
      pollCloudOnce(false);
    }
  });

  elBtnAccess.addEventListener('click', openAccessModal);
  document.getElementById('access-modal-close').addEventListener('click', closeAccessModal);
  document.getElementById('access-done-btn').addEventListener('click', closeAccessModal);
  elAccessModalBackdrop.addEventListener('click', function (e) {
    if (e.target === elAccessModalBackdrop) closeAccessModal();
  });

  elVisitorCodeForm.addEventListener('submit', function (e) {
    e.preventDefault();
    if (!canManageAccess()) return;
    const nextCode = Engine.normalizeCode(elVisitorCodeInput.value);
    if (nextCode.length < 4) {
      showToast('Visitor code must be at least 4 characters.', 'error');
      return;
    }
    const collision =
      nextCode === Engine.normalizeCode(state.access.hostCode) ||
      Data.PLAYERS.some(function (p) {
        return Engine.normalizeCode(state.access.playerCodes[p]) === nextCode;
      });
    if (collision) {
      showToast('Visitor code cannot match Host or a participant code.', 'error');
      return;
    }
    const nextAccess = Engine.normalizeAccess(state.access);
    nextAccess.visitorCode = nextCode;
    persistHostAccessUpdate(nextAccess, null, 'Visitor code updated.');
  });

  document.getElementById('btn-copy-visitor').addEventListener('click', function () {
    copyText('Visitor (View-only): ' + state.access.visitorCode, 'Copied Visitor code.');
  });

  elHostCodeForm.addEventListener('submit', function (e) {
    e.preventDefault();
    if (!canManageAccess()) return;
    const nextCode = Engine.normalizeCode(elHostCodeInput.value);
    if (nextCode.length < 4) {
      showToast('Host code must be at least 4 characters.', 'error');
      return;
    }
    const collision =
      nextCode === Engine.normalizeCode(state.access.visitorCode) ||
      Data.PLAYERS.some(function (p) {
        return Engine.normalizeCode(state.access.playerCodes[p]) === nextCode;
      });
    if (collision) {
      showToast('Host code cannot match Visitor or a participant code.', 'error');
      return;
    }
    const nextAccess = Engine.normalizeAccess(state.access);
    nextAccess.hostCode = nextCode;
    persistHostAccessUpdate(nextAccess, nextCode, 'Host code updated.');
  });

  document.getElementById('btn-copy-host').addEventListener('click', function () {
    copyText(state.access.hostCode, 'Copied private Host code.');
  });

  document.getElementById('btn-copy-all-codes').addEventListener('click', function () {
    const lines = ['7-Player Chess Tournament — Access Codes:'];
    Data.PLAYERS.forEach(function (p) {
      const role = state.access.editors.indexOf(p) !== -1 ? 'Editor · Participant' : 'Participant';
      lines.push(p + ' (' + role + '): ' + state.access.playerCodes[p]);
    });
    lines.push('Visitor (Universal View-only): ' + state.access.visitorCode);
    copyText(lines.join('\n'), 'Copied all participant & visitor codes.');
  });

  document.querySelectorAll('.tab').forEach(function (btn) {
    btn.addEventListener('click', function () {
      switchTab(btn.dataset.tab);
    });
  });

  elBtnGoMatches.addEventListener('click', function () {
    switchTab('schedule');
  });

  document.getElementById('ct-sort-rank').addEventListener('click', function () {
    crosstableSort = 'rank';
    document.getElementById('ct-sort-rank').classList.add('is-active');
    document.getElementById('ct-sort-rank').setAttribute('aria-pressed', 'true');
    document.getElementById('ct-sort-roster').classList.remove('is-active');
    document.getElementById('ct-sort-roster').setAttribute('aria-pressed', 'false');
    renderAll();
  });

  document.getElementById('ct-sort-roster').addEventListener('click', function () {
    crosstableSort = 'roster';
    document.getElementById('ct-sort-roster').classList.add('is-active');
    document.getElementById('ct-sort-roster').setAttribute('aria-pressed', 'true');
    document.getElementById('ct-sort-rank').classList.remove('is-active');
    document.getElementById('ct-sort-rank').setAttribute('aria-pressed', 'false');
    renderAll();
  });

  elToggleRulesBtn.addEventListener('click', function () {
    if (openRuleIds.size === Data.RULES.length) openRuleIds.clear();
    else openRuleIds = new Set(Data.RULES.map(function (r) { return r.id; }));
    renderRules();
  });

  elBtnSyncChessCom.addEventListener('click', openSyncModal);
  document.getElementById('sync-modal-close').addEventListener('click', closeSyncModal);
  elSyncModalBackdrop.addEventListener('click', function (e) {
    if (e.target === elSyncModalBackdrop) closeSyncModal();
  });
  elSyncConfigForm.addEventListener('submit', function (e) {
    e.preventDefault();
    if (!canEdit()) return;
    saveSyncFormIntoState();
    renderSyncModal();
    showToast('Chess.com sync settings saved.', 'success');
  });
  elBtnRunSync.addEventListener('click', runChessComSync);
  elBtnApproveSync.addEventListener('click', approveSelectedSyncMatches);
  elBtnClearIgnored.addEventListener('click', function () {
    if (!canEdit()) return;
    state.sync.ignoredUrls = [];
    saveState();
    if (syncFetchedGames.length > 0) {
      const rematched = Engine.matchChessComGamesToSchedule(state, syncFetchedGames);
      syncPendingCandidates = rematched.updates;
      syncSelectedIds = new Set(
        syncPendingCandidates.map(function (c) { return c.matchId; })
      );
    }
    renderSyncModal();
    showToast('Restored ignored games.', '');
  });

  elBtnReset.addEventListener('click', function () {
    if (!canEdit()) return;
    elResetModalBackdrop.hidden = false;
  });
  document.getElementById('reset-modal-close').addEventListener('click', function () {
    elResetModalBackdrop.hidden = true;
  });
  document.getElementById('reset-cancel-btn').addEventListener('click', function () {
    elResetModalBackdrop.hidden = true;
  });
  document.getElementById('reset-confirm-btn').addEventListener('click', function () {
    if (!canEdit()) return;
    const preservedAccess = state.access;
    const preservedSync = state.sync;
    state = Engine.createEmptyState();
    state.access = preservedAccess;
    state.sync = preservedSync;
    openDrawerMatchIds.clear();
    saveState();
    elResetModalBackdrop.hidden = true;
    closeMatchModal();
    renderAll();
    showToast('Tournament results reset.', 'success');
  });

  document.getElementById('match-modal-close').addEventListener('click', closeMatchModal);
  elMatchModalBackdrop.addEventListener('click', function (e) {
    if (e.target === elMatchModalBackdrop) closeMatchModal();
  });

  document.getElementById('watch-modal-close').addEventListener('click', closeWatchModal);
  elWatchModalBackdrop.addEventListener('click', function (e) {
    if (e.target === elWatchModalBackdrop) closeWatchModal();
  });

  elResetModalBackdrop.addEventListener('click', function (e) {
    if (e.target === elResetModalBackdrop) elResetModalBackdrop.hidden = true;
  });

  document.addEventListener('pointerdown', unlockAudio, { once: true });
  document.addEventListener('keydown', unlockAudio, { once: true });

  // Subtle wooden click sound for general UI buttons (excludes controls with dedicated sounds)
  document.addEventListener('click', function (e) {
    const btn = e.target && e.target.closest ? e.target.closest('button, a.watch-btn, a.link-chip') : null;
    if (!btn || btn.disabled) return;
    if (
      btn.id === 'btn-sound' ||
      btn.classList.contains('tab') ||
      btn.classList.contains('res-btn') ||
      btn.classList.contains('clear-x') ||
      btn.classList.contains('replay-btn') ||
      btn.classList.contains('move-ply') ||
      btn.classList.contains('player-name-btn') ||
      btn.classList.contains('ct-btn') ||
      btn.classList.contains('close-btn') ||
      btn.classList.contains('profile-close-circle') ||
      btn.id === 'btn-access' ||
      btn.id === 'btn-sync-chesscom'
    ) {
      return;
    }
    playChessSound('click');
  });

  if (elBtnSound) {
    elBtnSound.addEventListener('click', function () {
      soundEnabled = !soundEnabled;
      try {
        window.localStorage.setItem(SOUND_KEY, soundEnabled ? '1' : '0');
      } catch (_) {}
      renderSoundButton();
      if (soundEnabled) playChessSound('move');
    });
  }

  elProfileModalBackdrop.addEventListener('click', function (e) {
    if (e.target === elProfileModalBackdrop) closeProfileModal();
  });

  // Playful Easter egg on Sign-In knight badge
  const loginKnight = document.querySelector('.login-kicker .brand-mark');
  if (loginKnight) {
    const CHESS_QUOTES = [
      '“When you see a good move, look for a better one.” — Emanuel Lasker',
      '“Tactics flow from a superior position.” — Bobby Fischer',
      '“Every chess master was once a beginner.” — Irving Chernev',
      '“Passed pawns must be pushed!” — Aron Nimzowitsch',
      '“The blunders are all there on the board, waiting to be made.” — Tartakower',
    ];
    loginKnight.addEventListener('click', function () {
      playChessSound('move');
      knightClicks++;
      if (knightClicks >= 3) {
        const q = CHESS_QUOTES[(knightClicks - 3) % CHESS_QUOTES.length];
        showToast(q, 'success');
      }
    });
  }

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      closeMatchModal();
      closeWatchModal();
      closeProfileModal();
      closeAccessModal();
      closeSyncModal();
      elResetModalBackdrop.hidden = true;
    } else if (watchState && watchState.parsedPgn) {
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        stopWatchAutoplay();
        if (watchState.ply < watchState.parsedPgn.frames.length - 1) {
          watchState.ply++;
          const san = watchState.parsedPgn.frames[watchState.ply].san || '';
          playChessSound(
            san.indexOf('+') !== -1 || san.indexOf('#') !== -1
              ? 'check'
              : san.indexOf('x') !== -1
              ? 'capture'
              : 'move'
          );
          renderPgnReplayBody();
        }
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stopWatchAutoplay();
        if (watchState.ply > 0) {
          watchState.ply--;
          playChessSound('move');
          renderPgnReplayBody();
        }
      }
    }
  });

  let lastWindowWidth = window.innerWidth;
  window.addEventListener('resize', function () {
    if (window.innerWidth !== lastWindowWidth) {
      lastWindowWidth = window.innerWidth;
      positionTabSlider(true);
    }
  });

  window.addEventListener('orientationchange', function () {
    window.setTimeout(function () {
      lastWindowWidth = window.innerWidth;
      positionTabSlider(true);
    }, 120);
  });

  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(function () {
      positionTabSlider(true);
    });
  }

  renderRosterAvatars(elLoginRosterStrip);
  renderAll();

  // Restore saved cloud session automatically on reload
  const savedSessionCode = getSavedSessionCode();
  if (savedSessionCode && IS_CLOUD) {
    performSignIn(savedSessionCode, true);
  }
})();
