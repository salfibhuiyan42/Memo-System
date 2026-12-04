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

const ICONS = {
  dashboard: 'M4 13h6V4H4v9Zm0 7h6v-5H4v5Zm10 0h6v-9h-6v9Zm0-16v5h6V4h-6Z',
  memos: 'M6 3h9l4 4v14H6V3Zm8 1.5V8h3.5M9 12h7M9 15.5h7M9 8.5h3',
  delegation: 'M8 12a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM2.5 20c0-3 2.4-5 5.5-5 1 0 2 .2 2.8.6M16.5 21v-2.2a4.3 4.3 0 0 0-2.6-3.9M19 19.5l1.6 1.5 3-3.5',
  departments: 'M4 20V8l7-4 7 4v12M9 20v-6h4v6M4 20h16',
  users: 'M8.5 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM3 20c0-3 2.5-5 5.5-5s5.5 2 5.5 5M16 11a3 3 0 1 0-2-5.2M17 14.5c2.5.3 4 2.4 4 5',
  categories: 'M4 5h7l2 2h7v12H4V5Z',
  templates: 'M4 6h10M4 12h10M4 18h10M18 4v16M18 12h3',
  reports: 'M5 20V10M12 20V4M19 20v-7',
  audit: 'M6 4h9l4 4v13H6V4Zm3 7h7M9 15h7M9 11h.01M9 15h.01',
  org: 'M5 21V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v16M5 21h13M16 9h3v12M8 7h4M8 11h4M8 15h4',
  bell: 'M6 9a6 6 0 1 1 12 0c0 5 2 6 2 6H4s2-1 2-6Zm4 9a2 2 0 0 0 4 0',
  profile: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 9c0-3.5 3-6 7-6s7 2.5 7 6',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm9 2-4.3-4.3',
  plus: 'M12 5v14M5 12h14',
  logout: 'M15 4h4v16h-4M10 17l-5-5 5-5M5 12h11',
};

// Main sections: the pill menu in the top bar (scrolls sideways on phones).
const NAV = [
  { hash: '#/dashboard', label: 'Dashboard', icon: ICONS.dashboard },
  { hash: '#/memos', label: 'Memos', icon: ICONS.memos },
  { hash: '#/delegations', label: 'Delegation', icon: ICONS.delegation },
  { hash: '#/notifications', label: 'Inbox', icon: ICONS.bell, badge: true },
  { hash: '#/reports', label: 'Reports', icon: ICONS.reports, admin: true },
];

// Tools: the floating dark rail on the left (a bottom dock on phones).
const RAIL = [
  { hash: '#/memos', label: 'Search memos', icon: ICONS.search, exact: true },
  { hash: '#/departments', label: 'Departments', icon: ICONS.departments, admin: true },
  { hash: '#/users', label: 'Users', icon: ICONS.users, admin: true },
  { hash: '#/categories', label: 'Categories', icon: ICONS.categories, admin: true },
  { hash: '#/templates', label: 'Workflow templates', icon: ICONS.templates, admin: true },
  { hash: '#/audit', label: 'Audit log', icon: ICONS.audit, admin: true },
  { hash: '#/org', label: 'Organization', icon: ICONS.org },
];

let pollTimer = null;
let lastPill = null; // [left inset, right inset] of the pill on the previous page, so it can slide
let pillAnim = 0;

const svg = (d, w = 1.8) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
const badgeHtml = (n) => (n ? `<span class="nav-badge">${n > 99 ? '99+' : n}</span>` : '');

function navHtml(active) {
  const me = state.me;
  return NAV.map((n) => {
    if (n.admin && me.user.role !== 'admin') return '';
    const isActive = active === n.hash || (n.hash === '#/memos' && active.startsWith('#/memos/'));
    return `<a href="${n.hash}" class="nav-item${isActive ? ' active' : ''}">${n.label}${n.badge ? badgeHtml(me.unread || 0) : ''}</a>`;
  }).join('');
}

