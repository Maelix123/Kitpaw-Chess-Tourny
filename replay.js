(function (global) {
  'use strict';

  // Zero-dependency SAN/PGN chess replay engine for watching Chess.com / Lichess games in-app.
  // Supports standard moves, captures, en passant, castling, promotions, disambiguation,
  // and Chess.com clock comments {[%clk ...]}.
  // ponytail: assumes valid PGN from Chess.com/Lichess; upgrade to full chess.js if live move-legality editing is needed.

  const START_BOARD = [
    'r', 'n', 'b', 'q', 'k', 'b', 'n', 'r',
    'p', 'p', 'p', 'p', 'p', 'p', 'p', 'p',
    '',  '',  '',  '',  '',  '',  '',  '',
    '',  '',  '',  '',  '',  '',  '',  '',
    '',  '',  '',  '',  '',  '',  '',  '',
    '',  '',  '',  '',  '',  '',  '',  '',
    'P', 'P', 'P', 'P', 'P', 'P', 'P', 'P',
    'R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R',
  ];

  const FILES = 'abcdefgh';

  function isWhitePiece(p) {
    return p !== '' && p === p.toUpperCase();
  }

  function sameColor(p, turn) {
    if (!p) return false;
    return turn === 'w' ? isWhitePiece(p) : !isWhitePiece(p);
  }

  function sqToRC(sq) {
    const c = FILES.indexOf(sq[0]);
    const r = 8 - parseInt(sq[1], 10);
    return { r: r, c: c, idx: r * 8 + c };
  }

  function pathClear(board, r1, c1, r2, c2) {
    const dr = Math.sign(r2 - r1);
    const dc = Math.sign(c2 - c1);
    let r = r1 + dr;
    let c = c1 + dc;
    while (r !== r2 || c !== c2) {
      if (board[r * 8 + c] !== '') return false;
      r += dr;
      c += dc;
    }
    return true;
  }

  function canPieceReach(board, pieceType, turn, r1, c1, r2, c2, isCapture) {
    const dr = r2 - r1;
    const dc = c2 - c1;
    const adr = Math.abs(dr);
    const adc = Math.abs(dc);

    if (pieceType === 'P') {
      const dir = turn === 'w' ? -1 : 1;
      const startRow = turn === 'w' ? 6 : 1;
      if (isCapture) {
        return dr === dir && adc === 1;
      }
      if (dc !== 0) return false;
      if (dr === dir && board[r2 * 8 + c2] === '') return true;
      if (
        r1 === startRow &&
        dr === 2 * dir &&
        board[(r1 + dir) * 8 + c1] === '' &&
        board[r2 * 8 + c2] === ''
      ) {
        return true;
      }
      return false;
    }
    if (pieceType === 'N') {
      return (adr === 2 && adc === 1) || (adr === 1 && adc === 2);
    }
    if (pieceType === 'B') {
      return adr === adc && adr > 0 && pathClear(board, r1, c1, r2, c2);
    }
    if (pieceType === 'R') {
      return (dr === 0 || dc === 0) && (adr + adc > 0) && pathClear(board, r1, c1, r2, c2);
    }
    if (pieceType === 'Q') {
      return (
        ((dr === 0 || dc === 0) || adr === adc) &&
        (adr + adc > 0) &&
        pathClear(board, r1, c1, r2, c2)
      );
    }
    if (pieceType === 'K') {
      return adr <= 1 && adc <= 1 && (adr + adc > 0);
    }
    return false;
  }

  function isKingInCheck(board, side) {
    const kingChar = side === 'w' ? 'K' : 'k';
    const kingIdx = board.indexOf(kingChar);
    if (kingIdx === -1) return false;
    const kr = Math.floor(kingIdx / 8);
    const kc = kingIdx % 8;
    const opp = side === 'w' ? 'b' : 'w';

    for (let idx = 0; idx < 64; idx++) {
      const p = board[idx];
      if (!sameColor(p, opp)) continue;
      const r = Math.floor(idx / 8);
      const c = idx % 8;
      if (canPieceReach(board, p.toUpperCase(), opp, r, c, kr, kc, true)) {
        return true;
      }
    }
    return false;
  }

  function applySanMove(board, san, turn) {
    const next = board.slice();
    const cleaned = san.replace(/[+#!?]+$/g, '').trim();

    // Castling
    if (cleaned === 'O-O' || cleaned === '0-0') {
      const row = turn === 'w' ? 7 : 0;
      const kChar = turn === 'w' ? 'K' : 'k';
      const rChar = turn === 'w' ? 'R' : 'r';
      next[row * 8 + 4] = '';
      next[row * 8 + 7] = '';
      next[row * 8 + 6] = kChar;
      next[row * 8 + 5] = rChar;
      return { board: next, from: row * 8 + 4, to: row * 8 + 6 };
    }
    if (cleaned === 'O-O-O' || cleaned === '0-0-0') {
      const row = turn === 'w' ? 7 : 0;
      const kChar = turn === 'w' ? 'K' : 'k';
      const rChar = turn === 'w' ? 'R' : 'r';
      next[row * 8 + 4] = '';
      next[row * 8 + 0] = '';
      next[row * 8 + 2] = kChar;
      next[row * 8 + 3] = rChar;
      return { board: next, from: row * 8 + 4, to: row * 8 + 2 };
    }

    const m = cleaned.match(/^([NBRQK])?([a-h])?([1-8])?(x)?([a-h][1-8])(?:=([NBRQ]))?$/);
    if (!m) return null;

    const pieceType = m[1] || 'P';
    const fromFile = m[2] ? FILES.indexOf(m[2]) : -1;
    const fromRank = m[3] ? 8 - parseInt(m[3], 10) : -1;
    const isCapture = !!m[4];
    const dest = sqToRC(m[5]);
    const promo = m[6] || null;
    const targetPiece = turn === 'w' ? pieceType : pieceType.toLowerCase();

    const candidates = [];
    for (let idx = 0; idx < 64; idx++) {
      if (board[idx] !== targetPiece) continue;
      const r = Math.floor(idx / 8);
      const c = idx % 8;
      if (fromFile !== -1 && c !== fromFile) continue;
      if (fromRank !== -1 && r !== fromRank) continue;
      if (!canPieceReach(board, pieceType, turn, r, c, dest.r, dest.c, isCapture)) continue;
      candidates.push(idx);
    }

    if (candidates.length === 0) return null;

    let chosen = candidates[0];
    if (candidates.length > 1) {
      // Filter out pinned pieces that leave own king in check
      for (let i = 0; i < candidates.length; i++) {
        const trial = board.slice();
        const fIdx = candidates[i];
        trial[fIdx] = '';
        trial[dest.idx] = promo ? (turn === 'w' ? promo : promo.toLowerCase()) : targetPiece;
        if (!isKingInCheck(trial, turn)) {
          chosen = fIdx;
          break;
        }
      }
    }

    // Handle en passant capture (pawn diagonally captures onto empty square)
    if (pieceType === 'P' && isCapture && board[dest.idx] === '') {
      const capRow = Math.floor(chosen / 8);
      next[capRow * 8 + dest.c] = '';
    }

    next[chosen] = '';
    next[dest.idx] = promo ? (turn === 'w' ? promo : promo.toLowerCase()) : targetPiece;
    return { board: next, from: chosen, to: dest.idx };
  }

  function stripParentheticalVariations(text) {
    let out = '';
    let depth = 0;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === '(') depth++;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      else if (depth === 0) out += ch;
    }
    return out;
  }

  /**
   * Parse PGN string into playable frames.
   * Returns { valid: true, headers, moves: string[], frames: [{ board, from, to, san }] } or { valid: false, error }
   */
  function parsePgn(rawPgn) {
    if (!rawPgn || typeof rawPgn !== 'string' || !rawPgn.trim()) {
      return { valid: false, error: 'Empty PGN.' };
    }

    const headers = {};
    const headerRe = /\[([A-Za-z0-9_]+)\s+"([^"]*)"\]/g;
    let hm;
    while ((hm = headerRe.exec(rawPgn)) !== null) {
      headers[hm[1]] = hm[2];
    }

    // Strip headers, brace comments (e.g., {[%clk 0:09:58.2]}), semicolon comments, variations, and NAGs
    let body = rawPgn
      .replace(/\[[^\]]*\]/g, ' ')
      .replace(/\{[^}]*\}/g, ' ')
      .replace(/;[^\n]*/g, ' ')
      .replace(/\$\d+/g, ' ');
    body = stripParentheticalVariations(body);

    const rawTokens = body.trim().split(/\s+/).filter(Boolean);
    const sanMoves = [];

    for (let i = 0; i < rawTokens.length; i++) {
      let tok = rawTokens[i];
      // Strip leading move numbers like "1." or "12..." or "1.e4"
      tok = tok.replace(/^\d+\.+/, '');
      if (!tok) continue;
      if (tok === '1-0' || tok === '0-1' || tok === '1/2-1/2' || tok === '*') break;
      sanMoves.push(tok);
    }

    if (sanMoves.length === 0) {
      return { valid: false, error: 'No chess moves found in PGN.' };
    }

    const frames = [{ board: START_BOARD.slice(), from: -1, to: -1, san: '' }];
    let curBoard = START_BOARD.slice();
    let turn = 'w';

    for (let i = 0; i < sanMoves.length; i++) {
      const res = applySanMove(curBoard, sanMoves[i], turn);
      if (!res) {
        return {
          valid: false,
          error: 'Could not parse move "' + sanMoves[i] + '" at ply ' + (i + 1) + '.',
        };
      }
      curBoard = res.board;
      frames.push({
        board: curBoard,
        from: res.from,
        to: res.to,
        san: sanMoves[i],
      });
      turn = turn === 'w' ? 'b' : 'w';
    }

    return {
      valid: true,
      headers: headers,
      moves: sanMoves,
      frames: frames,
    };
  }

  const PIECE_GLYPHS = {
    K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘', P: '♙',
    k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟',
  };

  const exported = {
    parsePgn: parsePgn,
    PIECE_GLYPHS: PIECE_GLYPHS,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  } else {
    global.ChessTourneyReplay = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
