import { db } from './db.js';
import { nowISO } from './util.js';

export function logEvent({ org_id, memo_id = null, actor_id = null, actor_name = 'System', action, details = '', round = null }) {
  db.prepare(
    'INSERT INTO events (org_id, memo_id, actor_id, actor_name, action, details, round, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(org_id, memo_id, actor_id, actor_name, action, details, round, nowISO());
}

export function notify({ org_id, user_ids, memo_id = null, type = 'info', message }) {
  const stmt = db.prepare(
    'INSERT INTO notifications (org_id, user_id, memo_id, type, message, read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)'
  );
  for (const uid of new Set(user_ids)) {
    if (uid) stmt.run(org_id, uid, memo_id, type, message, nowISO());
  }
}

export function unreadCount(userId) {
  return Number(db.prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND read = 0').get(userId).c) || 0;
}
