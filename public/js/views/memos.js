import { api } from '../api.js';
import { state } from '../state.js';
import {
  esc, mdLite, fmtDate, fmtDateTime, timeAgo, fmtAge, fmtSize, statusBadge, priorityBadge, displayStatus,
  avatar, toast, openModal, closeModal, confirmDialog, emptyState, debounce,
  EVENT_META, ACTION_LABELS,
} from '../ui.js';

// ---------- shared row renderer -------------------------------------------

export function memoRowHtml(m, { showAction = false } = {}) {
  const progress = m.steps_total ? `${m.steps_done}/${m.steps_total}` : '—';
  const action = showAction && m.status === 'in_review'
    ? `<span class="chip chip-type">${m.active_action_type === 'review' ? 'Review needed' : 'Approval needed'}</span>`
    : '';
  const age = showAction && m.age_pending != null
    ? `<div class="muted small">waiting ${fmtAge(m.age_pending)}</div>` : '';
  return `
  <tr data-href="#/memos/${m.id}" class="row-link">
    <td class="mono">${esc(m.ref_no)}</td>
    <td>
      <div class="row-title">${m.awaiting_me ? '<span class="dot-attention" title="Awaiting your action"></span>' : ''}${esc(m.title)}</div>
      <div class="row-sub">${priorityBadge(m.priority)} ${action}${m.category_name ? `<span class="chip">${esc(m.category_name)}</span>` : ''}</div>
    </td>
    <td>${esc(m.creator_name)}<div class="muted small">${esc(m.department_name || '—')}</div></td>
    <td>${m.status === 'in_review' && m.active_step_name ? esc(m.active_step_name) : '—'}
      ${m.status === 'in_review' && m.submitted_at ? `<div class="muted small">submitted ${fmtDateTime(m.submitted_at)}${age ? ` · ${age}` : ''}</div>` : ''}</td>
    <td class="center">${progress}</td>
    <td>${statusBadge(displayStatus(m))}</td>
    <td class="muted">${timeAgo(m.updated_at)}</td>
  </tr>`;
}

// Compact two-line row for the dashboard's half-width cards, where the full
// seven-column table does not fit.
function dashMemoHtml(m, { showAction = false } = {}) {
  const inReview = m.status === 'in_review';
  const progress = m.steps_total ? `${m.steps_done}/${m.steps_total} steps` : '';
  const action = showAction && inReview
    ? `<span class="chip chip-type">${m.active_action_type === 'review' ? 'Review needed' : 'Approval needed'}</span>`
    : '';
  const waiting = inReview && m.active_step_name
    ? `With ${esc(m.active_step_name)}${showAction && m.age_pending != null ? ` · waiting ${fmtAge(m.age_pending)}` : ''}`
    : `Updated ${timeAgo(m.updated_at)}`;
  return `
  <a class="dmemo" href="#/memos/${m.id}">
    <div class="dmemo-main">
      <div class="row-title">${m.awaiting_me ? '<span class="dot-attention" title="Awaiting your action"></span>' : ''}${esc(m.title)}</div>
      <div class="dmemo-meta"><span class="mono">${esc(m.ref_no)}</span> · ${esc(m.creator_name)}${m.department_name ? ` · ${esc(m.department_name)}` : ''}</div>
      <div class="row-sub">${priorityBadge(m.priority)} ${action}${m.category_name ? `<span class="chip">${esc(m.category_name)}</span>` : ''}</div>
    </div>
    <div class="dmemo-side">
      ${statusBadge(displayStatus(m))}
      ${progress ? `<span class="muted small">${progress}</span>` : ''}
      <span class="muted small">${waiting}</span>
    </div>
  </a>`;
}

function bindRowLinks(root) {
  root.querySelectorAll('[data-href]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('a, button')) return;
      location.hash = el.dataset.href;
    });
  });
}

// ---------- dashboard -------------------------------------------------------

