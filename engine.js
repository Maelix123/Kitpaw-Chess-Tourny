(function (global) {
  'use strict';

  const Data =
    typeof module !== 'undefined' && module.exports
      ? require('./data.js')
      : global.ChessTourneyData;

  const PLAYERS = Data.PLAYERS;
  const ALL_MATCHES = Data.ALL_MATCHES;
  const VALID_RESULTS = Data.VALID_RESULTS;
  const MAX_EDITORS = 3;

  // No real access codes are stored in client-side JS.
  // Codes live strictly inside Supabase's RLS-locked `tournament_access` table (supabase-setup.sql).
  const DEFAULT_EDITORS = ['Maro', 'Arizona', 'Sero'];

  const MATCH_BY_ID = {};
  const MATCH_BY_PAIR = {};

  ALL_MATCHES.forEach(function (m) {
    MATCH_BY_ID[m.id] = m;
    MATCH_BY_PAIR[pairKey(m.white, m.black)] = m;
  });

  function pairKey(a, b) {
    return a < b ? a + '::' + b : b + '::' + a;
  }

  /**
   * Parse freeform score text into canonical result string ('1-0', '0.5-0.5', '0-1') or null (clear).
   * Returns { valid: true, value: string|null } or { valid: false }.
   */
  function parseScoreInput(raw) {
    if (raw === null || raw === undefined) {
      return { valid: true, value: null };
    }
    const cleaned = String(raw).trim().toLowerCase().replace(/\s+/g, '');
    if (cleaned === '' || cleaned === '-' || cleaned === 'pending' || cleaned === 'clear') {
      return { valid: true, value: null };
    }
    if (cleaned === '1-0' || cleaned === '1:0' || cleaned === 'w' || cleaned === 'white') {
      return { valid: true, value: '1-0' };
    }
    if (cleaned === '0-1' || cleaned === '0:1' || cleaned === 'b' || cleaned === 'black') {
      return { valid: true, value: '0-1' };
    }
    if (
      cleaned === '0.5-0.5' ||
      cleaned === '0.5:0.5' ||
      cleaned === '½-½' ||
      cleaned === '1/2-1/2' ||
      cleaned === 'draw' ||
      cleaned === 'd'
    ) {
      return { valid: true, value: '0.5-0.5' };
    }
    return { valid: false };
  }

  function formatResultLabel(result) {
    if (result === '1-0') return '1 - 0';
    if (result === '0-1') return '0 - 1';
    if (result === '0.5-0.5') return '½ - ½';
    return 'Pending';
  }

  function formatPoints(pts) {
    if (pts % 1 === 0) return String(pts);
    return pts.toFixed(1);
  }

  function sanitizeUrl(raw) {
    if (!raw || typeof raw !== 'string') return '';
    let trimmed = raw.trim();
    if (!trimmed) return '';
    // Allow pasting full Chess.com <iframe src="https://www.chess.com/emboard?id=..."> embed snippet
    const iframeMatch = trimmed.match(/src\s*=\s*["']([^"']+)["']/i);
    if (iframeMatch && iframeMatch[1]) {
      trimmed = iframeMatch[1].trim();
    }
    if (trimmed.indexOf('//') === 0) {
      trimmed = 'https:' + trimmed;
    }
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.href;
      }
      return '';
    } catch (_) {
      // Allow domain-only paste like "chess.com/game/live/123" by prefixing https://
      if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/.*)?$/i.test(trimmed)) {
        try {
          const prefixed = new URL('https://' + trimmed);
          return prefixed.href;
        } catch (__) {
          return '';
        }
      }
      return '';
    }
  }

  /**
   * Detect Chess.com / Lichess / generic game URLs and return embed metadata if supported.
   * Returns { provider: 'chesscom'|'lichess'|'other', label: string, watchUrl: string, embedUrl: string|null, gameId: string|null }
   */
  function parseGameLink(rawUrl) {
    const clean = sanitizeUrl(rawUrl);
    if (!clean) return null;
    try {
      const u = new URL(clean);
      const host = u.hostname.toLowerCase().replace(/^www\./, '');

      if (host === 'chess.com' || host.endsWith('.chess.com')) {
        // Official Chess.com embed board: chess.com/emboard?id=10477955
        if (/^\/emboard\/?$/i.test(u.pathname)) {
          const emId = u.searchParams.get('id');
          if (emId && /^\d+$/.test(emId)) {
            return {
              provider: 'chesscom',
              label: 'Chess.com',
              watchUrl: 'https://www.chess.com/emboard?id=' + emId,
              embedUrl: 'https://www.chess.com/emboard?id=' + emId,
              gameId: emId,
            };
          }
        }
        // Live, daily, or analysis URL: /game/live/123, /live/game/123, /game/daily/123, /analysis/game/live/123
        const m = u.pathname.match(/\/(?:analysis\/)?(?:game\/(?:live|daily)|(?:live|daily)\/game)\/(\d+)/i);
        return {
          provider: 'chesscom',
          label: 'Chess.com',
          watchUrl: clean,
          embedUrl: null,
          gameId: m ? m[1] : null,
        };
      }

      if (host === 'lichess.org') {
        const lm = u.pathname.match(/^\/([a-zA-Z0-9]{8})(?:[a-zA-Z0-9]{4})?(?:\/(?:white|black))?\/?$/);
        return {
          provider: 'lichess',
          label: 'Lichess',
          watchUrl: clean,
          embedUrl: lm ? 'https://lichess.org/embed/game/' + lm[1] + '?theme=green&bg=dark' : null,
          gameId: lm ? lm[1] : null,
        };
      }

      return {
        provider: 'other',
        label: 'Game',
        watchUrl: clean,
        embedUrl: null,
        gameId: null,
      };
    } catch (_) {
      return null;
    }
  }

  function extractLinkFromPgn(pgn) {
    if (!pgn || typeof pgn !== 'string') return '';
    const m = pgn.match(/\[Link\s+"([^"]+)"\]/i) || pgn.match(/\[Site\s+"(https?:\/\/[^"]+)"\]/i);
    return m && m[1] ? sanitizeUrl(m[1]) : '';
  }

  function normalizeCode(raw) {
    if (typeof raw !== 'string') return '';
    return raw.trim().toUpperCase().replace(/\s+/g, '');
  }

  function createDefaultAccess() {
    const playerCodes = {};
    PLAYERS.forEach(function (p) {
      playerCodes[p] = '';
    });
    return {
      hostCode: '',
      visitorCode: '',
      playerCodes: playerCodes,
      editors: DEFAULT_EDITORS.slice(0, MAX_EDITORS),
    };
  }

  function normalizeAccess(raw) {
    const def = createDefaultAccess();
    if (!raw || typeof raw !== 'object') return def;

    const hostCode = normalizeCode(raw.hostCode);
    let visitorCode = normalizeCode(raw.visitorCode);
    if (visitorCode && visitorCode === hostCode) {
      visitorCode = '';
    }
    const playerCodes = {};
    const used = new Set();
    if (hostCode) used.add(hostCode);
    if (visitorCode) used.add(visitorCode);

    PLAYERS.forEach(function (p) {
      const candidate =
        raw.playerCodes && typeof raw.playerCodes === 'object'
          ? normalizeCode(raw.playerCodes[p])
          : '';
      if (candidate && !used.has(candidate)) {
        playerCodes[p] = candidate;
        used.add(candidate);
      } else {
        playerCodes[p] = '';
      }
    });

    const editors = [];
    if (Array.isArray(raw.editors)) {
      raw.editors.forEach(function (name) {
        if (
          PLAYERS.indexOf(name) !== -1 &&
          editors.indexOf(name) === -1 &&
          editors.length < MAX_EDITORS
        ) {
          editors.push(name);
        }
      });
    } else {
      def.editors.forEach(function (name) {
        editors.push(name);
      });
    }

    return {
      hostCode: hostCode,
      visitorCode: visitorCode,
      playerCodes: playerCodes,
      editors: editors,
    };
  }

  function generatePlayerCode(playerName, existingCodesSet) {
    const prefix = playerName.slice(0, 4).toUpperCase().replace(/[^A-Z0-9]/g, '');
    const used = existingCodesSet || new Set();
    for (let attempt = 0; attempt < 100; attempt++) {
      const num = Math.floor(100000 + Math.random() * 900000);
      const code = prefix + '-' + num;
      if (!used.has(code)) return code;
    }
    return prefix + '-' + Date.now().toString().slice(-6);
  }

  /**
   * Authenticate an entered code against access config.
   * Returns { valid: true, role: 'host'|'editor'|'participant'|'visitor', roleLabel, label, player, code, canEdit, canManageAccess }
   * or { valid: false }.
   */
  function authenticateCode(access, rawCode) {
    const code = normalizeCode(rawCode);
    if (!code || !access) return { valid: false };

    if (code === normalizeCode(access.hostCode)) {
      return {
        valid: true,
        role: 'host',
        roleLabel: 'Host',
        label: 'Host',
        player: null,
        code: code,
        canEdit: true,
        canManageAccess: true,
      };
    }

    if (access.visitorCode && code === normalizeCode(access.visitorCode)) {
      return {
        valid: true,
        role: 'visitor',
        roleLabel: 'Visitor',
        label: 'Visitor',
        player: null,
        code: code,
        canEdit: false,
        canManageAccess: false,
      };
    }

    for (let i = 0; i < PLAYERS.length; i++) {
      const p = PLAYERS[i];
      if (code === normalizeCode(access.playerCodes[p])) {
        const isEditor = access.editors.indexOf(p) !== -1;
        return {
          valid: true,
          role: isEditor ? 'editor' : 'participant',
          roleLabel: isEditor ? 'Editor · Participant' : 'Participant',
          label: p,
          player: p,
          code: code,
          canEdit: isEditor,
          canManageAccess: false,
        };
      }
    }

    return { valid: false };
  }

  function toggleEditorPermission(access, playerName) {
    if (PLAYERS.indexOf(playerName) === -1) {
      return { ok: false, reason: 'Unknown player.' };
    }
    const next = normalizeAccess(access);
    const idx = next.editors.indexOf(playerName);
    if (idx !== -1) {
      next.editors.splice(idx, 1);
      return { ok: true, access: next };
    }
    if (next.editors.length >= MAX_EDITORS) {
      return { ok: false, reason: 'Only ' + MAX_EDITORS + ' editors allowed. Remove one first.' };
    }
    next.editors.push(playerName);
    return { ok: true, access: next };
  }

  const DRAW_RESULTS = new Set([
    'agreed',
    'repetition',
    'stalemate',
    'insufficient',
    '50move',
    'timevsinsufficient',
  ]);

  function createDefaultSync() {
    const usernames = {};
    PLAYERS.forEach(function (p) {
      usernames[p] = '';
    });
    // Default tournament start: beginning of current local day (YYYY-MM-DDTHH:MM)
    const now = new Date();
    const pad = function (n) { return n < 10 ? '0' + n : String(n); };
    const defaultStart =
      now.getFullYear() +
      '-' +
      pad(now.getMonth() + 1) +
      '-' +
      pad(now.getDate()) +
      'T00:00';
    return {
      usernames: usernames,
      startDate: defaultStart,
      lastSyncedAt: '',
      ignoredUrls: [],
    };
  }

  function normalizeSync(raw) {
    const def = createDefaultSync();
    if (!raw || typeof raw !== 'object') return def;
    const usernames = {};
    PLAYERS.forEach(function (p) {
      const val =
        raw.usernames && typeof raw.usernames[p] === 'string'
          ? raw.usernames[p].trim().replace(/^@/, '')
          : '';
      usernames[p] = val;
    });
    const startDate =
      typeof raw.startDate === 'string' && !isNaN(Date.parse(raw.startDate))
        ? raw.startDate
        : def.startDate;
    const lastSyncedAt = typeof raw.lastSyncedAt === 'string' ? raw.lastSyncedAt : '';
    const ignoredUrls = [];
    if (Array.isArray(raw.ignoredUrls)) {
      raw.ignoredUrls.forEach(function (u) {
        const clean = sanitizeUrl(u);
        if (clean && ignoredUrls.indexOf(clean) === -1) {
          ignoredUrls.push(clean);
        }
      });
    }
    return {
      usernames: usernames,
      startDate: startDate,
      lastSyncedAt: lastSyncedAt,
      ignoredUrls: ignoredUrls,
    };
  }

  function formatTimeControl(tc) {
    if (!tc || typeof tc !== 'string') return 'Rapid';
    const parts = tc.split('+');
    const baseSec = parseInt(parts[0], 10);
    if (isNaN(baseSec)) return tc;
    const mins = Math.round(baseSec / 60);
    const inc = parts[1] ? parseInt(parts[1], 10) : 0;
    return mins + '+' + (isNaN(inc) ? 0 : inc);
  }

  function mapChessComResult(game) {
    if (!game || !game.white || !game.black) return null;
    const wRes = String(game.white.result || '').toLowerCase();
    const bRes = String(game.black.result || '').toLowerCase();
    if (wRes === 'win') return '1-0';
    if (bRes === 'win') return '0-1';
    if (DRAW_RESULTS.has(wRes) || DRAW_RESULTS.has(bRes)) return '0.5-0.5';
    return null;
  }

  function countPgnPlies(pgn) {
    if (!pgn || typeof pgn !== 'string') return 0;
    const body = pgn
      .replace(/\[[^\]]*\]/g, ' ')
      .replace(/\{[^}]*\}/g, ' ')
      .replace(/;[^\n]*/g, ' ')
      .replace(/\$\d+/g, ' ');
    const tokens = body.trim().split(/\s+/).filter(Boolean);
    let plies = 0;
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i].replace(/^\d+\.+/, '');
      if (!tok) continue;
      if (tok === '1-0' || tok === '0-1' || tok === '1/2-1/2' || tok === '*') break;
      plies++;
    }
    return plies;
  }

  /**
   * Match fetched Chess.com games strictly against PENDING scheduled tournament matches.
   * Guarantees:
   * - Never overwrites any match that already has a result (locked once recorded).
   * - Rejects non-standard variants, non-rapid games, games before sync.startDate,
   *   games involving non-participants, and wrong-color games between participants.
   * - Picks the earliest valid tournament game (ignoring subsequent rematches),
   *   skipping a <=15-move early disconnect only if a full restarted game follows.
   *
   * Returns { updates: Array<{ matchId, result, url, pgn, endTime }>, skippedLocked: number }
   */
  function matchChessComGamesToSchedule(state, games) {
    const sync = normalizeSync(state.sync);
    const startMs = Date.parse(sync.startDate);
    const startEpochSec = isNaN(startMs) ? 0 : Math.floor(startMs / 1000);
    const list = Array.isArray(games) ? games : [];

    // Pre-index valid rapid standard-chess games after startEpochSec by "whiteLower::blackLower"
    const byColorPair = {};
    const seenUrls = new Set();
    const ignoredSet = new Set(sync.ignoredUrls || []);

    list.forEach(function (g) {
      if (!g || !g.white || !g.black) return;
      const cleanUrl = sanitizeUrl(g.url || '');
      if (cleanUrl) {
        if (seenUrls.has(cleanUrl) || ignoredSet.has(cleanUrl)) return;
        seenUrls.add(cleanUrl);
      }
      if (String(g.rules || 'chess').toLowerCase() !== 'chess') return;
      if (String(g.time_class || '').toLowerCase() !== 'rapid') return;
      if (typeof g.end_time === 'number' && g.end_time < startEpochSec) return;

      const mappedResult = mapChessComResult(g);
      if (!mappedResult) return;

      const wUser = String(g.white.username || '').trim().toLowerCase();
      const bUser = String(g.black.username || '').trim().toLowerCase();
      if (!wUser || !bUser) return;

      const key = wUser + '::' + bUser;
      if (!byColorPair[key]) byColorPair[key] = [];
      const plies = countPgnPlies(g.pgn || '');
      byColorPair[key].push({
        result: mappedResult,
        url: cleanUrl,
        pgn: typeof g.pgn === 'string' ? g.pgn.trim().slice(0, 20000) : '',
        endTime: typeof g.end_time === 'number' ? g.end_time : 0,
        plies: plies,
        movesCount: Math.ceil(plies / 2),
        timeControl: formatTimeControl(g.time_control),
        whiteRes: String(g.white.result || '').toLowerCase(),
        blackRes: String(g.black.result || '').toLowerCase(),
      });
    });

    const updates = [];
    let skippedLocked = 0;

    ALL_MATCHES.forEach(function (m) {
      const existing = state.matches[m.id];
      // Permanent match lock: once a match has a result, auto-sync NEVER overwrites it
      if (existing && existing.result) {
        skippedLocked++;
        return;
      }

      const expectedW = (sync.usernames[m.white] || '').trim().toLowerCase();
      const expectedB = (sync.usernames[m.black] || '').trim().toLowerCase();
      if (!expectedW || !expectedB) return;

      const candidates = byColorPair[expectedW + '::' + expectedB];
      if (!candidates || candidates.length === 0) return;

      // Sort chronologically ascending so we always lock the FIRST official tournament game
      // and ignore later casual rematches between the same two players.
      candidates.sort(function (a, b) {
        return a.endTime - b.endTime;
      });

      // Handle official 15-move disconnect restart rule:
      // If the earliest game ended in <=15 moves (<=30 plies) without checkmate AND
      // a longer game (>30 plies) exists afterward, pick the restarted full game.
      let chosen = candidates[0];
      if (candidates.length > 1) {
        const isShortNonMate = function (c) {
          const isMate = c.whiteRes === 'checkmated' || c.blackRes === 'checkmated';
          return !isMate && c.plies > 0 && c.plies <= 30;
        };
        if (isShortNonMate(chosen)) {
          const restarted = candidates.find(function (c) {
            return !isShortNonMate(c);
          });
          if (restarted) chosen = restarted;
        }
      }

      updates.push({
        matchId: m.id,
        round: m.round,
        white: m.white,
        black: m.black,
        result: chosen.result,
        url: chosen.url,
        pgn: chosen.pgn,
        endTime: chosen.endTime,
        movesCount: chosen.movesCount,
        timeControl: chosen.timeControl,
      });
    });

    return {
      updates: updates,
      skippedLocked: skippedLocked,
    };
  }

  function createEmptyState() {
    const matches = {};
    ALL_MATCHES.forEach(function (m) {
      matches[m.id] = { result: null, url: '', pgn: '', synced: false };
    });
    return {
      version: 3,
      matches: matches,
      access: createDefaultAccess(),
      sync: createDefaultSync(),
    };
  }

  function normalizeState(raw) {
    const clean = createEmptyState();
    if (!raw || typeof raw !== 'object') return clean;
    const sourceMatches = raw.matches && typeof raw.matches === 'object' ? raw.matches : raw;
    ALL_MATCHES.forEach(function (m) {
      const entry = sourceMatches[m.id];
      if (!entry || typeof entry !== 'object') return;
      const res = VALID_RESULTS.indexOf(entry.result) !== -1 ? entry.result : null;
      const url = typeof entry.url === 'string' ? sanitizeUrl(entry.url) : '';
      const pgn = typeof entry.pgn === 'string' ? entry.pgn.trim().slice(0, 20000) : '';
      const synced = !!entry.synced;
      clean.matches[m.id] = { result: res, url: url, pgn: pgn, synced: synced };
    });
    if (raw.access && typeof raw.access === 'object') {
      clean.access = normalizeAccess(raw.access);
      // Upgrade saved v2 default editors ['Maro', 'Arizona'] to include 'Sero'
      if (
        (raw.version || 0) < 3 &&
        clean.access.editors.length === 2 &&
        clean.access.editors.indexOf('Maro') !== -1 &&
        clean.access.editors.indexOf('Arizona') !== -1 &&
        clean.access.editors.indexOf('Sero') === -1
      ) {
        clean.access.editors.push('Sero');
      }
    }
    if (raw.sync && typeof raw.sync === 'object') {
      clean.sync = normalizeSync(raw.sync);
    }
    return clean;
  }

  function getMatchPointsForPlayer(match, result, player) {
    if (!result) return null;
    if (result === '0.5-0.5') return 0.5;
    if (match.white === player) return result === '1-0' ? 1 : 0;
    if (match.black === player) return result === '0-1' ? 1 : 0;
    return null;
  }

  /**
   * Build 7x7 head-to-head lookup: matrix[rowPlayer][colPlayer] = {
   *   matchId, round, color: 'white'|'black', result, score: 1|0.5|0|null, url
   * }
   */
  function buildCrosstable(state) {
    const matrix = {};
    PLAYERS.forEach(function (p) {
      matrix[p] = {};
    });

    ALL_MATCHES.forEach(function (m) {
      const entry = state.matches[m.id] || { result: null, url: '' };
      const wScore = getMatchPointsForPlayer(m, entry.result, m.white);
      const bScore = getMatchPointsForPlayer(m, entry.result, m.black);

      matrix[m.white][m.black] = {
        matchId: m.id,
        round: m.round,
        color: 'white',
        result: entry.result,
        score: wScore,
        url: entry.url || '',
        pgn: entry.pgn || '',
      };

      matrix[m.black][m.white] = {
        matchId: m.id,
        round: m.round,
        color: 'black',
        result: entry.result,
        score: bScore,
        url: entry.url || '',
        pgn: entry.pgn || '',
      };
    });

    return matrix;
  }

  /**
   * Resolve a tied group of players (same total points) using:
   * 1. Head-to-Head among tied players
   * 2. If still tied (drew, haven't played, or unresolved multi-way cycle), mark playoffNeeded
   *
   * Returns ordered array of blocks: { players: string[], resolvedBy: 'none'|'h2h'|'playoff', detail: string }
   */
  function resolveTiedGroup(group, matrix, anyPlayedInGroup) {
    if (group.length <= 1) {
      return [{ players: group.slice(), resolvedBy: 'none', detail: '' }];
    }

    if (!anyPlayedInGroup) {
      return [{ players: group.slice(), resolvedBy: 'none', detail: '' }];
    }

    if (group.length === 2) {
      const a = group[0];
      const b = group[1];
      const cell = matrix[a][b];
      if (!cell || cell.score === null) {
        return [
          {
            players: [a, b],
            resolvedBy: 'playoff',
            detail: 'H2H unplayed (R' + (cell ? cell.round : '?') + ')',
          },
        ];
      }
      if (cell.score === 1) {
        return [
          { players: [a], resolvedBy: 'h2h', detail: 'H2H: beat ' + b + ' (R' + cell.round + ')' },
          { players: [b], resolvedBy: 'h2h', detail: 'H2H: lost to ' + a + ' (R' + cell.round + ')' },
        ];
      }
      if (cell.score === 0) {
        return [
          { players: [b], resolvedBy: 'h2h', detail: 'H2H: beat ' + a + ' (R' + cell.round + ')' },
          { players: [a], resolvedBy: 'h2h', detail: 'H2H: lost to ' + b + ' (R' + cell.round + ')' },
        ];
      }
      return [
        {
          players: [a, b],
          resolvedBy: 'playoff',
          detail: 'H2H drawn in R' + cell.round,
        },
      ];
    }

    // 3+ way tie: compute mini-table within `group`
    const k = group.length;
    const h2hStats = {};
    let totalPairwiseGames = (k * (k - 1)) / 2;
    let playedPairwiseGames = 0;

    group.forEach(function (p) {
      h2hStats[p] = { pts2: 0, played: 0 };
    });

    for (let i = 0; i < k; i++) {
      for (let j = i + 1; j < k; j++) {
        const p1 = group[i];
        const p2 = group[j];
        const cell = matrix[p1][p2];
        if (cell && cell.score !== null) {
          playedPairwiseGames++;
          h2hStats[p1].played++;
          h2hStats[p2].played++;
          h2hStats[p1].pts2 += Math.round(cell.score * 2);
          h2hStats[p2].pts2 += Math.round((1 - cell.score) * 2);
        }
      }
    }

    const allPlayed = playedPairwiseGames === totalPairwiseGames;

    if (allPlayed) {
      const buckets = {};
      group.forEach(function (p) {
        const key = h2hStats[p].pts2;
        if (!buckets[key]) buckets[key] = [];
        buckets[key].push(p);
      });

      const scoreKeys = Object.keys(buckets)
        .map(Number)
        .sort(function (x, y) {
          return y - x;
        });

      // If all tied players scored identically in the mini-table, H2H cannot break the tie
      if (scoreKeys.length === 1) {
        return [
          {
            players: group.slice(),
            resolvedBy: 'playoff',
            detail: k + '-way H2H deadlocked (' + formatPoints(scoreKeys[0] / 2) + ' pts each)',
          },
        ];
      }

      const blocks = [];
      scoreKeys.forEach(function (key) {
        const sub = buckets[key];
        const h2hPtsText = formatPoints(key / 2) + '/' + (k - 1) + ' in H2H';
        if (sub.length === 1) {
          blocks.push({
            players: sub,
            resolvedBy: 'h2h',
            detail: 'H2H: ' + h2hPtsText,
          });
        } else {
          // Recursively resolve remaining sub-tie
          const nested = resolveTiedGroup(sub, matrix, true);
          nested.forEach(function (b) {
            if (b.resolvedBy === 'none') {
              b.resolvedBy = 'h2h';
              b.detail = 'H2H: ' + h2hPtsText;
            }
            blocks.push(b);
          });
        }
      });
      return blocks;
    }

    // Partial 3+ way tie: check if any player swept everyone in the group (unbeatable) or lost to everyone
    const sweepers = group.filter(function (p) {
      return h2hStats[p].played === k - 1 && h2hStats[p].pts2 === (k - 1) * 2;
    });
    const swept = group.filter(function (p) {
      return h2hStats[p].played === k - 1 && h2hStats[p].pts2 === 0;
    });

    if (sweepers.length > 0 || swept.length > 0) {
      const middle = group.filter(function (p) {
        return sweepers.indexOf(p) === -1 && swept.indexOf(p) === -1;
      });
      const out = [];
      if (sweepers.length > 0) {
        out.push({
          players: sweepers,
          resolvedBy: 'h2h',
          detail: 'H2H: swept tied group',
        });
      }
      if (middle.length > 0) {
        const midBlocks = resolveTiedGroup(middle, matrix, true);
        midBlocks.forEach(function (b) {
          out.push(b);
        });
      }
      if (swept.length > 0) {
        out.push({
          players: swept,
          resolvedBy: 'h2h',
          detail: 'H2H: lost to tied group',
        });
      }
      return out;
    }

    return [
      {
        players: group.slice(),
        resolvedBy: 'playoff',
        detail: k + '-way tie (H2H incomplete: ' + playedPairwiseGames + '/' + totalPairwiseGames + ' played)',
      },
    ];
  }

  function computeStandings(state) {
    const matrix = buildCrosstable(state);
    const statsByPlayer = {};
    let completedMatches = 0;

    PLAYERS.forEach(function (p, idx) {
      statsByPlayer[p] = {
        player: p,
        seed: idx,
        played: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        points: 0,
        points2: 0,
      };
    });

    ALL_MATCHES.forEach(function (m) {
      const entry = state.matches[m.id];
      if (!entry || !entry.result) return;
      completedMatches++;
      const w = statsByPlayer[m.white];
      const b = statsByPlayer[m.black];
      w.played++;
      b.played++;

      if (entry.result === '1-0') {
        w.wins++;
        w.points += 1;
        w.points2 += 2;
        b.losses++;
      } else if (entry.result === '0-1') {
        b.wins++;
        b.points += 1;
        b.points2 += 2;
        w.losses++;
      } else if (entry.result === '0.5-0.5') {
        w.draws++;
        b.draws++;
        w.points += 0.5;
        b.points += 0.5;
        w.points2 += 1;
        b.points2 += 1;
      }
    });

    // Group players by exact total points descending
    const pointBuckets = {};
    PLAYERS.forEach(function (p) {
      const key = statsByPlayer[p].points2;
      if (!pointBuckets[key]) pointBuckets[key] = [];
      pointBuckets[key].push(p);
    });

    const sortedPoints2 = Object.keys(pointBuckets)
      .map(Number)
      .sort(function (a, b) {
        return b - a;
      });

    const standings = [];
    let currentRank = 1;

    sortedPoints2.forEach(function (pts2) {
      const group = pointBuckets[pts2];
      const allPlayedAtLeastOne = group.every(function (p) {
        return statsByPlayer[p].played > 0;
      });
      const shouldResolveTie = pts2 > 0 || allPlayedAtLeastOne;
      const blocks = resolveTiedGroup(group, matrix, shouldResolveTie);

      blocks.forEach(function (block) {
        const isTiedBlock = block.players.length > 1;
        const assignedRank = currentRank;
        // Keep stable order within an unresolved tied block (more played -> wins -> original seed)
        const ordered = block.players.slice().sort(function (a, b) {
          const sa = statsByPlayer[a];
          const sb = statsByPlayer[b];
          if (sb.wins !== sa.wins) return sb.wins - sa.wins;
          if (sa.played !== sb.played) return sb.played - sa.played;
          return sa.seed - sb.seed;
        });

        ordered.forEach(function (p) {
          const s = statsByPlayer[p];
          const podiumEligible =
            completedMatches > 0 && (s.points > 0 || completedMatches === ALL_MATCHES.length);
          const medal =
            podiumEligible && assignedRank === 1
              ? 'gold'
              : podiumEligible && assignedRank === 2
              ? 'silver'
              : podiumEligible && assignedRank === 3
              ? 'bronze'
              : null;

          standings.push({
            rank: assignedRank,
            isTiedRank: isTiedBlock && shouldResolveTie,
            player: p,
            played: s.played,
            wins: s.wins,
            draws: s.draws,
            losses: s.losses,
            points: s.points,
            medal: medal,
            tiebreakerStatus: block.resolvedBy, // 'none' | 'h2h' | 'playoff'
            tiebreakerDetail: block.detail,
          });
        });

        currentRank += block.players.length;
      });
    });

    const hasPlayoffTies = standings.some(function (row) {
      return row.tiebreakerStatus === 'playoff';
    });
    const hasH2HResolutions = standings.some(function (row) {
      return row.tiebreakerStatus === 'h2h';
    });

    return {
      standings: standings,
      matrix: matrix,
      completedMatches: completedMatches,
      totalMatches: ALL_MATCHES.length,
      hasPlayoffTies: hasPlayoffTies,
      hasH2HResolutions: hasH2HResolutions,
    };
  }

  /**
   * Compute rich per-player profile stats: White/Black score split, current win streak,
   * form array in round order, bye round, and full 6-match schedule list.
   */
  function computePlayerProfile(state, player) {
    let whitePts = 0;
    let whitePlayed = 0;
    let blackPts = 0;
    let blackPlayed = 0;
    let byeRound = null;
    const schedule = [];
    const form = [];

    Data.ROUNDS.forEach(function (r) {
      if (r.bye === player) {
        byeRound = r.round;
        return;
      }
      r.matches.forEach(function (m) {
        if (m.white !== player && m.black !== player) return;
        const entry = state.matches[m.id] || { result: null, url: '', pgn: '' };
        const color = m.white === player ? 'white' : 'black';
        const opponent = color === 'white' ? m.black : m.white;
        const score = getMatchPointsForPlayer(m, entry.result, player);

        if (score !== null) {
          if (color === 'white') {
            whitePlayed++;
            whitePts += score;
          } else {
            blackPlayed++;
            blackPts += score;
          }
          form.push(score === 1 ? 'W' : score === 0.5 ? 'D' : 'L');
        }

        schedule.push({
          matchId: m.id,
          round: r.round,
          color: color,
          opponent: opponent,
          result: entry.result,
          score: score,
          url: entry.url || '',
          pgn: entry.pgn || '',
        });
      });
    });

    let winStreak = 0;
    for (let i = form.length - 1; i >= 0; i--) {
      if (form[i] === 'W') winStreak++;
      else break;
    }

    return {
      player: player,
      byeRound: byeRound,
      whitePts: whitePts,
      whitePlayed: whitePlayed,
      blackPts: blackPts,
      blackPlayed: blackPlayed,
      form: form,
      winStreak: winStreak,
      schedule: schedule,
    };
  }

  const exported = {
    MAX_EDITORS: MAX_EDITORS,
    DEFAULT_EDITORS: DEFAULT_EDITORS,
    MATCH_BY_ID: MATCH_BY_ID,
    MATCH_BY_PAIR: MATCH_BY_PAIR,
    parseScoreInput: parseScoreInput,
    formatResultLabel: formatResultLabel,
    formatPoints: formatPoints,
    sanitizeUrl: sanitizeUrl,
    parseGameLink: parseGameLink,
    extractLinkFromPgn: extractLinkFromPgn,
    normalizeCode: normalizeCode,
    createDefaultAccess: createDefaultAccess,
    normalizeAccess: normalizeAccess,
    generatePlayerCode: generatePlayerCode,
    authenticateCode: authenticateCode,
    toggleEditorPermission: toggleEditorPermission,
    createDefaultSync: createDefaultSync,
    normalizeSync: normalizeSync,
    mapChessComResult: mapChessComResult,
    matchChessComGamesToSchedule: matchChessComGamesToSchedule,
    createEmptyState: createEmptyState,
    normalizeState: normalizeState,
    buildCrosstable: buildCrosstable,
    computeStandings: computeStandings,
    computePlayerProfile: computePlayerProfile,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  } else {
    global.ChessTourneyEngine = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
