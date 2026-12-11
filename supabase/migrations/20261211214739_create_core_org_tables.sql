/*
# Core multi-tenant tables: organisations, profiles, memberships, structure

1. New Tables
- `profiles`: one row per authenticated user. Holds full name and platform-admin flag.
- `organisations`: each tenant (company, school, church, etc.) with its own timezone and invite code.
- `organisation_memberships`: links a user to an organisation with a role
  (owner, hr, manager, supervisor, employee, auditor).
- `departments`: organisational departments.
- `branches`: physical branches with address and timezone.
- `work_locations`: workplace sites with GPS geofence (lat/lng/radius) and
  verification configuration (QR, network, NFC requirements).
- `leave_types`: configurable leave types per organisation with annual entitlement.
- `shift_templates`: reusable shift definitions (start/end time, grace period, unpaid break).
2. Security
- RLS enabled on every table. All access requires an authenticated session.
- Organisation-scoped tables are readable by members of that organisation,
  writable only by owner/hr roles (structure) — employees get read access.
- `profiles` readable only by the user themself.
- Helper functions `my_org_ids()` and `has_org_role()` are SECURITY DEFINER so
  policies can check membership without recursive policy problems.
3. Notes
- UUID primary keys, foreign keys, timestamps in UTC (timestamptz).
- The invite code lets new users join an organisation as employees.
- No destructive operations; safe to re-run.
*/

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  full_name text not null default '',
  is_platform_admin boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.organisations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  timezone text not null default 'Africa/Windhoek',
  invite_code text not null unique default upper(substr(md5(random()::text), 1, 8)),
  status text not null default 'active' check (status in ('active','suspended')),
  created_at timestamptz not null default now()
);

create table if not exists public.organisation_memberships (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('owner','hr','manager','supervisor','employee','auditor')),
  created_at timestamptz not null default now(),
  unique (organisation_id, user_id)
);

create table if not exists public.departments (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id) on delete cascade,
  name text not null,
  created_at timestamptz not null default now(),
  unique (organisation_id, name)
);

create table if not exists public.branches (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id) on delete cascade,
  name text not null,
  address text not null default '',
  created_at timestamptz not null default now(),
  unique (organisation_id, name)
);

create table if not exists public.work_locations (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id) on delete cascade,
  branch_id uuid references public.branches(id) on delete set null,
  name text not null,
  latitude double precision,
  longitude double precision,
  geofence_radius_m integer not null default 150,
  require_gps boolean not null default true,
  require_qr boolean not null default false,
  require_network boolean not null default false,
  require_nfc boolean not null default false,
  created_at timestamptz not null default now(),
  unique (organisation_id, name)
);

create table if not exists public.leave_types (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id) on delete cascade,
  name text not null,
  days_per_year numeric not null default 0,
  paid boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organisation_id, name)
);

create table if not exists public.shift_templates (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id) on delete cascade,
  name text not null,
  start_time time not null,
  end_time time not null,
  grace_minutes integer not null default 10,
  unpaid_break_minutes integer not null default 0,
  crosses_midnight boolean not null default false,
  created_at timestamptz not null default now(),
  unique (organisation_id, name)
);

create table if not exists public.employees (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete set null,
  employee_code text not null,
  first_name text not null,
  last_name text not null,
  email text,
  phone text,
  department_id uuid references public.departments(id) on delete set null,
  branch_id uuid references public.branches(id) on delete set null,
  job_title text,
  employment_type text not null default 'full_time' check (employment_type in ('full_time','part_time','contract','casual')),
  status text not null default 'active' check (status in ('active','on_leave','suspended','terminated')),
  date_employed date,
  created_at timestamptz not null default now(),
  unique (organisation_id, employee_code)
);

create table if not exists public.schedule_assignments (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  shift_template_id uuid not null references public.shift_templates(id) on delete cascade,
  weekday smallint not null check (weekday between 0 and 6),
  effective_from date not null default current_date,
  effective_to date,
  created_at timestamptz not null default now(),
  unique (employee_id, shift_template_id, weekday, effective_from)
);

create table if not exists public.attendance_sessions (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  work_location_id uuid references public.work_locations(id) on delete set null,
  shift_template_id uuid references public.shift_templates(id) on delete set null,
  shift_date date not null,
  scheduled_start timestamptz,
  scheduled_end timestamptz,
  clock_in_at timestamptz not null,
  clock_in_source text not null default 'web' check (clock_in_source in ('web','mobile','offline_sync')),
  clock_in_lat double precision,
  clock_in_lng double precision,
  clock_in_distance_m double precision,
  clock_in_verification text not null default 'gps' check (clock_in_verification in ('gps','qr','network','nfc','manual','unverified')),
  clock_out_at timestamptz,
  clock_out_lat double precision,
  clock_out_lng double precision,
  clock_out_distance_m double precision,
  clock_out_verification text check (clock_out_verification in ('gps','qr','network','nfc','manual','unverified')),
  late_minutes integer not null default 0,
  gross_minutes integer,
  net_minutes integer,
  status text not null default 'open' check (status in ('open','complete','incomplete','pending_correction','excused')),
  idempotency_key text,
  created_at timestamptz not null default now(),
  unique (organisation_id, idempotency_key)
);