export async function dashboardView(main) {
  const d = await api('/dashboard');
  const me = state.me;
  const admin = me.user.role === 'admin';

  const I = {
    todo: 'M12 8v4l2.5 2.5M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z',
    flow: 'M5 12h4l3-7 3 14 3-7h1',
    done: 'M20 6 9 17l-5-5',
    users: 'M8.5 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM3 20c0-3 2.5-5 5.5-5s5.5 2 5.5 5M16 11a3 3 0 1 0-2-5.2M17 14.5c2.5.3 4 2.4 4 5',
    mine: 'M6 3h9l4 4v14H6V3Zm8 1.5V8h3.5M9 12h7M9 15.5h7',
    bell: 'M6 9a6 6 0 1 1 12 0c0 5 2 6 2 6H4s2-1 2-6Zm4 9a2 2 0 0 0 4 0',
  };
  const statCards = admin
    ? `
    ${statCard(d.counts.todo, 'Awaiting my action', 'warn', I.todo, '#/memos?scope=todo')}
    ${statCard(d.org_stats.pending_workflows, 'Pending workflows', 'blue', I.flow, '#/memos?status=in_review')}
    ${statCard(d.org_stats.by_status.approved || 0, 'Completed workflows', 'green', I.done, '#/memos?status=approved')}
    ${statCard(d.org_stats.active_users, 'Active users', 'violet', I.users, '#/users')}`
    : `
    ${statCard(d.counts.todo, 'Awaiting my action', 'warn', I.todo, '#/memos?scope=todo')}
    ${statCard(d.counts.mine_open, 'My open memos', 'blue', I.mine, '#/memos?scope=created')}
    ${statCard(d.counts.participating_open, 'Reviewing with me', 'green', I.flow, '#/memos?scope=participating')}
    ${statCard(d.counts.unread, 'Unread alerts', 'violet', I.bell, '#/notifications')}`;
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const firstName = me.user.name.split(/\s+/)[0];

  const byStatus = admin && d.org_stats.by_status
    ? `<div class="card pad">
        <h3 class="card-title">Memos by status</h3>
        <div class="status-bars">
          ${['draft', 'in_review', 'changes_requested', 'approved', 'rejected', 'cancelled'].map((s) =>
            d.org_stats.by_status[s] ? `<a class="status-bar" href="#/memos?status=${s}">${statusBadge(s)}<b>${d.org_stats.by_status[s]}</b></a>` : ''
          ).join('')}
        </div>
        <div class="org-quick-stats">
          <div class="org-stat"><span>Users</span><b>${d.org_stats.active_users}/${d.org_stats.users}</b></div>
          <div class="org-stat"><span>Departments</span><b>${d.org_stats.departments}</b></div>
          <div class="org-stat"><span>Total memos</span><b>${d.org_stats.memos}</b></div>
        </div>
      </div>`
    : '';

  main.innerHTML = `
    <div class="hero-head">
      <h2 class="hero-title"><span>${greet},</span> <span>${esc(firstName)}</span></h2>
      <div class="stat-grid">${statCards}</div>
      <div class="hero-actions">
        <a href="#/memos/new" class="btn btn-primary">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
          New memo</a>
      </div>
    </div>
    <p class="muted hero-sub">${admin ? 'Organization dashboard' : 'Your dashboard'} · ${esc(me.org.name)} · ${fmtDate(new Date().toISOString())}</p>
    ${d.urgent.length ? `<div class="banner banner-red"><b>Urgent memos need attention.</b> ${d.urgent.length} urgent memo${d.urgent.length === 1 ? '' : 's'} currently open.</div>` : ''}
    <div class="dash-grid">
      <div class="card pad">
        <h3 class="card-title">Awaiting your action</h3>
        ${d.awaiting.length ? `<div class="dmemo-list">${d.awaiting.map((m) => dashMemoHtml(m, { showAction: true })).join('')}</div>` : emptyState('✓', 'Nothing waiting on you', 'Memos that need your decision will appear here.')}
      </div>
      <div class="card pad">
        <h3 class="card-title">Recent memos</h3>
        ${d.recent.length ? `<div class="dmemo-list">${d.recent.map((m) => dashMemoHtml(m)).join('')}</div>` : emptyState('📄', 'No memos yet', 'Create your first memo to get started.')}
      </div>
      <div class="card pad">
        <h3 class="card-title">Recently completed</h3>
        ${d.completed.length ? `<div class="dmemo-list">${d.completed.map((m) => dashMemoHtml(m)).join('')}</div>` : emptyState('🏁', 'No completed memos yet')}
      </div>
      <div class="card pad">
        <h3 class="card-title">Recent activity</h3>
        ${d.activity.length ? `<div class="activity">${d.activity.map(activityHtml).join('')}</div>` : emptyState('🕐', 'No activity yet')}
      </div>
      ${byStatus}
    </div>`;
  bindRowLinks(main);
}

function statCard(value, label, tone, icon, href) {
  const iconHtml = icon ? `<span class="stat-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${icon}"/></svg></span>` : '';
  const body = `${iconHtml}<span><div class="stat-value">${value ?? 0}</div><div class="stat-label">${esc(label)}</div></span>`;
  return href
    ? `<a class="stat stat-${tone}" href="${href}">${body}</a>`
    : `<div class="stat stat-${tone}">${body}</div>`;
}

function activityHtml(e) {
  const meta = EVENT_META[e.action] || { label: e.action.replace(/_/g, ' '), cls: 'ev-neutral' };
  const text = meta.label ? `<b>${esc(e.actor_name)}</b> ${esc(meta.label)}` : esc(e.details || '');
  const detail = meta.label && e.details ? `<div class="activity-detail">“${esc(e.details)}”</div>` : '';
  const link = e.memo_id ? `<a class="mono small" href="#/memos/${e.memo_id}">${esc(e.ref_no || '')}</a>` : '';
  return `<div class="activity-item"><span class="ev-dot ${meta.cls}"></span>
    <div class="activity-body"><div>${text} ${link}</div>${detail}<div class="muted small">${timeAgo(e.created_at)}</div></div></div>`;
}

// ---------- memo list -------------------------------------------------------

