import { Router } from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import { db, UPLOAD_DIR, transaction } from '../db.js';
import { hashPassword, requireAdmin, requireAuth, destroyUserSessions } from '../auth.js';
import { logEvent, notify } from '../log.js';
import { orgPayload } from './auth.js';
import { bad, HttpError, genToken, isEmail, num, str } from '../util.js';

export const adminRouter = Router();

// ---- organization -------------------------------------------------------

adminRouter.get('/org', requireAuth, (req, res) => {
  res.json(orgPayload(req.org));
});

adminRouter.put('/org', requireAdmin, (req, res) => {
  const b = req.body || {};
  const name = str(b.name, 120);
  if (!name) throw bad('Organization name is required');
  const config = req.org.config ? JSON.parse(req.org.config || '{}') : {};
  const cfg = b.config || {};
  if (cfg.ref_prefix !== undefined) {
    const p = str(cfg.ref_prefix, 20).toUpperCase().replace(/[^A-Z0-9-]/g, '');
    if (!p) throw bad('Reference prefix cannot be empty');
    config.ref_prefix = p;
  }
  if (cfg.require_note !== undefined) config.require_note = !!cfg.require_note;
  if (cfg.members_can_create !== undefined) config.members_can_create = !!cfg.members_can_create;

  db.prepare('UPDATE organizations SET name = ?, contact_email = ?, contact_phone = ?, address = ?, config = ? WHERE id = ?')
    .run(name, str(b.contact_email, 200), str(b.contact_phone, 60), str(b.address, 300), JSON.stringify(config), req.org.id);
  logEvent({ org_id: req.org.id, actor_id: req.user.id, actor_name: req.user.name, action: 'org_updated', details: 'Organization settings were updated' });
  res.json(orgPayload(db.prepare('SELECT * FROM organizations WHERE id = ?').get(req.org.id)));
});

const logoUpload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (_req, file, cb) => {
      const ext = (path.extname(file.originalname || '').slice(1).match(/^[a-z0-9]{1,5}$/i) || ['png'])[0].toLowerCase();
      cb(null, `org-logo-${Date.now()}-${genToken(6)}.${ext}`);
    },
  }),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (/^image\/(png|jpe?g|gif|webp)$/i.test(file.mimetype)) cb(null, true);
    else cb(new HttpError(400, 'Logo must be a PNG, JPEG, GIF or WebP image'));
  },
});

adminRouter.post('/org/logo', requireAdmin, logoUpload.single('logo'), (req, res) => {
  if (!req.file) throw bad('No logo file received');
  const updated = nowISO();
  if (req.org.logo_path) { try { fs.unlinkSync(path.join(UPLOAD_DIR, req.org.logo_path)); } catch { /* old file already gone */ } }
  db.prepare('UPDATE organizations SET logo_path = ?, logo_updated_at = ? WHERE id = ?')
    .run(req.file.filename, updated, req.org.id);
  logEvent({ org_id: req.org.id, actor_id: req.user.id, actor_name: req.user.name, action: 'logo_updated', details: 'Organization logo was updated' });
  res.json(orgPayload(db.prepare('SELECT * FROM organizations WHERE id = ?').get(req.org.id)));
});

adminRouter.get('/org/logo', requireAuth, (req, res) => {
  if (!req.org?.logo_path) throw new HttpError(404, 'No logo uploaded');
  res.sendFile(path.join(UPLOAD_DIR, req.org.logo_path));
});

// ---- departments --------------------------------------------------------

adminRouter.get('/departments', requireAuth, (req, res) => {
  const rows = db.prepare(`
    SELECT d.*, (SELECT COUNT(*) FROM users u WHERE u.department_id = d.id AND u.status != 'inactive') AS member_count
    FROM departments d WHERE d.org_id = ? ORDER BY d.name COLLATE NOCASE
  `).all(req.org.id);
  res.json(rows);
});

