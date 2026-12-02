import { api } from '../api.js';
import { state } from '../state.js';
import { setMe } from '../app.js';
import { mountTurnstile } from '../turnstile.js';
import { esc, fmtDate, fmtDateTime, roleBadge, toast, openModal, closeModal, confirmDialog, emptyState } from '../ui.js';

// ---------- my profile (spec §2.2) ------------------------------------------

export async function profileView(main) {
  const me = state.me.user;
  main.innerHTML = `
    <div class="page-head"><div><h2>My profile</h2><p class="muted">Your account information and security settings.</p></div></div>
    <div class="detail-grid">
      <div class="card pad">
        <h3 class="card-title">Profile information</h3>
        <form id="profile-form">
          <label class="field"><span>Full name</span><input class="input" id="p-name" maxlength="120" value="${esc(me.name)}"></label>
          <label class="field"><span>Designation / job title</span><input class="input" id="p-title" maxlength="120" value="${esc(me.job_title || '')}"></label>
          <div class="org-profile">
            <div class="org-row"><span class="muted">Email address</span><b>${esc(me.email)}</b></div>
            <div class="org-row"><span class="muted">Department</span><b>${esc(me.department_name || '—')}</b></div>
            <div class="org-row"><span class="muted">Role</span><b>${roleBadge(me.role)}</b></div>
            <div class="org-row"><span class="muted">Account status</span><b>${me.status === 'active' ? 'Active' : esc(me.status)}</b></div>
            <div class="org-row"><span class="muted">Member since</span><b>${fmtDate(me.created_at)}</b></div>
          </div>
          <p class="muted small">Email, department and role are managed by your organization administrator.</p>
          <div class="form-actions"><button class="btn btn-primary" type="submit">Save profile</button></div>
        </form>
      </div>
      <div class="card pad">
        <h3 class="card-title">Change password</h3>
        <form id="password-form">
          <label class="field"><span>Current password</span><input class="input" id="pw-current" type="password" autocomplete="current-password"></label>
          <label class="field"><span>New password <em class="muted">(min 8 chars)</em></span><input class="input" id="pw-new" type="password" autocomplete="new-password" minlength="8"></label>
          <label class="field"><span>Confirm new password</span><input class="input" id="pw-confirm" type="password" autocomplete="new-password"></label>
          <div class="form-actions"><button class="btn btn-outline" type="submit">Update password</button></div>
        </form>
      </div>
    </div>`;

  main.querySelector('#profile-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      setMe(await api('/auth/profile', {
        method: 'PUT',
        body: { name: main.querySelector('#p-name').value.trim(), job_title: main.querySelector('#p-title').value.trim() },
      }));
      toast('Profile updated');
    } catch (err) { toast(err.message, 'err'); }
  });

  main.querySelector('#password-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const current = main.querySelector('#pw-current').value;
    const next = main.querySelector('#pw-new').value;
    const confirm = main.querySelector('#pw-confirm').value;
    if (next !== confirm) { toast('New passwords do not match', 'err'); return; }
    try {
      await api('/auth/change-password', { method: 'POST', body: { current_password: current, new_password: next } });
      toast('Password updated');
      e.target.reset();
    } catch (err) { toast(err.message, 'err'); }
  });
}

// ---------- forgot / reset password (spec §2.2) --------------------------------

export async function forgotPasswordView(main) {
  main.innerHTML = `<div class="auth-card">
    <form id="forgot-form" class="auth-form">
      <h2 class="auth-h2">Reset a forgotten password</h2>
      <p class="muted">Enter your account email. A password-reset link will be generated.</p>
      <label class="field"><span>Email</span><input type="email" name="email" required placeholder="you@company.test"></label>
      <div class="turnstile" id="forgot-captcha"></div>
      <div class="form-error" id="fp-error" hidden></div>
      <button class="btn btn-primary btn-block" type="submit">Generate reset link</button>
    </form>
    <div id="fp-result" hidden>
      <p class="muted small">Email delivery is not configured in this environment, so the reset link is shown here. In production this link is emailed to the user.</p>
      <textarea class="input" id="fp-link" rows="3" readonly></textarea>
      <div class="form-actions"><a class="btn btn-primary" id="fp-go" href="#">Open reset link</a></div>
    </div>
    <div class="auth-alt"><a href="#/login">Back to sign in</a></div>
  </div>`;

  const captcha = mountTurnstile(main.querySelector('#forgot-captcha'), 'forgot');
  main.querySelector('#forgot-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = main.querySelector('#fp-error');
    errEl.hidden = true;
    try {
      const r = await api('/auth/forgot-password', { method: 'POST', body: { email: new FormData(e.target).get('email'), captcha: captcha.token() } });
      if (r.reset_link) {
        captcha.remove();
        main.querySelector('#forgot-form').hidden = true;
        main.querySelector('#fp-result').hidden = false;
        main.querySelector('#fp-link').value = r.reset_link;
        main.querySelector('#fp-go').href = r.reset_link;
      } else {
        captcha.reset();
        errEl.textContent = 'No reset link was generated for that email. Check the address (an administrator can also reset your password).';
        errEl.hidden = false;
      }
    } catch (err) { captcha.reset(); errEl.textContent = err.message; errEl.hidden = false; }
  });
}

