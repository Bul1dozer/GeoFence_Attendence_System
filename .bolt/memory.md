# Project memory

## Product intent & audience

- **TimeMark** — multi-tenant SaaS staff attendance platform: geofenced, server-verified clock-in/out, shift scheduling, leave, corrections, audit.
- Audience: organisations with distributed/on-site staff; roles span owner/admin (config, reports) to employees (clock in/out, leave, notifications). 6 member roles; role-adaptive navigation.
- Aspirational scope beyond current web build: native React Native apps, QR/NFC and office Wi-Fi verification — policies are configurable and DB stores evidence fields, but activation requires mobile/native deployment outside this sandbox. No Docker/email infra here.

## Brand personality & voice

- Trustworthy, compliance-oriented, honest about limitations (transparent "what's real vs. deferred" framing).
- Production-grade, enterprise tone; clear guided flows (sign up → create org → add workplace → assign shift → clock in).

## Visual design & UX direction

- Built with Vite + React, Tailwind CSS, lucide-react icons, `@/` path alias per `.bolt/prompt` (no extra UI/icon packages unless requested).
- Key screens: auth (sign in/up, create/join org via invite code), employee "My day" dashboard (live clock-in/out, monthly stats), attendance monitor with CSV export, employee register, schedule builder, workplace/geofence editor with "use my current location", department/branch management, leave approvals, correction requests, notification inbox, audit log.
- Prefer data-dense but clean admin tables, dashboards with clear status affordances, and guided setup flows.

## Decisions, constraints & rationale

- Stack: Supabase PostgreSQL + FastAPI backend; web built with Vite/React (this environment builds web only — no native).
- Tenant isolation via row-level security; every query auto-scoped to user's organisations regardless of app requests.
- Attendance engine runs as trusted server-side DB functions: official timestamps from server (never device clock), GPS distance check against workplace geofence, duplicate-session blocking, late-minute computation vs. assigned shift with grace period, unpaid-break deduction from worked hours.
- Corrections are manager-applied, traceable adjustments; originals never silently overwritten. Attendance events append-only; audit log immutable.
- Global instructions live in `.bolt/prompt` (styling, packages, aliases) — not restated here.

## Open questions & assumptions

- Assuming 6 member roles are: owner + admin/manager/HR-type roles + employee (exact set not yet confirmed).
- Wi-Fi/network verification and QR/NFC policies: configured in UI but non-functional until native deployment — pending external build.
- Email delivery and Docker deployment assumed out of scope for this sandbox; revisit when moving to production.
- Invite-code joining flow: rotation/expiry rules not yet defined.