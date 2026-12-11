# TimeMark — Staff Attendance Management System

A multi-organisation staff attendance web application built with React, TypeScript, Vite and Supabase PostgreSQL.

## Current implementation

The repository currently contains the responsive web application and Supabase database migrations. The browser application supports:

- Supabase authentication and organisation onboarding.
- Multi-organisation memberships and role-aware navigation.
- Employee, department, branch and workplace administration.
- Weekly schedule assignments and shift templates.
- Manual clock-in and clock-out.
- Server-side GPS geofence validation.
- Attendance sessions, punctuality and worked-time calculations.
- Leave requests and manager review.
- Attendance correction requests and review.
- Attendance monitoring, CSV export, notifications and audit views.

The current web build does **not** yet provide a native Android/iOS client, live Wi-Fi gateway verification, dynamic QR challenge verification or NFC verification. Workplace policies requiring QR, network or NFC are deliberately rejected by the attendance database functions until those integrations are connected. Do not enable an unavailable method for a live workplace.

## Requirements

- Node.js 22 LTS (or a compatible current Node.js release supported by Vite 7).
- npm.
- A Supabase project for hosted development, or the Supabase CLI and Docker for local Supabase development.

## Run the web application locally

1. Clone the repository:

   ```bash
   git clone https://github.com/Bul1dozer/GeoFence_Attendence_System.git
   cd GeoFence_Attendence_System
   ```

2. Install dependencies:

   ```bash
   npm ci
   ```

3. Create your local environment file:

   ```bash
   cp .env.example .env.local
   ```

4. Open `.env.local` and provide the **Project URL** and **anon/public key** from Supabase → Project Settings → API.

   ```dotenv
   VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
   VITE_SUPABASE_ANON_KEY=YOUR_SUPABASE_ANON_KEY
   ```

   Never place a Supabase `service_role` key in a `VITE_*` variable. Vite exposes those values to the browser.

5. Apply the database migrations to a new/local Supabase database:

   ```bash
   npx supabase start
   npx supabase db reset
   ```

   For a hosted Supabase project, first take a database backup, link the project, inspect migration status and then apply reviewed migrations:

   ```bash
   npx supabase login
   npx supabase link --project-ref YOUR_PROJECT_REF
   npx supabase migration list
   npx supabase db push
   ```

   Do not run `db reset` against a hosted/production project. If the earlier Bolt environment already applied some migrations outside the CLI migration history, reconcile the migration history before using `db push`.

6. Start the development server:

   ```bash
   npm run dev
   ```

   Open the URL printed by Vite (normally http://localhost:5173).

## Validation commands

Run these before committing:

```bash
npm run typecheck
npm run lint
npm run build
```

The GitHub Actions workflow runs the same checks on pushes and pull requests.

## Supabase configuration

Database changes live in `supabase/migrations/`. Migrations are forward-only in normal development. Add a new timestamped migration for schema or policy changes; do not edit a migration that has already been applied to a shared database.

The security-hardening migration scopes attendance RPCs to an explicit organisation, closes direct table-write paths for attendance and review workflows, restricts employee records to the employee or authorised roles, and fails closed when a workplace requires a verification method not connected to the web client.

## Important operational notes

- GPS access requires HTTPS in deployed environments (localhost is normally treated as a secure context).
- GPS coordinates are evidence, not infallible proof of physical presence; device spoofing remains a threat.
- A browser cannot reliably prove Wi-Fi association. A trusted workplace gateway integration is required.
- QR and NFC support require their own challenge lifecycle, token validation and device/hardware integration.
- Use a private repository for proprietary business logic. Review commits for secrets before pushing.
- Do not use real employee data until access policies, backups, retention, and applicable employment/privacy requirements have been reviewed.

## Known scope boundaries

This repository is the web/Supabase implementation. A production native mobile app, network gateway agent, dynamic QR station client, NFC adapter, external email/push provider activation and full deployment automation remain separate deliverables. These must be implemented and tested rather than represented by configuration flags alone.