const SCOPES = [
  { key: 'all', label: 'All' },
  { key: 'todo', label: 'Inbox (my action)' },
  { key: 'created', label: 'Created by me' },
  { key: 'participating', label: 'I participate in' },
  { key: 'completed', label: 'Completed' },
];
const STATUSES = ['', 'draft', 'in_review', 'changes_requested', 'approved', 'rejected', 'cancelled'];
const STATUS_LABELS = { draft: 'Draft', in_review: 'In Review', changes_requested: 'Changes Requested', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled' };

export async function memosListView(main) {
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const filters = {
    scope: params.get('scope') || 'all',
    status: params.get('status') || '',
    q: '', category: '', dept: '', priority: '', sort: 'activity', from: '', to: '',
  };
  if (params.toString()) history.replaceState(null, '', location.pathname + '#/memos');

  const [categories, departments] = await Promise.all([api('/categories'), api('/departments')]);

  main.innerHTML = `
    <div class="page-head">
      <div><h2>Memos</h2><p class="muted">Every memo routed through ${esc(state.me.org.name)}</p></div>
      <a href="#/memos/new" class="btn btn-primary">New Memo</a>
    </div>
    <div class="tabs" id="scope-tabs">
      ${SCOPES.map((s) => `<button class="tab" data-scope="${s.key}">${s.label}</button>`).join('')}
    </div>
    <div class="list-toolbar">
      <input id="memo-search" class="input search" placeholder="Search number, subject, body or author…">
      <select id="memo-status" class="input select">
        ${STATUSES.map((s) => `<option value="${s}">${s ? STATUS_LABELS[s] : 'All statuses'}</option>`).join('')}
      </select>
      <select id="memo-priority" class="input select">
        <option value="">All priorities</option>
        <option value="urgent">Urgent</option><option value="high">High</option><option value="normal">Normal</option>
      </select>
      <select id="memo-category" class="input select">
        <option value="">All categories</option>
        ${categories.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}
      </select>
      <select id="memo-dept" class="input select">
        <option value="">All departments</option>
        ${departments.map((dp) => `<option value="${dp.id}">${esc(dp.name)}</option>`).join('')}
      </select>
      <label class="filter-date">From <input type="date" id="memo-from" class="input"></label>
      <label class="filter-date">To <input type="date" id="memo-to" class="input"></label>
      <select id="memo-sort" class="input select">
        <option value="activity">Sort: last activity</option>
        <option value="submitted">Sort: submission date</option>
        <option value="priority">Sort: priority</option>
        <option value="oldest">Sort: oldest first</option>
      </select>
    </div>
    <div class="card"><div id="memo-list"></div></div>`;

  const listEl = main.querySelector('#memo-list');
  if (filters.status) main.querySelector('#memo-status').value = filters.status;

  async function load() {
    const qs = new URLSearchParams({ scope: filters.scope, sort: filters.sort });
    for (const k of ['status', 'priority', 'from', 'to']) if (filters[k]) qs.set(k, filters[k]);
    if (filters.category) qs.set('category_id', filters.category);
    if (filters.dept) qs.set('department_id', filters.dept);
    if (filters.q) qs.set('q', filters.q);
    let rows;
    try {
      rows = await api(`/memos?${qs}`);
    } catch (err) { toast(err.message, 'err'); return; }
    listEl.innerHTML = rows.length
      ? `<table class="table">
          <thead><tr><th>Ref</th><th>Subject</th><th>Author / Dept</th><th>Current step</th><th class="center">Steps</th><th>Status</th><th>Activity</th></tr></thead>
          <tbody>${rows.map((m) => memoRowHtml(m, { showAction: true })).join('')}</tbody></table>`
      : emptyState('🔎', 'No memos match', 'Try a different filter or search term.');
    bindRowLinks(listEl);
  }

  main.querySelector('#scope-tabs').addEventListener('click', (e) => {
    const btn = e.target.closest('.tab');
    if (!btn) return;
    filters.scope = btn.dataset.scope;
    main.querySelectorAll('#scope-tabs .tab').forEach((t) => t.classList.toggle('active', t === btn));
    load();
  });
  for (const [id, key] of [['memo-status', 'status'], ['memo-priority', 'priority'], ['memo-category', 'category'], ['memo-dept', 'dept'], ['memo-sort', 'sort']]) {
    main.querySelector(`#${id}`).addEventListener('change', (e) => { filters[key] = e.target.value; load(); });
  }
  main.querySelector('#memo-from').addEventListener('change', (e) => { filters.from = e.target.value; load(); });
  main.querySelector('#memo-to').addEventListener('change', (e) => { filters.to = e.target.value; load(); });
  main.querySelector('#memo-search').addEventListener('input', debounce((e) => { filters.q = e.target.value.trim(); load(); }, 250));

  const tab = main.querySelector(`.tab[data-scope="${filters.scope}"]`);
  if (tab) tab.classList.add('active');
  await load();
}

// ---------- memo form (create / edit + workflow builder) ---------------------

export async function memoFormView(main, memoId) {
  let existing = null;
  if (memoId) {
    const detail = await api(`/memos/${memoId}`);
    if (!detail.viewer.can_edit) {
      toast('This memo can no longer be edited', 'err');
      location.hash = `#/memos/${memoId}`;
      return;
    }
    existing = detail;
  }

  const [users, depts, categories, templates] = await Promise.all([
    state.usersCache ? Promise.resolve(state.usersCache) : api('/users'),
    state.deptsCache ? Promise.resolve(state.deptsCache) : api('/departments'),
    api('/categories'),
    api('/templates'),
  ]);
  state.usersCache = users;
  state.deptsCache = depts;

  const steps = existing
    ? existing.steps.map((s) => ({ user_id: String(s.user_id), action_type: s.action_type, label: '' }))
    : [{ user_id: '', action_type: 'approval', label: '' }];

  const isEdit = !!existing;
  const resubmit = isEdit && existing.memo.status === 'changes_requested';
  const canCreate = state.me.user.role === 'admin' || state.me.org.config.members_can_create !== false;
  if (!isEdit && !canCreate) {
    main.innerHTML = `<div class="card pad"><h3>Not allowed</h3><p class="muted">Your organization does not allow members to create memos.</p></div>`;
    return;
  }

  function userOptions(selected) {
    const byDept = new Map();
    for (const u of users) {
      const key = u.department_name || 'No department';
      if (!byDept.has(key)) byDept.set(key, []);
      byDept.get(key).push(u);
    }
    let html = `<option value="" disabled ${selected ? '' : 'selected'}>Select a user…</option>`;
    for (const [dept, list] of byDept) {
      html += `<optgroup label="${esc(dept)}">${list.map((u) =>
        `<option value="${u.id}" ${String(u.id) === String(selected) ? 'selected' : ''}>${esc(u.name)}${u.job_title ? ` — ${esc(u.job_title)}` : ''}</option>`).join('')}</optgroup>`;
    }
    return html;
  }

  function stepsHtml() {
    return steps.map((s, i) => `
      <div class="step-row" data-i="${i}">
        <div class="step-num" title="${esc(s.label || '')}">${i + 1}</div>
        <select class="input step-user" data-i="${i}">${userOptions(s.user_id)}</select>
        <select class="input step-action" data-i="${i}">
          <option value="approval" ${s.action_type === 'approval' ? 'selected' : ''}>Approval / reject / request changes</option>
          <option value="review" ${s.action_type === 'review' ? 'selected' : ''}>Review &amp; acknowledge (comment)</option>
        </select>
        <div class="step-controls">
          <button class="btn-icon" data-act="up" data-i="${i}" title="Move up" ${i === 0 ? 'disabled' : ''}>↑</button>
          <button class="btn-icon" data-act="down" data-i="${i}" title="Move down" ${i === steps.length - 1 ? 'disabled' : ''}>↓</button>
          <button class="btn-icon danger" data-act="remove" data-i="${i}" title="Remove step">×</button>
        </div>
      </div>`).join('');
  }

  main.innerHTML = `
    <div class="page-head">
      <div><h2>${isEdit ? `Edit ${esc(existing.memo.ref_no)}` : 'New memo'}</h2>
      <p class="muted">${isEdit ? (resubmit ? 'Changes were requested — revise and resubmit.' : 'Editing a draft memo.') : 'Define the content and the sequence of reviewers.'}</p></div>
    </div>
    <form id="memo-form" class="memo-form">
      <div class="card pad">
        <label class="field"><span>Subject / title *</span>
          <input class="input" name="title" required maxlength="200" value="${esc(existing?.memo.title || '')}" placeholder="e.g. Q3 Budget Approval Request"></label>
        <div class="field-row">
          <label class="field"><span>Department</span>
            <select class="input" name="department_id">
              <option value="">— None —</option>
              ${depts.filter((dp) => dp.status === 'active').map((dp) => `<option value="${dp.id}" ${String(dp.id) === String(existing?.memo.department_id || '') ? 'selected' : ''}>${esc(dp.name)}</option>`).join('')}
            </select></label>
          <label class="field"><span>Category</span>
            <select class="input" name="category_id">
              <option value="">— None —</option>
              ${categories.map((c) => `<option value="${c.id}" ${String(c.id) === String(existing?.memo.category_id || '') ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
            </select></label>
        </div>
        <label class="field"><span>Priority</span>
          <select class="input" name="priority">
            <option value="normal" ${!existing || existing.memo.priority === 'normal' ? 'selected' : ''}>Normal</option>
            <option value="high" ${existing?.memo.priority === 'high' ? 'selected' : ''}>High</option>
            <option value="urgent" ${existing?.memo.priority === 'urgent' ? 'selected' : ''}>Urgent</option>
          </select></label>
        <label class="field"><span>Content</span>
          <textarea class="input" name="body" rows="12" placeholder="Write the memo. Blank lines separate paragraphs; **bold** is supported.">${esc(existing?.memo.body || '')}</textarea></label>
        <div class="muted small">Files can be attached on the memo page after saving.</div>
      </div>

      <div class="card pad">
        <h3 class="card-title">Approval workflow</h3>
        <p class="muted small">The memo passes through these users in order. Each participant must complete their step before the next one is activated.</p>
        ${templates.length ? `
        <label class="field"><span>Start from a workflow template <em class="muted">(optional — your organization's admin manages templates)</em></span>
          <select class="input" id="template-select">
            <option value="">— Build custom workflow —</option>
            ${templates.map((t) => `<option value="${t.id}">${esc(t.name)} (${t.steps.map((s) => s.label).join(' → ')})</option>`).join('')}
          </select></label>` : ''}
        <div id="steps-box">${stepsHtml()}</div>
        <button type="button" class="btn btn-outline" id="add-step">+ Add step</button>
      </div>

      <div class="form-error" id="memo-error" hidden></div>
      <div class="form-actions">
        <a class="btn btn-ghost" href="${isEdit ? `#/memos/${memoId}` : '#/memos'}">Cancel</a>
        <div>
          <button type="button" class="btn btn-outline" id="save-draft">${isEdit ? 'Save changes' : 'Save as draft'}</button>
          <button type="button" class="btn btn-primary" id="save-submit">${resubmit ? 'Save &amp; resubmit' : 'Save &amp; submit for review'}</button>
        </div>
      </div>
    </form>`;

  const box = main.querySelector('#steps-box');
  const tplSel = main.querySelector('#template-select');

  function rerenderSteps() { box.innerHTML = stepsHtml(); }

  if (tplSel) {
    tplSel.addEventListener('change', () => {
      const t = templates.find((x) => String(x.id) === tplSel.value);
      if (!t) return;
      // position 1 is typically the author's own acknowledgement; pre-fill with the author
      steps.length = 0;
      for (const s of t.steps) {
        steps.push({ user_id: s.action_type === 'review' && steps.length === 0 ? String(state.me.user.id) : '', action_type: s.action_type, label: s.label });
      }
      rerenderSteps();
      toast(`Template "${t.name}" applied — assign a user to each position`);
    });
  }

  box.addEventListener('change', (e) => {
    const i = Number(e.target.dataset.i);
    if (e.target.classList.contains('step-user')) steps[i].user_id = e.target.value;
    if (e.target.classList.contains('step-action')) steps[i].action_type = e.target.value;
  });
  box.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const i = Number(btn.dataset.i);
    if (btn.dataset.act === 'remove') steps.splice(i, 1);
    if (btn.dataset.act === 'up' && i > 0) [steps[i - 1], steps[i]] = [steps[i], steps[i - 1]];
    if (btn.dataset.act === 'down' && i < steps.length - 1) [steps[i + 1], steps[i]] = [steps[i], steps[i + 1]];
    rerenderSteps();
  });
  main.querySelector('#add-step').addEventListener('click', () => {
    steps.push({ user_id: '', action_type: 'approval', label: '' });
    rerenderSteps();
    const rows = box.querySelectorAll('.step-user');
    rows[rows.length - 1]?.focus();
  });

  async function save(submit) {
    const errEl = main.querySelector('#memo-error');
    errEl.hidden = true;
    const fd = new FormData(main.querySelector('#memo-form'));
    const payload = {
      title: fd.get('title')?.trim(),
      body: fd.get('body'),
      priority: fd.get('priority'),
      department_id: fd.get('department_id') || null,
      category_id: fd.get('category_id') || null,
      steps: steps.map((s) => ({ user_id: Number(s.user_id), action_type: s.action_type })),
    };
    if (!payload.title) return showError('Memo title is required');
    if (!payload.steps.length) return showError('Add at least one workflow step');
    if (payload.steps.some((s) => !s.user_id)) return showError('Every workflow step needs a selected user');

    try {
      let id = memoId;
      if (isEdit) {
        await api(`/memos/${memoId}`, { method: 'PUT', body: payload });
      } else {
        const created = await api('/memos', { method: 'POST', body: { ...payload, submit: false } });
        id = created.id;
      }
      if (submit) await api(`/memos/${id}/submit`, { method: 'POST' });
      state.usersCache = null;
      toast(submit ? 'Memo submitted for review' : resubmit ? 'Changes saved — memo resubmitted' : 'Draft saved');
      location.hash = `#/memos/${id}`;
    } catch (err) {
      showError(err.message);
    }
  }
  function showError(msg) { errEl.textContent = msg; errEl.hidden = false; window.scrollTo(0, document.body.scrollHeight); }
  main.querySelector('#save-draft').addEventListener('click', () => save(false));
  main.querySelector('#save-submit').addEventListener('click', () => save(true));
}

