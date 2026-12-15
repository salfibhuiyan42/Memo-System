# Project Documentation — Inter-Office Memo Management System

**Course:** CSE226 — Foundations of Vibe Coding · North South University · Summer 2026
**Deliverable:** Part 3 — implemented system + documentation

---

## 26.1 System Overview

The Inter-Office Memo Management System is a multi-tenant web application that
lets independent organizations manage internal communications. A user creates
a memo (auto-numbered, categorized, prioritized, with attachments) and defines
an ordered sequence of workflow participants. The memo then moves strictly
sequentially through those participants; each must complete their step by
approving, rejecting, requesting changes, or acknowledging a review, and may
comment at any time. Every action is permanently recorded, giving a complete
per-memo history (timeline), content versions per submission round,
notifications, an org-wide audit log, reports, and a print/PDF export.

Organization administrators manage departments, users (direct or invite-based),
roles, activation status, memo categories, workflow templates, organization
settings (name, identifier, logo, contacts, memo-configuration), and get
org-level dashboards, statistics and audit access.

**Major functionality**

- Multi-tenant organizations with strict data isolation
- Authentication: login/logout, profile, change password, forgot/reset password,
  single-use invites, server-side sessions
- Roles: Organization Administrator / Regular User, enforced server-side
- Memo lifecycle: draft → submitted → pending review/approval → approved /
  rejected / changes-requested → resubmit; cancellation; draft deletion
- Sequential workflow with delegation support and audit history
- Comments, file attachments (access-controlled), in-app notifications
- Search and filtering (number, subject, body, author, department, category,
  status, priority, date range, sorting)
- User dashboard (inbox / sent / completed / urgent) and admin dashboard
- Department, category and workflow-template management
- Audit log, org reports (by status/department/category, urgent, average
  completion time), memo PDF export

## 26.2 Requirements Implemented

