// Shared UI helpers: escaping, formatting, badges, toasts, modals.

export function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// Escapes first, then applies a tiny safe subset of markdown (bold / italics / bullets).
export function mdLite(s) {
  const e = esc(s);
  const lines = e.split(/\r?\n/).map((line) => {
    let out = line
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    if (/^\s*[-•]\s+/.test(line)) out = `<span class="md-bullet"></span><span class="md-li">${out.replace(/^\s*[-•]\s+/, '')}</span>`;
    else if (/^\s*\d+\.\s+/.test(line)) out = `<span class="md-num">${out.match(/^\s*(\d+)\./)[1]}.</span><span class="md-li">${out.replace(/^\s*\d+\.\s+/, '')}</span>`;
    return out;
  });
  return lines.map((l) => (l === '' ? '<span class="md-blank"></span>' : l)).join('\n');
}

export function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export function fmtDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ', ' +
    d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

export function timeAgo(iso) {
  if (!iso) return '';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}d ago`;
  return fmtDate(iso);
}

export function fmtAge(ms) {
  if (ms == null) return '';
  const h = ms / 3600000;
  if (h < 1) return `${Math.max(1, Math.floor(ms / 60000))}m`;
  if (h < 48) return `${Math.floor(h)}h`;
  return `${Math.floor(h / 24)}d`;
}

export function fmtSize(bytes) {
  if (!bytes && bytes !== 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

export function priorityBadge(p) {
  const map = { urgent: 'pr-urgent', high: 'pr-high', normal: 'pr-normal', low: 'pr-normal' };
  const label = { urgent: 'Urgent', high: 'High priority', normal: 'Normal', low: 'Low priority' }[p] || p;
  return `<span class="chip ${map[p] || 'pr-normal'}">${esc(label)}</span>`;
}

// Spec §5 distinguishes Submitted / Pending Review / Pending Approval;
// in_review memos display the sub-state implied by the active step's action type.
export function displayStatus(memo) {
  if (memo.status === 'in_review' && memo.active_action_type !== 'review') return 'pending_approval';
  return memo.status;
}

export function statusBadge(memoOrStatus) {
  const status = typeof memoOrStatus === 'string' ? memoOrStatus : displayStatus(memoOrStatus);
  const meta = STATUS_META[status] || { label: status, cls: 'st-draft' };
  return `<span class="badge ${meta.cls}">${esc(meta.label)}</span>`;
}

export const STATUS_META = {
  draft: { label: 'Draft', cls: 'st-draft' },
  in_review: { label: 'Pending Review', cls: 'st-review' },
  pending_approval: { label: 'Pending Approval', cls: 'st-review' },
  changes_requested: { label: 'Changes Requested', cls: 'st-changes' },
  approved: { label: 'Approved', cls: 'st-approved' },
  rejected: { label: 'Rejected', cls: 'st-rejected' },
  cancelled: { label: 'Cancelled', cls: 'st-cancelled' },
  // step statuses
  pending: { label: 'Pending', cls: 'st-review' },
  unstarted: { label: 'Queued', cls: 'st-draft' },
  acknowledged: { label: 'Reviewed', cls: 'st-approved' },
};

export function roleBadge(role) {
  return role === 'admin'
    ? '<span class="badge st-role-admin">Admin</span>'
    : '<span class="badge st-role-member">Member</span>';
}

export function userStatusBadge(status) {
  const map = {
    active: '<span class="badge st-approved">Active</span>',
    invited: '<span class="badge st-changes">Invited</span>',
    inactive: '<span class="badge st-cancelled">Deactivated</span>',
  };
  return map[status] || esc(status);
}

export function avatar(name, size = 32) {
  const initials = String(name || '?').split(/\s+/).map((w) => w[0]).filter(Boolean).slice(0, 2).join('').toUpperCase();
  let hash = 0;
  for (const ch of String(name || '')) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = hash % 360;
  return `<span class="avatar" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.38)}px;background:hsl(${hue},55%,88%);color:hsl(${hue},55%,32%)">${esc(initials)}</span>`;
}

export function toast(message, type = 'ok') {
  const host = document.getElementById('toasts');
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.textContent = message;
  host.appendChild(el);
  setTimeout(() => el.classList.add('show'), 10);
  setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 300); }, 4200);
}

export function openModal(html, { wide = false } = {}) {
  const root = document.getElementById('modal-root');
  root.innerHTML = `<div class="overlay"><div class="modal${wide ? ' modal-wide' : ''}" role="dialog" aria-modal="true">${html}</div></div>`;
  const overlay = root.querySelector('.overlay');
  overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) closeModal(); });
  root.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', closeModal));
  const firstInput = root.querySelector('input, textarea, select');
  if (firstInput) setTimeout(() => firstInput.focus(), 30);
  return root.querySelector('.modal');
}

