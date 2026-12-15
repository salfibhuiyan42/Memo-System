import { api } from '../api.js';
import { state } from '../state.js';
import {
  esc, fmtDate, fmtDateTime, timeAgo, statusBadge, roleBadge, userStatusBadge, avatar,
  toast, openModal, closeModal, confirmDialog, emptyState, debounce, EVENT_META,
} from '../ui.js';

const STATUS_LABELS = { draft: 'Draft', in_review: 'In Review', changes_requested: 'Changes Requested', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled' };

// ---------- departments -----------------------------------------------------

export async function departmentsView(main) {
  const depts = await api('/departments');
  main.innerHTML = `
    <div class="page-head">
      <div><h2>Departments</h2><p class="muted">Structure of ${esc(state.me.org.name)}. Users belong to departments; memos can reference them.</p></div>
      <button class="btn btn-primary" id="add-dept">New Department</button>
    </div>
    <div class="card">
      ${depts.length ? `<table class="table">
        <thead><tr><th>Name</th><th>Description</th><th class="center">Members</th><th>Status</th><th>Created</th><th class="right">Actions</th></tr></thead>
        <tbody>${depts.map((d) => `
          <tr>
            <td><b>${esc(d.name)}</b></td>
            <td class="muted">${esc(d.description || '—')}</td>
            <td class="center">${d.member_count}</td>
            <td>${d.status === 'active' ? '<span class="badge st-approved">Active</span>' : '<span class="badge st-cancelled">Deactivated</span>'}</td>
            <td class="muted">${fmtDate(d.created_at)}</td>
            <td class="right"><button class="btn btn-outline btn-sm" data-edit="${d.id}" data-name="${esc(d.name)}" data-desc="${esc(d.description || '')}" data-status="${d.status}">Edit</button>
            <button class="btn btn-ghost danger btn-sm" data-del="${d.id}" data-name="${esc(d.name)}">Delete</button></td>
          </tr>`).join('')}</tbody></table>`
      : emptyState('🏛', 'No departments yet', 'Create departments to group your users.')}
    </div>`;

  function deptModal(dept) {
    const modal = openModal(`
      <h3>${dept ? 'Edit department' : 'New department'}</h3>
      <label class="field"><span>Name *</span><input class="input" id="dept-name" maxlength="100" value="${esc(dept?.name || '')}" placeholder="e.g. Engineering"></label>
      <label class="field"><span>Description</span><textarea class="input" id="dept-desc" rows="2" maxlength="300">${esc(dept?.description || '')}</textarea></label>
      ${dept ? `<label class="field"><span>Status</span><select class="input" id="dept-status">
        <option value="active" ${dept.status === 'active' ? 'selected' : ''}>Active</option>
        <option value="inactive" ${dept.status === 'inactive' ? 'selected' : ''}>Deactivated (hidden from pickers, history kept)</option>
      </select></label>` : ''}
      <div class="modal-actions">
        <button class="btn btn-ghost" data-close>Cancel</button>
        <button class="btn btn-primary" id="dept-save">${dept ? 'Save' : 'Create'}</button>
      </div>`);
    modal.querySelector('#dept-save').addEventListener('click', async () => {
      const name = modal.querySelector('#dept-name').value.trim();
      const description = modal.querySelector('#dept-desc').value.trim();
      const statusSel = modal.querySelector('#dept-status');
      if (!name) { toast('Name is required', 'err'); return; }
      try {
        if (dept) await api(`/departments/${dept.id}`, { method: 'PUT', body: { name, description, status: statusSel ? statusSel.value : 'active' } });
        else await api('/departments', { method: 'POST', body: { name, description } });
        closeModal(); toast(dept ? 'Department updated' : 'Department created'); departmentsView(main);
      } catch (err) { toast(err.message, 'err'); }
    });
  }

  main.querySelector('#add-dept').addEventListener('click', () => deptModal(null));
  main.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () =>
    deptModal({ id: Number(b.dataset.edit), name: b.dataset.name, description: b.dataset.desc, status: b.dataset.status })));
  main.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    const ok = await confirmDialog(`Delete department "${b.dataset.name}"? Assigned users will keep their accounts but lose the department.`, { danger: true, okLabel: 'Delete' });
    if (!ok) return;
    try { await api(`/departments/${b.dataset.del}`, { method: 'DELETE' }); toast('Department deleted'); departmentsView(main); }
    catch (err) { toast(err.message, 'err'); }
  }));
}

// ---------- users ------------------------------------------------------------