create table if not exists public.attendance_events (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id) on delete cascade,
  session_id uuid references public.attendance_sessions(id) on delete set null,
  employee_id uuid not null references public.employees(id) on delete cascade,
  event_type text not null check (event_type in ('clock_in','clock_out','correction_applied','offline_sync')),
  occurred_at timestamptz not null,
  client_at timestamptz,
  source text not null default 'web',
  payload jsonb not null default '{}',
  created_at timestamptz not null default now()
);

create table if not exists public.leave_requests (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  leave_type_id uuid not null references public.leave_types(id) on delete restrict,
  start_date date not null,
  end_date date not null,
  days numeric not null,
  reason text not null default '',
  status text not null default 'pending' check (status in ('pending','approved','rejected','cancelled')),
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.correction_requests (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  session_id uuid not null references public.attendance_sessions(id) on delete cascade,
  field text not null check (field in ('clock_in_at','clock_out_at')),
  new_value timestamptz not null,
  reason text not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  requested_by uuid references public.profiles(id) on delete set null,
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  body text not null default '',
  category text not null default 'general',
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null,
  entity text not null,
  entity_id text,
  metadata jsonb not null default '{}',
  created_at timestamptz not null default now()
);

-- ------------------------------------------------------------------
-- Helper functions (SECURITY DEFINER so policies avoid recursion)
-- ------------------------------------------------------------------

create or replace function public.my_org_ids()
returns setof uuid
language sql
security definer
set search_path = public
stable
as $$
  select organisation_id from public.organisation_memberships
  where user_id = auth.uid()
$$;

create or replace function public.has_org_role(p_org uuid, p_roles text[])
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.organisation_memberships
    where organisation_id = p_org
      and user_id = auth.uid()
      and role = any (p_roles)
  )
$$;

create or replace function public.my_role_in(p_org uuid)
returns text
language sql
security definer
set search_path = public
stable
as $$
  select role from public.organisation_memberships
  where organisation_id = p_org and user_id = auth.uid()
  limit 1
$$;

-- ------------------------------------------------------------------
-- Enable RLS
-- ------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.organisations enable row level security;
alter table public.organisation_memberships enable row level security;
alter table public.departments enable row level security;
alter table public.branches enable row level security;
alter table public.work_locations enable row level security;
alter table public.leave_types enable row level security;
alter table public.shift_templates enable row level security;
alter table public.employees enable row level security;
alter table public.schedule_assignments enable row level security;
alter table public.attendance_sessions enable row level security;
alter table public.attendance_events enable row level security;
alter table public.leave_requests enable row level security;
alter table public.correction_requests enable row level security;
alter table public.notifications enable row level security;
alter table public.audit_logs enable row level security;

-- ------------------------------------------------------------------
-- Policies
-- ------------------------------------------------------------------

drop policy if exists "Users read own profile" on public.profiles;
create policy "Users read own profile" on public.profiles
  for select to authenticated using (auth.uid() = id);

drop policy if exists "Users update own profile" on public.profiles;
create policy "Users update own profile" on public.profiles
  for update to authenticated using (auth.uid() = id) with check (auth.uid() = id);

drop policy if exists "Members read organisation" on public.organisations;
create policy "Members read organisation" on public.organisations
  for select to authenticated using (id in (select public.my_org_ids()));

drop policy if exists "Owners create organisation" on public.organisations;
create policy "Owners create organisation" on public.organisations
  for insert to authenticated with check (true);

drop policy if exists "Admins update organisation" on public.organisations;
create policy "Admins update organisation" on public.organisations
  for update to authenticated
  using (public.has_org_role(id, array['owner','hr']))
  with check (public.has_org_role(id, array['owner','hr']));

drop policy if exists "Members read own memberships" on public.organisation_memberships;
create policy "Members read own memberships" on public.organisation_memberships
  for select to authenticated
  using (
    user_id = auth.uid()
    or has_org_role(organisation_id, array['owner','hr','manager','supervisor','auditor'])
  );

drop policy if exists "Admins manage memberships" on public.organisation_memberships;
create policy "Admins manage memberships" on public.organisation_memberships
  for insert to authenticated with check (public.has_org_role(organisation_id, array['owner','hr']));

