import { pathToFileURL } from 'node:url';
import { db, transaction } from './db.js';
import { hashPassword, defaultConfig } from './auth.js';

export const DEMO_PASSWORD = 'Password123!';

const ts = (daysAgo = 0, hoursAgo = 0, minsAgo = 0) =>
  new Date(Date.now() - daysAgo * 86400000 - hoursAgo * 3600000 - minsAgo * 60000).toISOString();

const insertOrg = async (name, slug, contact_email, contact_phone, address, when) => Number((await db.prepare(
  'INSERT INTO organizations (name, slug, contact_email, contact_phone, address, config, active, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)'
).run(name, slug, contact_email, contact_phone, address, JSON.stringify(defaultConfig(slug)), when)).lastInsertRowid);

const insertDept = async (orgId, name, when) => Number((await db.prepare(
  'INSERT INTO departments (org_id, name, description, status, created_at) VALUES (?, ?, ?, ?, ?)'
).run(orgId, name, '', 'active', when)).lastInsertRowid);

const insertCategory = async (orgId, name, description, when) => Number((await db.prepare(
  'INSERT INTO categories (org_id, name, description, active, created_at) VALUES (?, ?, ?, 1, ?)'
).run(orgId, name, description || '', when)).lastInsertRowid);

const insertTemplate = async (orgId, name, description, steps, when) => Number((await db.prepare(
  'INSERT INTO workflow_templates (org_id, name, description, steps, active, created_at) VALUES (?, ?, ?, ?, 1, ?)'
).run(orgId, name, description, JSON.stringify(steps), when)).lastInsertRowid);

const insertUser = async (orgId, name, email, role, deptId, jobTitle, when) => Number((await db.prepare(
  "INSERT INTO users (org_id, name, email, password_hash, role, department_id, job_title, status, invite_token, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', NULL, ?)"
).run(orgId, name, email, hashPassword(DEMO_PASSWORD), role, deptId, jobTitle, when)).lastInsertRowid);

const ev = async (orgId, memoId, actorId, actorName, action, details, when, round = 1) => (await db.prepare(
  'INSERT INTO events (org_id, memo_id, actor_id, actor_name, action, details, round, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
).run(orgId, memoId, actorId, actorName, action, details, round, when));

const comment = async (orgId, memoId, userId, body, when) => (await db.prepare(
  'INSERT INTO comments (org_id, memo_id, user_id, body, created_at) VALUES (?, ?, ?, ?, ?)'
).run(orgId, memoId, userId, body, when));

const notif = async (orgId, userId, memoId, type, message, when, read = 0) => (await db.prepare(
  'INSERT INTO notifications (org_id, user_id, memo_id, type, message, read, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
).run(orgId, userId, memoId, type, message, read, when));

const insertMemo = async ({ orgId, refNo, title, body, priority, status, deptId, categoryId, createdBy, round = 1, created, updated }) => Number((await db.prepare(
  'INSERT INTO memos (org_id, ref_no, title, body, priority, status, department_id, category_id, created_by, round, submitted_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
).run(orgId, refNo, title, body, priority, status, deptId, categoryId || null, createdBy, round, status !== 'draft' ? created : null, created, updated)).lastInsertRowid);

const insertStep = async (memoId, order, userId, actionType, status, note, actedBy, actedAt, round = 1) => Number((await db.prepare(
  'INSERT INTO memo_steps (memo_id, step_order, user_id, action_type, status, note, acted_by, acted_at, round) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
).run(memoId, order, userId, actionType, status, note, actedBy, actedAt, round)).lastInsertRowid);

