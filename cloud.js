(function (global) {
  'use strict';

  function getConfig() {
    const cfg = global.ChessTourneyConfig || {};
    const url = typeof cfg.SUPABASE_URL === 'string' ? cfg.SUPABASE_URL.trim().replace(/\/+$/, '') : '';
    const key = typeof cfg.SUPABASE_ANON_KEY === 'string' ? cfg.SUPABASE_ANON_KEY.trim() : '';
    const pollMs = typeof cfg.SYNC_POLL_MS === 'number' && cfg.SYNC_POLL_MS >= 3000 ? cfg.SYNC_POLL_MS : 6000;
    return { url: url, key: key, pollMs: pollMs };
  }

  function isConfigured() {
    const cfg = getConfig();
    return Boolean(cfg.url && cfg.key);
  }

  async function callRpc(fnName, params) {
    const cfg = getConfig();
    if (!cfg.url || !cfg.key) {
      throw new Error('Cloud backend not configured.');
    }
    const headers = {
      'Content-Type': 'application/json',
      apikey: cfg.key,
    };
    if (cfg.key.indexOf('eyJ') === 0) {
      headers.Authorization = 'Bearer ' + cfg.key;
    }
    const resp = await global.fetch(cfg.url + '/rest/v1/rpc/' + fnName, {
      method: 'POST',
      headers: headers,
      body: JSON.stringify(params || {}),
    });

    if (!resp.ok) {
      let detail = 'Request failed (' + resp.status + ')';
      try {
        const errJson = await resp.json();
        if (errJson && errJson.message) detail = errJson.message;
      } catch (_) {
        // ignore parse failure
      }
      const err = new Error(detail);
      err.status = resp.status;
      throw err;
    }

    return resp.json();
  }

  function signInAndLoad(code) {
    return callRpc('rpc_sign_in_and_load', { p_code: code });
  }

  function saveState(code, matches, sync) {
    return callRpc('rpc_save_state', {
      p_code: code,
      p_matches: matches,
      p_sync: sync,
    });
  }

  function hostGetAccess(code) {
    return callRpc('rpc_host_get_access', { p_code: code });
  }

  function hostUpdateAccess(code, access) {
    return callRpc('rpc_host_update_access', {
      p_code: code,
      p_access: access,
    });
  }

  global.ChessTourneyCloud = {
    getConfig: getConfig,
    isConfigured: isConfigured,
    signInAndLoad: signInAndLoad,
    saveState: saveState,
    hostGetAccess: hostGetAccess,
    hostUpdateAccess: hostUpdateAccess,
  };
})(typeof window !== 'undefined' ? window : globalThis);