// ---------- memo detail ------------------------------------------------------

export async function memoDetailView(main, match) {
  await renderDetail(main, match[1]);
}

async function renderDetail(main, memoId, keepScroll = false) {
  const scrollY = keepScroll ? window.scrollY : 0;
  const d = await api(`/memos/${memoId}`);
  const m = d.memo;
  const v = d.viewer;

  const isMyActiveStep = v.can_decide;
  const activeType = d.active_step?.action_type;

  const stepCard = (s) => {
    const isActive = d.active_step && s.id === d.active_step.id;
    const done = ['approved', 'acknowledged', 'rejected', 'changes_requested'].includes(s.status);
    const cancelled = s.status === 'cancelled';
    const unstarted = s.status === 'unstarted';
    const delegationHere = isActive && d.active_step_delegation
      ? `<span class="chip">Delegated to ${esc(d.active_step_delegation.delegate_name)}</span>` : '';
    return `
    <div class="wstep ${done ? 'wstep-done' : ''} ${isActive ? 'wstep-active' : ''} ${cancelled || unstarted ? 'wstep-muted' : ''}">
      <div class="wstep-rail">
        <span class="wstep-dot">${done ? '✓' : esc(String(s.step_order))}</span>
        ${Number(s.step_order) !== d.steps.length ? '<span class="wstep-line"></span>' : ''}
      </div>
      <div class="wstep-body">
        <div class="wstep-head">
          ${avatar(s.user_name, 30)}
          <div class="wstep-who">
            <b>${esc(s.user_name)}</b>
            <span class="muted small">${esc(s.job_title || s.department_name || s.user_email)}</span>
          </div>
          <span class="chip chip-type">${ACTION_LABELS[s.action_type] || s.action_type}</span>
          ${delegationHere}
          ${statusBadge(s.status)}
        </div>
        ${s.note ? `<blockquote class="decision-note ${s.status === 'rejected' ? 'note-red' : s.status === 'changes_requested' ? 'note-amber' : ''}">${esc(s.note)}<footer>— ${esc(s.actor_name || s.user_name)}</footer></blockquote>` : ''}
        ${s.acted_at ? `<div class="muted small">${fmtDateTime(s.acted_at)}</div>` : ''}
        ${isActive && isMyActiveStep ? decideButtonsHtml(activeType) : ''}
      </div>
    </div>`;
  };

  main.innerHTML = `
    <div class="detail-head">
      <div class="detail-title">
        <a href="#/memos" class="crumb">← All memos</a>
        <div class="detail-refline"><span class="mono ref-chip">${esc(m.ref_no)}</span> ${statusBadge(displayStatus({ ...m, active_action_type: d.active_step?.action_type }))} ${priorityBadge(m.priority)} ${m.round > 1 ? `<span class="chip">Round ${m.round}</span>` : ''}</div>
        <h2>${esc(m.title)}</h2>
        <div class="muted">Created by <b>${esc(d.creator.name)}</b>${m.department_name ? ` · ${esc(m.department_name)}` : ''}${m.category_name ? ` · ${esc(m.category_name)}` : ''} · ${fmtDateTime(m.created_at)}${m.submitted_at ? ` · submitted ${fmtDateTime(m.submitted_at)}` : ''}</div>
      </div>
      <div class="detail-actions">
        <a class="btn btn-outline" href="#/memos/${m.id}/print" target="_blank">Export PDF</a>
        ${v.can_edit ? `<a class="btn btn-outline" href="#/memos/${m.id}/edit">Edit</a>` : ''}
        ${v.can_delete ? `<button class="btn btn-ghost danger" id="btn-delete">Delete draft</button>` : ''}
        ${v.can_submit && m.status === 'changes_requested' ? `<button class="btn btn-primary" id="btn-resubmit">Resubmit</button>` : ''}
        ${v.can_submit && m.status === 'draft' ? `<button class="btn btn-primary" id="btn-submit">Submit for review</button>` : ''}
        ${v.can_cancel ? `<button class="btn btn-ghost danger" id="btn-cancel">Cancel memo</button>` : ''}
      </div>
    </div>

    ${m.status === 'changes_requested' ? `<div class="banner banner-amber">Changes were requested — review the notes below, edit the memo, then resubmit.</div>` : ''}
    ${m.status === 'rejected' ? `<div class="banner banner-red">This memo was rejected. See the workflow notes for the reason.</div>` : ''}
    ${m.status === 'approved' ? `<div class="banner banner-green">All workflow steps are complete — this memo is fully approved.</div>` : ''}

    <div class="detail-grid">
      <div class="detail-main">
        <div class="card pad">
          <h3 class="card-title">Memo content</h3>
          <div class="memo-body">${m.body ? mdLite(m.body) : '<span class="muted">No content.</span>'}</div>
          <div class="attachments" id="attachments">
            ${d.attachments.length ? `<h3 class="card-title">Attachments</h3>${d.attachments.map((a) => `
              <div class="attachment-row">
                <span class="attach-icon">📎</span>
                <a href="/api/attachments/${a.id}/download" target="_blank" rel="noopener">${esc(a.original_name)}</a>
                <span class="muted small">${fmtSize(a.size)} · ${esc(a.uploaded_by_name || '')} · ${fmtDate(a.created_at)}</span>
                ${v.can_attach ? `<button class="btn-icon danger" data-del-attach="${a.id}" title="Remove">×</button>` : ''}
              </div>`).join('')}` : ''}
          </div>
          ${v.can_attach ? `
          <div class="attach-form">
            <input type="file" id="attach-input" multiple hidden>
            <button class="btn btn-outline btn-sm" id="attach-btn">Attach files</button>
            <span class="muted small">Up to 10 MB per file</span>
          </div>` : ''}
        </div>

        <div class="card pad">
          <h3 class="card-title">Comments (${d.comments.length})</h3>
          <div class="comments">
            ${d.comments.length ? d.comments.map((c) => `
              <div class="comment">
                ${avatar(c.user_name, 32)}
                <div class="comment-body">
                  <div class="comment-head"><b>${esc(c.user_name)}</b>${c.user_role === 'admin' ? '<span class="badge st-role-admin">Admin</span>' : ''}<span class="muted small">${timeAgo(c.created_at)}</span></div>
                  <div class="comment-text">${mdLite(c.body)}</div>
                </div>
              </div>`).join('') : '<p class="muted">No comments yet.</p>'}
          </div>
          ${v.can_comment ? `
          <form id="comment-form" class="comment-form">
            <textarea class="input" id="comment-input" rows="3" placeholder="Add a comment for the participants…" required></textarea>
            <button class="btn btn-primary" type="submit">Comment</button>
          </form>` : `<p class="muted small">Only the creator, workflow participants and administrators can comment.</p>`}
        </div>

        ${d.versions.length ? `
        <div class="card pad">
          <h3 class="card-title">Versions (${d.versions.length})</h3>
          <p class="muted small">A snapshot of the content is kept every time the memo is submitted, so previous submissions are never overwritten.</p>
          ${d.versions.map((ver) => `
            <details class="version">
              <summary><b>Version ${ver.version}</b> <span class="muted small">— ${esc(ver.created_by_name || '')} · ${fmtDateTime(ver.created_at)}</span></summary>
              <div class="version-body"><div class="memo-body">${mdLite(ver.body || ver.title)}</div></div>
            </details>`).join('')}
        </div>` : ''}
      </div>

      <div class="detail-side">
        <div class="card pad">
          <h3 class="card-title">Workflow</h3>
          ${d.steps.length ? d.steps.map(stepCard).join('') : '<p class="muted">No workflow defined.</p>'}
        </div>
        <div class="card pad">
          <h3 class="card-title">History</h3>
          <div class="timeline">
            ${d.events.map((e) => {
              const meta = EVENT_META[e.action] || { label: e.action, cls: 'ev-neutral' };
              const line = meta.label ? `<b>${esc(e.actor_name)}</b> ${esc(meta.label)}` : esc(e.details || '');
              return `<div class="tl-item"><span class="ev-dot ${meta.cls}"></span>
                <div><div>${line}${e.round > 1 ? ` <span class="chip chip-mini">R${e.round}</span>` : ''}</div>
                ${meta.label && e.details && e.action !== 'memo_created' ? `<div class="activity-detail">“${esc(e.details)}”</div>` : ''}
                <div class="muted small">${fmtDateTime(e.created_at)}</div></div></div>`;
            }).join('')}
          </div>
        </div>
      </div>
    </div>`;

  function decideButtonsHtml(type) {
    const actingFor = v.acting_for ? `<div class="muted small" style="margin-bottom:6px">You are acting on behalf of <b>${esc(v.acting_for)}</b> (active delegation).</div>` : '';
    const buttons = type === 'approval'
      ? `<button class="btn btn-success btn-sm" data-decide="approve">Approve</button>
         <button class="btn btn-warn btn-sm" data-decide="request_changes">Request changes</button>
         <button class="btn btn-danger btn-sm" data-decide="reject">Reject</button>`
      : `<button class="btn btn-success btn-sm" data-decide="acknowledge">Mark reviewed</button>
         <button class="btn btn-warn btn-sm" data-decide="request_changes">Request changes</button>`;
    return `<div class="decide-wrap">${actingFor}<div class="decide-row">${buttons}</div></div>`;
  }

  bindRowLinks(main);

  function refresh() { renderDetail(main, memoId, true); window.scrollTo(0, scrollY); }

  main.querySelectorAll('[data-decide]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const action = btn.dataset.decide;
      const meta = {
        approve: { title: 'Approve this memo?', cls: 'btn-success', label: 'Approve', ph: 'Optional note…', needNote: false },
        acknowledge: { title: 'Mark as reviewed?', cls: 'btn-success', label: 'Mark reviewed', ph: 'Optional note…', needNote: false },
        request_changes: { title: 'Request changes', cls: 'btn-warn', label: 'Request changes', ph: 'What needs to change? (required)', needNote: true },
        reject: { title: 'Reject this memo?', cls: 'btn-danger', label: 'Reject', ph: 'Why is this being rejected? (required)', needNote: true },
      }[action];
      const modal = openModal(`
        <h3>${esc(meta.title)}</h3>
        <textarea class="input" id="decision-note" rows="4" placeholder="${esc(meta.ph)}"></textarea>
        <div class="modal-actions">
          <button class="btn btn-ghost" data-close>Cancel</button>
          <button class="btn ${meta.cls}" id="decision-go">${esc(meta.label)}</button>
        </div>`);
      modal.querySelector('#decision-go').addEventListener('click', async () => {
        const note = modal.querySelector('#decision-note').value.trim();
        if (meta.needNote && !note) { toast('Please add a note explaining your decision', 'err'); return; }
        try {
          await api(`/memos/${memoId}/decide`, { method: 'POST', body: { action, note } });
          closeModal();
          toast(`Decision recorded: ${meta.label.toLowerCase()}`);
          refresh();
        } catch (err) { toast(err.message, 'err'); }
      });
    });
  });

  const commentForm = main.querySelector('#comment-form');
  if (commentForm) {
    commentForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = main.querySelector('#comment-input');
      const body = input.value.trim();
      if (!body) return;
      try {
        await api(`/memos/${memoId}/comments`, { method: 'POST', body: { body } });
        refresh();
      } catch (err) { toast(err.message, 'err'); }
    });
  }

  const submitBtn = main.querySelector('#btn-submit') || main.querySelector('#btn-resubmit');
  if (submitBtn) {
    submitBtn.addEventListener('click', async () => {
      const ok = await confirmDialog(m.status === 'draft'
        ? 'Submit this memo for review? The first participant will be asked to act.'
        : 'Resubmit this memo? The workflow restarts from step 1 and participants are notified.', { okLabel: m.status === 'draft' ? 'Submit' : 'Resubmit' });
      if (!ok) return;
      try { await api(`/memos/${memoId}/submit`, { method: 'POST' }); toast('Submitted for review'); refresh(); }
      catch (err) { toast(err.message, 'err'); }
    });
  }

  const deleteBtn = main.querySelector('#btn-delete');
  if (deleteBtn) {
    deleteBtn.addEventListener('click', async () => {
      const ok = await confirmDialog(`Delete draft ${m.ref_no}? This cannot be undone.`, { danger: true, okLabel: 'Delete draft' });
      if (!ok) return;
      try { await api(`/memos/${memoId}`, { method: 'DELETE' }); toast('Draft deleted'); location.hash = '#/memos'; }
      catch (err) { toast(err.message, 'err'); }
    });
  }

  const cancelBtn = main.querySelector('#btn-cancel');
  if (cancelBtn) {
    cancelBtn.addEventListener('click', async () => {
      const ok = await confirmDialog('Cancel this memo? Participants will be notified and the workflow stops.', { danger: true, okLabel: 'Cancel memo' });
      if (!ok) return;
      try { await api(`/memos/${memoId}/cancel`, { method: 'POST' }); toast('Memo cancelled'); refresh(); }
      catch (err) { toast(err.message, 'err'); }
    });
  }

  const attachBtn = main.querySelector('#attach-btn');
  if (attachBtn) {
    const input = main.querySelector('#attach-input');
    attachBtn.addEventListener('click', () => input.click());
    input.addEventListener('change', async () => {
      if (!input.files.length) return;
      const fd = new FormData();
      for (const f of input.files) fd.append('files', f);
      try {
        await api(`/memos/${memoId}/attachments`, { method: 'POST', body: fd });
        toast('File(s) attached');
        refresh();
      } catch (err) { toast(err.message, 'err'); }
    });
    main.querySelectorAll('[data-del-attach]').forEach((b) => {
      b.addEventListener('click', async () => {
        const ok = await confirmDialog('Remove this attachment?', { danger: true, okLabel: 'Remove' });
        if (!ok) return;
        try { await api(`/memos/${memoId}/attachments/${b.dataset.delAttach}`, { method: 'DELETE' }); refresh(); }
        catch (err) { toast(err.message, 'err'); }
      });
    });
  }
}