| Spec section | Requirement | Status / where |
|---|---|---|
| 2.1 | Multiple organizations; name, identifier, logo, contacts, departments, users, configuration | ✅ `organizations` + Organization settings page (logo upload, ref-prefix, policies) |
| 2.1 | Tenant isolation at application & data-access level | ✅ every query scoped by `org_id` from the session; cross-tenant reads return 404 (verified by tests) |
| 2.1 | Admin: departments, add/invite users, activate/deactivate, assign dept, roles, update org info | ✅ Departments/Users/Organization admin pages |
| 2.2 | Login, logout, change password, reset forgotten password, view/update profile | ✅ `/auth/*` endpoints + Profile, Forgot/Reset pages |
| 2.2 | Profile fields: name, email, designation, department, role, status | ✅ Profile page + admin user management |
| 2.3 | Admin role: org info, users, departments, activation, org statistics, org-level memo info, categories, workflow templates | ✅ all present (Dashboard, Reports, Audit, Categories, Templates) |
| 2.3 | Regular user: create/draft/submit, authorized views, participate, comment, approve/reject, own history, own profile | ✅ all present; authorization enforced server-side |
| 3.1 | Memo fields incl. auto reference number, author, department, category, priority, attachments, participants | ✅ `ACME-MEMO-YYYY-NNNN` per-org sequence; Normal/High/Urgent priorities; rich-ish body (markdown subset) |
| 3.2 | Drafts: create/edit/delete/submit + submission event | ✅ draft CRUD + `memo_submitted` event |
| 4 | Sequential workflow, ordered participants, only current user acts | ✅ `memo_steps` ordered; decide endpoint enforces current step (server-side) |
| 4.1 | Actions: approve, reject, comment, request changes, forward/complete review; approval identifies user/action/time/comment; rejection & change requests require reasons | ✅ note required for reject/request-changes (server-enforced); optional org policy to require notes on every decision |
| 4.2 | Order enforcement; completed/current/future steps, responsible user, action taken | ✅ visual stepper + server checks |
| 4.3 | Completion marks Approved/Completed; final approver/date/history recorded; completed memos read-only | ✅ no edits after leaving draft/changes-requested |
| 4.4 | Reject terminates; request-changes returns to author for resubmission; history preserved | ✅ rounds + full event history |
| 5 | Statuses incl. draft, submitted, pending review, pending approval, changes requested, rejected, approved, cancelled | ✅ `in_review` renders as *Pending Review* / *Pending Approval* based on the active step's required action; submission recorded as event + `submitted_at` |
| 6.1 | Inbox: number, subject, sender, department, priority, status, date submitted, required action, age; filter/sort | ✅ Inbox tab + full filter bar + sorting |
| 6.2 | Sent/my memos with current workflow participant and dates | ✅ "Created by me" scope |
| 6.3 | Completed workflows view | ✅ "Completed" scope + dashboard card |
| 7 | Details page with complete memo + chronological timeline (user, action, timestamp, comment) | ✅ timeline card from the events table |
| 8 | Comments with author/text/time, chronological, no silent modification, distinction of general vs approval vs rejection vs change-request text | ✅ comments immutable in UI/API; decision notes are displayed on their workflow step and typed events in the timeline |
| 9 | Attachments: upload/download, name, size, uploader, timestamp, restrictions, memo-scoped permissions, no URL guessing | ✅ size/type limits; access re-checked per download; files stored in the database, never served as static files |
| 10 | Notifications for all listed events; in-app; unread identification | ✅ action-required, approved, rejected, changes requested, comment, resubmitted, workflow completed, assigned |
| 11 | Search within authorized data by number/subject/body/author/department/category/status/priority/date-range | ✅ all filters; tenant boundaries always applied |
| 12 | User dashboard items + admin org-level info | ✅ personal + admin dashboards |
| 13 | Departments with name/description/status; admins create/rename/deactivate; deactivation preserves history | ✅ status field, kept in history |
| 14 | Memo categories CRUD with active flag, used for filtering | ✅ Categories page; filter on list |
| 15 | Workflow templates with ordered positions; authors pick template then assign users; custom workflows allowed | ✅ Templates page; template picker in memo form |
| 16 | Delegation: delegate, period, reason, status; actions identify delegate and principal | ✅ Delegation page; decide endpoint accepts active delegates and records "X (acting for Y)"; delegation can end |
| 17 | Versioning on change requests; version number, editor, date, content, linked submission; previous versions viewable; no silent overwrite | ✅ `memo_versions` snapshot on every submission; versions section on detail page |
| 18 | Audit log of all listed events with actor, org, time, object, description; not editable by users | ✅ `events` table incl. login/logout; admin Audit page with filters |
| 19 | Reports: by status/department/category, urgent, avg completion time, pending approvals, rejected, change requests; filters | ✅ Reports page + `/api/reports` |
| 20 | PDF export incl. org info, all memo fields, participants, approval history, comments, final status | ✅ print-optimized export view (`/#/memos/:id/print` → browser Print/Save-as-PDF) |
| 21 | Security (authN, authZ, isolation, hashing, session protection, input validation, upload validation, parameterized queries, generic errors, HTTPS-at-proxy) | ✅ see §26.7 |
| 22 | UI pages incl. login, dashboard, inbox, my memos, creation, details, workflow UI, notifications, search, profile, admin; responsive | ✅ SPA with all pages; responsive layout |
| 23–25, 29 | Deployment, source archive, install docs, demo accounts | ✅ README (install/run/deploy), seed data, this document |

## 26.3 Technology Stack

| Layer | Choice | Why |
|---|---|---|
| Language | JavaScript (Node.js ≥ 22, ESM) | single language across the stack |
| Backend | Express 4 | minimal, well-known |
| Database | PostgreSQL: Neon in production (`DATABASE_URL`), embedded PGlite locally and in tests | data survives redeploys; zero-install local runs |
| Frontend | Vanilla JS SPA (ES modules, hash router), hand-written CSS | no build step — the archive runs with `npm install && npm start` |
| File uploads | Multer (memory storage, bytes saved in Postgres `BYTEA`) | uploads survive redeploys on hosts with wiped disks |
| Auth | scrypt password hashing (`crypto.scryptSync`, per-user salt), opaque random session tokens in HttpOnly `SameSite=Lax` cookies, sessions persisted in DB | no external auth service needed |
| Hosting | any Node host (Render/Railway/Fly/VPS/Docker) — Dockerfile included | single-process app |
| External services | none required (email and object storage are optional integrations) | keeps the demo self-contained |
| AI/vibe-coding tools | ZCode (GLM) used as the AI pair-programmer — see §26.8 | course requirement |

## 26.4 System Architecture

