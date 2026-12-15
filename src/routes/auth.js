import { Router } from './router.js';
import { db, transaction } from '../db.js';
import {
  hashPassword, verifyPassword, createSession, destroySession, destroyUserSessions,
  setSessionCookie, clearSessionCookie, requireAuth, safeUser, orgConfig,
} from '../auth.js';
import { logEvent, notify, unreadCount } from '../log.js';
import { bad, HttpError, isEmail, nowISO, slugify, str } from '../util.js';
import { requireHuman, turnstileSiteKey } from '../turnstile.js';

export const authRouter = Router();

// Public: tells the sign-in pages whether to show the Turnstile check.
authRouter.get('/captcha', (_req, res) => res.json({ site_key: turnstileSiteKey }));

export async function mePayload(userId) {
  const user = (await db.prepare('SELECT * FROM users WHERE id = ?').get(userId));
  if (!user) throw new HttpError(401, 'Not signed in');
  const org = (await db.prepare('SELECT * FROM organizations WHERE id = ?').get(user.org_id));
  const dept = user.department_id ? (await db.prepare('SELECT name FROM departments WHERE id = ?').get(user.department_id)) : null;
  return {
    user: { ...safeUser(user), department_name: dept ? dept.name : null },
    org: orgPayload(org),
    unread: await unreadCount(user.id),
  };
}

export function orgPayload(org) {
  if (!org) return null;
  const { logo_path, ...rest } = org;
  return {
    ...rest,
    config: orgConfig(org),
    logo_url: logo_path ? `/api/org/logo?v=${encodeURIComponent(org.logo_updated_at || org.created_at)}` : null,
  };
}

async function audit(user, action, details) {
  await logEvent({ org_id: user.org_id, actor_id: user.id, actor_name: user.name, action, details });
}

authRouter.post('/register-org', requireHuman('register'), async (req, res) => {
  const o = req.body?.org || {};
  const a = req.body?.admin || {};
  const name = str(o.name, 120);
  if (!name) throw bad('Organization name is required');
  const adminName = str(a.name, 120);
  if (!adminName) throw bad('Administrator name is required');
  const email = str(a.email, 200).toLowerCase();
  if (!isEmail(email)) throw bad('A valid administrator email is required');
  const password = typeof a.password === 'string' ? a.password : '';
  if (password.length < 8) throw bad('Password must be at least 8 characters');

  let slug = slugify(o.slug || name);
  if (slug.length < 3) slug = `${slug}-org`.replace(/^-+/, '');
  if ((await db.prepare('SELECT 1 FROM organizations WHERE slug = ?').get(slug))) {
    throw new HttpError(409, 'That organization identifier is already taken');
  }
  if ((await db.prepare('SELECT 1 FROM users WHERE email = ?').get(email))) {
    throw new HttpError(409, 'An account with that email already exists');
  }

  const config = { ref_prefix: slug.toUpperCase(), require_note: false, members_can_create: true };
  let orgId; let userId;
  await transaction(async () => {
    orgId = Number((await db.prepare(
      'INSERT INTO organizations (name, slug, contact_email, contact_phone, address, config, active, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)'
    ).run(name, slug, str(o.contact_email, 200), str(o.contact_phone, 60), str(o.address, 300), JSON.stringify(config), nowISO())).lastInsertRowid);
    userId = Number((await db.prepare(
      'INSERT INTO users (org_id, name, email, password_hash, role, department_id, job_title, status, invite_token, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, NULL, ?)'
    ).run(orgId, adminName, email, hashPassword(password), 'admin', str(a.job_title, 120), 'active', nowISO())).lastInsertRowid);
    await logEvent({ org_id: orgId, actor_id: userId, actor_name: adminName, action: 'org_created', details: `Organization "${name}" was created` });
    for (const c of ['Administrative', 'Financial', 'Procurement', 'HR', 'Technical', 'General']) {
      (await db.prepare('INSERT INTO categories (org_id, name, description, active, created_at) VALUES (?, ?, ?, 1, ?)')
        .run(orgId, c, '', nowISO()));
    }
  });

  const token = await createSession(userId);
  setSessionCookie(res, token);
  res.json(await mePayload(userId));
});

authRouter.post('/login', requireHuman('login'), async (req, res) => {
  const email = str(req.body?.email, 200).toLowerCase();
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const user = (await db.prepare('SELECT * FROM users WHERE email = ?').get(email));
  if (!user || !user.password_hash || !verifyPassword(password, user.password_hash)) {
    if (user) await logEvent({ org_id: user.org_id, actor_id: user.id, actor_name: user.name, action: 'login_failed', details: `Failed sign-in attempt for ${email}` });
    throw new HttpError(401, 'Incorrect email or password');
  }
  if (user.status === 'inactive') throw new HttpError(403, 'This account has been deactivated. Contact your organization administrator.');
  if (user.status === 'invited') throw new HttpError(403, 'This invitation has not been accepted yet. Use the invite link you were sent.');
  const token = await createSession(user.id);
  setSessionCookie(res, token);
  await audit(user, 'user_login', `${user.name} signed in`);
  res.json(await mePayload(user.id));
});