// ---------- print / PDF export view (spec §20) --------------------------------

export async function memoPrintView(main, match) {
  const d = await api(`/memos/${match[1]}`);
  const m = d.memo;
  const org = state.me.org;
  const stepLine = (s) => `
    <tr><td>${s.step_order}</td><td>${esc(s.user_name)}</td><td>${esc(ACTION_LABELS[s.action_type] || s.action_type)}</td>
    <td>${esc({ approved: 'Approved', acknowledged: 'Reviewed', rejected: 'Rejected', changes_requested: 'Changes requested', pending: 'Pending', unstarted: 'Queued', cancelled: 'Cancelled' }[s.status] || s.status)}</td>
    <td>${s.acted_at ? fmtDateTime(s.acted_at) : '—'}</td>
    <td>${s.note ? esc(s.note) : '—'}</td></tr>`;
  const commentLine = (c) => `<div class="pv-comment"><b>${esc(c.user_name)}</b> — ${fmtDateTime(c.created_at)}<div>${esc(c.body)}</div></div>`;

  main.innerHTML = `
    <div class="print-wrap no-print-bar">
      <div class="print-actions no-print">
        <button class="btn btn-primary" onclick="window.print()">Print / Save as PDF</button>
        <a class="btn btn-ghost" href="#/memos/${m.id}">Back to memo</a>
      </div>
      <div class="print-doc">
        <header class="pv-head">
          ${org.logo_url ? `<img src="${esc(org.logo_url)}" alt="">` : ''}
          <div><div class="pv-org">${esc(org.name)}</div>
          <div class="pv-org-sub">${esc([org.contact_email, org.contact_phone, org.address].filter(Boolean).join(' · ') || '')}</div></div>
          <div class="pv-status pv-${esc(m.status)}">${esc({ approved: 'APPROVED', rejected: 'REJECTED', draft: 'DRAFT', in_review: 'IN REVIEW', changes_requested: 'CHANGES REQUESTED', cancelled: 'CANCELLED' }[m.status] || m.status.toUpperCase())}</div>
        </header>
        <h1 class="pv-title">${esc(m.title)}</h1>
        <table class="pv-meta">
          <tr><th>Memo number</th><td class="mono">${esc(m.ref_no)}</td><th>Author</th><td>${esc(d.creator.name)} (${esc(d.creator.job_title || d.creator.email)})</td></tr>
          <tr><th>Department</th><td>${esc(m.department_name || '—')}</td><th>Category</th><td>${esc(m.category_name || '—')}</td></tr>
          <tr><th>Priority</th><td>${esc(m.priority)}</td><th>Created</th><td>${fmtDateTime(m.created_at)}</td></tr>
          <tr><th>Submitted</th><td>${m.submitted_at ? fmtDateTime(m.submitted_at) : '—'}</td><th>Round</th><td>${m.round}</td></tr>
        </table>
        <h3>Memo body</h3>
        <div class="pv-body">${m.body ? esc(m.body) : '—'}</div>
        ${d.attachments.length ? `<h3>Attachments</h3><ul class="pv-list">${d.attachments.map((a) => `<li>${esc(a.original_name)} (${fmtSize(a.size)}, uploaded by ${esc(a.uploaded_by_name || '')} ${fmtDate(a.created_at)})</li>`).join('')}</ul>` : ''}
        <h3>Workflow participants &amp; approval history</h3>
        <table class="pv-table">
          <thead><tr><th>#</th><th>Participant</th><th>Required action</th><th>Status</th><th>Date / time</th><th>Note</th></tr></thead>
          <tbody>${d.steps.map(stepLine).join('')}</tbody>
        </table>
        ${d.comments.length ? `<h3>Comments (${d.comments.length})</h3>${d.comments.map(commentLine).join('')}` : ''}
        <h3>Activity history</h3>
        <table class="pv-table">
          <thead><tr><th>Date / time</th><th>User</th><th>Action</th><th>Details</th></tr></thead>
          <tbody>${[...d.events].reverse().map((e) => `<tr><td>${fmtDateTime(e.created_at)}</td><td>${esc(e.actor_name)}</td><td>${esc((EVENT_META[e.action] || { label: e.action }).label || e.action)}</td><td>${e.details ? esc(e.details) : '—'}</td></tr>`).join('')}</tbody>
        </table>
        <footer class="pv-foot">Generated ${fmtDateTime(new Date().toISOString())} · Inter-Office Memo Management System</footer>
      </div>
    </div>`;
}