// Each rail button carries its name; the names show when the rail is expanded
// (body.rail-open) and appear as a hover tooltip when it is collapsed.
function railHtml(active) {
  const me = state.me;
  const items = RAIL.filter((n) => !n.admin || me.user.role === 'admin');
  const link = (n, extra = '') => `<a href="${n.hash}" class="rail-btn${n.admin ? ' rail-admin' : ''}${extra}${active === n.hash && !n.exact ? ' active' : ''}" data-label="${n.label}" aria-label="${n.label}">${svg(n.icon)}<span class="rail-label">${n.label}</span></a>`;
  const first = items.slice(0, 1).map((n) => link(n)).join('');
  const rest = items.slice(1);
  const adminTools = rest.filter((n) => n.admin).map((n) => link(n)).join('');
  const general = rest.filter((n) => !n.admin).map((n) => link(n)).join('');
  return `
    <button type="button" class="rail-btn rail-toggle" id="rail-toggle" aria-expanded="false" data-label="Show names" aria-label="Show names">
      <svg class="ico-expand" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m13 6 6 6-6 6M5 6l6 6-6 6"/></svg>
      <svg class="ico-collapse" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m11 18-6-6 6-6M19 18l-6-6 6-6"/></svg>
      <svg class="ico-menu" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>
      <span class="rail-label">Collapse</span>
    </button>
    <span class="rail-sep"></span>
    ${first}
    <a href="#/memos/new" class="rail-btn rail-add" data-label="New memo" aria-label="New memo">${svg(ICONS.plus, 2.2)}<span class="rail-label">New memo</span></a>
    ${adminTools ? `<span class="rail-sep rail-admin"></span><span class="rail-heading rail-admin">Admin</span>${adminTools}` : ''}
    <span class="rail-sep"></span>${general}
    ${link({ hash: '#/profile', label: 'My profile', icon: ICONS.profile }, ' rail-only-phone')}`;
}

// Expanded (names) vs collapsed (icons). Desktop remembers the choice and starts
// expanded; on phones the rail is a compact dock that opens into a named list.
const phoneQuery = window.matchMedia('(max-width: 940px)');
function setRail(open, remember) {
  document.body.classList.toggle('rail-open', open);
  const t = document.getElementById('rail-toggle');
  if (t) {
    const label = phoneQuery.matches ? (open ? 'Close' : 'All tools') : (open ? 'Collapse' : 'Show names');
    t.setAttribute('aria-expanded', String(open));
    t.setAttribute('aria-label', label);
    t.dataset.label = label;
    t.querySelector('.rail-label').textContent = label;
  }
  if (remember && !phoneQuery.matches) localStorage.setItem('railOpen', open ? '1' : '0');
}
const railDefault = () => !phoneQuery.matches && localStorage.getItem('railOpen') !== '0';
phoneQuery.addEventListener('change', () => setRail(railDefault(), false));

function shellHtml(active) {
  const me = state.me;
  const org = me.org;
  const logo = org.logo_url
    ? `<img src="${esc(org.logo_url)}" alt="" onerror="this.style.display='none';this.nextElementSibling.style.display='flex'"><span class="org-mark" style="display:none">${esc(org.name[0])}</span>`
    : `<span class="org-mark">${esc(org.name[0])}</span>`;
  const initials = esc(me.user.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase());
  const unread = me.unread || 0;
  return `
  <div class="layout">
    <header class="topnav">
      <a href="#/dashboard" class="brand" title="${esc(org.name)}">
        <span class="org-logo">${logo}</span>
        <span class="brand-text"><span class="org-name">${esc(org.name)}</span><span class="org-slug">${esc(org.slug)}</span></span>
      </a>
      <nav class="pill-nav" id="pill-nav">${navHtml(active)}<div class="pill-layer" aria-hidden="true"></div></nav>
      <div class="topnav-right">
        <span class="role-pill">${me.user.role === 'admin' ? 'Administrator' : 'Member'}</span>
        <a href="#/notifications" class="round-btn bell" title="Notifications" aria-label="Notifications">${svg(ICONS.bell)}${unread ? '<span class="bell-dot"></span>' : ''}</a>
        <a href="#/profile" class="avatar-btn${active === '#/profile' ? ' active' : ''}" title="${esc(me.user.name)} · My profile" aria-label="My profile"><span class="avatar">${initials}</span></a>
        <button class="round-btn" id="logout-btn" title="Sign out" aria-label="Sign out">${svg(ICONS.logout)}</button>
      </div>
    </header>
    <div class="rail-backdrop" id="rail-backdrop"></div>
    <aside class="rail" aria-label="Tools">${railHtml(active)}</aside>
    <main id="main" class="content"></main>
  </div>`;
}

