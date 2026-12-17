(function (global) {
  'use strict';

  // Public Supabase connection settings (safe to commit to GitHub Pages).
  // Access codes are NEVER stored here — they live strictly inside Supabase's
  // RLS-locked `tournament_access` table and are verified server-side.
  global.ChessTourneyConfig = {
    SUPABASE_URL: 'https://iujrjstbdrantlciuwxl.supabase.co',
    SUPABASE_ANON_KEY: 'sb_publishable_gnSunM4PO4Z3Y0iEOlJwyw_iQvLFxXw',
    SYNC_POLL_MS: 6000,
  };
})(typeof window !== 'undefined' ? window : globalThis);