export async function usersView(main) {
  const [users, depts] = await Promise.all([api('/users?all=1'), api('/departments')]);
  state.usersCache = null; // invalidate the form-picker cache
  const filter = { status: '' };

  main.innerHTML = `
    <div class="page-head">
      <div><h2>Users</h2><p class="muted">People in ${esc(state.me.org.name)} — roles, departments and access.</p></div>
      <button class="btn btn-primary" id="add-user">Add / Invite User</button>
    </div>
    <div class="list-toolbar">
      <div class="tabs" id="user-tabs">
        <button class="tab active" data-f="">All</button>
        <button class="tab" data-f="active">Active</button>
        <button class="tab" data-f="invited">Invited</button>
        <button class="tab" data-f="inactive">Deactivated</button>
      </div>
    </div>
    <div class="card"><div id="user-list"></div></div>`;

  function renderList() {
    const rows = users.filter((u) => !filter.status || u.status === filter.status);
    main.querySelector('#user-list').innerHTML = rows.length ? `<table class="table">
      <thead><tr><th>User</th><th>Email</th><th>Department</th><th>Role</th><th>Status</th><th class="right">Actions</th></tr></thead>
      <tbody>${rows.map((u) => `
        <tr>
          <td><div class="user-cell">${avatar(u.name, 30)}<div><b>${esc(u.name)}</b>${u.job_title ? `<div class="muted small">${esc(u.job_title)}</div>` : ''}</div></div></td>
          <td class="muted">${esc(u.email)}</td>
          <td>${esc(u.department_name || '—')}</td>
          <td>${roleBadge(u.role)}</td>
          <td>${userStatusBadge(u.status)}${u.status === 'invited' && u.invite_token ? `<div class="small"><a href="#" data-invite="${u.invite_token}">copy invite link</a></div>` : ''}</td>
          <td class="right">
            <button class="btn btn-outline btn-sm" data-edit="${u.id}">Edit</button>
            ${u.id !== state.me.user.id ? (u.status === 'inactive'
              ? `<button class="btn btn-ghost btn-sm" data-toggle="${u.id}" data-to="active">Activate</button>`
              : `<button class="btn btn-ghost danger btn-sm" data-toggle="${u.id}" data-to="inactive">Deactivate</button>`) : ''}
          </td>
        </tr>`).join('')}</tbody></table>` : emptyState('👥', 'No users match');
    main.querySelectorAll('[data-invite]').forEach((a) => a.addEventListener('click', (e) => {
      e.preventDefault();
      navigator.clipboard?.writeText(`${location.origin}/#/accept-invite?token=${a.dataset.invite}`);
      toast('Invite link copied to clipboard');
    }));
    main.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () =>
      userModal(users.find((u) => u.id === Number(b.dataset.edit)))));
    main.querySelectorAll('[data-toggle]').forEach((b) => b.addEventListener('click', async () => {
      try {
        await api(`/users/${b.dataset.toggle}`, { method: 'PUT', body: { status: b.dataset.to } });
        const u = users.find((x) => x.id === Number(b.dataset.toggle));
        u.status = b.dataset.to;
        toast(b.dataset.to === 'active' ? 'User activated' : 'User deactivated');
        renderList();
      } catch (err) { toast(err.message, 'err'); }
    }));
  }

  function deptOptions(selectedId) {
    return `<option value="">— No department —</option>` +
      depts.map((d) => `<option value="${d.id}" ${String(d.id) === String(selectedId || '') ? 'selected' : ''}>${esc(d.name)}</option>`).join('');
  }

  function userModal(u) {
    const modal = openModal(`
      <h3>${u ? `Edit ${esc(u.name)}` : 'Add a user'}</h3>
      ${u ? `
        <label class="field"><span>Name</span><input class="input" id="u-name" value="${esc(u.name)}" maxlength="120"></label>
        <div class="field-row">
          <label class="field"><span>Role</span><select class="input" id="u-role">
            <option value="member" ${u.role === 'member' ? 'selected' : ''}>Member</option>
            <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>Administrator</option></select></label>
          <label class="field"><span>Department</span><select class="input" id="u-dept">${deptOptions(u.department_id)}</select></label>
        </div>
        <label class="field"><span>Job title</span><input class="input" id="u-title" value="${esc(u.job_title || '')}" maxlength="120"></label>
        ${u.status !== 'invited' ? `<label class="field"><span>Status</span><select class="input" id="u-status">
          <option value="active" ${u.status === 'active' ? 'selected' : ''}>Active</option>
          <option value="inactive" ${u.status === 'inactive' ? 'selected' : ''}>Deactivated</option></select></label>` : ''}
        <label class="field"><span>Reset password <em class="muted">(optional, min 8 chars)</em></span><input class="input" id="u-pass" type="text" placeholder="Leave blank to keep current"></label>
        ${u.status === 'active' ? '<button class="btn btn-outline btn-sm" id="u-reset-link" type="button">Create password reset link</button>' : ''}
        <div class="modal-actions">
          <button class="btn btn-ghost" data-close>Cancel</button>
          <button class="btn btn-primary" id="u-save">Save</button>
        </div>` : `
        <div class="tabs modal-tabs">
          <button class="tab active" data-mode="create">Create with password</button>
          <button class="tab" data-mode="invite">Invite by link</button>
        </div>
        <label class="field"><span>Full name *</span><input class="input" id="u-name" maxlength="120" placeholder="Jordan Smith"></label>
        <label class="field"><span>Email *</span><input class="input" id="u-email" type="email" placeholder="jordan@acme.test"></label>
        <div class="field-row">
          <label class="field"><span>Role</span><select class="input" id="u-role">
            <option value="member" selected>Member</option><option value="admin">Administrator</option></select></label>
          <label class="field"><span>Department</span><select class="input" id="u-dept">${deptOptions(null)}</select></label>
        </div>
        <label class="field"><span>Job title</span><input class="input" id="u-title" maxlength="120"></label>
        <div id="create-only">
          <label class="field"><span>Password * <em class="muted">(min 8 chars)</em></span><input class="input" id="u-pass" type="text" placeholder="Temporary password"></label>
        </div>
        <div class="modal-actions">
          <button class="btn btn-ghost" data-close>Cancel</button>
          <button class="btn btn-primary" id="u-save">Create user</button>
        </div>`}
    `);

    let mode = 'create';
    const tabs = modal.querySelector('.modal-tabs');
    if (tabs) {
      tabs.addEventListener('click', (e) => {
        const t = e.target.closest('.tab');
        if (!t) return;
        mode = t.dataset.mode;
        tabs.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
        modal.querySelector('#create-only').style.display = mode === 'create' ? '' : 'none';
        modal.querySelector('#u-save').textContent = mode === 'create' ? 'Create user' : 'Create invite';
      });
    }

    modal.querySelector('#u-reset-link')?.addEventListener('click', async () => {
      try {
        const { reset_link: link } = await api(`/users/${u.id}/reset-link`, { method: 'POST' });
        const m2 = openModal(`
          <h3>Password reset link</h3>
          <p class="muted">Give this only to <b>${esc(u.name)}</b> (${esc(u.email)}), after confirming it is really them. It works once and expires in 1 hour.</p>
          <textarea class="input" id="reset-link" rows="3" readonly>${esc(link)}</textarea>
          <div class="modal-actions">
            <button class="btn btn-ghost" data-close>Close</button>
            <button class="btn btn-primary" id="copy-reset">Copy link</button>
          </div>`);
        m2.querySelector('#reset-link').select();
        m2.querySelector('#copy-reset').addEventListener('click', () => {
          navigator.clipboard?.writeText(link);
          toast('Reset link copied');
        });
      } catch (err) { toast(err.message, 'err'); }
    });

    modal.querySelector('#u-save').addEventListener('click', async () => {
      try {
        if (u) {
          const body = {
            name: modal.querySelector('#u-name').value.trim(),
            role: modal.querySelector('#u-role').value,
            department_id: modal.querySelector('#u-dept').value || null,
            job_title: modal.querySelector('#u-title').value,
          };
          const statusSel = modal.querySelector('#u-status');
          if (statusSel) body.status = statusSel.value;
          const pass = modal.querySelector('#u-pass').value;
          if (pass) body.password = pass;
          const updated = await api(`/users/${u.id}`, { method: 'PUT', body });
          Object.assign(u, updated);
          closeModal(); toast('User updated'); renderList();
        } else {
          const payload = {
            mode, name: modal.querySelector('#u-name').value.trim(),
            email: modal.querySelector('#u-email').value.trim(),
            role: modal.querySelector('#u-role').value,
            department_id: modal.querySelector('#u-dept').value || null,
            job_title: modal.querySelector('#u-title').value,
          };
          if (mode === 'create') payload.password = modal.querySelector('#u-pass').value;
          const created = await api('/users', { method: 'POST', body: payload });
          users.push(created);
          closeModal();
          if (created.invite_link) {
            const m2 = openModal(`
              <h3>Invitation created</h3>
              <p class="muted">Share this link with <b>${esc(created.name)}</b> (${esc(created.email)}). Opening it lets them set their name and password.</p>
              <textarea class="input" id="invite-link" rows="3" readonly>${esc(created.invite_link)}</textarea>
              <div class="modal-actions">
                <button class="btn btn-ghost" data-close>Close</button>
                <button class="btn btn-primary" id="copy-invite">Copy link</button>
              </div>`);
            m2.querySelector('#invite-link').select();
            m2.querySelector('#copy-invite').addEventListener('click', () => {
              navigator.clipboard?.writeText(created.invite_link);
              toast('Invite link copied');
            });
          } else {
            toast(`User ${created.name} created`);
          }
          renderList();
        }
      } catch (err) { toast(err.message, 'err'); }
    });
  }

  main.querySelector('#add-user').addEventListener('click', () => userModal(null));
  main.querySelector('#user-tabs').addEventListener('click', (e) => {
    const t = e.target.closest('.tab');
    if (!t) return;
    filter.status = t.dataset.f;
    main.querySelectorAll('#user-tabs .tab').forEach((x) => x.classList.toggle('active', x === t));
    renderList();
  });

  renderList();
}