// The black pill is a full copy of the menu (white text on black) laid over the
// real one and clipped to the active item. Moving it animates the clip's two
// edges separately: the leading edge shoots ahead fast and the trailing edge
// follows slower, so the pill stretches and then "slips" into place.
const easeOut3 = (t) => 1 - (1 - t) ** 3;
const easeInOut3 = (t) => (t < 0.5 ? 4 * t * t * t : 1 - ((-2 * t + 2) ** 3) / 2);
const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Copy the real menu items into the black layer (as plain, non-focusable spans).
function syncPillLayer(nav) {
  const layer = nav.querySelector('.pill-layer');
  layer.innerHTML = '';
  nav.querySelectorAll(':scope > .nav-item').forEach((a) => {
    const s = document.createElement('span');
    s.className = 'nav-item';
    s.innerHTML = a.innerHTML;
    layer.appendChild(s);
  });
}

function placePill(animate) {
  const nav = document.getElementById('pill-nav');
  if (!nav) return 0;
  const layer = nav.querySelector('.pill-layer');
  if (!layer.childElementCount) syncPillLayer(nav);
  const act = nav.querySelector('.nav-item.active');
  layer.style.width = `${nav.scrollWidth}px`;
  if (!act) { layer.style.opacity = '0'; lastPill = null; return 0; }
  layer.style.opacity = '1';
  const W = layer.offsetWidth;
  const H = layer.offsetHeight;
  const L = act.offsetLeft;
  const R = W - (L + act.offsetWidth);
  const T = act.offsetTop;
  const B = H - (T + act.offsetHeight);
  const clip = (l, r) => { layer.style.clipPath = `inset(${T}px ${r}px ${B}px ${l}px round 999px)`; };
  if (nav.scrollWidth > nav.clientWidth) act.scrollIntoView({ block: 'nearest', inline: 'center' });

  const prev = lastPill;
  lastPill = [L, R];
  cancelAnimationFrame(pillAnim);
  if (!animate || !prev || reduceMotion() || (prev[0] === L && prev[1] === R)) { clip(L, R); return 0; }

  const right = L > prev[0];
  const durL = right ? 550 : 360; // left edge: trails when moving right, leads when moving left
  const durR = right ? 360 : 550;
  const easeL = right ? easeInOut3 : easeOut3;
  const easeR = right ? easeOut3 : easeInOut3;
  const start = performance.now();
  const step = (now) => {
    const t = now - start;
    const l = prev[0] + (L - prev[0]) * easeL(Math.min(1, t / durL));
    const r = prev[1] + (R - prev[1]) * easeR(Math.min(1, t / durR));
    clip(l, r);
    if (t < Math.max(durL, durR)) pillAnim = requestAnimationFrame(step);
  };
  clip(prev[0], prev[1]);
  pillAnim = requestAnimationFrame(step);
  return right ? 1 : -1;
}