export async function resetPasswordView(main) {
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const token = params.get('token') || '';
  main.innerHTML = `<div class="auth-card">
    <form id="reset-form" class="auth-form">
      <h2 class="auth-h2">Choose a new password</h2>
      <label class="field"><span>New password <em class="muted">(min 8 chars)</em></span><input type="password" name="password" required minlength="8"></label>
      <div class="form-error" id="rp-error" hidden></div>
      <button class="btn btn-primary btn-block" type="submit">Set password</button>
    </form>
    <div class="auth-alt"><a href="#/login">Back to sign in</a></div>
  </div>`;

  main.querySelector('#reset-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = main.querySelector('#rp-error');
    errEl.hidden = true;
    try {
      await api('/auth/reset-password', { method: 'POST', body: { token, password: new FormData(e.target).get('password') } });
      toast('Password updated — you can sign in now');
      location.hash = '#/login';
    } catch (err) { errEl.textContent = err.message; errEl.hidden = false; }
  });
}

// ---------- delegation (spec §16) ------------------------------------------------

export async function delegationsView(main) {
  const users = await api('/users');
  const load = async () => api('/delegations');
  let items = await load();

  function render() {
    const now = new Date().toISOString();
    const mine = items.filter((d) => d.principal_id === state.me.user.id);
    const onBehalf = items.filter((d) => d.delegate_id === state.me.user.id && d.status === 'active' && d.start_at <= now && d.end_at >= now);
    main.innerHTML = `
      <div class="page-head">
        <div><h2>Delegation</h2><p class="muted">Let a colleague act on your workflow steps while you are away. Their actions always record both names.</p></div>
        <button class="btn btn-primary" id="add-del">New delegation</button>
      </div>
      <div class="dash-grid">
        <div class="card pad">
          <h3 class="card-title">Delegations you granted</h3>
          ${mine.length ? table(mine) : emptyState('🤝', 'No active delegations', 'Delegate your approvals when you are on leave.')}
        </div>
        <div class="card pad">
          <h3 class="card-title">Delegated to you</h3>
          ${onBehalf.length ? `<div class="activity">${onBehalf.map((d) => `
            <div class="activity-item"><span class="ev-dot ev-blue"></span>
            <div class="activity-body"><div><b>${esc(d.principal_name)}</b> delegated their workflow actions to you</div>
            <div class="muted small">${esc(d.reason || 'No reason given')} · ${fmtDateTime(d.start_at)} → ${fmtDateTime(d.end_at)}</div></div></div>`).join('')}</div>`
          : emptyState('📭', 'Nothing delegated to you', 'When someone delegates to you, their pending steps become actionable here and on the memo page.')}
        </div>
      </div>`;

    function table(rows) {
      return `<table class="table"><thead><tr><th>Delegate</th><th>Period</th><th>Status</th><th class="right">Actions</th></tr></thead>
        <tbody>${rows.map((d) => `<tr>
          <td><b>${esc(d.delegate_name)}</b>${d.reason ? `<div class="muted small">${esc(d.reason)}</div>` : ''}</td>
          <td class="muted">${fmtDateTime(d.start_at)} →<br>${fmtDateTime(d.end_at)}</td>
          <td>${d.status === 'active'
            ? (d.covering_now ? '<span class="badge st-approved">Covering now</span>' : '<span class="badge st-review">Scheduled</span>')
            : '<span class="badge st-cancelled">Ended</span>'}</td>
          <td class="right">${d.status === 'active' ? `<button class="btn btn-ghost danger btn-sm" data-cancel="${d.id}">End</button>` : ''}</td>
        </tr>`).join('')}</tbody></table>`;
    }

    main.querySelectorAll('[data-cancel]').forEach((b) => b.addEventListener('click', async () => {
      const ok = await confirmDialog('End this delegation? The delegate will no longer be able to act for you.', { danger: true, okLabel: 'End delegation' });
      if (!ok) return;
      try { await api(`/delegations/${b.dataset.cancel}/cancel`, { method: 'POST' }); toast('Delegation ended'); items = await load(); render(); }
      catch (err) { toast(err.message, 'err'); }
    }));

    main.querySelector('#add-del').addEventListener('click', () => {
      const modal = openModal(`
        <h3>New delegation</h3>
        <label class="field"><span>Delegate to *</span>
          <select class="input" id="d-user">${users.filter((u) => u.id !== state.me.user.id).map((u) => `<option value="${u.id}">${esc(u.name)}${u.job_title ? ` — ${esc(u.job_title)}` : ''}</option>`).join('')}</select></label>
        <div class="field-row">
          <label class="field"><span>Start *</span><input class="input" id="d-start" type="datetime-local"></label>
          <label class="field"><span>End *</span><input class="input" id="d-end" type="datetime-local"></label>
        </div>
        <label class="field"><span>Reason</span><input class="input" id="d-reason" maxlength="300" placeholder="e.g. Annual leave"></label>
        <div class="modal-actions">
          <button class="btn btn-ghost" data-close>Cancel</button>
          <button class="btn btn-primary" id="d-save">Create delegation</button>
        </div>`);
      modal.querySelector('#d-save').addEventListener('click', async () => {
        try {
          await api('/delegations', {
            method: 'POST',
            body: {
              delegate_id: modal.querySelector('#d-user').value,
              start_at: modal.querySelector('#d-start').value,
              end_at: modal.querySelector('#d-end').value,
              reason: modal.querySelector('#d-reason').value,
            },
          });
          closeModal(); toast('Delegation created'); items = await load(); render();
        } catch (err) { toast(err.message, 'err'); }
      });
    });
  }

  render();
}