drop policy if exists "Admins update memberships" on public.organisation_memberships;
create policy "Admins update memberships" on public.organisation_memberships
  for update to authenticated
  using (public.has_org_role(organisation_id, array['owner','hr']))
  with check (public.has_org_role(organisation_id, array['owner','hr']));

drop policy if exists "Admins delete memberships" on public.organisation_memberships;
create policy "Admins delete memberships" on public.organisation_memberships
  for delete to authenticated
  using (public.has_org_role(organisation_id, array['owner','hr']));

-- Structure tables: all members read, admin roles write
create or replace function public.org_structure_policy(p_table text) returns void
language plpgsql security definer set search_path = public as $$
begin
  execute format($f$
    drop policy if exists "Members read %1$s" on public.%1$I;
    create policy "Members read %1$s" on public.%1$I
      for select to authenticated
      using (organisation_id in (select public.my_org_ids()));

    drop policy if exists "Admins insert %1$s" on public.%1$I;
    create policy "Admins insert %1$s" on public.%1$I
      for insert to authenticated
      with check (public.has_org_role(organisation_id, array['owner','hr']));

    drop policy if exists "Admins update %1$s" on public.%1$I;
    create policy "Admins update %1$s" on public.%1$I
      for update to authenticated
      using (public.has_org_role(organisation_id, array['owner','hr']))
      with check (public.has_org_role(organisation_id, array['owner','hr']));

    drop policy if exists "Admins delete %1$s" on public.%1$I;
    create policy "Admins delete %1$s" on public.%1$I
      for delete to authenticated
      using (public.has_org_role(organisation_id, array['owner','hr']));
  $f$, p_table);
end;
$$;

select public.org_structure_policy('departments');
select public.org_structure_policy('branches');
select public.org_structure_policy('work_locations');
select public.org_structure_policy('leave_types');
select public.org_structure_policy('shift_templates');

-- Employees: members read; admins write
drop policy if exists "Members read employees" on public.employees;
create policy "Members read employees" on public.employees
  for select to authenticated using (organisation_id in (select public.my_org_ids()));

drop policy if exists "Admins insert employees" on public.employees;
create policy "Admins insert employees" on public.employees
  for insert to authenticated with check (public.has_org_role(organisation_id, array['owner','hr']));

drop policy if exists "Admins update employees" on public.employees;
create policy "Admins update employees" on public.employees
  for update to authenticated
  using (public.has_org_role(organisation_id, array['owner','hr']))
  with check (public.has_org_role(organisation_id, array['owner','hr']));

drop policy if exists "Admins delete employees" on public.employees;
create policy "Admins delete employees" on public.employees
  for delete to authenticated using (public.has_org_role(organisation_id, array['owner','hr']));

-- Schedule assignments: members read; admins write
drop policy if exists "Members read schedule_assignments" on public.schedule_assignments;
create policy "Members read schedule_assignments" on public.schedule_assignments
  for select to authenticated using (organisation_id in (select public.my_org_ids()));

drop policy if exists "Admins insert schedule_assignments" on public.schedule_assignments;
create policy "Admins insert schedule_assignments" on public.schedule_assignments
  for insert to authenticated with check (public.has_org_role(organisation_id, array['owner','hr','manager']));

drop policy if exists "Admins update schedule_assignments" on public.schedule_assignments;
create policy "Admins update schedule_assignments" on public.schedule_assignments
  for update to authenticated
  using (public.has_org_role(organisation_id, array['owner','hr','manager']))
  with check (public.has_org_role(organisation_id, array['owner','hr','manager']));

drop policy if exists "Admins delete schedule_assignments" on public.schedule_assignments;
create policy "Admins delete schedule_assignments" on public.schedule_assignments
  for delete to authenticated using (public.has_org_role(organisation_id, array['owner','hr','manager']));

-- Attendance sessions: members read; employees create own via RPC (service-side)
drop policy if exists "Members read attendance_sessions" on public.attendance_sessions;
create policy "Members read attendance_sessions" on public.attendance_sessions
  for select to authenticated using (organisation_id in (select public.my_org_ids()));

drop policy if exists "Admins update attendance_sessions" on public.attendance_sessions;
create policy "Admins update attendance_sessions" on public.attendance_sessions
  for update to authenticated
  using (public.has_org_role(organisation_id, array['owner','hr','manager']))
  with check (public.has_org_role(organisation_id, array['owner','hr','manager']));

-- Attendance events: members read; inserted only via SECURITY DEFINER RPC
drop policy if exists "Members read attendance_events" on public.attendance_events;
create policy "Members read attendance_events" on public.attendance_events
  for select to authenticated using (organisation_id in (select public.my_org_ids()));

