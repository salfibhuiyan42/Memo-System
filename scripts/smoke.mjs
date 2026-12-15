// End-to-end API smoke test. Spawns the server on a scratch data dir,
// exercises auth, multi-tenancy isolation, the full approval workflow,
// changes-requested round-trip, admin functions and notifications.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const DATA = path.join(ROOT, 'data-smoke');
fs.rmSync(DATA, { recursive: true, force: true });

const PORT = 3777;
const BASE = `http://127.0.0.1:${PORT}`;

const server = spawn(process.execPath, ['server.js'], {
  cwd: ROOT,
  // Never the live database: the embedded one unless SMOKE_DATABASE_URL names a test database.
  env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA, DATABASE_URL: process.env.SMOKE_DATABASE_URL || '', TURNSTILE_SITE_KEY: '', TURNSTILE_SECRET_KEY: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.stdout.on('data', (d) => { serverLog += d; });
server.stderr.on('data', (d) => { serverLog += d; });

let passed = 0; let failed = 0;
function check(name, cond, extra = '') {
  if (cond) { passed++; console.log(`  ok  ${name}`); }
  else { failed++; console.log(`FAIL  ${name} ${extra}`); }
}

async function call(pathname, { method = 'GET', body, jar } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (jar?.token) headers.Cookie = `memo_session=${jar.token}`;
  const res = await fetch(BASE + '/api' + pathname, {
    method, headers, body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch { /* empty */ }
  if (res.headers.get('set-cookie') && jar) {
    jar.token = /memo_session=([^;]+)/.exec(res.headers.get('set-cookie'))?.[1] || jar.token;
  }
  return { status: res.status, data };
}

async function waitForServer() {
  for (let i = 0; i < 240; i++) {
    try {
      const r = await fetch(BASE + '/api/auth/me');
      if (r.status === 401) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('server did not start:\n' + serverLog);
}

try {
  await waitForServer();
  console.log('Server is up on', BASE);

  const alice = {}, bob = {}, carol = {}, dave = {}, frank = {}, grace = {};

  // ---- seed data present ----
  let r = await call('/auth/login', { method: 'POST', body: { email: 'alice@acme.test', password: 'Password123!' }, jar: alice });
  check('seeded org admin can log in', r.status === 200 && r.data.user.role === 'admin', JSON.stringify(r.data));
  check('me payload includes org + unread', !!r.data.org?.slug && typeof r.data.unread === 'number');
  const aliceId = r.data.user.id;

  // ---- auth guard ----
  r = await call('/memos');
  check('unauthenticated API is rejected', r.status === 401);

  // ---- register new org (multi-tenant creation) ----
  const newOrg = {};
  r = await call('/auth/register-org', {
    method: 'POST',
    body: {
      org: { name: 'Initech LLC', slug: 'initech', contact_email: 'ops@initech.test' },
      admin: { name: 'Peter Gibbons', email: 'peter@initech.test', password: 'Password123!' },
    },
    jar: newOrg,
  });
  check('register-org creates tenant + admin + session', r.status === 200 && r.data.org.slug === 'initech' && r.data.user.role === 'admin');

  // duplicate slug rejected
  r = await call('/auth/register-org', {
    method: 'POST',
    body: { org: { name: 'Initech Two', slug: 'initech' }, admin: { name: 'X', email: 'x@x.test', password: 'Password123!' } },
  });
  check('duplicate org identifier rejected', r.status === 409);

  // ---- admin: departments & users ----
  r = await call('/departments', { method: 'POST', body: { name: 'Smoke Engineering' }, jar: alice });
  check('admin creates department', r.status === 200 && r.data.id > 0, JSON.stringify(r.data));
  const engId = r.data?.id;
  await call('/departments', { method: 'POST', body: { name: 'Smoke Finance' }, jar: alice });

  r = await call('/users', { method: 'POST', body: { name: 'Bob Martinez', email: 'bob2@acme.test', role: 'member', password: 'Password123!', department_id: engId }, jar: alice });
  check('admin creates user with password', r.status === 200 && r.data.status === 'active');
  const bobId = r.data?.id;

  r = await call('/users', { method: 'POST', body: { mode: 'invite', name: 'Carol Osei', email: 'carol2@acme.test', role: 'member' }, jar: alice });
  check('admin can create invite', r.status === 200 && !!r.data.invite_link);
  const inviteLink = r.data?.invite_link || '';
  // token sits in the hash fragment: /#/accept-invite?token=...
  const carolToken = (inviteLink.split('token=')[1] || '').split('&')[0];

  r = await call('/users', { method: 'POST', body: { name: 'Eve', email: 'eve2@acme.test', role: 'member', password: 'short' }, jar: alice });
  check('weak password rejected', r.status === 400);

  // invite acceptance
  r = await call('/auth/accept-invite', { method: 'POST', body: { token: carolToken, name: 'Carol Osei', password: 'Password123!' }, jar: carol });
  check('invite can be accepted and signs user in', r.status === 200 && r.data.user.status === 'active');

  r = await call('/auth/accept-invite', { method: 'POST', body: { token: carolToken, name: 'Again', password: 'Password123!' } });
  check('invite token is single-use', r.status === 404);

  // log bob in (before permission checks)
  r = await call('/auth/login', { method: 'POST', body: { email: 'bob2@acme.test', password: 'Password123!' }, jar: bob });
  check('created member can log in', r.status === 200);

  // member cannot create users / departments
  r = await call('/users', { method: 'POST', body: { name: 'Sneaky', email: 'sneak@acme.test', role: 'admin', password: 'Password123!' }, jar: bob });
  check('member cannot create users', r.status === 403);
  r = await call('/departments', { method: 'POST', body: { name: 'Sneaky' }, jar: bob });
  check('member cannot create departments', r.status === 403);

  // ---- workflow: create -> submit -> approve chain ----
  const daveSeed = {};
  await call('/auth/login', { method: 'POST', body: { email: 'dave@acme.test', password: 'Password123!' }, jar: daveSeed });
  const daveListId = (await call('/users', { jar: alice })).data.find((u) => u.email === 'dave@acme.test')?.id;
  const carol2Id = (await call('/users', { jar: alice })).data.find((u) => u.email === 'carol2@acme.test')?.id;

  r = await call('/memos', {
    method: 'POST',
    body: {
      title: 'Travel policy exception', body: 'Requesting exception for client visit.', priority: 'normal',
      steps: [{ user_id: daveListId, action_type: 'approval' }, { user_id: carol2Id, action_type: 'review' }],
      submit: true,
    },
    jar: alice,
  });
  check('memo created + submitted', r.status === 201 && /^ACME-MEMO-\d{4}-\d{4}$/.test(r.data.ref_no || ''), JSON.stringify(r.data));
  const memoId = r.data.id;

  r = await call(`/memos/${memoId}`, { jar: bob });
  check('participant and admin can view, non-participant member sees it too (org-wide)', r.status === 200);
  r = await call(`/memos/${memoId}`, { jar: daveSeed });
  check('active step user sees memo', r.status === 200 && r.data.active_step?.user_id === daveListId);

  // only active participant can decide
  r = await call(`/memos/${memoId}/decide`, { method: 'POST', body: { action: 'approve' }, jar: alice });
  check('non-assignee cannot decide', r.status === 403);
  r = await call(`/memos/${memoId}/decide`, { method: 'POST', body: { action: 'reject' }, jar: daveSeed });
  check('reject without note is rejected', r.status === 400);
  r = await call(`/memos/${memoId}/decide`, { method: 'POST', body: { action: 'approve', note: 'ok' }, jar: daveSeed });
  check('assignee approves step 1', r.status === 200);
  r = await call(`/memos/${memoId}`, { jar: alice });
  check('workflow advanced to step 2', r.data.active_step?.user_id === carol2Id && r.data.memo.status === 'in_review');

  r = await call(`/memos/${memoId}/decide`, { method: 'POST', body: { action: 'acknowledge', note: 'Seen' }, jar: carol });
  check('review step completes -> memo approved', r.status === 200 && r.data.status === 'approved');
  r = await call(`/memos/${memoId}`, { jar: alice });
  check('final status approved with full event history',
    r.data.memo.status === 'approved' && r.data.events.length >= 6,
    `events=${r.data.events?.length}`);

  // ---- changes requested round-trip ----
  r = await call('/memos', {
    method: 'POST',
    body: {
      title: 'Conference sponsorship', body: 'Sponsor DevDays 2026.',
      steps: [{ user_id: daveListId, action_type: 'approval' }], submit: true,
    },
    jar: bob,
  });
  const memo2 = r.data.id;
  r = await call(`/memos/${memo2}/decide`, { method: 'POST', body: { action: 'request_changes', note: 'Add the budget breakdown.' }, jar: daveSeed });
  check('changes requested returns memo to owner', r.status === 200 && r.data.status === 'changes_requested');

  r = await call(`/memos/${memo2}`, { method: 'PUT', body: { title: 'Conference sponsorship (rev 2)', body: 'Sponsor DevDays 2026. Budget: $4,000.' }, jar: bob });
  check('owner can edit after changes requested', r.status === 200);
  r = await call(`/memos/${memo2}/submit`, { method: 'POST', jar: bob });
  check('owner can resubmit (round 2)', r.status === 200 && r.data.round === 2);
  r = await call(`/memos/${memo2}/decide`, { method: 'POST', body: { action: 'approve', note: 'Thanks.' }, jar: daveSeed });
  check('round 2 approval completes', r.status === 200 && r.data.status === 'approved');
  r = await call(`/memos/${memo2}`, { jar: bob });
  check('history preserves round 1 + round 2 events', r.data.events.filter((e) => e.round === 1).length >= 2 && r.data.events.some((e) => e.round === 2));

  // ---- comments & notifications ----
  r = await call(`/memos/${memoId}/comments`, { method: 'POST', body: { body: 'Great, thanks everyone.' }, jar: alice });
  check('participants can comment', r.status === 201);
  r = await call('/notifications', { jar: carol });
  check('comment generated a notification', r.status === 200 && r.data.items.some((n) => n.message.includes('commented on memo')));

  // ---- attachments ----
  const draft = {};
  r = await call('/memos', {
    method: 'POST',
    body: { title: 'Draft with attachment', body: 'See attached.', steps: [{ user_id: bobId, action_type: 'approval' }] },
    jar: alice,
  });
  draft.id = r.data.id;
  const fd = new FormData();
  fd.append('files', new Blob(['attachment-bytes-123'], { type: 'text/plain' }), 'notes.txt');
  const up = await fetch(BASE + `/api/memos/${draft.id}/attachments`, {
    method: 'POST', headers: { Cookie: `memo_session=${alice.token}` }, body: fd,
  });
  check('multipart upload works', up.status === 201, String(up.status));
  r = await call(`/memos/${draft.id}`, { jar: alice });
  check('attachment listed with size', r.data.attachments.length === 1 && r.data.attachments[0].size === 20, JSON.stringify(r.data.attachments));
  const attId = r.data.attachments[0].id;
  const dl = await fetch(BASE + `/api/attachments/${attId}/download`, { headers: { Cookie: `memo_session=${alice.token}` } });
  check('attachment downloads with original filename', dl.status === 200 && (dl.headers.get('content-disposition') || '').includes('notes.txt'));
  const dlBody = await dl.text();
  check('attachment content intact', dlBody === 'attachment-bytes-123');
  const dlBob = await fetch(BASE + `/api/attachments/${attId}/download`, { headers: { Cookie: `memo_session=${bob.token}` } });
  check('ISOLATION: draft attachment blocked for non-owner member', dlBob.status === 404, String(dlBob.status));
  r = await call(`/memos/${draft.id}/attachments/${attId}`, { method: 'DELETE', jar: alice });
  check('attachment can be deleted while draft', r.status === 200);

  // ---- list scopes, search, filters ----
  r = await call('/memos?scope=todo', { jar: alice });
  check('scope=todo only returns memos awaiting alice', r.status === 200 && r.data.length >= 1 && r.data.every((m) => m.awaiting_me));
  r = await call('/memos?scope=created', { jar: bob });
  check('scope=created only returns own memos', r.status === 200 && r.data.every((m) => m.creator_name === 'Bob Martinez'));
  r = await call('/memos?scope=participating', { jar: daveSeed });
  check('scope=participating returns memos dave steps in', r.status === 200 && r.data.length >= 1);
  r = await call('/memos?q=Budget', { jar: alice });
  check('search by title works', r.status === 200 && r.data.length >= 1);
  r = await call('/memos?status=approved', { jar: alice });
  check('status filter works', r.status === 200 && r.data.length >= 1 && r.data.every((m) => m.status === 'approved'));

  // ---- profile, password change, forgot/reset (spec §2.2) ----
  r = await call('/users', { method: 'POST', body: { name: 'Pat Test', email: 'pat@acme.test', role: 'member', password: 'Password123!' }, jar: alice });
  const pat = {};
  await call('/auth/login', { method: 'POST', body: { email: 'pat@acme.test', password: 'Password123!' }, jar: pat });
  r = await call('/auth/profile', { method: 'PUT', body: { name: 'Pat Tester', job_title: 'Ops Analyst' }, jar: pat });
  check('profile update works', r.status === 200 && r.data.user.name === 'Pat Tester');
  r = await call('/auth/change-password', { method: 'POST', body: { current_password: 'wrong', new_password: 'NewPass1234' }, jar: pat });
  check('change password verifies current password', r.status === 400);
  r = await call('/auth/change-password', { method: 'POST', body: { current_password: 'Password123!', new_password: 'NewPass1234' }, jar: pat });
  check('password change works', r.status === 200);
  r = await call('/auth/login', { method: 'POST', body: { email: 'pat@acme.test', password: 'NewPass1234' } });
  check('login with new password', r.status === 200);

  r = await call('/auth/forgot-password', { method: 'POST', body: { email: 'pat@acme.test' } });
  check('forgot password never returns a reset link', r.status === 200 && !JSON.stringify(r.data).includes('token='), JSON.stringify(r.data));
  const unknown = await call('/auth/forgot-password', { method: 'POST', body: { email: 'nobody@acme.test' } });
  check('forgot password answers the same for unknown emails', unknown.status === 200 && JSON.stringify(unknown.data) === JSON.stringify(r.data));
  await call('/auth/forgot-password', { method: 'POST', body: { email: 'pat@acme.test' } });
  r = await call('/notifications', { jar: alice });
  check('admin is notified once of a reset request', r.data.items.filter((n) => n.message.includes('pat@acme.test')).length === 1);
  const patId = (await call('/users', { jar: alice })).data.find((u) => u.email === 'pat@acme.test')?.id;
  r = await call(`/users/${patId}/reset-link`, { method: 'POST', jar: bob });
  check('member cannot create a reset link', r.status === 403);
  r = await call(`/users/${patId}/reset-link`, { method: 'POST', jar: newOrg });
  check('ISOLATION: other org admin cannot create a reset link', r.status === 404);
  r = await call(`/users/${patId}/reset-link`, { method: 'POST' });
  check('signed-out visitor cannot create a reset link', r.status === 401);
  r = await call(`/users/${patId}/reset-link`, { method: 'POST', jar: alice });
  check('admin creates a reset link', r.status === 200 && !!r.data.reset_link, JSON.stringify(r.data));
  const resetToken = (r.data.reset_link || '').split('token=')[1] || '';
  r = await call('/auth/reset-password', { method: 'POST', body: { token: resetToken, password: 'ResetPass99' } });
  check('reset password with token works', r.status === 200, JSON.stringify(r.data));
  r = await call('/auth/reset-password', { method: 'POST', body: { token: resetToken, password: 'ResetPass00' } });
  check('reset link is single-use', r.status === 404);
  r = await call('/auth/login', { method: 'POST', body: { email: 'pat@acme.test', password: 'ResetPass99' } });
  check('login after reset works', r.status === 200);

  // ---- categories & workflow templates (spec §14, §15) ----
  r = await call('/categories', { method: 'POST', body: { name: 'Legal', description: 'Contracts' }, jar: alice });
  check('admin creates category', r.status === 200, JSON.stringify(r.data));
  const catId = r.data.id;
  r = await call('/categories', { method: 'POST', body: { name: 'Legal2' }, jar: bob });
  check('member cannot create category', r.status === 403);
  r = await call('/memos', { method: 'POST', body: { title: 'Categorized memo', steps: [{ user_id: bobId, action_type: 'approval' }], category_id: catId }, jar: alice });
  const catMemo = r.data.id;
  r = await call(`/memos/${catMemo}`, { jar: alice });
  check('memo carries its category', r.data.memo.category_name === 'Legal', JSON.stringify(r.data.memo));
  r = await call(`/memos?category_id=${catId}`, { jar: alice });
  check('filter by category works', r.data.length === 1);
  r = await call(`/categories/${catId}`, { method: 'PUT', body: { name: 'Legal', active: false }, jar: alice });
  check('category can be deactivated', r.status === 200 && !r.data.active);

  r = await call('/templates', { method: 'POST', body: { name: 'Smoke Template', steps: [{ label: 'Reviewer', action_type: 'review' }, { label: 'Approver', action_type: 'approval' }] }, jar: alice });
  check('admin creates workflow template', r.status === 200 && r.data.steps.length === 2, JSON.stringify(r.data));
  r = await call('/templates', { jar: alice });
  check('templates listed for authors', r.status === 200 && r.data.some((t) => t.name === 'Smoke Template'));

  // ---- draft deletion (spec §3.2) ----
  r = await call('/memos', { method: 'POST', body: { title: 'Doomed draft', steps: [{ user_id: bobId, action_type: 'approval' }] }, jar: alice });
  const doomed = r.data.id;
  r = await call(`/memos/${doomed}`, { method: 'DELETE', jar: bob });
  check('non-owner cannot delete draft', r.status === 403);
  r = await call(`/memos/${doomed}`, { method: 'DELETE', jar: alice });
  check('owner deletes draft', r.status === 200);

  // ---- delegation (spec §16) ----
  r = await call('/delegations', {
    method: 'POST',
    body: { delegate_id: bobId, start_at: new Date(Date.now() - 3600000).toISOString(), end_at: new Date(Date.now() + 86400000).toISOString(), reason: 'Smoke leave' },
    jar: alice,
  });
  check('delegation created', r.status === 201, JSON.stringify(r.data));
  const delId = r.data.id;
  r = await call('/memos', {
    method: 'POST',
    body: { title: 'Delegation target', steps: [{ user_id: aliceId, action_type: 'approval' }], submit: true },
    jar: daveSeed,
  });
  const delMemo = r.data.id;
  r = await call(`/memos/${delMemo}/decide`, { method: 'POST', body: { action: 'approve', note: 'On behalf' }, jar: bob });
  check('delegate can act for the principal', r.status === 200, JSON.stringify(r.data));
  r = await call(`/memos/${delMemo}`, { jar: alice });
  check('delegate action records both names', r.data.events.some((e) => e.action === 'approved' && String(e.actor_name).includes('acting for Alice Chen')));
  r = await call(`/delegations/${delId}/cancel`, { method: 'POST', jar: alice });
  check('delegation can be ended', r.status === 200);

  // ---- versions (spec §17) ----
  r = await call(`/memos/${memo2}`, { jar: bob });
  check('versions captured per submission', (r.data.versions || []).length >= 2, `versions=${r.data.versions && r.data.versions.length}`);

  // ---- audit log (spec §18) ----
  r = await call('/audit?action=user_login', { jar: alice });
  check('audit log records logins', r.status === 200 && r.data.items.length >= 1, JSON.stringify(r.data).slice(0, 120));
  r = await call('/audit', { jar: bob });
  check('audit log is admin-only', r.status === 403);

  // ---- reports (spec §19) ----
  r = await call('/reports', { jar: alice });
  check('reports return aggregates', r.status === 200 && 'by_status' in r.data && 'avg_completion_hours' in r.data && r.data.pending_approvals >= 0, JSON.stringify(r.data).slice(0, 160));
  r = await call('/reports', { jar: bob });
  check('reports are admin-only', r.status === 403);
  r = await call('/memos?priority=urgent', { jar: alice });
  check('priority filter works', r.status === 200 && r.data.length >= 1 && r.data.every((m) => m.priority === 'urgent'));
  const today = new Date().toISOString().slice(0, 10);
  r = await call(`/memos?from=${today}&to=${today}`, { jar: alice });
  check('date range filter works', r.status === 200 && Array.isArray(r.data));

  // ---- TENANT ISOLATION ----
  r = await call('/auth/login', { method: 'POST', body: { email: 'frank@globex.test', password: 'Password123!' }, jar: frank });
  check('seeded globex admin can log in', r.status === 200);
  const initechMemo = {};
  r = await call('/memos', {
    method: 'POST',
    body: { title: 'Initech internal plan', body: 'Top secret TPM report.', steps: [{ user_id: (await call('/users', { jar: newOrg })).data[0].id, action_type: 'approval' }], submit: true },
    jar: newOrg,
  });
  initechMemo.id = r.data.id;
  check('initech memo created', r.status === 201);

  r = await call(`/memos/${initechMemo.id}`, { jar: alice });
  check('ISOLATION: acme admin cannot read globex/initech memo', r.status === 404, `status=${r.status}`);
  r = await call(`/memos/${initechMemo.id}/decide`, { method: 'POST', body: { action: 'approve' }, jar: alice });
  check('ISOLATION: cross-tenant decision blocked', r.status === 404);
  r = await call(`/memos/${memoId}`, { jar: frank });
  check('ISOLATION: globex admin cannot read acme memo', r.status === 404, `status=${r.status}`);

  r = await call('/memos', { jar: frank });
  check('ISOLATION: globex list only shows globex memos',
    r.status === 200 && Array.isArray(r.data) && r.data.every((m) => String(m.ref_no).startsWith('GLOBEX-')) && r.data.length >= 1,
    JSON.stringify(r.data));
  r = await call('/users', { jar: frank });
  check('ISOLATION: user list scoped to own org', r.status === 200 && r.data.every((u) => u.email.endsWith('@globex.test')));

  // ---- deactivation ----
  r = await call(`/users/${aliceId}`, { method: 'PUT', body: { status: 'inactive' }, jar: alice });
  check('cannot deactivate yourself', r.status === 400);
  r = await call(`/users/${carol2Id}`, { method: 'PUT', body: { status: 'inactive' }, jar: alice });
  check('admin deactivates user', r.status === 200 && r.data.status === 'inactive');
  const carolFresh = {};
  r = await call('/users', { jar: carol });
  check('deactivated user session invalidated', r.status === 401);
  r = await call('/auth/login', { method: 'POST', body: { email: 'carol2@acme.test', password: 'Password123!' }, jar: carolFresh });
  check('deactivated user cannot log in', r.status === 403);

  // ---- dashboard & org settings ----
  r = await call('/dashboard', { jar: alice });
  check('admin dashboard returns stats + activity', r.status === 200 && r.data.org_stats?.users >= 3 && r.data.activity.length >= 1);
  r = await call('/org', {
    method: 'PUT',
    body: { name: 'Acme Corporation', config: { ref_prefix: 'ACME', require_note: true, members_can_create: false } },
    jar: alice,
  });
  check('org settings update', r.status === 200 && r.data.config.require_note === true);
  r = await call('/memos', { method: 'POST', body: { title: 'X', steps: [{ user_id: bobId, action_type: 'approval' }] }, jar: bob });
  check('config enforced: member blocked from creating memos', r.status === 403);
  await call('/org', { method: 'PUT', body: { config: { members_can_create: true, require_note: false } }, jar: alice });

  // ---- cancel ----
  r = await call('/memos', {
    method: 'POST',
    body: { title: 'To be cancelled', steps: [{ user_id: bobId, action_type: 'approval' }], submit: true },
    jar: alice,
  });
  r = await call(`/memos/${r.data.id}/cancel`, { method: 'POST', jar: alice });
  check('memo can be cancelled', r.status === 200);
} catch (err) {
  failed++;
  console.error('UNEXPECTED FAILURE:', err);
  console.error('server log:\n', serverLog);
} finally {
  server.kill();
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
