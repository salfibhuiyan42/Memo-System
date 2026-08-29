import crypto from 'node:crypto';

export const nowISO = () => new Date().toISOString();

export function genToken(bytes = 24) {
  return crypto.randomBytes(bytes).toString('hex');
}

export function slugify(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const bad = (msg) => new HttpError(400, msg);

export function isEmail(s) {
  return typeof s === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) && s.length <= 200;
}

export function str(v, max = 500) {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

export function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}