// ---------- memo categories (spec §14) ----------------------------------------

export async function categoriesView(main) {
  const cats = await api('/categories?all=1');

  main.innerHTML = `
    <div class="page-head">
      <div><h2>Memo categories</h2><p class="muted">Classify memos (e.g. Administrative, Financial, Procurement, HR). Inactive categories stay on historical memos but disappear from the picker.</p></div>
      <button class="btn btn-primary" id="add-cat">New Category</button>
    </div>
    <div class="card">
      ${cats.length ? `<table class="table">
        <thead><tr><th>Name</th><th>Description</th><th class="center">Memos</th><th>Status</th><th class="right">Actions</th></tr></thead>
        <tbody>${cats.map((c) => `
          <tr>
            <td><b>${esc(c.name)}</b></td>
            <td class="muted">${esc(c.description || '—')}</td>
            <td class="center">${c.memo_count}</td>
            <td>${c.active ? '<span class="badge st-approved">Active</span>' : '<span class="badge st-cancelled">Inactive</span>'}</td>
            <td class="right"><button class="btn btn-outline btn-sm" data-edit="${c.id}">Edit</button>
            <button class="btn btn-ghost danger btn-sm" data-del="${c.id}" data-name="${esc(c.name)}">Delete</button></td>
          </tr>`).join('')}</tbody></table>`
      : emptyState('🏷', 'No categories yet')}
    </div>`;

  function catModal(cat) {
    const modal = openModal(`
      <h3>${cat ? 'Edit category' : 'New category'}</h3>
      <label class="field"><span>Name *</span><input class="input" id="c-name" maxlength="100" value="${esc(cat?.name || '')}" placeholder="e.g. Procurement"></label>
      <label class="field"><span>Description</span><input class="input" id="c-desc" maxlength="300" value="${esc(cat?.description || '')}"></label>
      ${cat ? `<label class="check"><input type="checkbox" id="c-active" ${cat.active ? 'checked' : ''}> Active (selectable when creating memos)</label>` : ''}
      <div class="modal-actions">
        <button class="btn btn-ghost" data-close>Cancel</button>
        <button class="btn btn-primary" id="c-save">${cat ? 'Save' : 'Create'}</button>
      </div>`);
    modal.querySelector('#c-save').addEventListener('click', async () => {
      const name = modal.querySelector('#c-name').value.trim();
      const description = modal.querySelector('#c-desc').value.trim();
      if (!name) { toast('Name is required', 'err'); return; }
      try {
        if (cat) await api(`/categories/${cat.id}`, { method: 'PUT', body: { name, description, active: modal.querySelector('#c-active').checked } });
        else await api('/categories', { method: 'POST', body: { name, description } });
        closeModal(); toast(cat ? 'Category updated' : 'Category created'); categoriesView(main);
      } catch (err) { toast(err.message, 'err'); }
    });
  }

  main.querySelector('#add-cat').addEventListener('click', () => catModal(null));
  main.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => catModal(cats.find((c) => c.id === Number(b.dataset.edit)))));
  main.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    const ok = await confirmDialog(`Delete category "${b.dataset.name}"? Memos keep their text; the category reference is removed.`, { danger: true, okLabel: 'Delete' });
    if (!ok) return;
    try { await api(`/categories/${b.dataset.del}`, { method: 'DELETE' }); toast('Category deleted'); categoriesView(main); }
    catch (err) { toast(err.message, 'err'); }
  }));
}

