import { Router } from './router.js';
import multer from 'multer';
import { db, transaction } from '../db.js';
import { requireAuth, orgConfig } from '../auth.js';
import { logEvent, notify } from '../log.js';
import { bad, HttpError, genToken, num, str } from '../util.js';

export const memosRouter = Router();
memosRouter.use(requireAuth);

const PRIORITIES = ['normal', 'high', 'urgent'];
const EDITABLE_STATUSES = ['draft', 'changes_requested'];

// ---- helpers ------------------------------------------------------------

async function getMemoOr404(id, user) {
  const m = (await db.prepare('SELECT * FROM memos WHERE id = ?').get(num(id)));
  if (!m || m.org_id !== user.org_id) throw new HttpError(404, 'Memo not found');
  return m;
}

async function isParticipant(memoId, userId) {
  return !!(await db.prepare('SELECT 1 FROM memo_steps WHERE memo_id = ? AND user_id = ?').get(memoId, userId));
}

async function activeDelegation(principalId, delegateId, orgId) {
  const now = new Date().toISOString();
  return (await db.prepare(`
    SELECT * FROM delegations
    WHERE org_id = ? AND principal_id = ? AND delegate_id = ? AND status = 'active'
      AND start_at <= ? AND end_at >= ?
  `).get(orgId, principalId, delegateId, now, now)) || null;
}

async function canViewMemo(m, user) {
  if (m.org_id !== user.org_id) return false;
  if (user.role === 'admin' || m.created_by === user.id || await isParticipant(m.id, user.id)) return true;
  const active = await activeStep(m.id);
  if (active && await activeDelegation(active.user_id, user.id, m.org_id)) return true;
  // once a memo has left draft it is visible org-wide (matching list visibility)
  return m.status !== 'draft';
}

async function activeStep(memoId) {
  return (await db.prepare(
    "SELECT * FROM memo_steps WHERE memo_id = ? AND status = 'pending' ORDER BY step_order LIMIT 1"
  ).get(memoId));
}

async function userName(userId) {
  return (await db.prepare('SELECT name FROM users WHERE id = ?').get(userId))?.name || 'Unknown user';
}

async function stepUsers(memoId) {
  return (await db.prepare('SELECT DISTINCT user_id FROM memo_steps WHERE memo_id = ?').all(memoId)).map((r) => r.user_id);
}

async function validateSteps(input, orgId) {
  if (!Array.isArray(input) || input.length === 0) throw bad('Add at least one workflow step');
  if (input.length > 10) throw bad('A workflow can have at most 10 steps');
  const out = [];
  for (const [i, s] of input.entries()) {
    const uid = num(s?.user_id);
    const u = uid && (await db.prepare('SELECT id, name, status, org_id FROM users WHERE id = ?').get(uid));
    if (!u || u.org_id !== orgId) throw bad(`Step ${i + 1}: that user is not in your organization`);
    if (u.status !== 'active') throw bad(`Step ${i + 1}: ${u.name} is not an active user`);
    if (!['approval', 'review'].includes(s?.action_type)) throw bad(`Step ${i + 1}: unknown action type`);
    out.push({ step_order: i + 1, user_id: uid, action_type: s.action_type });
  }
  return out;
}

