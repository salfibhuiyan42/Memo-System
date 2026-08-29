import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { db, UPLOAD_DIR, transaction } from '../db.js';
import { requireAuth } from '../auth.js';
import { logEvent, unreadCount } from '../log.js';
import { bad, HttpError, num, str } from '../util.js';

export const miscRouter = Router();
miscRouter.use(requireAuth);

// ---- notifications -------------------------------------------------------

miscRouter.get('/notifications', (req, res) => {
  const rows = db.prepare(
    'SELECT n.*, m.ref_no AS memo_ref_no, m.title AS memo_title FROM notifications n LEFT JOIN memos m ON m.id = n.memo_id WHERE n.user_id = ? ORDER BY n.id DESC LIMIT 60'
  ).all(req.user.id);
  res.json({ items: rows, unread: unreadCount(req.user.id) });
});

miscRouter.post('/notifications/read', (req, res) => {
  if (req.body?.all) {
    db.prepare('UPDATE notifications SET read = 1 WHERE user_id = ?').run(req.user.id);
  } else if (Array.isArray(req.body?.ids)) {
    const ids = req.body.ids.map(num).filter(Boolean);
    for (const id of ids) {
      db.prepare('UPDATE notifications SET read = 1 WHERE id = ? AND user_id = ?').run(id, req.user.id);
    }
  }
  res.json({ ok: true, unread: unreadCount(req.user.id) });
});

miscRouter.get('/notifications/unread', (req, res) => {
  res.json({ unread: unreadCount(req.user.id) });
});

// ---- delegation (spec §16) --------------------------------------------------

const delegationView = `
  SELECT dg.*, p.name AS principal_name, g.name AS delegate_name
  FROM delegations dg
  JOIN users p ON p.id = dg.principal_id
  JOIN users g ON g.id = dg.delegate_id`;

miscRouter.get('/delegations', (req, res) => {
  const rows = db.prepare(`${delegationView} WHERE dg.org_id = ? AND (dg.principal_id = ? OR dg.delegate_id = ?) ORDER BY dg.id DESC`).all(req.org.id, req.user.id, req.user.id);
  const now = new Date().toISOString();
  res.json(rows.map((d) => ({ ...d, covering_now: d.status === 'active' && d.start_at <= now && d.end_at >= now })));
});