// ---------- workflow templates (spec §15) ----------------------------------------

export async function templatesView(main) {
  const templates = await api('/templates?all=1');

  main.innerHTML = `
    <div class="page-head">
      <div><h2>Workflow templates</h2><p class="muted">Reusable approval sequences. Authors pick a template when creating a memo, then assign a user to each position.</p></div>
      <button class="btn btn-primary" id="add-tpl">New Template</button>
    </div>
    <div class="card">
      ${templates.length ? `<table class="table">
        <thead><tr><th>Name</th><th>Sequence</th><th>Status</th><th class="right">Actions</th></tr></thead>
        <tbody>${templates.map((t) => `
          <tr>
            <td><b>${esc(t.name)}</b>${t.description ? `<div class="muted small">${esc(t.description)}</div>` : ''}</td>
            <td class="muted small">${t.steps.map((s) => `${esc(s.label)} <span class="chip chip-mini">${s.action_type === 'review' ? 'review' : 'approve'}</span>`).join(' <b>→</b> ')}</td>
            <td>${t.active ? '<span class="badge st-approved">Active</span>' : '<span class="badge st-cancelled">Inactive</span>'}</td>
            <td class="right"><button class="btn btn-outline btn-sm" data-edit="${t.id}">Edit</button>
            <button class="btn btn-ghost danger btn-sm" data-del="${t.id}" data-name="${esc(t.name)}">Delete</button></td>
          </tr>`).join('')}</tbody></table>`
      : emptyState('🧩', 'No templates yet', 'Create sequences like Employee → Manager → HR.')}
    </div>`;

  function tplModal(tpl) {
    const steps = tpl ? tpl.steps.map((s) => ({ ...s })) : [{ label: '', action_type: 'approval' }];
    const modal = openModal(`
      <h3>${tpl ? 'Edit template' : 'New template'}</h3>
      <label class="field"><span>Name *</span><input class="input" id="t-name" maxlength="120" value="${esc(tpl?.name || '')}" placeholder="e.g. Purchase Request"></label>
      <label class="field"><span>Description</span><input class="input" id="t-desc" maxlength="300" value="${esc(tpl?.description || '')}"></label>
      <div class="field"><span>Positions (in order) *</span><div id="t-steps"></div>
        <button type="button" class="btn btn-outline btn-sm" id="t-add" style="margin-top:6px">+ Add position</button></div>
      ${tpl ? `<label class="check"><input type="checkbox" id="t-active" ${tpl.active ? 'checked' : ''}> Active</label>` : ''}
      <div class="modal-actions">
        <button class="btn btn-ghost" data-close>Cancel</button>
        <button class="btn btn-primary" id="t-save">${tpl ? 'Save' : 'Create'}</button>
      </div>`, { wide: true });

    const box = modal.querySelector('#t-steps');
    const renderSteps = () => {
      box.innerHTML = steps.map((s, i) => `
        <div class="step-row">
          <div class="step-num">${i + 1}</div>
          <input class="input" data-ts="${i}" data-f="label" maxlength="120" placeholder="Position label (e.g. Department Head)" value="${esc(s.label)}">
          <select class="input" data-ts="${i}" data-f="action_type">
            <option value="approval" ${s.action_type === 'approval' ? 'selected' : ''}>Approval step</option>
            <option value="review" ${s.action_type === 'review' ? 'selected' : ''}>Review step</option>
          </select>
          <div class="step-controls"><button class="btn-icon danger" data-ts-del="${i}">×</button></div>
        </div>`).join('');
    };
    renderSteps();
    box.addEventListener('input', (e) => {
      const i = Number(e.target.dataset.ts);
      if (e.target.dataset.f) steps[i][e.target.dataset.f] = e.target.value;
    });
    box.addEventListener('change', (e) => {
      const i = Number(e.target.dataset.ts);
      if (e.target.dataset.f) steps[i][e.target.dataset.f] = e.target.value;
    });
    box.addEventListener('click', (e) => {
      const del = e.target.closest('[data-ts-del]');
      if (del) { steps.splice(Number(del.dataset.tsDel), 1); renderSteps(); }
    });
    modal.querySelector('#t-add').addEventListener('click', () => { if (steps.length < 10) { steps.push({ label: '', action_type: 'approval' }); renderSteps(); } });

    modal.querySelector('#t-save').addEventListener('click', async () => {
      const name = modal.querySelector('#t-name').value.trim();
      if (!name) { toast('Name is required', 'err'); return; }
      if (!steps.length) { toast('Add at least one position', 'err'); return; }
      const body = {
        name,
        description: modal.querySelector('#t-desc').value.trim(),
        steps: steps.map((s) => ({ label: s.label, action_type: s.action_type })),
      };
      const activeSel = modal.querySelector('#t-active');
      if (activeSel) body.active = activeSel.checked;
      try {
        if (tpl) await api(`/templates/${tpl.id}`, { method: 'PUT', body });
        else await api('/templates', { method: 'POST', body });
        closeModal(); toast(tpl ? 'Template updated' : 'Template created'); templatesView(main);
      } catch (err) { toast(err.message, 'err'); }
    });
  }

  main.querySelector('#add-tpl').addEventListener('click', () => tplModal(null));
  main.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => tplModal(templates.find((t) => t.id === Number(b.dataset.edit)))));
  main.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    const ok = await confirmDialog(`Delete template "${b.dataset.name}"?`, { danger: true, okLabel: 'Delete' });
    if (!ok) return;
    try { await api(`/templates/${b.dataset.del}`, { method: 'DELETE' }); toast('Template deleted'); templatesView(main); }
    catch (err) { toast(err.message, 'err'); }
  }));
}