async function replaceSteps(memoId, steps, round) {
  (await db.prepare('DELETE FROM memo_steps WHERE memo_id = ?').run(memoId));
  const ins = db.prepare(
    'INSERT INTO memo_steps (memo_id, step_order, user_id, action_type, status, note, round) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  for (const s of steps) await ins.run(memoId, s.step_order, s.user_id, s.action_type, 'pending', '', round);
}

async function validateCategory(orgId, categoryId) {
  const id = categoryId ? num(categoryId) : null;
  if (!id) return null;
  const c = (await db.prepare('SELECT id FROM categories WHERE id = ? AND org_id = ? AND active = 1').get(id, orgId));
  if (!c) throw bad('Unknown category');
  return id;
}

async function nextRefNo(org) {
  const cfg = orgConfig(org);
  const prefix = (cfg.ref_prefix || org.slug || 'MEMO').toUpperCase().replace(/[^A-Z0-9-]/g, '') || 'MEMO';
  const year = new Date().getFullYear();
  const n = Number((await db.prepare('SELECT COUNT(*) AS c FROM memos WHERE org_id = ?').get(org.id)).c) + 1;
  return `${prefix}-MEMO-${year}-${String(n).padStart(4, '0')}`;
}

async function snapshotVersion(m, round, userId) {
  const steps = (await db.prepare('SELECT step_order, user_id, action_type FROM memo_steps WHERE memo_id = ? ORDER BY step_order').all(m.id));
  (await db.prepare(`
    INSERT INTO memo_versions (org_id, memo_id, version, title, body, priority, category_id, department_id, steps_snapshot, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(m.org_id, m.id, round, m.title, m.body, m.priority, m.category_id, m.department_id, JSON.stringify(steps), userId, new Date().toISOString()));
}

// ---- create / list / detail ---------------------------------------------

memosRouter.post('/', async (req, res) => {
  const cfg = orgConfig(req.org);
  if (req.user.role !== 'admin' && cfg.members_can_create === false) {
    throw new HttpError(403, 'Your organization does not allow members to create memos');
  }
  const b = req.body || {};
  const title = str(b.title, 200);
  if (!title) throw bad('Memo title is required');
  const body = str(b.body, 20000);
  const priority = PRIORITIES.includes(b.priority) ? b.priority : 'normal';
  const deptId = b.department_id ? num(b.department_id) : null;
  if (deptId && !(await db.prepare('SELECT 1 FROM departments WHERE id = ? AND org_id = ?').get(deptId, req.org.id))) {
    throw bad('Unknown department');
  }
  const categoryId = await validateCategory(req.org.id, b.category_id);
  const steps = await validateSteps(b.steps, req.org.id);
  const submit = !!b.submit;
  const now = new Date().toISOString();

  let memoId; let refNo;
  await transaction(async () => {
    refNo = await nextRefNo(req.org);
    memoId = Number((await db.prepare(
      'INSERT INTO memos (org_id, ref_no, title, body, priority, status, department_id, category_id, created_by, round, submitted_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)'
    ).run(req.org.id, refNo, title, body, priority, submit ? 'in_review' : 'draft', deptId, categoryId, req.user.id, submit ? now : null, now, now)).lastInsertRowid);
    const ins = db.prepare('INSERT INTO memo_steps (memo_id, step_order, user_id, action_type, status, note, round) VALUES (?, ?, ?, ?, ?, ?, 1)');
    for (const s of steps) await ins.run(memoId, s.step_order, s.user_id, s.action_type, submit ? 'pending' : 'unstarted', '');

    await logEvent({ org_id: req.org.id, memo_id: memoId, actor_id: req.user.id, actor_name: req.user.name, action: 'memo_created', details: `Memo ${refNo} created by ${req.user.name}`, round: 1 });
    if (submit) {
      await snapshotVersion({ ...req.body, id: memoId, org_id: req.org.id, title, body, priority, category_id: categoryId, department_id: deptId }, 1, req.user.id);
      await logEvent({ org_id: req.org.id, memo_id: memoId, actor_id: req.user.id, actor_name: req.user.name, action: 'memo_submitted', details: 'Submitted for review', round: 1 });
      await logEvent({ org_id: req.org.id, memo_id: memoId, action: 'step_activated', details: `Step 1 assigned to ${await userName(steps[0].user_id)}`, round: 1 });
      await notify({ org_id: req.org.id, user_ids: [steps[0].user_id], memo_id: memoId, type: 'action_required', message: `Your review is requested on memo ${refNo}: ${title}` });
    }
  });

  res.status(201).json({ id: memoId, ref_no: refNo });
});

memosRouter.get('/', async (req, res) => {
  const scope = ['all', 'created', 'todo', 'participating', 'completed'].includes(req.query.scope) ? req.query.scope : 'all';
  const params = [req.org.id];
  let where = 'm.org_id = ?';
  if (req.user.role !== 'admin') {
    where += " AND (m.status != 'draft' OR m.created_by = ?)";
    params.push(req.user.id);
  }
  if (scope === 'created') { where += ' AND m.created_by = ?'; params.push(req.user.id); }
  if (scope === 'todo') {
    where += ` AND m.status = 'in_review' AND (
      s_active.user_id = ?
      OR EXISTS (SELECT 1 FROM delegations dg WHERE dg.principal_id = s_active.user_id AND dg.delegate_id = ?
        AND dg.status = 'active' AND dg.start_at <= ? AND dg.end_at >= ?))`;
    const now = new Date().toISOString();
    params.push(req.user.id, req.user.id, now, now);
  }  if (scope === 'participating') {
    where += ' AND EXISTS (SELECT 1 FROM memo_steps s WHERE s.memo_id = m.id AND s.user_id = ?)';
    params.push(req.user.id);
  }
  if (scope === 'completed') { where += " AND m.status = 'approved'"; }

  const STATUSES = ['draft', 'in_review', 'changes_requested', 'approved', 'rejected', 'cancelled'];
  if (STATUSES.includes(req.query.status)) { where += ' AND m.status = ?'; params.push(req.query.status); }
  if (PRIORITIES.includes(req.query.priority)) { where += ' AND m.priority = ?'; params.push(req.query.priority); }
  const deptId = num(req.query.department_id);
  if (deptId) { where += ' AND m.department_id = ?'; params.push(deptId); }
  const catId = num(req.query.category_id);
  if (catId) { where += ' AND m.category_id = ?'; params.push(catId); }

  const q = str(req.query.q, 100);
  if (q) {
    where += ' AND (m.title ILIKE ? OR m.ref_no ILIKE ? OR m.body ILIKE ? OR EXISTS (SELECT 1 FROM users au WHERE au.id = m.created_by AND au.name ILIKE ?))';
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  const from = str(req.query.from, 40);
  if (from) { where += ' AND m.created_at >= ?'; params.push(from); }
  const to = str(req.query.to, 40);
  if (to) { where += ' AND m.created_at <= ?'; params.push(`${to.slice(0, 10)}T23:59:59.999Z`); }

  const sort = ['activity', 'priority', 'oldest', 'submitted'].includes(req.query.sort) ? req.query.sort : 'activity';
  const orderBy = {
    activity: 'm.updated_at DESC',
    oldest: 'm.updated_at ASC',
    priority: "CASE m.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 ELSE 2 END, m.updated_at DESC",
    submitted: 'COALESCE(m.submitted_at, m.created_at) DESC',
  }[sort];

  const now = new Date().toISOString();
  const rows = (await db.prepare(`
    SELECT m.id, m.ref_no, m.title, m.priority, m.status, m.round, m.created_by, m.created_at, m.updated_at, m.submitted_at,
      u.name AS creator_name,
      d.name AS department_name,
      c.name AS category_name,
      (SELECT COUNT(*) FROM memo_steps s WHERE s.memo_id = m.id) AS steps_total,
      (SELECT COUNT(*) FROM memo_steps s WHERE s.memo_id = m.id AND s.status NOT IN ('pending', 'unstarted', 'cancelled')) AS steps_done,
      s_active.step_order AS active_step_order,
      s_active.user_id AS active_step_user_id,
      s_active.action_type AS active_action_type,
      su.name AS active_step_name
    FROM memos m
    JOIN users u ON u.id = m.created_by
    LEFT JOIN departments d ON d.id = m.department_id
    LEFT JOIN categories c ON c.id = m.category_id
    LEFT JOIN memo_steps s_active ON s_active.memo_id = m.id AND s_active.status = 'pending'
      AND s_active.step_order = (SELECT MIN(s2.step_order) FROM memo_steps s2 WHERE s2.memo_id = m.id AND s2.status = 'pending')
    LEFT JOIN users su ON su.id = s_active.user_id
    WHERE ${where}
    ORDER BY ${orderBy}
    LIMIT 200
  `).all(...params));

  res.json(await Promise.all(rows.map(async (r) => {
    const isMyTurn = r.status === 'in_review' && r.active_step_user_id === req.user.id;
    const delegatedToMe = r.status === 'in_review' && !!r.active_step_user_id
      && !!await activeDelegation(r.active_step_user_id, req.user.id, req.org.id);
    return {
      ...r,
      active_step_user_id: r.active_step_user_id || null,
      awaiting_me: isMyTurn || delegatedToMe,
      delegated_to_me: delegatedToMe,
      age_pending: r.status === 'in_review' && r.submitted_at
        ? Math.max(0, Date.now() - new Date(r.submitted_at).getTime()) : null,
    };
  })));
});

memosRouter.get('/:id', async (req, res) => {
  const m = await getMemoOr404(req.params.id, req.user);
  if (!await canViewMemo(m, req.user)) throw new HttpError(404, 'Memo not found');

  const steps = (await db.prepare(`
    SELECT s.*, u.name AS user_name, u.email AS user_email, u.job_title,
      d.name AS department_name, au.name AS actor_name
    FROM memo_steps s
    JOIN users u ON u.id = s.user_id
    LEFT JOIN departments d ON d.id = u.department_id
    LEFT JOIN users au ON au.id = s.acted_by
    WHERE s.memo_id = ? ORDER BY s.step_order
  `).all(m.id));
  const comments = (await db.prepare(`
    SELECT c.*, u.name AS user_name, u.role AS user_role, u.job_title
    FROM comments c JOIN users u ON u.id = c.user_id
    WHERE c.memo_id = ? ORDER BY c.created_at, c.id
  `).all(m.id));
  const attachments = (await db.prepare(`
    SELECT a.id, a.original_name, a.mime_type, a.size, a.created_at, u.name AS uploaded_by_name
    FROM attachments a LEFT JOIN users u ON u.id = a.uploaded_by
    WHERE a.memo_id = ? ORDER BY a.id
  `).all(m.id));
  const events = (await db.prepare('SELECT id, actor_name, action, details, round, created_at FROM events WHERE memo_id = ? ORDER BY created_at DESC, id DESC').all(m.id));
  const versions = (await db.prepare(`
    SELECT v.*, u.name AS created_by_name FROM memo_versions v
    LEFT JOIN users u ON u.id = v.created_by
    WHERE v.memo_id = ? ORDER BY v.version DESC
  `).all(m.id));
  const creator = (await db.prepare('SELECT id, name, email, job_title, department_id FROM users WHERE id = ?').get(m.created_by));
  const dept = m.department_id ? (await db.prepare('SELECT name FROM departments WHERE id = ?').get(m.department_id)) : null;
  const category = m.category_id ? (await db.prepare('SELECT name FROM categories WHERE id = ?').get(m.category_id)) : null;
  const active = m.status === 'in_review' ? await activeStep(m.id) : null;

  const isCreator = m.created_by === req.user.id;
  const isAdmin = req.user.role === 'admin';
  const participant = await isParticipant(m.id, req.user.id);
  const myDelegation = active ? await activeDelegation(active.user_id, req.user.id, m.org_id) : null;
  const isMyTurn = !!active && (active.user_id === req.user.id || !!myDelegation);

  const activeDelegationInfo = active
    ? (await db.prepare(`
        SELECT dg.*, u.name AS delegate_name FROM delegations dg JOIN users u ON u.id = dg.delegate_id
        WHERE dg.org_id = ? AND dg.principal_id = ? AND dg.status = 'active' AND dg.start_at <= ? AND dg.end_at >= ?
      `).get(m.org_id, active.user_id, new Date().toISOString(), new Date().toISOString())) || null
    : null;

  res.json({
    memo: { ...m, department_name: dept ? dept.name : null, category_name: category ? category.name : null },
    creator,
    steps,
    comments,
    attachments,
    events,
    versions,
    active_step: active ? { id: active.id, step_order: active.step_order, user_id: active.user_id, action_type: active.action_type } : null,
    active_step_delegation: activeDelegationInfo
      ? { delegate_name: activeDelegationInfo.delegate_name, delegate_id: activeDelegationInfo.delegate_id, reason: activeDelegationInfo.reason } : null,
    viewer: {
      is_creator: isCreator,
      is_admin: isAdmin,
      is_participant: participant,
      can_edit: (isCreator || isAdmin) && EDITABLE_STATUSES.includes(m.status),
      can_submit: (isCreator || isAdmin) && EDITABLE_STATUSES.includes(m.status),
      can_delete: (isCreator || isAdmin) && m.status === 'draft',
      can_cancel: (isCreator || isAdmin) && ['draft', 'in_review', 'changes_requested'].includes(m.status),
      can_decide: isMyTurn,
      acting_for: isMyTurn && active && active.user_id !== req.user.id ? await userName(active.user_id) : null,
      can_comment: (isCreator || isAdmin || participant) && m.status !== 'draft',
      can_attach: (isCreator || isAdmin) && EDITABLE_STATUSES.includes(m.status),
    },
  });
});

// ---- edit / delete / submit / decide / cancel ------------------------------

memosRouter.put('/:id', async (req, res) => {
  const m = await getMemoOr404(req.params.id, req.user);
  if (!(m.created_by === req.user.id || req.user.role === 'admin')) throw new HttpError(403, 'Only the memo owner can edit it');
  if (!EDITABLE_STATUSES.includes(m.status)) throw bad('Only drafts or memos with requested changes can be edited');

  const b = req.body || {};
  const title = str(b.title, 200);
  if (!title) throw bad('Memo title is required');
  const body = str(b.body, 20000);
  const priority = PRIORITIES.includes(b.priority) ? b.priority : m.priority;
  const deptId = b.department_id !== undefined ? (b.department_id ? num(b.department_id) : m.department_id) : m.department_id;
  if (deptId && !(await db.prepare('SELECT 1 FROM departments WHERE id = ? AND org_id = ?').get(deptId, req.org.id))) {
    throw bad('Unknown department');
  }
  const categoryId = b.category_id !== undefined ? await validateCategory(req.org.id, b.category_id) : m.category_id;
  let steps = null;
  if (b.steps !== undefined) steps = await validateSteps(b.steps, req.org.id);

  await transaction(async () => {
    (await db.prepare('UPDATE memos SET title = ?, body = ?, priority = ?, department_id = ?, category_id = ?, updated_at = ? WHERE id = ?')
      .run(title, body, priority, deptId, categoryId, new Date().toISOString(), m.id));
    if (steps) {
      await replaceSteps(m.id, steps, m.round);
      await logEvent({ org_id: m.org_id, memo_id: m.id, actor_id: req.user.id, actor_name: req.user.name, action: 'workflow_updated', details: `Workflow updated (${steps.length} step${steps.length === 1 ? '' : 's'})`, round: m.round });
    }
    await logEvent({ org_id: m.org_id, memo_id: m.id, actor_id: req.user.id, actor_name: req.user.name, action: 'memo_updated', details: 'Memo content was updated', round: m.round });
  });
  res.json({ ok: true });
});

memosRouter.delete('/:id', async (req, res) => {
  const m = await getMemoOr404(req.params.id, req.user);
  if (!(m.created_by === req.user.id || req.user.role === 'admin')) throw new HttpError(403, 'Only the memo owner can delete it');
  if (m.status !== 'draft') throw bad('Only drafts can be deleted. Submitted memos keep their history.');
  await transaction(async () => {
    (await db.prepare('DELETE FROM memos WHERE id = ?').run(m.id));
    await logEvent({ org_id: m.org_id, actor_id: req.user.id, actor_name: req.user.name, action: 'memo_deleted', details: `Draft memo ${m.ref_no} ("${m.title}") was deleted by ${req.user.name}` });
  });
  res.json({ ok: true });
});

memosRouter.post('/:id/submit', async (req, res) => {
  const m = await getMemoOr404(req.params.id, req.user);
  if (!(m.created_by === req.user.id || req.user.role === 'admin')) throw new HttpError(403, 'Only the memo owner can submit it');
  if (!EDITABLE_STATUSES.includes(m.status)) throw bad('This memo is not editable or already in review');

  const steps = (await db.prepare('SELECT * FROM memo_steps WHERE memo_id = ? ORDER BY step_order').all(m.id));
  if (!steps.length) throw bad('Add at least one workflow step before submitting');
  for (const s of steps) {
    const u = (await db.prepare('SELECT org_id, status, name FROM users WHERE id = ?').get(s.user_id));
    if (!u || u.org_id !== m.org_id || u.status !== 'active') {
      throw bad(`Workflow step ${s.step_order} refers to a user who is no longer available. Edit the workflow first.`);
    }
  }
  const round = m.status === 'changes_requested' ? (m.round || 1) + 1 : (m.round || 1);
  const resubmit = m.status === 'changes_requested';
  const now = new Date().toISOString();

  await transaction(async () => {
    (await db.prepare("UPDATE memo_steps SET status = 'pending', note = '', acted_by = NULL, acted_at = NULL, round = ? WHERE memo_id = ?")
      .run(round, m.id));
    (await db.prepare("UPDATE memos SET status = 'in_review', round = ?, submitted_at = COALESCE(submitted_at, ?), updated_at = ? WHERE id = ?")
      .run(round, now, now, m.id));
    await snapshotVersion(m, round, req.user.id);
    await logEvent({ org_id: m.org_id, memo_id: m.id, actor_id: req.user.id, actor_name: req.user.name, action: resubmit ? 'memo_resubmitted' : 'memo_submitted', details: resubmit ? `Resubmitted for review (round ${round})` : 'Submitted for review', round });
    await logEvent({ org_id: m.org_id, memo_id: m.id, action: 'step_activated', details: `Step 1 assigned to ${await userName(steps[0].user_id)}`, round });
  });

  await notify({
    org_id: m.org_id, user_ids: [steps[0].user_id], memo_id: m.id, type: 'action_required',
    message: `Your review is requested on memo ${m.ref_no}: ${m.title}`,
  });
  if (resubmit) {
    await notify({
      org_id: m.org_id, user_ids: (await stepUsers(m.id)).filter((id) => id !== steps[0].user_id), memo_id: m.id, type: 'info',
      message: `Memo ${m.ref_no} was resubmitted and is back in review (round ${round})`,
    });
  }
  res.json({ ok: true, round });
});

memosRouter.post('/:id/decide', async (req, res) => {
  const m = await getMemoOr404(req.params.id, req.user);
  if (m.status !== 'in_review') throw bad('This memo is not awaiting review');
  const step = await activeStep(m.id);
  if (!step) throw bad('No pending workflow step');

  const delegation = await activeDelegation(step.user_id, req.user.id, m.org_id);
  const actingFor = step.user_id !== req.user.id
    ? (delegation ? await userName(step.user_id) : null)
    : null;
  if (step.user_id !== req.user.id && !actingFor) {
    throw new HttpError(403, 'Only the assigned participant (or their active delegate) can act on the current step');
  }

  const action = String(req.body?.action || '');
  const note = str(req.body?.note, 2000);
  if (!['approve', 'acknowledge', 'reject', 'request_changes'].includes(action)) throw bad('Unknown action');
  if ((action === 'reject' || action === 'request_changes') && !note) {
    throw bad('Please add a note explaining your decision');
  }
  const cfg = orgConfig(req.org);
  if (cfg.require_note && !note) throw bad('Your organization requires a note with every decision');

  const round = m.round || 1;
  const stepStatus = action === 'approve' ? 'approved' : action === 'acknowledge' ? 'acknowledged' : action === 'reject' ? 'rejected' : 'changes_requested';
  const now = new Date().toISOString();
  const actorLabel = actingFor ? `${req.user.name} (acting for ${actingFor})` : req.user.name;

  let newStatus = null;
  await transaction(async () => {
    (await db.prepare('UPDATE memo_steps SET status = ?, note = ?, acted_by = ?, acted_at = ?, round = ? WHERE id = ?')
      .run(stepStatus, note, req.user.id, now, round, step.id));
    await logEvent({ org_id: m.org_id, memo_id: m.id, actor_id: req.user.id, actor_name: actorLabel, action: stepStatus, details: note, round });

    if (action === 'approve' || action === 'acknowledge') {
      const next = await activeStep(m.id);
      if (next) {
        await logEvent({ org_id: m.org_id, memo_id: m.id, action: 'step_activated', details: `Step ${next.step_order} assigned to ${await userName(next.user_id)}`, round });
      } else {
        newStatus = 'approved';
      }
    } else {
      newStatus = action === 'reject' ? 'rejected' : 'changes_requested';
    }
    if (newStatus) {
      (await db.prepare('UPDATE memos SET status = ?, updated_at = ? WHERE id = ?').run(newStatus, now, m.id));
    } else {
      (await db.prepare('UPDATE memos SET updated_at = ? WHERE id = ?').run(now, m.id));
    }
  });

  if (newStatus) {
    const msg = newStatus === 'approved' ? 'was fully approved'
      : newStatus === 'rejected' ? `was rejected by ${actorLabel}`
      : `changes were requested by ${actorLabel}`;
    await notify({ org_id: m.org_id, user_ids: [m.created_by], memo_id: m.id, type: newStatus, message: `Memo ${m.ref_no} ${msg}` });
  } else {
    const next = await activeStep(m.id);
    await notify({ org_id: m.org_id, user_ids: [next.user_id], memo_id: m.id, type: 'action_required', message: `Your review is requested on memo ${m.ref_no}: ${m.title}` });
    await notify({ org_id: m.org_id, user_ids: [m.created_by], memo_id: m.id, type: 'info', message: `${actorLabel} completed step ${step.step_order} of memo ${m.ref_no}` });
  }
  if (actingFor) {
    await notify({ org_id: m.org_id, user_ids: [step.user_id], memo_id: m.id, type: 'info', message: `${req.user.name} acted on your behalf for memo ${m.ref_no}` });
  }
  res.json({ ok: true, status: newStatus || 'in_review' });
});

memosRouter.post('/:id/cancel', async (req, res) => {
  const m = await getMemoOr404(req.params.id, req.user);
  if (!(m.created_by === req.user.id || req.user.role === 'admin')) throw new HttpError(403, 'Only the memo owner or an administrator can cancel it');
  if (!['draft', 'in_review', 'changes_requested'].includes(m.status)) throw bad('This memo can no longer be cancelled');
  await transaction(async () => {
    (await db.prepare("UPDATE memo_steps SET status = 'cancelled' WHERE memo_id = ? AND status IN ('pending', 'unstarted')").run(m.id));
    (await db.prepare("UPDATE memos SET status = 'cancelled', updated_at = ? WHERE id = ?").run(new Date().toISOString(), m.id));
    await logEvent({ org_id: m.org_id, memo_id: m.id, actor_id: req.user.id, actor_name: req.user.name, action: 'memo_cancelled', details: 'Memo was cancelled', round: m.round });
  });
  await notify({ org_id: m.org_id, user_ids: await stepUsers(m.id), memo_id: m.id, type: 'info', message: `Memo ${m.ref_no} (${m.title}) was cancelled by ${req.user.name}` });
  res.json({ ok: true });
});

// ---- comments ------------------------------------------------------------

memosRouter.post('/:id/comments', async (req, res) => {
  const m = await getMemoOr404(req.params.id, req.user);
  if (!await canViewMemo(m, req.user)) throw new HttpError(404, 'Memo not found');
  if (m.status === 'draft') throw bad('Comments open once the memo is submitted for review');
  const body = str(req.body?.body, 4000);
  if (!body) throw bad('Comment cannot be empty');
  const id = Number((await db.prepare('INSERT INTO comments (org_id, memo_id, user_id, body, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(m.org_id, m.id, req.user.id, body, new Date().toISOString())).lastInsertRowid);
  await logEvent({ org_id: m.org_id, memo_id: m.id, actor_id: req.user.id, actor_name: req.user.name, action: 'comment_added', details: body.length > 140 ? `${body.slice(0, 137)}...` : body, round: m.round });
  await notify({
    org_id: m.org_id,
    user_ids: [m.created_by, ...(await stepUsers(m.id))].filter((uid) => uid !== req.user.id),
    memo_id: m.id, type: 'comment',
    message: `${req.user.name} commented on memo ${m.ref_no}`,
  });
  res.status(201).json((await db.prepare('SELECT c.*, u.name AS user_name, u.role AS user_role, u.job_title FROM comments c JOIN users u ON u.id = c.user_id WHERE c.id = ?').get(id)));
});

// ---- attachments ---------------------------------------------------------

const fileUpload = multer({
  // Kept in memory, then stored in the database (the server's disk is wiped on redeploys).
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 10 },
});

memosRouter.post('/:id/attachments', fileUpload.array('files', 10), async (req, res) => {
  const m = await getMemoOr404(req.params.id, req.user);
  if (!(m.created_by === req.user.id || req.user.role === 'admin')) throw new HttpError(403, 'Only the memo owner can attach files');
  if (!EDITABLE_STATUSES.includes(m.status)) throw bad('Files can be attached while the memo is a draft or has requested changes');
  if (!req.files?.length) throw bad('No files received');
  const ins = db.prepare('INSERT INTO attachments (org_id, memo_id, original_name, stored_name, mime_type, size, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  const insFile = db.prepare('INSERT INTO attachment_files (attachment_id, data) VALUES (?, ?)');
  await transaction(async () => {
    for (const f of req.files) {
      const { lastInsertRowid } = await ins.run(m.org_id, m.id, str(f.originalname, 200) || 'file', genToken(20), f.mimetype || 'application/octet-stream', f.size, req.user.id, new Date().toISOString());
      await insFile.run(lastInsertRowid, f.buffer);
    }
  });
  await logEvent({ org_id: m.org_id, memo_id: m.id, actor_id: req.user.id, actor_name: req.user.name, action: 'attachment_added', details: req.files.map((f) => f.originalname).join(', '), round: m.round });
  res.status(201).json({ ok: true });
});

memosRouter.delete('/:id/attachments/:attachmentId', async (req, res) => {
  const m = await getMemoOr404(req.params.id, req.user);
  if (!(m.created_by === req.user.id || req.user.role === 'admin')) throw new HttpError(403, 'Only the memo owner can remove files');
  if (!EDITABLE_STATUSES.includes(m.status)) throw bad('Files can only be removed before the memo is in review');
  const a = (await db.prepare('SELECT * FROM attachments WHERE id = ? AND memo_id = ?').get(num(req.params.attachmentId), m.id));
  if (!a) throw new HttpError(404, 'Attachment not found');
  (await db.prepare('DELETE FROM attachments WHERE id = ?').run(a.id));
  await logEvent({ org_id: m.org_id, memo_id: m.id, actor_id: req.user.id, actor_name: req.user.name, action: 'attachment_deleted', details: a.original_name, round: m.round });
  res.json({ ok: true });
});
