// express.Router() whose handlers may be async: a rejected promise is passed to
// next(err), so the app's error handler answers instead of the request hanging.
import express from 'express';

const wrap = (fn) => (typeof fn === 'function' && fn.length < 4
  ? function asyncSafe(req, res, next) {
    const out = fn.call(this, req, res, next);
    if (out && typeof out.catch === 'function') out.catch(next);
    return out;
  }
  : fn);

export function Router(options) {
  const router = express.Router(options);
  for (const method of ['get', 'post', 'put', 'patch', 'delete', 'all', 'use']) {
    const original = router[method].bind(router);
    router[method] = (...args) => original(...args.map((a) => (Array.isArray(a) ? a.map(wrap) : wrap(a))));
  }
  return router;
}

export { wrap as asyncSafe };