function bindShell(active) {
  document.getElementById('logout-btn').addEventListener('click', async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    state.me = null;
    lastPill = null;
    document.body.classList.remove('rail-open');
    stopPolling();
    location.hash = '#/login';
  });
  setRail(railDefault(), false);
  document.getElementById('rail-toggle').addEventListener('click', () => {
    setRail(!document.body.classList.contains('rail-open'), true);
  });
  document.getElementById('rail-backdrop').addEventListener('click', () => setRail(false, false));

  // Page content slides in from the side the pill is travelling towards.
  const dir = placePill(true);
  const main = document.getElementById('main');
  if (dir && !reduceMotion()) main.classList.add(dir > 0 ? 'slide-from-right' : 'slide-from-left');
  if (!window.__pillResize) {
    window.__pillResize = true;
    window.addEventListener('resize', () => placePill(false));
  }
  if (!pollTimer) {
    pollTimer = setInterval(async () => {
      if (!state.me || document.hidden) return;
      try {
        const { unread } = await api('/notifications/unread');
        if (unread !== state.me.unread) {
          state.me.unread = unread;
          const navNotif = document.querySelector('.nav-item[href="#/notifications"]');
          if (navNotif) {
            navNotif.querySelector('.nav-badge')?.remove();
            if (unread) navNotif.insertAdjacentHTML('beforeend', badgeHtml(unread));
            syncPillLayer(document.getElementById('pill-nav'));
          }
          const bell = document.querySelector('.bell');
          if (bell) {
            bell.querySelector('.bell-dot')?.remove();
            if (unread) bell.insertAdjacentHTML('beforeend', '<span class="bell-dot"></span>');
          }
          placePill(false);
        }
      } catch { /* session may have expired; route guard handles it */ }
    }, 30000);
  }
}

// Loading placeholders shaped like the page that is coming.
function skeletonHtml(hash) {
  const bar = (w, cls = '') => `<span class="sk sk-line${cls}" style="width:${w}"></span>`;
  const rows = (n) => Array.from({ length: n }, (_, i) => `
    <div class="sk-row"><span class="sk sk-dot"></span><div class="sk-grow">${bar(`${72 - (i % 3) * 14}%`)}${bar(`${40 - (i % 2) * 12}%`, ' sk-small')}</div></div>`).join('');
  const head = `<div class="page-head"><div class="sk-grow">${bar('min(320px, 70%)', ' sk-title')}${bar('min(440px, 90%)')}</div></div>`;
  let body;
  if (hash === '#/dashboard') {
    body = `<div class="card pad sk-stats">${Array.from({ length: 4 }, () => `<div class="sk-stat"><span class="sk sk-dot sk-big"></span><div class="sk-grow">${bar('60%', ' sk-title')}${bar('80%', ' sk-small')}</div></div>`).join('')}</div>
      <div class="dash-grid"><div class="card pad">${bar('40%')}${rows(4)}</div><div class="card pad">${bar('40%')}${rows(4)}</div></div>`;
  } else if (/^#\/memos\/\d+/.test(hash)) {
    body = `<div class="detail-grid"><div class="card pad">${bar('50%', ' sk-title')}${bar('95%')}${bar('90%')}${bar('92%')}${bar('70%')}</div><div class="card pad">${bar('40%')}${rows(3)}</div></div>`;
  } else {
    body = `<div class="card pad">${rows(6)}</div>`;
  }
  return `<div class="skeleton" aria-busy="true"><span class="sr-only">Loading…</span>${head}${body}</div>`;
}

export function stopPolling() {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
}

async function route() {
  // Match on the path only, so links like #/memos?status=approved still route
  // (views read their own ?query from location.hash).
  const hash = (location.hash || '#/').split('?')[0];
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
    // Grey placeholders while the page waits for data. Only shown if it takes a
    // moment, so fast pages don't flash.
    const skel = r.pub ? 0 : setTimeout(() => {
      if (main.isConnected && !main.childElementCount) main.innerHTML = skeletonHtml(hash);
    }, 120);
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
    } finally {
      clearTimeout(skel);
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