export function closeModal() {
  document.getElementById('modal-root').innerHTML = '';
}

export function confirmDialog(message, { danger = false, okLabel = 'Confirm' } = {}) {
  return new Promise((resolve) => {
    const modal = openModal(`
      <h3>${esc(message)}</h3>
      <div class="modal-actions">
        <button class="btn btn-ghost" data-close>Cancel</button>
        <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" id="confirm-ok">${esc(okLabel)}</button>
      </div>`);
    modal.querySelector('#confirm-ok').addEventListener('click', () => { closeModal(); resolve(true); });
    modal.querySelector('[data-close]').addEventListener('click', () => resolve(false));
  });
}

export function emptyState(icon, title, hint) {
  return `<div class="empty">
    <div class="empty-icon">${icon}</div>
    <div class="empty-title">${esc(title)}</div>
    ${hint ? `<div class="empty-hint">${esc(hint)}</div>` : ''}
  </div>`;
}

export function debounce(fn, ms = 250) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

export const EVENT_META = {
  memo_created: { label: 'created the memo', cls: 'ev-neutral' },
  memo_submitted: { label: 'submitted for review', cls: 'ev-blue' },
  memo_resubmitted: { label: 'resubmitted for review', cls: 'ev-blue' },
  memo_updated: { label: 'updated the memo', cls: 'ev-neutral' },
  memo_deleted: { label: 'deleted the draft', cls: 'ev-red' },
  workflow_updated: { label: 'updated the workflow', cls: 'ev-neutral' },
  memo_cancelled: { label: 'cancelled the memo', cls: 'ev-red' },
  step_activated: { label: '', cls: 'ev-step' },
  approved: { label: 'approved', cls: 'ev-green' },
  acknowledged: { label: 'reviewed', cls: 'ev-green' },
  rejected: { label: 'rejected', cls: 'ev-red' },
  changes_requested: { label: 'requested changes', cls: 'ev-amber' },
  comment_added: { label: 'commented', cls: 'ev-neutral' },
  attachment_added: { label: 'attached files', cls: 'ev-neutral' },
  attachment_deleted: { label: 'removed an attachment', cls: 'ev-neutral' },
  org_created: { label: 'created the organization', cls: 'ev-blue' },
  org_updated: { label: 'updated the organization', cls: 'ev-neutral' },
  logo_updated: { label: 'updated the logo', cls: 'ev-neutral' },
  user_created: { label: 'added a user', cls: 'ev-neutral' },
  user_invited: { label: 'invited a user', cls: 'ev-neutral' },
  user_updated: { label: 'updated a user', cls: 'ev-neutral' },
  user_activated: { label: 'activated a user', cls: 'ev-green' },
  user_deactivated: { label: 'deactivated a user', cls: 'ev-amber' },
  user_joined: { label: 'joined the organization', cls: 'ev-green' },
  user_login: { label: 'signed in', cls: 'ev-neutral' },
  user_logout: { label: 'signed out', cls: 'ev-neutral' },
  login_failed: { label: 'failed sign-in attempt', cls: 'ev-red' },
  password_changed: { label: 'changed their password', cls: 'ev-neutral' },
  password_reset: { label: 'reset their password', cls: 'ev-neutral' },
  password_reset_requested: { label: 'requested a password reset', cls: 'ev-amber' },
  password_reset_link_created: { label: 'created a password reset link', cls: 'ev-amber' },
  profile_updated: { label: 'updated their profile', cls: 'ev-neutral' },
  department_created: { label: 'created a department', cls: 'ev-neutral' },
  department_updated: { label: 'updated a department', cls: 'ev-neutral' },
  department_deactivated: { label: 'deactivated a department', cls: 'ev-amber' },
  department_deleted: { label: 'deleted a department', cls: 'ev-red' },
  category_created: { label: 'created a category', cls: 'ev-neutral' },
  category_updated: { label: 'updated a category', cls: 'ev-neutral' },
  category_deleted: { label: 'deleted a category', cls: 'ev-red' },
  template_created: { label: 'created a workflow template', cls: 'ev-neutral' },
  template_updated: { label: 'updated a workflow template', cls: 'ev-neutral' },
  template_deleted: { label: 'deleted a workflow template', cls: 'ev-red' },
  delegation_created: { label: 'created a delegation', cls: 'ev-neutral' },
  delegation_cancelled: { label: 'ended a delegation', cls: 'ev-amber' },
};

export const ACTION_LABELS = { approval: 'Approval required', review: 'Review & comment' };