// ---------- reports (spec §19) -----------------------------------------------------

export async function reportsView(main) {
  const [departments, categories] = await Promise.all([api('/departments'), api('/categories?all=1')]);
  const filters = { from: '', to: '', department_id: '', category_id: '', status: '' };

  main.innerHTML = `
    <div class="page-head"><div><h2>Reports</h2><p class="muted">Organization-level statistics. Filter by date range, department, category or status.</p></div></div>
    <div class="list-toolbar">
      <label class="filter-date">From <input type="date" id="r-from" class="input"></label>
      <label class="filter-date">To <input type="date" id="r-to" class="input"></label>
      <select id="r-dept" class="input select"><option value="">All departments</option>${departments.map((d) => `<option value="${d.id}">${esc(d.name)}</option>`).join('')}</select>
      <select id="r-cat" class="input select"><option value="">All categories</option>${categories.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select>
      <select id="r-status" class="input select"><option value="">All statuses</option>
        ${['draft', 'in_review', 'changes_requested', 'approved', 'rejected', 'cancelled'].map((s) => `<option value="${s}">${STATUS_LABELS[s]}</option>`).join('')}</select>
    </div>
    <div id="report-body"></div>`;

  async function load() {
    const qs = new URLSearchParams(Object.entries(filters).filter(([, v]) => v));
    const r = await api(`/reports?${qs}`);
    const rows = Object.entries(r.by_status);
    main.querySelector('#report-body').innerHTML = `
      <div class="stat-grid">
        <div class="stat stat-warn"><div class="stat-value">${r.pending_approvals}</div><div class="stat-label">Pending approvals</div></div>
        <div class="stat stat-blue"><div class="stat-value">${r.pending_reviews}</div><div class="stat-label">Pending reviews</div></div>
        <div class="stat stat-violet"><div class="stat-value">${r.urgent_open}</div><div class="stat-label">Open urgent memos</div></div>
        <div class="stat stat-green"><div class="stat-value">${r.avg_completion_hours == null ? '—' : `${r.avg_completion_hours}h`}</div><div class="stat-label">Avg. completion time</div></div>
      </div>
      <div class="dash-grid">
        <div class="card pad">
          <h3 class="card-title">Memos by status</h3>
          <table class="table"><tbody>${rows.length ? rows.map(([s, c]) => `<tr><td>${statusBadge(s)}</td><td class="right"><b>${c}</b></td></tr>`).join('') : '<tr><td class="muted">No memos in range</td></tr>'}</tbody></table>
          <div class="org-quick-stats">
            <div class="org-stat"><span>Completed</span><b>${r.completed_total}</b></div>
            <div class="org-stat"><span>Rejected</span><b>${r.rejected_total}</b></div>
            <div class="org-stat"><span>Change requests open</span><b>${r.changes_total}</b></div>
          </div>
        </div>
        <div class="card pad">
          <h3 class="card-title">Memos by department</h3>
          <table class="table"><tbody>${r.by_department.length ? r.by_department.map((x) => `<tr><td>${esc(x.name)}</td><td class="right"><b>${x.count}</b></td></tr>`).join('') : '<tr><td class="muted">No data</td></tr>'}</tbody></table>
        </div>
        <div class="card pad">
          <h3 class="card-title">Memos by category</h3>
          <table class="table"><tbody>${r.by_category.length ? r.by_category.map((x) => `<tr><td>${esc(x.name)}</td><td class="right"><b>${x.count}</b></td></tr>`).join('') : '<tr><td class="muted">No data</td></tr>'}</tbody></table>
        </div>
      </div>`;
  }

  for (const [id, key] of [['r-from', 'from'], ['r-to', 'to'], ['r-dept', 'department_id'], ['r-cat', 'category_id'], ['r-status', 'status']]) {
    main.querySelector(`#${id}`).addEventListener('change', (e) => { filters[key] = e.target.value; load(); });
  }
  await load();
}

