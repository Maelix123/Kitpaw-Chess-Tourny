(function (global) {
  'use strict';

  const PLAYERS = [
    'Arizona',
    'Wisteria',
    'Maro',
    'Dark',
    'Sero',
    'Doma',
    'Doc',
  ];

  const PLAYER_AVATARS = {
    Arizona: 'avatars/arizona.jpg',
    Wisteria: 'avatars/wisteria.jpg',
    Maro: 'avatars/maro.jpg?v=2',
    Dark: 'avatars/dark.jpg',
    Sero: 'avatars/sero.jpg',
    Doma: 'avatars/doma.jpg',
    Doc: 'avatars/doc.jpg',
  };

  // Exact 7-round single round-robin schedule (3 White, 3 Black, 1 Bye per player)
  const ROUNDS = [
    {
      round: 1,
      bye: 'Doc',
      matches: [
        { id: 'R1-M1', round: 1, white: 'Arizona', black: 'Wisteria' },
        { id: 'R1-M2', round: 1, white: 'Maro', black: 'Dark' },
        { id: 'R1-M3', round: 1, white: 'Sero', black: 'Doma' },
      ],
    },
    {
      round: 2,
      bye: 'Doma',
      matches: [
        { id: 'R2-M1', round: 2, white: 'Dark', black: 'Sero' },
        { id: 'R2-M2', round: 2, white: 'Wisteria', black: 'Maro' },
        { id: 'R2-M3', round: 2, white: 'Doc', black: 'Arizona' },
      ],
    },
    {
      round: 3,
      bye: 'Arizona',
      matches: [
        { id: 'R3-M1', round: 3, white: 'Maro', black: 'Doc' },
        { id: 'R3-M2', round: 3, white: 'Sero', black: 'Wisteria' },
        { id: 'R3-M3', round: 3, white: 'Doma', black: 'Dark' },
      ],
    },
    {
      round: 4,
      bye: 'Dark',
      matches: [
        { id: 'R4-M1', round: 4, white: 'Wisteria', black: 'Doma' },
        { id: 'R4-M2', round: 4, white: 'Doc', black: 'Sero' },
        { id: 'R4-M3', round: 4, white: 'Arizona', black: 'Maro' },
      ],
    },
    {
      round: 5,
      bye: 'Maro',
      matches: [
        { id: 'R5-M1', round: 5, white: 'Sero', black: 'Arizona' },
        { id: 'R5-M2', round: 5, white: 'Doma', black: 'Doc' },
        { id: 'R5-M3', round: 5, white: 'Dark', black: 'Wisteria' },
      ],
    },
    {
      round: 6,
      bye: 'Wisteria',
      matches: [
        { id: 'R6-M1', round: 6, white: 'Doc', black: 'Dark' },
        { id: 'R6-M2', round: 6, white: 'Arizona', black: 'Doma' },
        { id: 'R6-M3', round: 6, white: 'Maro', black: 'Sero' },
      ],
    },
    {
      round: 7,
      bye: 'Sero',
      matches: [
        { id: 'R7-M1', round: 7, white: 'Doma', black: 'Maro' },
        { id: 'R7-M2', round: 7, white: 'Dark', black: 'Arizona' },
        { id: 'R7-M3', round: 7, white: 'Wisteria', black: 'Doc' },
      ],
    },
  ];

  const ALL_MATCHES = ROUNDS.reduce(function (acc, r) {
    return acc.concat(r.matches);
  }, []);

  const RULES = [
    {
      id: 'format',
      title: 'Format',
      summary: '7-Round Single Round-Robin',
      detail: 'Everyone plays everyone once: 3 White, 3 Black, 1 Bye.',
    },
    {
      id: 'time-control',
      title: 'Time Control',
      summary: '10+0 or Rapid',
      detail: 'Standard match pace is 10+0 or agreed Rapid time control.',
    },
    {
      id: 'colors',
      title: 'Setting Colors',
      summary: 'White sends challenge manually',
      detail: 'The White (⬜) player sends the challenge and manually selects White (do not use Random).',
    },
    {
      id: 'takebacks',
      title: 'Takebacks',
      summary: 'OFF',
      detail: 'Takebacks must be disabled for all tournament games.',
    },
    {
      id: 'disconnects',
      title: 'Disconnects',
      summary: 'Restart within first 15 moves if equal',
      detail: 'Restart allowed if a disconnect happens within the first 15 moves in an equal position; after that, the clock keeps running.',
    },
    {
      id: 'reporting',
      title: 'Reporting',
      summary: 'Share game link or screenshare',
      detail: 'Post the Game link in the channel once your match finishes or Sharescreen.',
    },
    {
      id: 'points',
      title: 'Points',
      summary: 'Win 1 pt · Draw 0.5 pts · Loss / Bye 0 pts',
      detail: 'Win = 1 pt, Draw = 0.5 pts, Loss / Bye = 0 pts.',
    },
    {
      id: 'tiebreakers',
      title: 'Tiebreakers',
      summary: '1. Head-to-Head  2. 3+2 Blitz Playoff',
      detail: 'Ties in total points are resolved first by Head-to-Head result between tied players, then by a 3+2 Blitz Playoff if still unresolved.',
    },
  ];

  const VALID_RESULTS = ['1-0', '0.5-0.5', '0-1'];

  const exported = {
    PLAYERS: PLAYERS,
    PLAYER_AVATARS: PLAYER_AVATARS,
    ROUNDS: ROUNDS,
    ALL_MATCHES: ALL_MATCHES,
    RULES: RULES,
    VALID_RESULTS: VALID_RESULTS,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  } else {
    global.ChessTourneyData = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
