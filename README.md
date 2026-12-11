# TimeMark — Staff Attendance Management System

A multi-organisation staff attendance web application built with React, TypeScript, Vite and Supabase PostgreSQL.

## Current implementation

The repository contains a responsive web application and Supabase database migrations for:

- Supabase authentication and organisation onboarding.
- Multi-organisation memberships and role-aware navigation.
- Employee, department, branch and workplace administration.
- Weekly shift templates and employee schedule assignments.
- Manual clock-in and clock-out.
- Server-side GPS geofence validation.
- Attendance sessions, punctuality classification and worked-time calculations.
- Leave requests and review.
- Attendance correction requests and review.
- Attendance monitoring, CSV export, notifications and audit views.

The current web build does not yet include a native Android/iOS application, a live workplace Wi-Fi gateway, dynamic QR challenge verification or NFC verification. If a workplace requires QR, network or NFC, the database attendance functions reject the attendance action until the relevant integration is deployed. Do not enable an unavailable method at a live workplace.

## Requirements

- Node.js 22 LTS (22.12 or newer recommended).
- npm.
- A Supabase project for hosted development, **or** the Supabase CLI and Docker for local Supabase development.

## 1. Get the code and install dependencies

```bash
git clone https://github.com/Bul1dozer/GeoFence_Attendence_System.git
cd GeoFence_Attendence_System
npm ci
```

## 2. Configure Supabase

Create a local environment file:

```bash
cp .env.example .env.local
```

Edit `.env.local` and set the Supabase **Project URL** and **anon/public key**. These are available in Supabase → Project Settings → API.

```dotenv
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR_SUPABASE_ANON_KEY
```

Only use the anon/public key in the browser. Never put a `service_role` key in a `VITE_*` variable; Vite exposes those values to every application user.

### Option A — Use an existing hosted Supabase project

If the project is already connected to the Bolt/Supabase database that contains your organisation data:

1. Confirm that `.env.local` points to that exact project.
2. Back up the database before changing its schema.
3. Install/use the Supabase CLI and authenticate.
4. Link the local project and inspect migration history.

```bash
npx supabase login
npx supabase link --project-ref YOUR_PROJECT_REF
npx supabase migration list
```

Review the migration list before applying anything. The initial migrations may already have been applied by the Bolt environment without being recorded in the local Supabase CLI migration history. Reconcile that history with the actual remote database first. Do not blindly push migrations into a database with existing data.

Once the migration history is aligned and the SQL has been reviewed, apply pending migrations:

```bash
npx supabase db push
```

Do **not** run `supabase db reset` against a hosted or production project.

### Option B — Run a disposable local Supabase stack

This is suitable for a fresh local development database. Docker must be running.

```bash
npx supabase start
npx supabase status
```

Copy the local API URL and anon key printed by the status command into `.env.local`. Then apply all repository migrations to the local database:

```bash
npx supabase db reset
```

This reset destroys and recreates the local Supabase database. Use it only for the disposable local stack, never for the hosted database.

## 3. Start the web application

```bash
npm run dev
```

Open the local URL printed by Vite, normally:

http://localhost:5173

GPS access works on localhost in modern browsers. A deployed application must use HTTPS for browser geolocation.

## 4. Validate the application

Run these checks before committing or deploying:

```bash
npm run typecheck
npm run lint
npm run build
```

GitHub Actions is configured to run the same checks on pushes and pull requests.

## Database changes

Database changes live in `supabase/migrations/`. Treat migrations as forward-only once they have been applied to a shared database. Add a new timestamped migration for each subsequent change instead of editing an already-applied migration.

The security-hardening migration scopes clock-in/out operations to the explicitly selected organisation, uses the organisation's time zone, blocks unscheduled-day clock-ins, distinguishes early/on-time/late arrival, removes direct client-side update paths for attendance and review operations, tightens tenant matching, and fails closed when an unsupported verification method is required.

## Security and operational notes

- GPS is evidence, not infallible proof of physical presence; device location spoofing remains possible.
- A browser cannot reliably prove Wi-Fi association. A trusted workplace gateway is required for network verification.
- QR and NFC require dedicated challenge/token validation and device or reader integration.
- The repository is currently public. Make it private in GitHub Settings if the source is proprietary or not intended for public distribution.
- Review commits for secrets before pushing.
- Do not use real employee data until access policies, backups, retention and applicable employment/privacy obligations have been reviewed.

## Known scope boundaries

This is the web/Supabase implementation. Native mobile applications, workplace network gateway software, dynamic QR station client, NFC adapters, external email/push provider activation, advanced offline synchronisation and production deployment automation still require implementation and testing. They must not be represented as live merely because configuration fields exist.
