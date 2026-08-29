import { api } from './api.js';
import { state } from './state.js';
import { esc, toast } from './ui.js';
import { loginView, registerView, acceptInviteView } from './views/auth.js';
import { dashboardView, memosListView, memoFormView, memoDetailView, memoPrintView } from './views/memos.js';
import { departmentsView, usersView, orgView, notificationsView, categoriesView, templatesView, reportsView, auditView } from './views/admin.js';
import { profileView, forgotPasswordView, resetPasswordView, delegationsView } from './views/account.js';

const appEl = document.getElementById('app');

const routes = [
  { re: /^#\/login$/, pub: true, view: loginView },
  { re: /^#\/register$/, pub: true, view: registerView },
  { re: /^#\/accept-invite$/, pub: true, view: acceptInviteView },
  { re: /^#\/forgot-password$/, pub: true, view: forgotPasswordView },
  { re: /^#\/reset-password$/, pub: true, view: resetPasswordView },
  { re: /^#\/dashboard$/, view: dashboardView },
  { re: /^#\/memos$/, view: memosListView },
  { re: /^#\/memos\/new$/, view: (main) => memoFormView(main, null) },
  { re: /^#\/memos\/(\d+)\/print$/, view: memoPrintView },
  { re: /^#\/memos\/(\d+)$/, view: memoDetailView },
  { re: /^#\/memos\/(\d+)\/edit$/, view: (main, m) => memoFormView(main, m[1]) },
  { re: /^#\/profile$/, view: profileView },
  { re: /^#\/delegations$/, view: delegationsView },
  { re: /^#\/notifications$/, view: notificationsView },
  { re: /^#\/departments$/, view: departmentsView, admin: true },
  { re: /^#\/users$/, view: usersView, admin: true },
  { re: /^#\/categories$/, view: categoriesView, admin: true },
  { re: /^#\/templates$/, view: templatesView, admin: true },
  { re: /^#\/reports$/, view: reportsView, admin: true },
  { re: /^#\/audit$/, view: auditView, admin: true },
  { re: /^#\/org$/, view: orgView },
];

const NAV = [
  { hash: '#/dashboard', label: 'Dashboard', icon: 'M4 13h6V4H4v9Zm0 7h6v-5H4v5Zm10 0h6v-9h-6v9Zm0-16v5h6V4h-6Z' },
  { hash: '#/memos', label: 'Memos', icon: 'M6 3h9l4 4v14H6V3Zm8 1.5V8h3.5M9 12h7M9 15.5h7M9 8.5h3' },
  { hash: '#/delegations', label: 'Delegation', icon: 'M8 12a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM2.5 20c0-3 2.4-5 5.5-5 1 0 2 .2 2.8.6M16.5 21v-2.2a4.3 4.3 0 0 0-2.6-3.9M19 19.5l1.6 1.5 3-3.5' },
  { hash: '#/departments', label: 'Departments', icon: 'M4 20V8l7-4 7 4v12M9 20v-6h4v6M4 20h16', admin: true },
  { hash: '#/users', label: 'Users', icon: 'M8.5 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM3 20c0-3 2.5-5 5.5-5s5.5 2 5.5 5M16 11a3 3 0 1 0-2-5.2M17 14.5c2.5.3 4 2.4 4 5', admin: true },
  { hash: '#/categories', label: 'Categories', icon: 'M4 5h7l2 2h7v12H4V5Z', admin: true },
  { hash: '#/templates', label: 'Workflow templates', icon: 'M4 6h10M4 12h10M4 18h10M18 4v16M18 12h3', admin: true },
  { hash: '#/reports', label: 'Reports', icon: 'M5 20V10M12 20V4M19 20v-7', admin: true },
  { hash: '#/audit', label: 'Audit log', icon: 'M6 4h9l4 4v13H6V4Zm3 7h7M9 15h7M9 11h.01M9 15h.01', admin: true },
  { hash: '#/org', label: 'Organization', icon: 'M5 21V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v16M5 21h13M16 9h3v12M8 7h4M8 11h4M8 15h4' },
  { hash: '#/notifications', label: 'Notifications', icon: 'M6 9a6 6 0 1 1 12 0c0 5 2 6 2 6H4s2-1 2-6Zm4 9a2 2 0 0 0 4 0', badge: true },
];

let pollTimer = null;

function navHtml(active) {
  const me = state.me;
  const unread = me.unread || 0;
  return NAV.map((n) => {
    if (n.admin && me.user.role !== 'admin') return '';
    const isActive = active === n.hash || (n.hash === '#/memos' && active.startsWith('#/memos'));
    const badge = n.badge && unread ? `<span class="nav-badge">${unread > 99 ? '99+' : unread}</span>` : '';
    return `<a href="${n.hash}" class="nav-item${isActive ? ' active' : ''}">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${n.icon}"/></svg>
      <span>${n.label}</span>${badge}</a>`;
  }).join('');
}

function shellHtml(active) {
  const me = state.me;
  const org = me.org;
  const logo = org.logo_url
    ? `<img src="${esc(org.logo_url)}" alt="" onerror="this.style.display='none';this.nextElementSibling.style.display='flex'"><span class="org-mark" style="display:none">${esc(org.name[0])}</span>`
    : `<span class="org-mark">${esc(org.name[0])}</span>`;
  return `
  <div class="layout">
  <aside class="sidebar" id="sidebar">
    <div class="side-org">
      ${logo ? `<span class="org-logo">${logo}</span>` : ''}
      <div class="org-meta"><div class="org-name" title="${esc(org.name)}">${esc(org.name)}</div>
      <div class="org-slug">${esc(org.slug)}</div></div>
    </div>
    <nav class="side-nav">${navHtml(active)}</nav>
    <div class="side-user">
      <span class="avatar">${esc(me.user.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase())}</span>
      <div class="side-user-meta">
        <div class="side-user-name">${esc(me.user.name)}</div>
        <div class="side-user-role">${me.user.role === 'admin' ? 'Administrator' : 'Member'}</div>
      </div>
      <a class="btn-icon" href="#/profile" title="My profile" aria-label="My profile">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 9c0-3.5 3-6 7-6s7 2.5 7 6"/></svg>
      </a>
      <button class="btn-icon" id="logout-btn" title="Sign out" aria-label="Sign out">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M15 4h4v16h-4M10 17l-5-5 5-5M5 12h11"/></svg>
      </button>
    </div>
  </aside>
  <div class="mainarea">
    <header class="topbar">
      <button class="btn-icon" id="menu-btn" aria-label="Menu">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>
      </button>
      <div class="topbar-title">${esc(NAV.find((n) => active.startsWith(n.hash))?.label || 'Memo')}</div>
      <a href="#/memos/new" class="btn btn-primary btn-sm topbar-new">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
        New Memo</a>
    </header>
    <main id="main" class="content"></main>
  </div>
  </div>`;
}

function bindShell(active) {
  document.getElementById('logout-btn').addEventListener('click', async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    state.me = null;
    stopPolling();
    location.hash = '#/login';
  });
  document.getElementById('menu-btn').addEventListener('click', () => {
    document.getElementById('sidebar').classList.toggle('open');
  });
  if (!pollTimer) {
    pollTimer = setInterval(async () => {
      if (!state.me || document.hidden) return;
      try {
        const { unread } = await api('/notifications/unread');
        if (unread !== state.me.unread) {
          state.me.unread = unread;
          const badge = document.querySelector('.nav-badge');
          const navNotif = document.querySelector('.nav-item[href="#/notifications"]');
          if (navNotif) {
            if (badge) badge.remove();
            if (unread) navNotif.insertAdjacentHTML('beforeend', `<span class="nav-badge">${unread > 99 ? '99+' : unread}</span>`);
          }
        }
      } catch { /* session may have expired; route guard handles it */ }
    }, 30000);
  }
}

export function stopPolling() {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
}

async function route() {
  const hash = location.hash || '#/';
  for (const r of routes) {
    const m = hash.match(r.re);
    if (!m) continue;
    if (!r.pub && !state.me) { location.hash = '#/login'; return; }
    if (r.admin && state.me.user.role !== 'admin') { location.hash = '#/dashboard'; return; }

    if (r.pub) {
      appEl.innerHTML = '<main id="main" class="auth-wrap"></main>';
    } else {
      appEl.innerHTML = shellHtml(hash);
      bindShell(hash);
    }
    const main = document.getElementById('main');
    try {
      await r.view(main, m);
    } catch (err) {
      if (err.status === 401) {
        state.me = null;
        stopPolling();
        location.hash = '#/login';
        return;
      }
      main.innerHTML = `<div class="card pad"><h3>Something went wrong</h3><p class="muted">${esc(err.message)}</p>
        <a class="btn btn-primary" href="#/dashboard">Back to dashboard</a></div>`;
      toast(err.message, 'err');
    }
    window.scrollTo(0, 0);
    return;
  }
  // unknown route
  location.hash = state.me ? '#/dashboard' : '#/login';
}

export function setMe(me) { state.me = me; }

export async function boot() {
  window.addEventListener('hashchange', route);
  try {
    state.me = await api('/auth/me');
  } catch { state.me = null; }
  if (!location.hash || location.hash === '#/') {
    location.hash = state.me ? '#/dashboard' : '#/login';
  } else {
    route();
  }
}

boot();
