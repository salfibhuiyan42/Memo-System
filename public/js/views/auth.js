import { api } from '../api.js';
import { setMe } from '../app.js';
import { state } from '../state.js';
import { mountTurnstile } from '../turnstile.js';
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

const BRAND_MARK = `<span class="brand-mark"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 5h14M5 10h14M5 15h9"/></svg></span>`;

// Login and sign-up share one sliding card. Switching between them animates in
// place and only updates the address bar (pushState), so the router does not
// rebuild the page mid-animation.
function authSplitView(main, mode) {
  if (state.me) { location.hash = '#/dashboard'; return; }
  main.classList.add('auth-center');
  main.innerHTML = `<div class="login4 mode-${mode}">
    <section class="login4-form login4-login" aria-hidden="${mode !== 'login'}">
      ${BRAND_MARK}
      <h2>Login</h2>
      <p class="login4-sub">Sign in to your Inter-Office Memos workspace</p>
      <form id="login-form">
        <input type="email" name="email" required autocomplete="email" placeholder="Email" aria-label="Email">
        <input type="password" name="password" required autocomplete="current-password" placeholder="Password" aria-label="Password">
        <a class="login4-forgot" href="#/forgot-password">Forgot password?</a>
        <div class="turnstile" id="login-captcha"></div>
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

    <section class="login4-form login4-register" aria-hidden="${mode !== 'register'}">
      ${BRAND_MARK}
      <h2>Sign Up</h2>
      <p class="login4-sub">Register your organization</p>
      <form id="reg-form">
        <div class="login4-section">Organization</div>
        <div class="login4-grid">
          <input name="org_name" required placeholder="Organization name *" aria-label="Organization name">
          <input name="slug" placeholder="Identifier (e.g. acme)" pattern="[a-z0-9-]*" aria-label="Identifier">
          <input type="email" name="contact_email" placeholder="Contact email" aria-label="Contact email">
          <input name="contact_phone" placeholder="Contact phone" aria-label="Contact phone">
          <input class="login4-wide" name="address" placeholder="Address" aria-label="Address">
        </div>
        <div class="login4-section">Administrator account</div>
        <div class="login4-grid">
          <input name="admin_name" required placeholder="Full name *" aria-label="Full name">
          <input name="job_title" placeholder="Job title" aria-label="Job title">
          <input type="email" name="email" required autocomplete="email" placeholder="Email *" aria-label="Email">
          <input type="password" name="password" required minlength="8" autocomplete="new-password" placeholder="Password * (min 8)" aria-label="Password">
        </div>
        <div class="turnstile" id="register-captcha"></div>
        <div class="form-error" id="reg-error" hidden></div>
        <button class="login4-btn" type="submit">SIGN UP</button>
      </form>
      <p class="made-by">Made by <b>Salfi Bhuiyan</b></p>
    </section>

    <aside class="login4-hero">
      <div class="login4-msg msg-login">
        <h2>Hello there</h2>
        <p>New organization? Register it and start routing memos for review &amp; approval.</p>
        <button type="button" class="login4-ghost" data-go="register">SIGN UP</button>
      </div>
      <div class="login4-msg msg-register">
        <h2>Welcome back</h2>
        <p>Already registered? Log in to review and approve your memos.</p>
        <button type="button" class="login4-ghost" data-go="login">LOGIN</button>
      </div>
    </aside>
  </div>`;

  const card = main.querySelector('.login4');
  // Each form's check starts when that form is first shown, so it is measured at its real width.
  const captcha = {};
  const startCaptcha = (m) => { captcha[m] ||= mountTurnstile(main.querySelector(`#${m}-captcha`), m); };
  startCaptcha(mode);
  const setMode = (next) => {
    card.classList.remove('mode-login', 'mode-register');
    card.classList.add(`mode-${next}`);
    startCaptcha(next);
    card.querySelector('.login4-login').setAttribute('aria-hidden', next !== 'login');
    card.querySelector('.login4-register').setAttribute('aria-hidden', next !== 'register');
    const hash = `#/${next === 'login' ? 'login' : 'register'}`;
    if (location.hash !== hash) history.pushState(null, '', hash);
    if (window.matchMedia('(max-width: 760px)').matches) window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  card.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.go)));

  main.querySelector('.demo-box').addEventListener('click', (e) => {
    const btn = e.target.closest('.demo-item');
    if (!btn) return;
    main.querySelector('#login-form [name=email]').value = btn.dataset.email;
    main.querySelector('#login-form [name=password]').value = 'Password123!';
  });

  main.querySelector('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = main.querySelector('#login-error');
    errEl.hidden = true;
    const fd = new FormData(e.target);
    try {
      setMe(await api('/auth/login', { method: 'POST', body: { email: fd.get('email'), password: fd.get('password'), captcha: captcha.login.token() } }));
      Object.values(captcha).forEach((c) => c.remove());
      location.hash = '#/dashboard';
    } catch (err) {
      captcha.login.reset();
      errEl.textContent = err.message;
      errEl.hidden = false;
    }
  });

  main.querySelector('#reg-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = main.querySelector('#reg-error');
    errEl.hidden = true;
    const fd = new FormData(e.target);
    try {
      setMe(await api('/auth/register-org', {
        method: 'POST',
        body: {
          captcha: captcha.register.token(),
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
      Object.values(captcha).forEach((c) => c.remove());
      toast('Organization created — welcome!');
      location.hash = '#/dashboard';
    } catch (err) {
      captcha.register.reset();
      errEl.textContent = err.message;
      errEl.hidden = false;
    }
  });
}

export async function loginView(main) {
  authSplitView(main, 'login');
}

export async function registerView(main) {
  authSplitView(main, 'register');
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
