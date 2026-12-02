// Cloudflare Turnstile widget. Shows nothing when the server has no keys set.
import { api } from './api.js';

const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let scriptPromise = null;

function loadScript() {
  if (!scriptPromise) {
    scriptPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = SCRIPT_URL;
      s.onload = () => resolve(window.turnstile);
      s.onerror = () => { scriptPromise = null; s.remove(); reject(new Error('blocked')); };
      document.head.appendChild(s);
    });
  }
  return scriptPromise;
}

const LOAD_ERROR = 'The security check could not load. Turn off any ad blocker for this page and reload.';

// Returns { token(), reset(), remove() }. token() throws a friendly error while
// the check is still running, and gives undefined when the check is off.
export function mountTurnstile(el, action) {
  let on = true; // until the server says otherwise
  let ts = null;
  let id = null;
  let problem = null;
  let removed = false;

  (async () => {
    try {
      const { site_key: sitekey } = await api('/auth/captcha');
      if (!sitekey) { on = false; return; }
      const lib = await loadScript();
      if (removed || !el.isConnected) return;
      ts = lib;
      el.classList.add('turnstile-on');
      id = ts.render(el, {
        sitekey,
        action,
        theme: 'light',
        size: el.clientWidth < 300 ? 'compact' : 'flexible',
        'response-field': false,
        callback: () => { problem = null; },
        'error-callback': () => { problem = 'The security check had a problem. Please reload the page.'; },
      });
    } catch {
      problem = LOAD_ERROR;
    }
  })();

  return {
    token() {
      if (!on) return undefined;
      const token = id !== null && ts.getResponse(id);
      if (token) return token;
      throw new Error(problem || 'Please wait for the security check to finish, then try again.');
    },
    // Tokens work once, so get a fresh one after a failed attempt. A check that
    // is still running is left alone.
    reset() { if (id !== null && ts.getResponse(id)) ts.reset(id); },
    remove() {
      removed = true;
      if (id !== null) { ts.remove(id); id = null; }
    },
  };
}
