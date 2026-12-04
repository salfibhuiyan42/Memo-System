// Requests already on their way, keyed by method + path + body. A second
// identical call (a double-click, or two parts of a page asking for the same
// data) waits for the first one instead of hitting the server again.
const inFlight = new Map();

export function api(path, opts = {}) {
  const method = opts.method || 'GET';
  // File uploads can't be compared cheaply, so they always go through.
  const key = opts.body instanceof FormData ? null
    : `${method} ${path} ${opts.body === undefined ? '' : JSON.stringify(opts.body)}`;
  if (key && inFlight.has(key)) return inFlight.get(key);
  const p = send(path, method, opts.body);
  if (key) {
    inFlight.set(key, p);
    const clear = () => { if (inFlight.get(key) === p) inFlight.delete(key); };
    p.then(clear, clear);
  }
  return p;
}

async function send(path, method, body) {
  const init = { method, credentials: 'same-origin' };
  if (body instanceof FormData) {
    init.body = body;
  } else if (body !== undefined) {
    init.headers = { 'Content-Type': 'application/json' };
    init.body = JSON.stringify(body);
  }
  const res = await fetch('/api' + path, init);
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) {
    const err = new Error((data && data.error) || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}