// ---------- audit log (spec §18) ----------------------------------------------------

export async function auditView(main) {
  const filters = { action: '', actor: '', from: '', to: '' };
  let actions = [];

  main.innerHTML = `
    <div class="page-head"><div><h2>Audit log</h2><p class="muted">Immutable record of significant system events for ${esc(state.me.org.name)}.</p></div></div>
    <div class="list-toolbar">
      <select id="a-action" class="input select"><option value="">All event types</option></select>
      <input id="a-actor" class="input search" placeholder="Filter by user…">
      <label class="filter-date">From <input type="date" id="a-from" class="input"></label>
      <label class="filter-date">To <input type="date" id="a-to" class="input"></label>
    </div>
    <div class="card"><div id="audit-list"></div></div>`;

  async function load() {
    const qs = new URLSearchParams(Object.entries(filters).filter(([, v]) => v));
    const r = await api(`/audit?${qs}`);
    actions = r.actions;
    const sel = main.querySelector('#a-action');
    if (sel.options.length <= 1) {
      sel.innerHTML = '<option value="">All event types</option>' + actions.map((a) => `<option value="${esc(a)}">${esc(a.replace(/_/g, ' '))}</option>`).join('');
      sel.value = filters.action || '';
    }
    main.querySelector('#audit-list').innerHTML = r.items.length ? `<table class="table">
      <thead><tr><th>When</th><th>User</th><th>Event</th><th>Description</th><th>Related memo</th></tr></thead>
      <tbody>${r.items.map((e) => {
        const meta = EVENT_META[e.action] || { label: e.action.replace(/_/g, ' '), cls: 'ev-neutral' };
        return `<tr>
          <td class="muted" style="white-space:nowrap">${fmtDateTime(e.created_at)}</td>
          <td><b>${esc(e.actor_name)}</b></td>
          <td><span class="ev-dot ${meta.cls}" style="display:inline-block;margin-right:6px"></span>${esc(e.action.replace(/_/g, ' '))}</td>
          <td class="muted">${esc(e.details || '—')}</td>
          <td>${e.memo_id ? `<a class="mono small" href="#/memos/${e.memo_id}">${esc(e.ref_no || `#${e.memo_id}`)}</a>` : ''}</td>
        </tr>`;
      }).join('')}</tbody></table>` : emptyState('📜', 'No events match');
  }

  main.querySelector('#a-action').addEventListener('change', (e) => { filters.action = e.target.value; load(); });
  main.querySelector('#a-actor').addEventListener('input', debounce((e) => { filters.actor = e.target.value.trim(); load(); }, 250));
  main.querySelector('#a-from').addEventListener('change', (e) => { filters.from = e.target.value; load(); });
  main.querySelector('#a-to').addEventListener('change', (e) => { filters.to = e.target.value; load(); });
  await load();
}

// ---------- organization settings ---------------------------------------------

export async function orgView(main) {
  const admin = state.me.user.role === 'admin';
  const org = await api('/org');
  const cfg = org.config || {};

  main.innerHTML = `
    <div class="page-head"><div><h2>${esc(org.name)}</h2>
      <p class="muted">Organization identifier: <span class="mono">${esc(org.slug)}</span> · created ${fmtDate(org.created_at)}</p></div></div>
    <div class="detail-grid">
      <div class="card pad">
        <h3 class="card-title">${admin ? 'Organization profile' : 'About this organization'}</h3>
        ${admin ? `
        <form id="org-form">
          <label class="field"><span>Organization name</span><input class="input" id="o-name" value="${esc(org.name)}" maxlength="120"></label>
          <div class="field-row">
            <label class="field"><span>Contact email</span><input class="input" id="o-email" value="${esc(org.contact_email || '')}"></label>
            <label class="field"><span>Contact phone</span><input class="input" id="o-phone" value="${esc(org.contact_phone || '')}"></label>
          </div>
          <label class="field"><span>Address</span><input class="input" id="o-address" value="${esc(org.address || '')}"></label>
          <h3 class="card-title" style="margin-top:18px">Memo configuration</h3>
          <div class="field-row">
            <label class="field"><span>Reference prefix</span><input class="input" id="o-prefix" value="${esc(cfg.ref_prefix || '')}" maxlength="20" placeholder="ACME"></label>
            <div></div>
          </div>
          <label class="check"><input type="checkbox" id="o-reqnote" ${cfg.require_note ? 'checked' : ''}> Require a note with every approval decision</label>
          <label class="check"><input type="checkbox" id="o-membercreate" ${cfg.members_can_create !== false ? 'checked' : ''}> Allow members (non-admins) to create memos</label>
          <div class="form-actions"><button class="btn btn-primary" type="submit">Save settings</button></div>
        </form>` : `
        <div class="org-profile">
          <div class="org-row"><span class="muted">Identifier</span><b class="mono">${esc(org.slug)}</b></div>
          <div class="org-row"><span class="muted">Contact email</span><b>${esc(org.contact_email || '—')}</b></div>
          <div class="org-row"><span class="muted">Contact phone</span><b>${esc(org.contact_phone || '—')}</b></div>
          <div class="org-row"><span class="muted">Address</span><b>${esc(org.address || '—')}</b></div>
          <div class="org-row"><span class="muted">Memo references</span><b class="mono">${esc(cfg.ref_prefix || org.slug)}-MEMO-${new Date().getFullYear()}-####</b></div>
        </div>`}
      </div>
      ${admin ? `
      <div class="card pad">
        <h3 class="card-title">Logo</h3>
        <div class="logo-preview">${org.logo_url ? `<img src="${esc(org.logo_url)}" alt="Organization logo">` : `<span class="org-mark big">${esc(org.name[0])}</span>`}</div>
        <input type="file" id="logo-input" accept="image/png,image/jpeg,image/gif,image/webp" hidden>
        <button class="btn btn-outline btn-sm" id="logo-btn">${org.logo_url ? 'Replace logo' : 'Upload logo'}</button>
        <span class="muted small"> PNG/JPEG/GIF/WebP · max 2 MB</span>
      </div>` : ''}
    </div>`;

  if (admin) {
    main.querySelector('#org-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/org', {
          method: 'PUT',
          body: {
            name: main.querySelector('#o-name').value.trim(),
            contact_email: main.querySelector('#o-email').value.trim(),
            contact_phone: main.querySelector('#o-phone').value.trim(),
            address: main.querySelector('#o-address').value.trim(),
            config: {
              ref_prefix: main.querySelector('#o-prefix').value.trim(),
              require_note: main.querySelector('#o-reqnote').checked,
              members_can_create: main.querySelector('#o-membercreate').checked,
            },
          },
        });
        state.me.org = await api('/org');
        toast('Organization settings saved');
        orgView(main);
      } catch (err) { toast(err.message, 'err'); }
    });

    const logoBtn = main.querySelector('#logo-btn');
    if (logoBtn) {
      const input = main.querySelector('#logo-input');
      logoBtn.addEventListener('click', () => input.click());
      input.addEventListener('change', async () => {
        if (!input.files.length) return;
        const fd = new FormData();
        fd.append('logo', input.files[0]);
        try {
          const updated = await api('/org/logo', { method: 'POST', body: fd });
          state.me.org = updated;
          toast('Logo updated');
          orgView(main);
        } catch (err) { toast(err.message, 'err'); }
      });
    }
  }
}