authRouter.post('/logout', async (req, res) => {
  if (req.user) await audit(req.user, 'user_logout', `${req.user.name} signed out`);
  await destroySession(req.sessionToken);
  clearSessionCookie(res);
  res.json({ ok: true });
});

authRouter.get('/me', async (req, res) => {
  if (!req.user) throw new HttpError(401, 'Not signed in');
  res.json(await mePayload(req.user.id));
});

authRouter.post('/accept-invite', async (req, res) => {
  const token = str(req.body?.token, 100);
  const name = str(req.body?.name, 120);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!token) throw bad('Invite token missing');
  if (!name) throw bad('Your name is required');
  if (password.length < 8) throw bad('Password must be at least 8 characters');
  const user = (await db.prepare("SELECT * FROM users WHERE invite_token = ? AND status = 'invited'").get(token));
  if (!user) throw new HttpError(404, 'This invite link is invalid or has already been used');
  (await db.prepare("UPDATE users SET name = ?, password_hash = ?, status = 'active', invite_token = NULL WHERE id = ?")
    .run(name, hashPassword(password), user.id));
  await logEvent({ org_id: user.org_id, actor_id: user.id, actor_name: name, action: 'user_joined', details: `${name} accepted their invitation` });
  const tokenSess = await createSession(user.id);
  setSessionCookie(res, tokenSess);
  res.json(await mePayload(user.id));
});

// ---- profile & password management (spec §2.2) ---------------------------

authRouter.put('/profile', requireAuth, async (req, res) => {
  const name = str(req.body?.name, 120);
  const jobTitle = str(req.body?.job_title, 120);
  if (!name) throw bad('Name is required');
  (await db.prepare('UPDATE users SET name = ?, job_title = ? WHERE id = ?').run(name, jobTitle, req.user.id));
  await audit({ ...req.user, name }, 'profile_updated', 'Profile information was updated');
  res.json(await mePayload(req.user.id));
});

authRouter.post('/change-password', requireAuth, async (req, res) => {
  const current = typeof req.body?.current_password === 'string' ? req.body.current_password : '';
  const next = typeof req.body?.new_password === 'string' ? req.body.new_password : '';
  if (!req.user.password_hash || !verifyPassword(current, req.user.password_hash)) {
    throw bad('Your current password is incorrect');
  }
  if (next.length < 8) throw bad('New password must be at least 8 characters');
  (await db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(next), req.user.id));
  await audit(req.user, 'password_changed', 'Password was changed by the account owner');
  res.json({ ok: true });
});

// ---- forgot / reset password (spec §2.2) ----------------------------------

authRouter.post('/forgot-password', requireHuman('forgot'), async (req, res) => {
  const email = str(req.body?.email, 200).toLowerCase();
  // Same answer whether or not the account exists, and never a reset link:
  // anyone can call this. An administrator creates the link (POST /users/:id/reset-link).
  const generic = { ok: true, message: 'If that email belongs to an account, its organization administrators have been notified. Ask one of them for a reset link.' };
  const user = (await db.prepare("SELECT * FROM users WHERE email = ? AND status = 'active'").get(email));
  if (!user) return res.json(generic);
  // At most one notification per account per hour, so this cannot be used to spam admins.
  const recent = (await db.prepare("SELECT 1 FROM events WHERE actor_id = ? AND action = 'password_reset_requested' AND created_at > ?")
    .get(user.id, new Date(Date.now() - 3600000).toISOString()));
  if (recent) return res.json(generic);
  await logEvent({ org_id: user.org_id, actor_id: user.id, actor_name: user.name, action: 'password_reset_requested', details: `Password reset requested for ${email}` });
  const admins = (await db.prepare("SELECT id FROM users WHERE org_id = ? AND role = 'admin' AND status = 'active'").all(user.org_id));
  await notify({
    org_id: user.org_id, user_ids: admins.map((a) => a.id), type: 'info',
    message: `Password reset requested for ${user.name} (${email}). Confirm it is really them, then create a link in Users → Edit.`,
  });
  res.json(generic);
});

authRouter.post('/reset-password', async (req, res) => {
  const token = str(req.body?.token, 100);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (password.length < 8) throw bad('Password must be at least 8 characters');
  const user = (await db.prepare('SELECT * FROM users WHERE reset_token = ?').get(token));
  if (!user || !user.reset_token_expires || user.reset_token_expires < nowISO()) {
    throw new HttpError(404, 'This reset link is invalid or has expired');
  }
  await transaction(async () => {
    (await db.prepare('UPDATE users SET password_hash = ?, reset_token = NULL, reset_token_expires = NULL WHERE id = ?')
      .run(hashPassword(password), user.id));
    await destroyUserSessions(user.id);
    await logEvent({ org_id: user.org_id, actor_id: user.id, actor_name: user.name, action: 'password_reset', details: 'Password was reset via a reset link' });
  });
  res.json({ ok: true });
});