```
┌────────────────────────────────────────────────────────────────────┐
│  Browser (SPA — public/js, no build step)                          │
│  hash router · views (auth, dashboard, memos, admin, account)      │
│  fetch() JSON / FormData  ⇅  cookie session (HttpOnly)             │
└───────────────────────────────┬────────────────────────────────────┘
                                │ HTTP(S)
┌───────────────────────────────▼────────────────────────────────────┐
│  Express server (server.js)                                        │
│  • static hosting + SPA fallback                                   │
│  • attachUser middleware  → req.user / req.org (session lookup)    │
│  • requireAuth / requireAdmin guards                               │
│  routes/                                                           │
│    auth.js   register-org · login · invites · profile · passwords  │
│    admin.js  org · logo · departments · users · categories ·       │
│              templates · audit · reports                           │
│    memos.js  memo CRUD · workflow decisions · comments · files     │
│    misc.js   notifications · delegations · downloads · dashboard   │
└──────────────┬─────────────────────────────┬───────────────────────┘
               │                             │
      ┌────────▼─────────┐         ┌─────────▼──────────┐
      │ PostgreSQL       │         │ Uploaded files     │
      │ Neon (prod) or   │         │ BYTEA tables in    │
      │ embedded PGlite  │         │ the same database  │
      └──────────────────┘         └────────────────────┘
```

- **Frontend** talks only to `/api/*` with JSON or multipart `FormData`.
- **Authentication** is cookie-based; the middleware resolves the session to a
  user and their organization on every request.
- **File storage** is the database itself (`org_logos`, `attachment_files`), so
  files survive redeploys; downloads go through an access-checked endpoint,
  never static hosting.
- **External services:** none mandatory (SMTP/email optional integration
  points are marked in the source).

## 26.5 Database Design

Eleven tables (full DDL in [`schema.sql`](schema.sql)):

- **organizations** — tenant root: name, unique slug identifier, logo, contact
  info, JSON `config` (reference prefix, require-note policy, member-creation
  policy).
- **departments**, **categories**, **workflow_templates** — org-scoped
  configuration entities (templates store ordered position labels + action
  types as JSON).
- **users** — belongs to one organization; role (`admin`/`member`), status
  (`active`/`invited`/`inactive`), department, designation, password hash,
  single-use invite and reset tokens.
- **sessions** — opaque tokens with expiry (signed-in users can be invalidated
  instantly, e.g. on deactivation).
- **memos** — org, ref number, subject, body, priority, status, department,
  category, author, `round`, `submitted_at`, timestamps.
- **memo_steps** — ordered workflow positions: user, action type
  (approval/review), status, decision note, actor, acted-at, round.
- **memo_versions** — immutable content snapshot per submission (version =
  round).
- **comments**, **attachments**, **events** (audit log), **notifications**.

**Multi-tenancy implementation.** Every tenant-owned row carries `org_id`.
The session provides the acting user's `org_id`, and every query filters by it
— there is no endpoint that accepts an org id from the client. Cross-tenant
requests are indistinguishable from missing records (HTTP 404), so ids cannot
be probed. The smoke suite asserts isolation for memo reads, decisions, lists
and attachment downloads.

## 26.6 Workflow Design

A workflow is an ordered list of `memo_steps` chosen at creation (manually, or
pre-filled from an admin-managed template, assigning a user and an action type
— *approval* or *review* — to each position).

- **Activation:** while the memo is a draft, steps are `unstarted`. Submitting
  sets every step `pending`, bumps `round`, snapshots a version and activates
  step 1 (event + notification).
- **The active step** is the lowest-order `pending` step. Only its assigned
  user — or a user covered by an *active delegation* from the assignee — may
  act; the server re-derives this on every decision.