adminRouter.post('/departments', requireAdmin, (req, res) => {
  const name = str(req.body?.name, 100);
  if (!name) throw bad('Department name is required');
  if (db.prepare('SELECT 1 FROM departments WHERE org_id = ? AND name = ? COLLATE NOCASE').get(req.org.id, name)) {
    throw new HttpError(409, 'A department with that name already exists');
  }
  const id = Number(db.prepare('INSERT INTO departments (org_id, name, description, status, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(req.org.id, name, str(req.body?.description, 300), 'active', new Date().toISOString()).lastInsertRowid);
  logEvent({ org_id: req.org.id, actor_id: req.user.id, actor_name: req.user.name, action: 'department_created', details: `Department "${name}" was created` });
  res.json(db.prepare('SELECT * FROM departments WHERE id = ?').get(id));
});

adminRouter.put('/departments/:id', requireAdmin, (req, res) => {
  const dept = db.prepare('SELECT * FROM departments WHERE id = ? AND org_id = ?').get(num(req.params.id), req.org.id);
  if (!dept) throw new HttpError(404, 'Department not found');
  const name = str(req.body?.name, 100);
  if (!name) throw bad('Department name is required');
  if (db.prepare('SELECT 1 FROM departments WHERE org_id = ? AND name = ? COLLATE NOCASE AND id != ?').get(req.org.id, name, dept.id)) {
    throw new HttpError(409, 'A department with that name already exists');
  }
  const status = req.body?.status === 'inactive' ? 'inactive' : 'active';
  db.prepare('UPDATE departments SET name = ?, description = ?, status = ? WHERE id = ?')
    .run(name, str(req.body?.description, 300), status, dept.id);
  logEvent({
    org_id: req.org.id, actor_id: req.user.id, actor_name: req.user.name,
    action: status === 'inactive' ? 'department_deactivated' : 'department_updated',
    details: status === 'inactive' ? `Department "${name}" was deactivated` : `Department "${name}" was updated`,
  });
  res.json(db.prepare('SELECT * FROM departments WHERE id = ?').get(dept.id));
});

adminRouter.delete('/departments/:id', requireAdmin, (req, res) => {
  const dept = db.prepare('SELECT * FROM departments WHERE id = ? AND org_id = ?').get(num(req.params.id), req.org.id);
  if (!dept) throw new HttpError(404, 'Department not found');
  transaction(() => {
    db.prepare('UPDATE users SET department_id = NULL WHERE department_id = ?').run(dept.id);
    db.prepare('UPDATE memos SET department_id = NULL WHERE department_id = ?').run(dept.id);
    db.prepare('DELETE FROM departments WHERE id = ?').run(dept.id);
    logEvent({ org_id: req.org.id, actor_id: req.user.id, actor_name: req.user.name, action: 'department_deleted', details: `Department "${dept.name}" was deleted` });
  });
  res.json({ ok: true });
});

// ---- memo categories (spec §14) -------------------------------------------

adminRouter.get('/categories', requireAuth, (req, res) => {
  const adminView = req.user.role === 'admin' && req.query.all === '1';
  const rows = adminView
    ? db.prepare(`
        SELECT c.*, (SELECT COUNT(*) FROM memos m WHERE m.category_id = c.id) AS memo_count
        FROM categories c WHERE c.org_id = ? ORDER BY c.name COLLATE NOCASE`).all(req.org.id)
    : db.prepare('SELECT * FROM categories WHERE org_id = ? AND active = 1 ORDER BY name COLLATE NOCASE').all(req.org.id);
  res.json(rows);
});

adminRouter.post('/categories', requireAdmin, (req, res) => {
  const name = str(req.body?.name, 100);
  if (!name) throw bad('Category name is required');
  if (db.prepare('SELECT 1 FROM categories WHERE org_id = ? AND name = ? COLLATE NOCASE').get(req.org.id, name)) {
    throw new HttpError(409, 'A category with that name already exists');
  }
  const id = Number(db.prepare('INSERT INTO categories (org_id, name, description, active, created_at) VALUES (?, ?, ?, 1, ?)')
    .run(req.org.id, name, str(req.body?.description, 300), new Date().toISOString()).lastInsertRowid);
  logEvent({ org_id: req.org.id, actor_id: req.user.id, actor_name: req.user.name, action: 'category_created', details: `Category "${name}" was created` });
  res.json(db.prepare('SELECT * FROM categories WHERE id = ?').get(id));
});

adminRouter.put('/categories/:id', requireAdmin, (req, res) => {
  const cat = db.prepare('SELECT * FROM categories WHERE id = ? AND org_id = ?').get(num(req.params.id), req.org.id);
  if (!cat) throw new HttpError(404, 'Category not found');
  const name = str(req.body?.name, 100);
  if (!name) throw bad('Category name is required');
  if (db.prepare('SELECT 1 FROM categories WHERE org_id = ? AND name = ? COLLATE NOCASE AND id != ?').get(req.org.id, name, cat.id)) {
    throw new HttpError(409, 'A category with that name already exists');
  }
  const active = req.body?.active === undefined ? !!cat.active : !!req.body.active;
  db.prepare('UPDATE categories SET name = ?, description = ?, active = ? WHERE id = ?')
    .run(name, str(req.body?.description, 300), active ? 1 : 0, cat.id);
  logEvent({ org_id: req.org.id, actor_id: req.user.id, actor_name: req.user.name, action: 'category_updated', details: `Category "${name}" was updated` });
  res.json(db.prepare('SELECT * FROM categories WHERE id = ?').get(cat.id));
});

adminRouter.delete('/categories/:id', requireAdmin, (req, res) => {
  const cat = db.prepare('SELECT * FROM categories WHERE id = ? AND org_id = ?').get(num(req.params.id), req.org.id);
  if (!cat) throw new HttpError(404, 'Category not found');
  transaction(() => {
    db.prepare('UPDATE memos SET category_id = NULL WHERE category_id = ?').run(cat.id);
    db.prepare('DELETE FROM categories WHERE id = ?').run(cat.id);
    logEvent({ org_id: req.org.id, actor_id: req.user.id, actor_name: req.user.name, action: 'category_deleted', details: `Category "${cat.name}" was deleted` });
  });
  res.json({ ok: true });
});

// ---- workflow templates (spec §15) -----------------------------------------

adminRouter.get('/templates', requireAuth, (req, res) => {
  const adminView = req.user.role === 'admin' && req.query.all === '1';
  const rows = adminView
    ? db.prepare('SELECT * FROM workflow_templates WHERE org_id = ? ORDER BY name COLLATE NOCASE').all(req.org.id)
    : db.prepare('SELECT * FROM workflow_templates WHERE org_id = ? AND active = 1 ORDER BY name COLLATE NOCASE').all(req.org.id);
  res.json(rows.map((t) => ({ ...t, steps: safeSteps(t.steps) })));
});

function safeSteps(json) {
  try {
    const arr = JSON.parse(json || '[]');
    return Array.isArray(arr) ? arr.slice(0, 10).map((s, i) => ({
      label: str(s?.label, 120) || `Step ${i + 1}`,
      action_type: s?.action_type === 'review' ? 'review' : 'approval',
    })) : [];
  } catch { return []; }
}

adminRouter.post('/templates', requireAdmin, (req, res) => {
  const name = str(req.body?.name, 120);
  if (!name) throw bad('Template name is required');
  const steps = req.body?.steps;
  if (!Array.isArray(steps) || steps.length === 0) throw bad('A template needs at least one position');
  if (steps.length > 10) throw bad('A template can have at most 10 positions');
  const id = Number(db.prepare('INSERT INTO workflow_templates (org_id, name, description, steps, active, created_at) VALUES (?, ?, ?, ?, 1, ?)')
    .run(req.org.id, name, str(req.body?.description, 300), JSON.stringify(steps.map((s, i) => ({
      label: str(s?.label, 120) || `Step ${i + 1}`,
      action_type: s?.action_type === 'review' ? 'review' : 'approval',
    }))), new Date().toISOString()).lastInsertRowid);
  logEvent({ org_id: req.org.id, actor_id: req.user.id, actor_name: req.user.name, action: 'template_created', details: `Workflow template "${name}" was created` });
  const out = db.prepare('SELECT * FROM workflow_templates WHERE id = ?').get(id);
  res.json({ ...out, steps: safeSteps(out.steps) });
});

adminRouter.put('/templates/:id', requireAdmin, (req, res) => {
  const t = db.prepare('SELECT * FROM workflow_templates WHERE id = ? AND org_id = ?').get(num(req.params.id), req.org.id);
  if (!t) throw new HttpError(404, 'Template not found');
  const name = str(req.body?.name, 120);
  if (!name) throw bad('Template name is required');
  let stepsJson = t.steps;
  if (req.body?.steps !== undefined) {
    const steps = req.body.steps;
    if (!Array.isArray(steps) || steps.length === 0) throw bad('A template needs at least one position');
    if (steps.length > 10) throw bad('A template can have at most 10 positions');
    stepsJson = JSON.stringify(steps.map((s, i) => ({
      label: str(s?.label, 120) || `Step ${i + 1}`,
      action_type: s?.action_type === 'review' ? 'review' : 'approval',
    })));
  }
  const active = req.body?.active === undefined ? !!t.active : !!req.body.active;
  db.prepare('UPDATE workflow_templates SET name = ?, description = ?, steps = ?, active = ? WHERE id = ?')
    .run(name, str(req.body?.description, 300), stepsJson, active ? 1 : 0, t.id);
  logEvent({ org_id: req.org.id, actor_id: req.user.id, actor_name: req.user.name, action: 'template_updated', details: `Workflow template "${name}" was updated` });
  const out = db.prepare('SELECT * FROM workflow_templates WHERE id = ?').get(t.id);
  res.json({ ...out, steps: safeSteps(out.steps) });
});

adminRouter.delete('/templates/:id', requireAdmin, (req, res) => {
  const t = db.prepare('SELECT * FROM workflow_templates WHERE id = ? AND org_id = ?').get(num(req.params.id), req.org.id);
  if (!t) throw new HttpError(404, 'Template not found');
  db.prepare('DELETE FROM workflow_templates WHERE id = ?').run(t.id);
  logEvent({ org_id: req.org.id, actor_id: req.user.id, actor_name: req.user.name, action: 'template_deleted', details: `Workflow template "${t.name}" was deleted` });
  res.json({ ok: true });
});

// ---- users ---------------------------------------------------------------

function userPayload(u, { adminView = false } = {}) {
  const dept = u.department_id
    ? db.prepare('SELECT name FROM departments WHERE id = ?').get(u.department_id) : null;
  const base = {
    id: u.id, name: u.name, email: u.email, role: u.role, status: u.status,
    department_id: u.department_id, department_name: dept ? dept.name : null,
    job_title: u.job_title || '', created_at: u.created_at,
  };
  if (adminView && u.status === 'invited' && u.invite_token) base.invite_token = u.invite_token;
  return base;
}

adminRouter.get('/users', requireAuth, (req, res) => {
  const adminView = req.user.role === 'admin' && req.query.all === '1';
  const rows = adminView
    ? db.prepare('SELECT * FROM users WHERE org_id = ? ORDER BY name COLLATE NOCASE').all(req.org.id)
    : db.prepare("SELECT * FROM users WHERE org_id = ? AND status = 'active' ORDER BY name COLLATE NOCASE").all(req.org.id);
  res.json(rows.map((u) => userPayload(u, { adminView })));
});

function inviteLinkFor(req, token) {
  const proto = req.headers['x-forwarded-proto'] || req.protocol;
  return `${proto}://${req.get('host')}/#/accept-invite?token=${token}`;
}

adminRouter.post('/users', requireAdmin, (req, res) => {
  const b = req.body || {};
  const name = str(b.name, 120);
  if (!name) throw bad('Name is required');
  const email = str(b.email, 200).toLowerCase();
  if (!isEmail(email)) throw bad('A valid email is required');
  const role = b.role === 'admin' ? 'admin' : 'member';
  const deptId = b.department_id ? num(b.department_id) : null;
  if (deptId && !db.prepare('SELECT 1 FROM departments WHERE id = ? AND org_id = ?').get(deptId, req.org.id)) {
    throw bad('Unknown department');
  }
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) {
    throw new HttpError(409, 'An account with that email already exists');
  }

  let userId; let inviteToken = null;
  if (b.mode === 'invite') {
    inviteToken = genToken(24);
    userId = Number(db.prepare(
      'INSERT INTO users (org_id, name, email, password_hash, role, department_id, job_title, status, invite_token, created_at) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)'
    ).run(req.org.id, name, email, role, deptId, str(b.job_title, 120), 'invited', inviteToken, new Date().toISOString()).lastInsertRowid);
    logEvent({ org_id: req.org.id, actor_id: req.user.id, actor_name: req.user.name, action: 'user_invited', details: `${name} (${email}) was invited as ${role}` });
  } else {
    const password = typeof b.password === 'string' ? b.password : '';
    if (password.length < 8) throw bad('Password must be at least 8 characters (or use invite mode)');
    userId = Number(db.prepare(
      'INSERT INTO users (org_id, name, email, password_hash, role, department_id, job_title, status, invite_token, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)'
    ).run(req.org.id, name, email, hashPassword(password), role, deptId, str(b.job_title, 120), 'active', new Date().toISOString()).lastInsertRowid);
    logEvent({ org_id: req.org.id, actor_id: req.user.id, actor_name: req.user.name, action: 'user_created', details: `${name} (${email}) was added as ${role}` });
  }
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  res.json({ ...userPayload(user, { adminView: true }), invite_link: inviteToken ? inviteLinkFor(req, inviteToken) : null });
});

adminRouter.put('/users/:id', requireAdmin, (req, res) => {
  const target = db.prepare('SELECT * FROM users WHERE id = ? AND org_id = ?').get(num(req.params.id), req.org.id);
  if (!target) throw new HttpError(404, 'User not found');
  const b = req.body || {};
  const changes = [];

  if (b.role !== undefined && b.role !== target.role) {
    if (target.id === req.user.id) throw bad('You cannot change your own role');
    if (!['admin', 'member'].includes(b.role)) throw bad('Unknown role');
    changes.push(`role → ${b.role}`);
  }
  if (b.status !== undefined && b.status !== target.status) {
    if (target.id === req.user.id) throw bad('You cannot activate or deactivate your own account');
    if (!['active', 'inactive', 'invited'].includes(b.status)) throw bad('Unknown status');
    changes.push(`status → ${b.status}`);
  }
  if (b.department_id !== undefined) {
    const deptId = b.department_id ? num(b.department_id) : null;
    if (deptId && !db.prepare('SELECT 1 FROM departments WHERE id = ? AND org_id = ?').get(deptId, req.org.id)) {
      throw bad('Unknown department');
    }
    if (deptId !== target.department_id) changes.push('department updated');
  }
  if (b.password !== undefined && b.password !== '') {
    if (String(b.password).length < 8) throw bad('Password must be at least 8 characters');
    changes.push('password reset');
  }
  if (b.name !== undefined && str(b.name, 120) && str(b.name, 120) !== target.name) changes.push('name updated');
  if (b.job_title !== undefined && str(b.job_title, 120) !== (target.job_title || '')) changes.push('job title updated');

  const name = b.name !== undefined ? (str(b.name, 120) || target.name) : target.name;
  const role = b.role !== undefined ? b.role : target.role;
  const status = b.status !== undefined ? b.status : target.status;
  const departmentId = b.department_id !== undefined ? (b.department_id ? num(b.department_id) : null) : target.department_id;
  const jobTitle = b.job_title !== undefined ? str(b.job_title, 120) : (target.job_title || '');
  const passwordHash = b.password ? hashPassword(b.password) : target.password_hash;

  transaction(() => {
    db.prepare('UPDATE users SET name = ?, role = ?, status = ?, department_id = ?, job_title = ?, password_hash = ? WHERE id = ?')
      .run(name, role, status, departmentId, jobTitle, passwordHash, target.id);
    if (status === 'inactive' && target.status !== 'inactive') destroyUserSessions(target.id);
    logEvent({
      org_id: req.org.id, actor_id: req.user.id, actor_name: req.user.name,
      action: status === 'inactive' && target.status !== 'inactive' ? 'user_deactivated'
        : status === 'active' && target.status === 'inactive' ? 'user_activated' : 'user_updated',
      details: `${name}: ${changes.join(', ') || 'profile saved'}`,
    });
  });

  if (status === 'active' && target.status !== 'active') {
    notify({ org_id: req.org.id, user_ids: [target.id], type: 'info', message: `Welcome back! Your ${req.org.name} account was reactivated.` });
  }
  res.json(userPayload(db.prepare('SELECT * FROM users WHERE id = ?').get(target.id), { adminView: true }));
});

// ---- audit log (spec §18) ---------------------------------------------------

adminRouter.get('/audit', requireAdmin, (req, res) => {
  const params = [req.org.id];
  let where = 'e.org_id = ?';
  const action = str(req.query.action, 60);
  if (action) { where += ' AND e.action = ?'; params.push(action); }
  const actor = str(req.query.actor, 100);
  if (actor) { where += ' AND e.actor_name LIKE ?'; params.push(`%${actor}%`); }
  const from = str(req.query.from, 40);
  if (from) { where += ' AND e.created_at >= ?'; params.push(from); }
  const to = str(req.query.to, 40);
  if (to) { where += ' AND e.created_at <= ?'; params.push(`${to.slice(0, 10)}T23:59:59.999Z`); }
  const limit = Math.min(Number(req.query.limit) || 100, 500);
  const rows = db.prepare(`
    SELECT e.*, m.ref_no FROM events e LEFT JOIN memos m ON m.id = e.memo_id
    WHERE ${where} ORDER BY e.id DESC LIMIT ${limit}
  `).all(...params);
  const actions = db.prepare('SELECT DISTINCT action FROM events WHERE org_id = ? ORDER BY action').all(req.org.id).map((r) => r.action);
  res.json({ items: rows, actions });
});

// ---- reports (spec §19) ------------------------------------------------------

adminRouter.get('/reports', requireAdmin, (req, res) => {
  const params = [req.org.id];
  let where = 'm.org_id = ?';
  const from = str(req.query.from, 40);
  if (from) { where += ' AND m.created_at >= ?'; params.push(from); }
  const to = str(req.query.to, 40);
  if (to) { where += ' AND m.created_at <= ?'; params.push(`${to.slice(0, 10)}T23:59:59.999Z`); }
  const deptId = num(req.query.department_id);
  if (deptId) { where += ' AND m.department_id = ?'; params.push(deptId); }
  const catId = num(req.query.category_id);
  if (catId) { where += ' AND m.category_id = ?'; params.push(catId); }
  const status = str(req.query.status, 40);
  if (status) { where += ' AND m.status = ?'; params.push(status); }

  const byStatus = db.prepare(`SELECT status, COUNT(*) AS c FROM memos m WHERE ${where} GROUP BY status`).all(...params);
  const byDept = db.prepare(`
    SELECT COALESCE(d.name, 'No department') AS name, COUNT(*) AS c FROM memos m
    LEFT JOIN departments d ON d.id = m.department_id
    WHERE ${where} GROUP BY d.name ORDER BY c DESC`).all(...params);
  const byCategory = db.prepare(`
    SELECT COALESCE(c.name, 'No category') AS name, COUNT(*) AS c FROM memos m
    LEFT JOIN categories c ON c.id = m.category_id
    WHERE ${where} GROUP BY c.name ORDER BY c DESC`).all(...params);

  const count = (extra) => Number(db.prepare(`SELECT COUNT(*) AS c FROM memos m WHERE ${where}${extra}`).get(...params).c) || 0;
  const urgent = count(" AND m.priority = 'urgent' AND m.status IN ('draft','in_review','changes_requested')");
  const pendingApprovals = count(` AND m.status = 'in_review' AND EXISTS (
    SELECT 1 FROM memo_steps s WHERE s.memo_id = m.id AND s.status='pending'
      AND s.step_order = (SELECT MIN(s2.step_order) FROM memo_steps s2 WHERE s2.memo_id = m.id AND s2.status='pending')
      AND s.action_type = 'approval')`);
  const pendingReviews = count(` AND m.status = 'in_review' AND EXISTS (
    SELECT 1 FROM memo_steps s WHERE s.memo_id = m.id AND s.status='pending'
      AND s.step_order = (SELECT MIN(s2.step_order) FROM memo_steps s2 WHERE s2.memo_id = m.id AND s2.status='pending')
      AND s.action_type = 'review')`);

  const avgRow = db.prepare(`
    SELECT AVG((julianday(finished.created_at) - julianday(m.submitted_at)) * 24) AS hours
    FROM memos m JOIN events finished ON finished.memo_id = m.id AND finished.action = 'approved'
    WHERE ${where.replace('m.org_id', 'm.org_id')} AND m.status = 'approved' AND m.submitted_at IS NOT NULL
      AND finished.created_at = (SELECT MAX(e2.created_at) FROM events e2 WHERE e2.memo_id = m.id AND e2.action = 'approved')
  `).get(...params);
  const avgHours = avgRow.hours == null ? null : Math.round(Number(avgRow.hours) * 10) / 10;

  res.json({
    by_status: Object.fromEntries(byStatus.map((r) => [r.status, Number(r.c)])),
    by_department: byDept.map((r) => ({ name: r.name, count: Number(r.c) })),
    by_category: byCategory.map((r) => ({ name: r.name, count: Number(r.c) })),
    urgent_open: urgent,
    pending_approvals: pendingApprovals,
    pending_reviews: pendingReviews,
    rejected_total: count(" AND m.status = 'rejected'"),
    changes_total: count(" AND m.status = 'changes_requested'"),
    completed_total: count(" AND m.status = 'approved'"),
    avg_completion_hours: avgHours,
  });
});