// ---------- notifications ------------------------------------------------------

export async function notificationsView(main) {
  const data = await api('/notifications');

  main.innerHTML = `
    <div class="page-head">
      <div><h2>Notifications</h2><p class="muted">${data.unread ? `${data.unread} unread` : 'You are all caught up'}</p></div>
      ${data.unread ? '<button class="btn btn-outline" id="mark-all">Mark all as read</button>' : ''}
    </div>
    <div class="card">
      ${data.items.length ? data.items.map((n) => `
        <div class="notif ${n.read ? '' : 'notif-unread'}" data-id="${n.id}" ${n.memo_id ? `data-memo="${n.memo_id}"` : ''}>
          <span class="notif-dot"></span>
          <div class="notif-body">
            <div>${esc(n.message)}</div>
            <div class="muted small">${timeAgo(n.created_at)}${n.memo_ref_no ? ` · <span class="mono">${esc(n.memo_ref_no)}</span>` : ''}</div>
          </div>
        </div>`).join('') : emptyState('🔔', 'No notifications', 'Approvals, comments and rejections will show up here.')}
    </div>`;

  main.querySelectorAll('.notif[data-memo]').forEach((el) => {
    el.addEventListener('click', async () => {
      if (!el.classList.contains('notif-unread')) { location.hash = `#/memos/${el.dataset.memo}`; return; }
      try { await api('/notifications/read', { method: 'POST', body: { ids: [Number(el.dataset.id)] } }); } catch { /* non-blocking */ }
      if (state.me) state.me.unread = Math.max(0, (state.me.unread || 1) - 1);
      location.hash = `#/memos/${el.dataset.memo}`;
    });
  });

  const markAll = main.querySelector('#mark-all');
  if (markAll) {
    markAll.addEventListener('click', async () => {
      await api('/notifications/read', { method: 'POST', body: { all: true } });
      if (state.me) state.me.unread = 0;
      notificationsView(main);
    });
  }
}