- **Decisions:** *approve*/*acknowledge* complete the step; if another pending
  step remains it becomes active (event + notification), otherwise the memo
  becomes **approved**. *Reject* stops the workflow (**rejected**).
  *Request changes* returns the memo to the author (**changes requested**).
  Reject and request-changes require a note; approvals may carry an optional
  note; an org policy can require notes everywhere.
- **Resubmission:** the author edits (content and/or workflow) and resubmits;
  `round` increments, steps reset to pending, a new version snapshot is taken,
  and the complete decision history of earlier rounds remains queryable in the
  timeline.
- **Ordering guarantee:** C can never act while B is pending — the decide
  endpoint looks up the active step and rejects anyone else with HTTP 403.

## 26.7 Security

- **Passwords:** scrypt with a per-user random salt, constant-time comparison.
  Minimum length 8 enforced everywhere.
- **Sessions:** 256-bit random tokens, HttpOnly + SameSite=Lax cookies,
  server-side expiry, destruction on logout/deactivation/password reset.
- **Authorization:** role and step-assignment checks run server-side on every
  endpoint (`requireAuth`, `requireAdmin`, active-step membership, delegation
  validity, draft visibility). Hiding UI elements is never the enforcement
  mechanism.
- **Tenant isolation:** every query derives `org_id` from the session; ids from
  the client are never trusted. See §26.5.
- **SQL injection:** all statements are prepared with bound parameters.
- **XSS:** all user content is HTML-escaped before rendering; the only
  "rich text" is a whitelist markdown subset applied *after* escaping.
- **File uploads:** size (10 MB) and count limits, image-type filter for logos,
  random stored filenames, extensions sanitized, downloads forced as
  attachments with access checks mirroring memo visibility (draft attachments
  are invisible to non-owners).
- **Error handling:** unexpected errors log server-side and return generic
  messages; no stack traces or SQL reach the client.
- **Transport:** the app trusts `X-Forwarded-Proto`; TLS terminates at the
  hosting proxy (automatic on Render/Railway/Fly), so production traffic and
  generated links are HTTPS.

## 26.8 Vibe-Coding Process

The system was built with ZCode (GLM) as the AI pair-programmer:

- **Communicating requirements:** the official specification (PDF) was given to
  the AI, which extracted a requirements matrix and proposed the architecture,
  data model and workflow semantics before any code was written.
- **Generation loop:** the AI produced the schema, Express routes, workflow
  engine and SPA incrementally, module by module, with the student reviewing
  each file and directing adjustments (e.g. adding delegation and versioning
  after the full specification was read).
- **Evaluation of generated code:** an automated end-to-end suite
  (`scripts/smoke.mjs`, 90 checks) was written early and run after every
  change; it boots the real server on a scratch database and exercises auth,
  workflows, isolation and file handling exactly as an evaluator would.
- **Errors found & fixed during development** (real examples from the
  session): SQL placeholder-count mismatches (`ERR_SQLITE_ERROR: column index
  out of range`) caught by the smoke suite; a query-parameter name mismatch
  that silently disabled the category filter; a missing flex wrapper that left
  the dashboard content below the fold — caught by visual browser testing; an
  invite-token parsing bug in the test harness itself.
- **Verification against the requirements:** the requirements matrix in
  §26.2 was checked item by item against the implementation; the demo
  walkthrough in the README mirrors the spec's demonstration scenario §28.
- The complete prompt/response history is preserved separately as required by
  §27 and linked in the submission.

## 26.9 Known Limitations

1. **Email is link-based.** Without an SMTP provider, invite links are
   copied by an administrator, and password reset links are created by an
   administrator (never shown to the requester); integration points
   for real email are marked in the source.
2. **PDF export uses the browser's print pipeline** (dedicated print view →
   Save as PDF) rather than server-side PDF generation — zero dependencies and
   pixel-perfect, but the user confirms the print dialog.
3. **Files live in Postgres.** Fine at course scale (10 MB per file limit);
   a large deployment would move them to object storage such as S3.
4. **Search** uses SQL `ILIKE` — no full-text ranking/stemming.
5. Delegation covers whole workflows the principal is waiting on, not
   per-memo delegation; step assignment cannot change after submission
   (editors replace the remaining workflow instead).
6. Notifications are in-app only (no email/push) and polled every 30 s rather
   than pushed over WebSockets.

## 26.10 Deployment Information

- **Live System:** `[Insert deployed-system URL]` — deploy per the README
  (Render/Railway/Docker); demo accounts are listed on the login page and in
  the README (`alice@acme.test` / `Password123!` for an administrator,
  `dave@acme.test` for a member with a pending approval, `frank@globex.test`
  for the second tenant).
- **Source Code ZIP:** `[Insert source-code ZIP URL]` — contains all source,
  `package.json`, `Dockerfile`, `.env.example`, `docs/schema.sql`, seed data
  and these instructions. No secrets are included (none exist; the app is
  configured entirely via environment variables).
- **Installation Instructions:** see [`../README.md`](../README.md) — Node ≥
  22.13, `npm install`, `npm start`, data auto-seeds on first run;
  `npm run smoke` reproduces the full verification suite.
