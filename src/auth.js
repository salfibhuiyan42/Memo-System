import crypto from 'node:crypto';
import { db } from './db.js';
import { genToken, nowISO } from './util.js';

const SESSION_DAYS = 7;
export const COOKIE_NAME = 'memo_session';

export function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(pw), salt, 64).toString('hex');
  return `s1:${salt}:${hash}`;
}

export function verifyPassword(pw, stored) {
  try {
    const [version, salt, hash] = String(stored || '').split(':');
    if (version !== 's1' || !salt || !hash) return false;
    const test = crypto.scryptSync(String(pw), salt, 64);
    return crypto.timingSafeEqual(test, Buffer.from(hash, 'hex'));
  } catch {
    return false;
  }
}

export async function createSession(userId) {
  const token = genToken(32);
  const expires = new Date(Date.now() + SESSION_DAYS * 86400000).toISOString();
  (await db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .run(token, userId, nowISO(), expires));
  return token;
}

export async function destroySession(token) {
  if (token) (await db.prepare('DELETE FROM sessions WHERE token = ?').run(token));
}

export async function destroyUserSessions(userId) {
  (await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId));
}

export function parseCookies(req) {
  const header = req.headers.cookie;
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > -1) {
      try {
        out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
      } catch { /* skip malformed cookie */ }
    }
  }
  return out;
}

export function setSessionCookie(res, token) {
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`);
}

export function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

export async function attachUser(req, _res, next) {
  req.user = null;
  req.org = null;
  req.sessionToken = null;
  const token = parseCookies(req)[COOKIE_NAME];
  if (token) {
    const row = (await db.prepare(
      'SELECT u.*, s.expires_at AS session_expires FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?'
    ).get(token));
    if (row && row.session_expires > nowISO() && row.status === 'active') {
      req.sessionToken = token;
      req.user = row;
      req.org = (await db.prepare('SELECT * FROM organizations WHERE id = ?').get(row.org_id)) || null;
    }
  }
  next();
}

export function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Not signed in' });
  next();
}

export function requireAdmin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Not signed in' });
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Administrator access required' });
  next();
}

export function safeUser(u) {
  if (!u) return null;
  const { password_hash, invite_token, session_expires, ...rest } = u;
  return rest;
}

export function defaultConfig(slug) {
  return {
    ref_prefix: String(slug || 'MEMO').toUpperCase(),
    require_note: false,
    members_can_create: true,
  };
}

export function orgConfig(org) {
  try {
    return { ...defaultConfig(org.slug), ...JSON.parse(org.config || '{}') };
  } catch {
    return defaultConfig(org.slug);
  }
}