miscRouter.post('/delegations', (req, res) => {
  const b = req.body || {};
  const delegateId = num(b.delegate_id);
  const startAt = str(b.start_at, 40);
  const endAt = str(b.end_at, 40);
  if (!delegateId) throw bad('Choose a delegate');
  if (delegateId === req.user.id) throw bad('You cannot delegate to yourself');
  const delegate = db.prepare("SELECT * FROM users WHERE id = ? AND org_id = ? AND status = 'active'").get(delegateId, req.org.id);
  if (!delegate) throw bad('Delegate must be an active user in your organization');
  if (!startAt || !endAt || Number.isNaN(new Date(startAt).getTime()) || Number.isNaN(new Date(endAt).getTime())) {
    throw bad('Provide a valid start and end date/time');
  }
  if (new Date(endAt) <= new Date(startAt)) throw bad('The end must be after the start');
  const id = Number(db.prepare(
    'INSERT INTO delegations (org_id, principal_id, delegate_id, reason, start_at, end_at, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(req.org.id, req.user.id, delegateId, str(b.reason, 300), new Date(startAt).toISOString(), new Date(endAt).toISOString(), 'active', new Date().toISOString()).lastInsertRowid);
  logEvent({ org_id: req.org.id, actor_id: req.user.id, actor_name: req.user.name, action: 'delegation_created', details: `${req.user.name} delegated workflow actions to ${delegate.name} (${new Date(startAt).toLocaleDateString()} – ${new Date(endAt).toLocaleDateString()})` });
  res.status(201).json(db.prepare(`${delegationView} WHERE dg.id = ?`).get(id));
});

miscRouter.post('/delegations/:id/cancel', (req, res) => {
  const d = db.prepare('SELECT * FROM delegations WHERE id = ? AND org_id = ?').get(num(req.params.id), req.org.id);
  if (!d || (d.principal_id !== req.user.id && req.user.role !== 'admin')) throw new HttpError(404, 'Delegation not found');
  if (d.status !== 'active') throw bad('This delegation is already ended');
  db.prepare("UPDATE delegations SET status = 'cancelled' WHERE id = ?").run(d.id);
  logEvent({ org_id: req.org.id, actor_id: req.user.id, actor_name: req.user.name, action: 'delegation_cancelled', details: `Delegation to ${userName(d.delegate_id)} was ended` });
  res.json({ ok: true });
});

function userName(userId) {
  return db.prepare('SELECT name FROM users WHERE id = ?').get(userId)?.name || 'Unknown user';
}

// ---- attachment download -----------------------------------------------------

miscRouter.get('/attachments/:id/download', (req, res) => {
  const a = db.prepare('SELECT * FROM attachments WHERE id = ?').get(num(req.params.id));
  if (!a || a.org_id !== req.user.org_id) throw new HttpError(404, 'Attachment not found');
  const m = db.prepare('SELECT * FROM memos WHERE id = ?').get(a.memo_id);
  const participant = !!db.prepare('SELECT 1 FROM memo_steps WHERE memo_id = ? AND user_id = ?').get(m.id, req.user.id);
  const allowed = req.user.role === 'admin' || m.created_by === req.user.id
    || (participant && m.status !== 'draft');
  if (!allowed) throw new HttpError(404, 'Attachment not found');
  const file = path.join(UPLOAD_DIR, a.stored_name);
  if (!fs.existsSync(file)) throw new HttpError(404, 'File is missing on disk');
  res.download(file, a.original_name.replace(/[\r\n"]/g, '_'));
});

// ---- dashboard (spec §12) -----------------------------------------------------

miscRouter.get('/dashboard', (req, res) => {
  const now = new Date().toISOString();
  const activeTodoWhere = `m.org_id = ? AND m.status = 'in_review' AND (
      s_active.user_id = ?
      OR EXISTS (SELECT 1 FROM delegations dg WHERE dg.principal_id = s_active.user_id AND dg.delegate_id = ?
        AND dg.status = 'active' AND dg.start_at <= ? AND dg.end_at >= ?))`;

  const todoCount = Number(db.prepare(`
    SELECT COUNT(*) AS c FROM memos m
    LEFT JOIN memo_steps s_active ON s_active.memo_id = m.id AND s_active.status = 'pending'
      AND s_active.step_order = (SELECT MIN(s2.step_order) FROM memo_steps s2 WHERE s2.memo_id = m.id AND s2.status = 'pending')
    WHERE ${activeTodoWhere}
  `).get(req.org.id, req.user.id, req.user.id, now, now).c) || 0;

  const mineOpen = Number(db.prepare(
    "SELECT COUNT(*) AS c FROM memos WHERE org_id = ? AND created_by = ? AND status IN ('draft','in_review','changes_requested')"
  ).get(req.org.id, req.user.id).c) || 0;

  const participatingOpen = Number(db.prepare(`
    SELECT COUNT(DISTINCT m.id) AS c FROM memos m JOIN memo_steps s ON s.memo_id = m.id
    WHERE m.org_id = ? AND s.user_id = ? AND m.status = 'in_review'
  `).get(req.org.id, req.user.id).c) || 0;

  const listRows = (whereSql, ...params) => db.prepare(`
    SELECT m.id, m.ref_no, m.title, m.priority, m.status, m.created_by, m.created_at, m.updated_at, m.submitted_at,
      u.name AS creator_name,
      d.name AS department_name,
      c.name AS category_name,
      s_active.step_order AS active_step_order,
      s_active.user_id AS active_step_user_id,
      s_active.action_type AS active_action_type,
      su.name AS active_step_name,
      (SELECT COUNT(*) FROM memo_steps s WHERE s.memo_id = m.id) AS steps_total,
      (SELECT COUNT(*) FROM memo_steps s WHERE s.memo_id = m.id AND s.status NOT IN ('pending','unstarted','cancelled')) AS steps_done
    FROM memos m
    JOIN users u ON u.id = m.created_by
    LEFT JOIN departments d ON d.id = m.department_id
    LEFT JOIN categories c ON c.id = m.category_id
    LEFT JOIN memo_steps s_active ON s_active.memo_id = m.id AND s_active.status = 'pending'
      AND s_active.step_order = (SELECT MIN(s2.step_order) FROM memo_steps s2 WHERE s2.memo_id = m.id AND s2.status = 'pending')
    LEFT JOIN users su ON su.id = s_active.user_id
    WHERE ${whereSql} ORDER BY m.updated_at DESC LIMIT 8
  `).all(...params);

  const awaiting = listRows(activeTodoWhere, req.org.id, req.user.id, req.user.id, now, now);
  const recent = req.user.role === 'admin'
    ? listRows('m.org_id = ?', req.org.id)
    : listRows("m.org_id = ? AND (m.status != 'draft' OR m.created_by = ?)", req.org.id, req.user.id);
  const completed = listRows("m.org_id = ? AND m.status = 'approved'", req.org.id);
  const urgent = listRows("m.org_id = ? AND m.priority = 'urgent' AND m.status IN ('draft','in_review','changes_requested')", req.org.id);

  const activity = db.prepare(`
    SELECT e.id, e.action, e.details, e.actor_name, e.created_at, e.round, m.ref_no, m.id AS memo_id
    FROM events e LEFT JOIN memos m ON m.id = e.memo_id
    WHERE e.org_id = ? ORDER BY e.id DESC LIMIT 14
  `).all(req.org.id);

  const payload = {
    counts: { todo: todoCount, mine_open: mineOpen, participating_open: participatingOpen, unread: unreadCount(req.user.id) },
    awaiting,
    recent,
    completed,
    urgent,
    activity,
  };
  if (req.user.role === 'admin') {
    payload.org_stats = {
      users: Number(db.prepare("SELECT COUNT(*) AS c FROM users WHERE org_id = ? AND status != 'invited'").get(req.org.id).c) || 0,
      active_users: Number(db.prepare("SELECT COUNT(*) AS c FROM users WHERE org_id = ? AND status = 'active'").get(req.org.id).c) || 0,
      departments: Number(db.prepare("SELECT COUNT(*) AS c FROM departments WHERE org_id = ? AND status = 'active'").get(req.org.id).c) || 0,
      memos: Number(db.prepare('SELECT COUNT(*) AS c FROM memos WHERE org_id = ?').get(req.org.id).c) || 0,
      pending_workflows: Number(db.prepare("SELECT COUNT(*) AS c FROM memos WHERE org_id = ? AND status = 'in_review'").get(req.org.id).c) || 0,
      by_status: Object.fromEntries(db.prepare('SELECT status, COUNT(*) AS c FROM memos WHERE org_id = ? GROUP BY status').all(req.org.id).map((r) => [r.status, Number(r.c)])),
    };
  }
  res.json(payload);
});
