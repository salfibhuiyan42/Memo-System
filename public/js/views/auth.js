import { api } from '../api.js';
import { setMe } from '../app.js';
import { state } from '../state.js';
import { esc, toast } from '../ui.js';

function authCard(inner) {
  return `<div class="auth-card">
    <div class="auth-brand">
      <span class="brand-mark"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 5h14M5 10h14M5 15h9"/></svg></span>
      <h1>Inter-Office Memos</h1>
      <p class="muted">Multi-tenant memo routing, review &amp; approval</p>
    </div>
    ${inner}
  </div>`;
}

export async function loginView(main) {
  if (state.me) { location.hash = '#/dashboard'; return; }
  main.classList.add('auth-center');
  main.innerHTML = `<div class="login4">
    <section class="login4-form">
      <span class="brand-mark"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 5h14M5 10h14M5 15h9"/></svg></span>
      <h2>Login</h2>
      <p class="login4-sub">Sign in to your Inter-Office Memos workspace</p>
      <form id="login-form">
        <input type="email" name="email" required autocomplete="email" placeholder="Email" aria-label="Email">
        <input type="password" name="password" required autocomplete="current-password" placeholder="Password" aria-label="Password">
        <a class="login4-forgot" href="#/forgot-password">Forgot password?</a>
        <div class="form-error" id="login-error" hidden></div>
        <button class="login4-btn" type="submit">LOGIN</button>
      </form>
      <details class="demo-box">
        <summary class="demo-title">Demo accounts <span class="muted">(password: <code>Password123!</code>)</span></summary>
        <button class="demo-item" data-email="alice@acme.test"><b>Alice Chen</b> — Acme Corp · Administrator</button>
        <button class="demo-item" data-email="bob@acme.test"><b>Bob Martinez</b> — Acme Corp · Member</button>
        <button class="demo-item" data-email="dave@acme.test"><b>Dave Kim</b> — Acme Corp · Member, has a memo awaiting approval</button>
        <button class="demo-item" data-email="frank@globex.test"><b>Frank Adeyemi</b> — Globex Industries · Administrator</button>
      </details>
      <p class="made-by">Made by <b>Salfi Bhuiyan</b></p>
    </section>
    <aside class="login4-hero">
      <h2>Hello there</h2>
      <p>New organization? Register it and start routing memos for review &amp; approval.</p>
      <a class="login4-ghost" href="#/register">SIGN UP</a>
    </aside>
  </div>`;

  main.querySelector('.demo-box').addEventListener('click', (e) => {
    const btn = e.target.closest('.demo-item');
    if (!btn) return;
    main.querySelector('[name=email]').value = btn.dataset.email;
    main.querySelector('[name=password]').value = 'Password123!';
  });

  main.querySelector('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = main.querySelector('#login-error');
    errEl.hidden = true;
    const fd = new FormData(e.target);
    try {
      setMe(await api('/auth/login', { method: 'POST', body: { email: fd.get('email'), password: fd.get('password') } }));
      location.hash = '#/dashboard';
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    }
  });
}

export async function registerView(main) {
  if (state.me) { location.hash = '#/dashboard'; return; }
  main.innerHTML = authCard(`
    <form id="reg-form" class="auth-form">
      <h2 class="auth-h2">Register your organization</h2>
      <div class="reg-section">Organization</div>
      <div class="reg-grid">
        <label class="field"><span>Name *</span><input name="org_name" required placeholder="Acme Corporation"></label>
        <label class="field"><span>Identifier (slug)</span><input name="slug" placeholder="acme" pattern="[a-z0-9-]*"></label>
        <label class="field"><span>Contact email</span><input type="email" name="contact_email" placeholder="admin@acme.test"></label>
        <label class="field"><span>Contact phone</span><input name="contact_phone" placeholder="+1 (555) 010-2030"></label>
        <label class="field reg-address"><span>Address</span><input name="address" placeholder="400 Founders Way, Springfield"></label>
      </div>
      <div class="reg-section">Administrator account</div>
      <div class="reg-grid">
        <label class="field"><span>Full name *</span><input name="admin_name" required placeholder="Alice Chen"></label>
        <label class="field"><span>Job title</span><input name="job_title" placeholder="Chief Operating Officer"></label>
        <label class="field"><span>Email *</span><input type="email" name="email" required placeholder="alice@acme.test"></label>
        <label class="field"><span>Password * <em class="muted">(min 8 chars)</em></span><input type="password" name="password" required minlength="8"></label>
      </div>
      <div class="form-error" id="reg-error" hidden></div>
      <button class="btn btn-primary btn-block" type="submit">Create organization</button>
    </form>
    <div class="auth-alt">Already have an account? <a href="#/login">Sign in</a></div>`);

  main.querySelector('#reg-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = main.querySelector('#reg-error');
    errEl.hidden = true;
    const fd = new FormData(e.target);
    try {
      setMe(await api('/auth/register-org', {
        method: 'POST',
        body: {
          org: {
            name: fd.get('org_name'), slug: fd.get('slug'), contact_email: fd.get('contact_email'),
            contact_phone: fd.get('contact_phone'), address: fd.get('address'),
          },
          admin: {
            name: fd.get('admin_name'), job_title: fd.get('job_title'),
            email: fd.get('email'), password: fd.get('password'),
          },
        },
      }));
      toast('Organization created — welcome!');
      location.hash = '#/dashboard';
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    }
  });
}

export async function acceptInviteView(main) {
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const token = params.get('token') || '';
  main.innerHTML = authCard(`
    <form id="invite-form" class="auth-form">
      <h2 class="auth-h2">Accept your invitation</h2>
      <p class="muted">Set your name and a password to activate the invited account.</p>
      <label class="field"><span>Full name *</span><input name="name" required placeholder="Your name"></label>
      <label class="field"><span>Password * <em class="muted">(min 8 chars)</em></span><input type="password" name="password" required minlength="8"></label>
      <div class="form-error" id="inv-error" hidden></div>
      <button class="btn btn-primary btn-block" type="submit">Activate account</button>
    </form>
    <div class="auth-alt"><a href="#/login">Back to sign in</a></div>`);

  main.querySelector('#invite-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = main.querySelector('#inv-error');
    errEl.hidden = true;
    const fd = new FormData(e.target);
    try {
      setMe(await api('/auth/accept-invite', { method: 'POST', body: { token, name: fd.get('name'), password: fd.get('password') } }));
      toast(`Welcome to ${esc(state.me.org.name)}!`);
      location.hash = '#/dashboard';
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    }
  });
}