-- Leave requests: members read; employees create own; admins review
drop policy if exists "Members read leave_requests" on public.leave_requests;
create policy "Members read leave_requests" on public.leave_requests
  for select to authenticated using (organisation_id in (select public.my_org_ids()));

drop policy if exists "Employees create own leave_requests" on public.leave_requests;
create policy "Employees create own leave_requests" on public.leave_requests
  for insert to authenticated with check (
    exists (
      select 1 from public.employees e
      where e.id = employee_id
        and e.user_id = auth.uid()
        and e.organisation_id in (select public.my_org_ids())
    )
    or public.has_org_role(organisation_id, array['owner','hr','manager'])
  );

drop policy if exists "Approvers update leave_requests" on public.leave_requests;
create policy "Approvers update leave_requests" on public.leave_requests
  for update to authenticated
  using (public.has_org_role(organisation_id, array['owner','hr','manager']))
  with check (public.has_org_role(organisation_id, array['owner','hr','manager']));

-- Correction requests: members read; employees create own; admins review
drop policy if exists "Members read correction_requests" on public.correction_requests;
create policy "Members read correction_requests" on public.correction_requests
  for select to authenticated using (organisation_id in (select public.my_org_ids()));

drop policy if exists "Employees create own correction_requests" on public.correction_requests;
create policy "Employees create own correction_requests" on public.correction_requests
  for insert to authenticated with check (
    exists (
      select 1 from public.employees e
      where e.id = employee_id
        and e.user_id = auth.uid()
        and e.organisation_id in (select public.my_org_ids())
    )
  );

drop policy if exists "Approvers update correction_requests" on public.correction_requests;
create policy "Approvers update correction_requests" on public.correction_requests
  for update to authenticated
  using (public.has_org_role(organisation_id, array['owner','hr','manager']))
  with check (public.has_org_role(organisation_id, array['owner','hr','manager']));

-- Notifications: each user sees own
drop policy if exists "Users read own notifications" on public.notifications;
create policy "Users read own notifications" on public.notifications
  for select to authenticated using (user_id = auth.uid());

drop policy if exists "Users update own notifications" on public.notifications;
create policy "Users update own notifications" on public.notifications
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Audit logs: append-only via RPC; readable by admin roles
drop policy if exists "Admins read audit_logs" on public.audit_logs;
create policy "Admins read audit_logs" on public.audit_logs
  for select to authenticated
  using (public.has_org_role(organisation_id, array['owner','hr','auditor']));

-- ------------------------------------------------------------------
-- Grants
-- ------------------------------------------------------------------
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.profiles to authenticated;
grant select, insert, update, delete on public.organisations to authenticated;
grant select, insert, update, delete on public.organisation_memberships to authenticated;
grant select, insert, update, delete on public.departments to authenticated;
grant select, insert, update, delete on public.branches to authenticated;
grant select, insert, update, delete on public.work_locations to authenticated;
grant select, insert, update, delete on public.leave_types to authenticated;
grant select, insert, update, delete on public.shift_templates to authenticated;
grant select, insert, update, delete on public.employees to authenticated;
grant select, insert, update, delete on public.schedule_assignments to authenticated;
grant select, update on public.attendance_sessions to authenticated;
grant select on public.attendance_events to authenticated;
grant select, insert, update on public.leave_requests to authenticated;
grant select, insert, update on public.correction_requests to authenticated;
grant select, insert, update on public.notifications to authenticated;
grant select on public.audit_logs to authenticated;

revoke execute on function public.org_structure_policy(text) from public, anon, authenticated;
grant execute on function public.my_org_ids() to authenticated;
grant execute on function public.has_org_role(uuid, text[]) to authenticated;
grant execute on function public.my_role_in(uuid) to authenticated;

-- Indexes for common queries
create index if not exists idx_memberships_user on public.organisation_memberships(user_id);
create index if not exists idx_employees_org on public.employees(organisation_id);
create index if not exists idx_employees_user on public.employees(user_id);
create index if not exists idx_sessions_org_date on public.attendance_sessions(organisation_id, shift_date);
create index if not exists idx_sessions_employee on public.attendance_sessions(employee_id, shift_date);
create index if not exists idx_events_org on public.attendance_events(organisation_id, occurred_at);
create index if not exists idx_leave_org on public.leave_requests(organisation_id, status);
create index if not exists idx_corrections_org on public.correction_requests(organisation_id, status);
create index if not exists idx_notifications_user on public.notifications(user_id, read_at);
create index if not exists idx_audit_org on public.audit_logs(organisation_id, created_at);
create index if not exists idx_assignments_employee on public.schedule_assignments(employee_id, weekday);