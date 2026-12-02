# Inter-Office Memo Management System

A complete, multi-tenant web application for managing internal organizational
memos, sequential approval/review workflows, comments, attachments,
notifications, reporting and audit — built for **CSE226 (Foundations of Vibe
Coding), North South University, Summer 2026**.

**Stack:** Node.js 22+ · Express · SQLite (built-in `node:sqlite`, zero native
dependencies) · vanilla-JS single-page frontend (no build step) · Multer file
uploads · scrypt password hashing · cookie sessions.

---

## Quick start (local)

Requirements: **Node.js ≥ 22.13** (uses the built-in SQLite driver — no
database server to install). Check with `node --version`.

```bash
npm install       # installs express + multer only
npm start         # starts http://localhost:3000
```

On first start the app creates `data/memo.sqlite`, applies the schema
(`docs/schema.sql`) and seeds demo data automatically. That's it — no external
services, no environment variables required.

### Demo accounts

All demo users share the password **`Password123!`**. The login page includes
one-click fill buttons for the accounts below.

| Organization (tenant) | User | Email | Role |
|---|---|---|---|
| Acme Corporation | Alice Chen | `alice@acme.test` | Administrator |
| Acme Corporation | Bob Martinez | `bob@acme.test` | Member (Engineering) |
| Acme Corporation | Carol Osei | `carol@acme.test` | Member (HR) — has memos in review |
| Acme Corporation | Dave Kim | `dave@acme.test` | Member (Finance) — **has a memo awaiting his approval** |
| Acme Corporation | Erin Walsh | `erin@acme.test` | Member (QA) |
| Globex Industries | Frank Adeyemi | `frank@globex.test` | Administrator |
| Globex Industries | Grace Lin | `grace@globex.test` | Member (Logistics) — has a review waiting |

The two organizations are separate tenants: sign in as `alice@acme.test` and
`frank@globex.test` in two browsers to verify isolation — neither can see the
other's users, memos, activity or attachments.

### Useful scripts

```bash
npm run dev          # start with auto-restart on file changes
npm run smoke        # end-to-end API test suite (83 checks) on a scratch database
npm run seed:reset   # wipe all data and re-seed the demo tenants
npm run seed         # seed only if the database is empty
node scripts/export-schema.mjs   # regenerate docs/schema.sql from the live DB
```

## Suggested demo walkthrough (matches the spec's demonstration scenario)

1. **Create an organization** — `Create one here` on the login page; you become
   its administrator.
2. **Departments & users** — as admin: create departments, add users (directly
   or via invite link), assign roles/departments, deactivate/reactivate.
3. **Categories & templates** — admin manages memo categories (Administrative,
   Financial, …) and reusable workflow templates (Purchase Request: Requester →
   Department Head → Finance → Director).
4. **Create a memo** — pick a template, assign a user to each workflow
   position, save as draft, attach a file, then **Submit for review**.
5. **Workflow** — sign in as the first participant (or use Dave Kim, who has a
   pending approval): comment, **approve** — watch the memo advance to the next
   step automatically; try **request changes** (memo returns to the author for
   revision + resubmission, history and versions preserved) and **reject**.
6. **Notifications** — the bell shows unread counts for assignments, decisions,
   comments and resubmissions.
7. **Search & filter** — filter by status/priority/category/department/date
   range; search across number, subject, body and author.
8. **Admin** — Reports (counts by status/department/category, urgent count,
   average completion time), Audit log (every event incl. sign-ins), Org
   settings (logo, reference prefix, policies).
9. **Isolation** — as Frank (Globex), try opening an Acme memo URL → `404`.
10. **Export** — any memo → `Export PDF` → print-ready document with approval
    history.

## Configuration

All configuration is optional; see [`.env.example`](.env.example):

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `HOST` | `0.0.0.0` | Bind interface |
| `DATA_DIR` | `./data` | Database + uploads location (mount as a volume in production) |
| `UPLOAD_DIR` | `<DATA_DIR>/uploads` | Uploaded files |
| `TURNSTILE_SITE_KEY` + `TURNSTILE_SECRET_KEY` | unset (check is off) | Cloudflare Turnstile bot check on login, sign-up and forgot-password |

## Deployment

The app is a single Node process with a file-based database — it deploys
anywhere Node runs. **Deploy the `data/` directory on a persistent volume** so
memos and uploads survive restarts.

**Render / Railway (fastest):** create a Node service from this repo →
build `npm install`, start `npm start`. Add a disk mounted at `/app/data`
(Render: "Disk"; Railway: volume service). HTTPS is automatic.

**Docker (any host / Fly.io / VPS):**

```bash
docker build -t memo-system .
docker run -p 3000:3000 -v memo-data:/app/data memo-system
```

**Behind a reverse proxy (nginx/Caddy/Cloudflare):** proxy to `PORT`; the app
trusts `x-forwarded-proto`, so invite/reset links use HTTPS automatically.
Always terminate TLS at the proxy — production traffic must be HTTPS.

Email (invites, password resets) is intentionally link-based: the admin copies
the invite link to the user, and the forgot-password flow surfaces the reset
link. To send real email instead, plug the link into any SMTP/transactional
mail provider at the two marked places in `src/routes/auth.js` and
`src/routes/admin.js`.

## Project layout

```
server.js               Express bootstrap, static hosting, SPA fallback, error handling
src/
  db.js                 SQLite schema + auto-migrations + transaction helper
  auth.js               scrypt hashing, cookie sessions, auth middleware
  log.js                Audit events + notifications helpers
  seed.js               Demo data (2 tenants, 7 users, 6 memos, templates, categories)
  routes/
    auth.js             register-org, login/logout, invite acceptance, profile,
                        change/forgot/reset password
    admin.js            org settings+logo, departments, users/invites, categories,
                        workflow templates, audit log, reports
    memos.js            memo CRUD + drafts, sequential workflow decisions
                        (approve/review/reject/request-changes, delegation-aware),
                        comments, attachments
    misc.js             notifications, delegations, attachment download, dashboard
public/                 No-build vanilla-JS SPA (hash router, ES modules)
scripts/smoke.mjs       83-check end-to-end API test suite
docs/schema.sql         Full database schema
docs/PROJECT_DOCUMENTATION.md   Implementation write-up (architecture, DB design,
                        workflow design, security, limitations)
```

## Requirements coverage

The full requirement-by-requirement mapping (all 31 sections of the CSE226
specification) is in [`docs/PROJECT_DOCUMENTATION.md`](docs/PROJECT_DOCUMENTATION.md).
Summary: every functional requirement §2–§22 is implemented, including
multi-tenant isolation, roles, categories, workflow templates, delegation,
versioning, audit log, reports and PDF export. Known compromises (link-based
email, print-based PDF export, SQLite single-writer) are documented there.

## Testing

`npm run smoke` boots the server on a scratch database and verifies: auth
(login/invites/reset), role enforcement, the complete sequential workflow
(approve → auto-advance → complete; reject; request-changes → edit → resubmit
with versions), comments, notifications, multipart attachments (upload /
access-controlled download), org settings, categories, templates, delegation,
audit, reports, **and cross-tenant isolation** — 83 checks, all passing.