export async function seedDemoData() {
  await transaction(async () => {
    // ============ Tenant 1: Acme Corporation ============
    const acme = await insertOrg('Acme Corporation', 'acme', 'admin@acme.test', '+1 (555) 010-2030', '400 Founders Way, Springfield', ts(30));
    await ev(acme, null, null, 'System', 'org_created', 'Organization "Acme Corporation" was created', ts(30));

    const eng = await insertDept(acme, 'Engineering', ts(29));
    const hr = await insertDept(acme, 'Human Resources', ts(29));
    const fin = await insertDept(acme, 'Finance', ts(29));
    const ops = await insertDept(acme, 'Operations', ts(29));

    const catAdmin = await insertCategory(acme, 'Administrative', 'General administrative matters', ts(29));
    const catFin = await insertCategory(acme, 'Financial', 'Budgets, payments and financial approvals', ts(29));
    await insertCategory(acme, 'Procurement', 'Purchases, vendors and contracts', ts(29));
    const catHr = await insertCategory(acme, 'HR', 'Policies, hiring and personnel', ts(29));
    await insertCategory(acme, 'Technical', 'Infrastructure and engineering change', ts(29));

    await insertTemplate(acme, 'Purchase Request', 'Requester → Department Head → Finance → Director', [
      { label: 'Requester (submitting author)', action_type: 'review' },
      { label: 'Department Head', action_type: 'approval' },
      { label: 'Finance', action_type: 'approval' },
      { label: 'Director', action_type: 'approval' },
    ], ts(29));
    await insertTemplate(acme, 'Leave Request', 'Employee → Line Manager → HR', [
      { label: 'Employee (submitting author)', action_type: 'review' },
      { label: 'Line Manager', action_type: 'approval' },
      { label: 'HR', action_type: 'approval' },
    ], ts(29));
    await insertTemplate(acme, 'Procurement Request', 'Requester → Department Head → Procurement → Finance → Director', [
      { label: 'Requester (submitting author)', action_type: 'review' },
      { label: 'Department Head', action_type: 'approval' },
      { label: 'Procurement', action_type: 'approval' },
      { label: 'Finance', action_type: 'approval' },
      { label: 'Director', action_type: 'approval' },
    ], ts(29));
    await insertTemplate(acme, 'General Memo', 'Author → Reviewer → Final approval', [
      { label: 'Reviewer', action_type: 'review' },
      { label: 'Final approver', action_type: 'approval' },
    ], ts(29));

    const alice = await insertUser(acme, 'Alice Chen', 'alice@acme.test', 'admin', ops, 'Chief Operating Officer', ts(29));
    const bob = await insertUser(acme, 'Bob Martinez', 'bob@acme.test', 'member', eng, 'Senior Engineer', ts(28));
    const carol = await insertUser(acme, 'Carol Osei', 'carol@acme.test', 'member', hr, 'HR Manager', ts(28));
    const dave = await insertUser(acme, 'Dave Kim', 'dave@acme.test', 'member', fin, 'Finance Lead', ts(28));
    const erin = await insertUser(acme, 'Erin Walsh', 'erin@acme.test', 'member', eng, 'QA Engineer', ts(27));
    await ev(acme, null, alice, 'Alice Chen', 'user_created', 'Alice Chen (alice@acme.test) was added as admin', ts(29));
    await ev(acme, null, alice, 'Alice Chen', 'user_created', 'Bob Martinez (bob@acme.test) was added as member', ts(28));
    await ev(acme, null, alice, 'Alice Chen', 'user_created', 'Carol Osei (carol@acme.test) was added as member', ts(28));

    // Memo 1 — in review, awaiting Dave's approval
    const m1 = await insertMemo({
      orgId: acme, refNo: 'ACME-MEMO-2026-0001', title: 'Q3 Budget Approval Request', categoryId: catFin,
      body: 'Team,\n\nPlease find below the proposed **Q3 budget** allocation for the engineering group:\n\n- Cloud infrastructure: $48,000\n- Developer tooling: $12,500\n- Training and certification: $6,000\n\nTotal requested: **$66,500**.\n\nThis reflects a 9% reduction versus Q2 after consolidation of vendor contracts. Supporting spreadsheets are available from the Finance shared drive.\n\nRegards,\nAlice',
      priority: 'urgent', status: 'in_review', deptId: fin, createdBy: alice, created: ts(2, 4), updated: ts(0, 5),
    });
    await insertStep(m1, 1, dave, 'approval', 'pending', '', null, null);
    await insertStep(m1, 2, bob, 'review', 'pending', '', null, null);
    await ev(acme, m1, alice, 'Alice Chen', 'memo_created', 'Memo ACME-MEMO-2026-0001 created by Alice Chen', ts(2, 4));
    await ev(acme, m1, alice, 'Alice Chen', 'memo_submitted', 'Submitted for review', ts(2, 3));
    await ev(acme, m1, null, 'System', 'step_activated', 'Step 1 assigned to Dave Kim', ts(2, 3));
    await comment(acme, m1, dave, 'Please confirm the capex line item before I approve — I think the tooling figure should sit under opex.', ts(0, 5));
    await ev(acme, m1, dave, 'Dave Kim', 'comment_added', 'Please confirm the capex line item before I approve — I think the tooling figure...', ts(0, 5));
    await notif(acme, dave, m1, 'action_required', 'Your review is requested on memo ACME-MEMO-2026-0001: Q3 Budget Approval Request', ts(2, 3));
    await notif(acme, alice, m1, 'comment', 'Dave Kim commented on memo ACME-MEMO-2026-0001', ts(0, 5));

    // Memo 2 — in review, awaiting Alice's approval
    const m2 = await insertMemo({
      orgId: acme, refNo: 'ACME-MEMO-2026-0002', title: 'Remote Work Policy Update', categoryId: catHr,
      body: 'Dear all,\n\nFollowing the leadership review, we propose updating the remote work policy as follows:\n\n1. Employees may work remotely up to **three days per week**.\n2. Core collaboration hours remain 10:00–15:00 local time.\n3. Fully remote arrangements require VP approval and a quarterly review.\n\nThe full draft policy is attached to the shared HR drive. Please route this memo for approval before we announce it company-wide.\n\nCarol Osei\nHR Manager',
      priority: 'normal', status: 'in_review', deptId: hr, createdBy: carol, created: ts(1, 6), updated: ts(1, 5),
    });
    await insertStep(m2, 1, alice, 'approval', 'pending', '', null, null);
    await insertStep(m2, 2, erin, 'review', 'pending', '', null, null);
    await insertStep(m2, 3, bob, 'approval', 'pending', '', null, null);
    await ev(acme, m2, carol, 'Carol Osei', 'memo_created', 'Memo ACME-MEMO-2026-0002 created by Carol Osei', ts(1, 6));
    await ev(acme, m2, carol, 'Carol Osei', 'memo_submitted', 'Submitted for review', ts(1, 5));
    await ev(acme, m2, null, 'System', 'step_activated', 'Step 1 assigned to Alice Chen', ts(1, 5));
    await notif(acme, alice, m2, 'action_required', 'Your review is requested on memo ACME-MEMO-2026-0002: Remote Work Policy Update', ts(1, 5));

    // Memo 3 — draft
    const m3 = await insertMemo({
      orgId: acme, refNo: 'ACME-MEMO-2026-0003', title: 'Office Supplies Procurement — Q3', categoryId: catAdmin,
      body: 'Draft request for quarterly office supplies:\n\n- Printer toner (12 units)\n- A4 paper (40 boxes)\n- Ergonomic keyboards for the new hires (6 units)\n\nEstimated cost: $3,800. Will submit once quotes from the vendor are attached.',
      priority: 'normal', status: 'draft', deptId: ops, categoryId: catAdmin, createdBy: dave, created: ts(0, 7), updated: ts(0, 7),
    });
    await insertStep(m3, 1, alice, 'approval', 'unstarted', '', null, null);
    await insertStep(m3, 2, carol, 'review', 'unstarted', '', null, null);
    await ev(acme, m3, dave, 'Dave Kim', 'memo_created', 'Memo ACME-MEMO-2026-0003 created by Dave Kim', ts(0, 7));

    // Memo 4 — fully approved with full history
    const m4 = await insertMemo({
      orgId: acme, refNo: 'ACME-MEMO-2026-0004', title: 'Server Maintenance Window (Aug 30)', categoryId: catAdmin,
      body: 'Team,\n\nWe plan a maintenance window for the internal file and CI servers:\n\n- **When:** Saturday, Aug 30, 02:00–06:00\n- **Impact:** CI pipelines paused; file shares read-only\n\nRollback plan: snapshot taken at 01:45, restore tested last month. Please acknowledge so we can circulate the final notice.',
      priority: 'normal', status: 'approved', deptId: eng, createdBy: bob, created: ts(4), updated: ts(2, 12),
    });
    const m4s1 = await insertStep(m4, 1, alice, 'approval', 'approved', 'Approved. Please make sure the status page is updated for the affected teams.', alice, ts(3, 20));
    const m4s2 = await insertStep(m4, 2, erin, 'review', 'acknowledged', 'Acknowledged — QA jobs will be paused.', erin, ts(3, 6));
    const m4s3 = await insertStep(m4, 3, dave, 'approval', 'approved', 'Approved.', dave, ts(2, 12));
    await ev(acme, m4, bob, 'Bob Martinez', 'memo_created', 'Memo ACME-MEMO-2026-0004 created by Bob Martinez', ts(4));
    await ev(acme, m4, bob, 'Bob Martinez', 'memo_submitted', 'Submitted for review', ts(3, 23));
    await ev(acme, m4, null, 'System', 'step_activated', 'Step 1 assigned to Alice Chen', ts(3, 23));
    await ev(acme, m4, alice, 'Alice Chen', 'approved', 'Approved. Please make sure the status page is updated for the affected teams.', ts(3, 20));
    await ev(acme, m4, null, 'System', 'step_activated', 'Step 2 assigned to Erin Walsh', ts(3, 20));
    await ev(acme, m4, erin, 'Erin Walsh', 'acknowledged', 'Acknowledged — QA jobs will be paused.', ts(3, 6));
    await ev(acme, m4, null, 'System', 'step_activated', 'Step 3 assigned to Dave Kim', ts(3, 6));
    await ev(acme, m4, dave, 'Dave Kim', 'approved', 'Approved.', ts(2, 12));
    await comment(acme, m4, alice, 'Looks good — please coordinate with the network team so the VPN gateway is not touched during the window.', ts(3, 18));
    await ev(acme, m4, alice, 'Alice Chen', 'comment_added', 'Looks good — please coordinate with the network team so the VPN gateway is not touched...', ts(3, 18));
    await notif(acme, bob, m4, 'approved', 'Memo ACME-MEMO-2026-0004 was fully approved', ts(2, 12));

    // Memo 5 — rejected
    const m5 = await insertMemo({
      orgId: acme, refNo: 'ACME-MEMO-2026-0005', title: 'New Hire Laptop Requests',      body: 'Requesting three developer laptops for the interns starting in September:\n\n- 3 × 14" developer laptops, 32 GB RAM\n- 3 × docking stations\n\nEstimated cost: $6,900. Ideally delivered two weeks before start date.',
      priority: 'high', status: 'rejected', deptId: eng, createdBy: erin, created: ts(5), updated: ts(4, 10),
    });
    await insertStep(m5, 1, alice, 'approval', 'rejected', 'Cannot approve this cycle — hardware budget is already committed. Please consolidate with the Q4 procurement order and resubmit then.', alice, ts(4, 10));
    await ev(acme, m5, erin, 'Erin Walsh', 'memo_created', 'Memo ACME-MEMO-2026-0005 created by Erin Walsh', ts(5));
    await ev(acme, m5, erin, 'Erin Walsh', 'memo_submitted', 'Submitted for review', ts(4, 20));
    await ev(acme, m5, null, 'System', 'step_activated', 'Step 1 assigned to Alice Chen', ts(4, 20));
    await ev(acme, m5, alice, 'Alice Chen', 'rejected', 'Cannot approve this cycle — hardware budget is already committed. Please consolidate with the Q4 procurement order and resubmit then.', ts(4, 10));
    await comment(acme, m5, alice, 'Happy to revisit in September if the Q4 forecast frees up budget.', ts(4, 9));
    await ev(acme, m5, alice, 'Alice Chen', 'comment_added', 'Happy to revisit in September if the Q4 forecast frees up budget.', ts(4, 9));
    await notif(acme, erin, m5, 'rejected', 'Memo ACME-MEMO-2026-0005 was rejected by Alice Chen', ts(4, 10));

    // ============ Tenant 2: Globex Industries ============
    const globex = await insertOrg('Globex Industries', 'globex', 'admin@globex.test', '+1 (555) 017-7788', '12 Industrial Parkway, Shelbyville', ts(21));
    await ev(globex, null, null, 'System', 'org_created', 'Organization "Globex Industries" was created', ts(21));

    const manu = await insertDept(globex, 'Manufacturing', ts(20));
    const logi = await insertDept(globex, 'Logistics', ts(20));

    const gCat = await insertCategory(globex, 'Operations', 'Plant operations and maintenance', ts(20));
    await insertTemplate(globex, 'Maintenance Notice', 'Author → Logistics Coordinator', [
      { label: 'Logistics Coordinator', action_type: 'review' },
    ], ts(20));

    const frank = await insertUser(globex, 'Frank Adeyemi', 'frank@globex.test', 'admin', manu, 'Plant Director', ts(20));
    const grace = await insertUser(globex, 'Grace Lin', 'grace@globex.test', 'member', logi, 'Logistics Coordinator', ts(20));

    const g1 = await insertMemo({
      orgId: globex, refNo: 'GLOBEX-MEMO-2026-0001', title: 'Factory Line 3 Maintenance Downtime', categoryId: gCat,
      body: 'Notice to all shift leads:\n\nLine 3 will be offline for conveyor belt replacement on **Tuesday, Sep 1** from 07:00 to 13:00. Production targets for that shift are suspended; the afternoon shift should plan a 20% increase.\n\nPlease acknowledge and confirm staffing for the adjusted plan.',
      priority: 'high', status: 'in_review', deptId: manu, createdBy: frank, created: ts(0, 12), updated: ts(0, 11),
    });
    await insertStep(g1, 1, grace, 'review', 'pending', '', null, null);
    await ev(globex, g1, frank, 'Frank Adeyemi', 'memo_created', 'Memo GLOBEX-MEMO-2026-0001 created by Frank Adeyemi', ts(0, 12));
    await ev(globex, g1, frank, 'Frank Adeyemi', 'memo_submitted', 'Submitted for review', ts(0, 11));
    await ev(globex, g1, null, 'System', 'step_activated', 'Step 1 assigned to Grace Lin', ts(0, 11));
    await notif(globex, grace, g1, 'action_required', 'Your review is requested on memo GLOBEX-MEMO-2026-0001: Factory Line 3 Maintenance Downtime', ts(0, 11));
  });
  console.log('Seeded demo data: Acme Corporation (alice@acme.test) and Globex Industries (frank@globex.test). Password for all demo users: Password123!');
}

export async function seedIfEmpty() {
  const count = Number((await db.prepare('SELECT COUNT(*) AS c FROM users').get()).c) || 0;
  if (count === 0) await seedDemoData();
}

export async function resetDemoData() {
  await db.exec(`TRUNCATE ${[
    'attachment_files', 'attachments', 'notifications', 'events', 'comments', 'memo_versions', 'memo_steps', 'memos',
    'delegations', 'sessions', 'users', 'workflow_templates', 'categories', 'departments', 'org_logos', 'organizations',
  ].join(', ')} RESTART IDENTITY CASCADE`);
  await seedDemoData();
}

const isMain = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (isMain) {
  if (process.argv.includes('--reset')) await resetDemoData();
  else await seedIfEmpty();
  await db.close();
}
