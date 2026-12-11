/*
 * Security and attendance hardening.
 *
 * This migration closes direct-table write paths that could bypass the
 * attendance engine, scopes employee data to the caller or authorised roles,
 * makes attendance operations organisation-aware, and adds audited review
 * functions for leave and correction requests.
 */

-- ---------------------------------------------------------------------------
-- Add an explicit arrival classification, separate from session lifecycle.
-- ---------------------------------------------------------------------------

alter table public.attendance_sessions
  add column if not exists arrival_status text not null default 'unscheduled'
  check (arrival_status in ('early', 'on_time', 'late', 'unscheduled'));

update public.attendance_sessions
set arrival_status = case
  when scheduled_start is null then 'unscheduled'
  when clock_in_at < scheduled_start then 'early'
  when late_minutes > 0 then 'late'
  else 'on_time'
end
where arrival_status = 'unscheduled' and scheduled_start is not null;

-- ---------------------------------------------------------------------------
-- Tighten sensitive table privileges
-- ---------------------------------------------------------------------------

drop policy if exists "Users update own profile" on public.profiles;
create policy "Users update own profile"
  on public.profiles for update to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

revoke insert, update, delete on public.profiles from authenticated;
grant select on public.profiles to authenticated;
grant update (full_name) on public.profiles to authenticated;

drop policy if exists "Owners create organisation" on public.organisations;
revoke insert, delete on public.organisations from authenticated;
grant select, update on public.organisations to authenticated;

drop policy if exists "Admins delete employees" on public.employees;
revoke delete on public.employees from authenticated;

drop policy if exists "Admins update attendance_sessions" on public.attendance_sessions;
revoke update on public.attendance_sessions from authenticated;
grant select on public.attendance_sessions to authenticated;

drop policy if exists "Approvers update leave_requests" on public.leave_requests;
revoke update on public.leave_requests from authenticated;
grant select, insert on public.leave_requests to authenticated;

drop policy if exists "Approvers update correction_requests" on public.correction_requests;
revoke update on public.correction_requests from authenticated;
grant select, insert on public.correction_requests to authenticated;

drop policy if exists "Members insert notifications" on public.notifications;
revoke insert on public.notifications from authenticated;

-- ---------------------------------------------------------------------------
-- Restrict organisation-wide employee data to authorised roles.
-- Employees retain access to their own records.
-- ---------------------------------------------------------------------------

drop policy if exists "Members read employees" on public.employees;
create policy "Employees read own or authorised directory"
  on public.employees for select to authenticated
  using (
    user_id = auth.uid()
    or public.has_org_role(
      organisation_id,
      array['owner','hr','manager','supervisor','auditor']
    )
  );

drop policy if exists "Members read schedule_assignments" on public.schedule_assignments;
create policy "Employees read own or authorised schedules"
  on public.schedule_assignments for select to authenticated
  using (
    exists (
      select 1
      from public.employees e
      where e.id = schedule_assignments.employee_id
        and e.user_id = auth.uid()
        and e.organisation_id = schedule_assignments.organisation_id
    )
    or public.has_org_role(
      organisation_id,
      array['owner','hr','manager','supervisor','auditor']
    )
  );

drop policy if exists "Members read attendance_sessions" on public.attendance_sessions;
create policy "Employees read own or authorised attendance"
  on public.attendance_sessions for select to authenticated
  using (
    exists (
      select 1 from public.employees e
      where e.id = attendance_sessions.employee_id
        and e.user_id = auth.uid()
        and e.organisation_id = attendance_sessions.organisation_id
    )
    or public.has_org_role(
      organisation_id,
      array['owner','hr','manager','supervisor','auditor']
    )
  );

drop policy if exists "Members read attendance_events" on public.attendance_events;
create policy "Employees read own or authorised attendance events"
  on public.attendance_events for select to authenticated
  using (
    exists (
      select 1 from public.employees e
      where e.id = attendance_events.employee_id
        and e.user_id = auth.uid()
        and e.organisation_id = attendance_events.organisation_id
    )
    or public.has_org_role(
      organisation_id,
      array['owner','hr','manager','supervisor','auditor']
    )
  );

drop policy if exists "Members read leave_requests" on public.leave_requests;
create policy "Employees read own or authorised leave requests"
  on public.leave_requests for select to authenticated
  using (
    exists (
      select 1 from public.employees e
      where e.id = leave_requests.employee_id
        and e.user_id = auth.uid()
        and e.organisation_id = leave_requests.organisation_id
    )
    or public.has_org_role(
      organisation_id,
      array['owner','hr','manager','supervisor','auditor']
    )
  );

drop policy if exists "Members read correction_requests" on public.correction_requests;
create policy "Employees read own or authorised correction requests"
  on public.correction_requests for select to authenticated
  using (
    exists (
      select 1 from public.employees e
      where e.id = correction_requests.employee_id
        and e.user_id = auth.uid()
        and e.organisation_id = correction_requests.organisation_id
    )
    or public.has_org_role(
      organisation_id,
      array['owner','hr','manager','supervisor','auditor']
    )
  );

-- A single employee may not have two simultaneously open sessions, even if
-- two devices submit clock-in requests at almost exactly the same time.
create unique index if not exists uq_attendance_one_open_session_per_employee
  on public.attendance_sessions(employee_id)
  where status = 'open';

-- ---------------------------------------------------------------------------
-- Private notification helper. It can only be called by trusted database
-- functions; a caller cannot create notifications for another organisation.
-- ---------------------------------------------------------------------------

create or replace function public.notify_org_user(
  p_org uuid,
  p_user uuid,
  p_title text,
  p_body text default '',
  p_category text default 'general'
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_org is null or p_user is null or coalesce(trim(p_title), '') = '' then
    raise exception 'NOTIFICATION_INVALID: required notification details are missing';
  end if;

  if not exists (
    select 1 from public.organisation_memberships m
    where m.organisation_id = p_org and m.user_id = p_user
  ) then
    raise exception 'NOTIFICATION_RECIPIENT_INVALID: recipient is not a member of this organisation';
  end if;

  insert into public.notifications (organisation_id, user_id, title, body, category)
  values (p_org, p_user, trim(p_title), coalesce(p_body, ''), coalesce(p_category, 'general'));
end;
$$;

revoke all on function public.notify_org_user(uuid, uuid, text, text, text)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Organisation-aware clock-in. The active organisation is explicit so users
-- who belong to multiple organisations cannot clock into the wrong employee
-- record. Unsupported required verification methods fail closed.
-- ---------------------------------------------------------------------------

drop function if exists public.api_clock_in(uuid, double precision, double precision, timestamptz, text);
drop function if exists public.api_clock_out(double precision, double precision, timestamptz);

create or replace function public.api_clock_in(
  p_organisation_id uuid,
  p_work_location_id uuid,
  p_lat double precision default null,
  p_lng double precision default null,
  p_client_at timestamptz default null,
  p_idempotency_key text default null
)
returns public.attendance_sessions
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_employee public.employees;
  v_location public.work_locations;
  v_session public.attendance_sessions;
  v_timezone text;
  v_now timestamptz := clock_timestamp();
  v_shift_date date;
  v_sched_start timestamptz := null;
  v_sched_end timestamptz := null;
  v_grace integer := 0;
  v_template_id uuid := null;
  v_distance double precision := null;
  v_late integer := 0;
  v_arrival_status text := 'unscheduled';
begin
  if v_user is null then
    raise exception 'UNAUTHENTICATED: sign in first';
  end if;
  if p_organisation_id is null or p_work_location_id is null then
    raise exception 'LOCATION_REQUIRED: choose an organisation and workplace';
  end if;
  if p_idempotency_key is null or length(p_idempotency_key) < 16
     or length(p_idempotency_key) > 128 then
    raise exception 'IDEMPOTENCY_KEY_REQUIRED: submit a valid unique request key';
  end if;

  select o.timezone into v_timezone
  from public.organisations o
  where o.id = p_organisation_id and o.status = 'active';

  if v_timezone is null then
    raise exception 'ORGANISATION_UNAVAILABLE: organisation not found or not active';
  end if;

  select e.* into v_employee
  from public.employees e
  join public.organisation_memberships m
    on m.organisation_id = e.organisation_id and m.user_id = v_user
  where e.user_id = v_user
    and e.organisation_id = p_organisation_id
    and e.status = 'active'
  order by e.created_at desc
  limit 1
  for update of e;

  if v_employee.id is null then
    raise exception 'NO_EMPLOYEE_RECORD: your account is not linked to an active employee record in this organisation';
  end if;

  -- Return a prior result for an idempotent retry without adding a second event.
  select * into v_session
  from public.attendance_sessions
  where organisation_id = p_organisation_id
    and idempotency_key = p_idempotency_key;

  if v_session.id is not null then
    if v_session.employee_id <> v_employee.id then
      raise exception 'IDEMPOTENCY_KEY_CONFLICT: request key belongs to another employee';
    end if;
    return v_session;
  end if;

  select * into v_location
  from public.work_locations
  where id = p_work_location_id
    and organisation_id = p_organisation_id;

  if v_location.id is null then
    raise exception 'LOCATION_INVALID: workplace does not belong to this organisation';
  end if;

  if not (v_location.require_gps or v_location.require_qr
          or v_location.require_network or v_location.require_nfc) then
    raise exception 'VERIFICATION_POLICY_REQUIRED: configure at least one workplace verification method';
  end if;

  if v_location.require_qr or v_location.require_network or v_location.require_nfc then
    raise exception 'VERIFICATION_METHOD_UNAVAILABLE: this workplace requires QR, network or NFC verification that is not yet connected in this web build';
  end if;

  if v_location.require_gps then
    if p_lat is null or p_lng is null
       or p_lat < -90 or p_lat > 90
       or p_lng < -180 or p_lng > 180 then
      raise exception 'GPS_REQUIRED: valid location coordinates are required';
    end if;
    if v_location.latitude is null or v_location.longitude is null
       or v_location.geofence_radius_m <= 0 then
      raise exception 'GEOFENCE_NOT_CONFIGURED: workplace coordinates and radius must be configured';
    end if;

    v_distance := 6371000 * 2 * asin(sqrt(
      least(1, greatest(0,
        power(sin(radians(v_location.latitude - p_lat) / 2), 2) +
        cos(radians(p_lat)) * cos(radians(v_location.latitude)) *
        power(sin(radians(v_location.longitude - p_lng) / 2), 2)
      ))
    ));

    if v_distance > v_location.geofence_radius_m then
      raise exception 'GEOFENCE_FAIL: you appear to be % m from % (limit % m)',
        round(v_distance::numeric, 0), v_location.name, v_location.geofence_radius_m;
    end if;
  end if;

  if exists (
    select 1 from public.attendance_sessions s
    where s.employee_id = v_employee.id and s.status = 'open'
  ) then
    raise exception 'OPEN_SESSION: you already have an active attendance session';
  end if;

  v_shift_date := (v_now at time zone v_timezone)::date;

  select
    st.id,
    ((v_shift_date + st.start_time) at time zone v_timezone),
    ((v_shift_date + st.end_time
      + case when st.crosses_midnight or st.end_time <= st.start_time
             then interval '1 day' else interval '0 day' end) at time zone v_timezone),
    coalesce(st.grace_minutes, 0)
  into v_template_id, v_sched_start, v_sched_end, v_grace
  from public.schedule_assignments sa
  join public.shift_templates st
    on st.id = sa.shift_template_id
   and st.organisation_id = sa.organisation_id
  where sa.employee_id = v_employee.id
    and sa.organisation_id = p_organisation_id
    and sa.weekday = extract(dow from v_shift_date)::smallint
    and sa.effective_from <= v_shift_date
    and (sa.effective_to is null or sa.effective_to >= v_shift_date)
  order by abs(extract(epoch from (
    v_now - ((v_shift_date + st.start_time) at time zone v_timezone)
  )))
  limit 1;

  if v_template_id is null or v_sched_start is null then
    raise exception 'NO_SCHEDULED_SHIFT: you are not scheduled to work at this organisation today. Contact your manager if an exception is required';
  end if;

  v_late := greatest(
    0,
    ceil(extract(epoch from (v_now - v_sched_start)) / 60 - v_grace)
  )::integer;

  v_arrival_status := case
    when v_now < v_sched_start then 'early'
    when v_late > 0 then 'late'
    else 'on_time'
  end;

  insert into public.attendance_sessions (
    organisation_id, employee_id, work_location_id, shift_template_id, shift_date,
    scheduled_start, scheduled_end, clock_in_at, clock_in_source,
    clock_in_lat, clock_in_lng, clock_in_distance_m, clock_in_verification,
    late_minutes, arrival_status, status, idempotency_key
  )
  values (
    p_organisation_id, v_employee.id, p_work_location_id, v_template_id, v_shift_date,
    v_sched_start, v_sched_end, v_now, 'web',
    p_lat, p_lng, v_distance,
    case when v_distance is not null then 'gps' else 'manual' end,
    v_late, v_arrival_status, 'open', p_idempotency_key
  )
  returning * into v_session;

  insert into public.attendance_events (
    organisation_id, session_id, employee_id, event_type, occurred_at, client_at, source, payload
  )
  values (
    p_organisation_id, v_session.id, v_employee.id, 'clock_in', v_now, p_client_at, 'web',
    jsonb_build_object(
      'latitude', p_lat,
      'longitude', p_lng,
      'distance_m', v_distance,
      'work_location_id', p_work_location_id,
      'verification', v_session.clock_in_verification
    )
  );

  return v_session;
end;
$$;

create or replace function public.api_clock_out(
  p_organisation_id uuid,
  p_lat double precision default null,
  p_lng double precision default null,
  p_client_at timestamptz default null
)
returns public.attendance_sessions
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_employee public.employees;
  v_location public.work_locations;
  v_session public.attendance_sessions;
  v_now timestamptz := clock_timestamp();
  v_distance double precision := null;
  v_gross integer;
  v_net integer;
  v_break integer := 0;
begin
  if v_user is null then
    raise exception 'UNAUTHENTICATED: sign in first';
  end if;
  if p_organisation_id is null then
    raise exception 'ORGANISATION_REQUIRED: select an organisation';
  end if;

  select e.* into v_employee
  from public.employees e
  join public.organisation_memberships m
    on m.organisation_id = e.organisation_id and m.user_id = v_user
  where e.user_id = v_user
    and e.organisation_id = p_organisation_id
    and e.status <> 'terminated'
  order by e.created_at desc
  limit 1;

  if v_employee.id is null then
    raise exception 'NO_EMPLOYEE_RECORD: your account is not linked to an employee record in this organisation';
  end if;

  select * into v_session
  from public.attendance_sessions
  where employee_id = v_employee.id
    and organisation_id = p_organisation_id
    and status = 'open'
  order by clock_in_at desc
  limit 1
  for update;

  if v_session.id is null then
    raise exception 'NO_OPEN_SESSION: you have no active attendance session in this organisation';
  end if;

  if v_session.work_location_id is not null then
    select * into v_location
    from public.work_locations
    where id = v_session.work_location_id
      and organisation_id = p_organisation_id;

    if v_location.id is null then
      raise exception 'LOCATION_INVALID: attendance workplace is no longer available';
    end if;

    if v_location.require_qr or v_location.require_network or v_location.require_nfc then
      raise exception 'VERIFICATION_METHOD_UNAVAILABLE: this workplace requires a departure verification method not connected in this web build';
    end if;

    if v_location.require_gps then
      if p_lat is null or p_lng is null
         or p_lat < -90 or p_lat > 90
         or p_lng < -180 or p_lng > 180 then
        raise exception 'GPS_REQUIRED: valid location coordinates are required';
      end if;
      if v_location.latitude is null or v_location.longitude is null
         or v_location.geofence_radius_m <= 0 then
        raise exception 'GEOFENCE_NOT_CONFIGURED: workplace coordinates and radius must be configured';
      end if;

      v_distance := 6371000 * 2 * asin(sqrt(
        least(1, greatest(0,
          power(sin(radians(v_location.latitude - p_lat) / 2), 2) +
          cos(radians(p_lat)) * cos(radians(v_location.latitude)) *
          power(sin(radians(v_location.longitude - p_lng) / 2), 2)
        ))
      ));

      if v_distance > v_location.geofence_radius_m then
        raise exception 'GEOFENCE_FAIL: you appear to be % m from % (limit % m)',
          round(v_distance::numeric, 0), v_location.name, v_location.geofence_radius_m;
      end if;
    end if;
  end if;

  v_gross := greatest(0, floor(extract(epoch from (v_now - v_session.clock_in_at)) / 60))::integer;

  if v_session.shift_template_id is not null then
    select coalesce(unpaid_break_minutes, 0)
      into v_break
    from public.shift_templates
    where id = v_session.shift_template_id
      and organisation_id = p_organisation_id;
  end if;

  v_net := greatest(0, v_gross - coalesce(v_break, 0));

  update public.attendance_sessions
  set clock_out_at = v_now,
      clock_out_lat = p_lat,
      clock_out_lng = p_lng,
      clock_out_distance_m = v_distance,
      clock_out_verification = case when v_distance is not null then 'gps' else 'manual' end,
      gross_minutes = v_gross,
      net_minutes = v_net,
      status = 'complete'
  where id = v_session.id
  returning * into v_session;

  insert into public.attendance_events (
    organisation_id, session_id, employee_id, event_type, occurred_at, client_at, source, payload
  )
  values (
    p_organisation_id, v_session.id, v_employee.id, 'clock_out', v_now, p_client_at, 'web',
    jsonb_build_object(
      'latitude', p_lat,
      'longitude', p_lng,
      'distance_m', v_distance,
      'verification', v_session.clock_out_verification
    )
  );

  return v_session;
end;
$$;

-- ---------------------------------------------------------------------------
-- Trusted leave and correction review operations. These replace direct table
-- updates so review actions always create an audit entry and notification.
-- ---------------------------------------------------------------------------

create or replace function public.api_review_leave_request(
  p_request_id uuid,
  p_decision text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_request public.leave_requests;
  v_user uuid := auth.uid();
  v_employee_user uuid;
begin
  if v_user is null then
    raise exception 'UNAUTHENTICATED: sign in first';
  end if;
  if p_decision is null or p_decision not in ('approved', 'rejected') then
    raise exception 'DECISION_INVALID: choose approved or rejected';
  end if;

  select * into v_request
  from public.leave_requests
  where id = p_request_id
  for update;

  if v_request.id is null then
    raise exception 'NOT_FOUND: leave request not found';
  end if;
  if not public.has_org_role(
    v_request.organisation_id,
    array['owner','hr','manager','supervisor']
  ) then
    raise exception 'FORBIDDEN: you cannot review leave in this organisation';
  end if;
  if v_request.status <> 'pending' then
    raise exception 'ALREADY_REVIEWED: this leave request has already been reviewed';
  end if;

  update public.leave_requests
  set status = p_decision,
      reviewed_by = v_user,
      reviewed_at = clock_timestamp()
  where id = p_request_id;

  select user_id into v_employee_user
  from public.employees where id = v_request.employee_id;

  if v_employee_user is not null then
    perform public.notify_org_user(
      v_request.organisation_id,
      v_employee_user,
      'Leave request ' || p_decision,
      'Your leave request from ' || v_request.start_date::text || ' to ' || v_request.end_date::text || ' was ' || p_decision || '.',
      'leave'
    );
  end if;

  insert into public.audit_logs (organisation_id, actor_id, action, entity, entity_id, metadata)
  values (
    v_request.organisation_id, v_user, 'leave.' || p_decision, 'leave_request',
    p_request_id::text, jsonb_build_object('employee_id', v_request.employee_id)
  );
end;
$$;

create or replace function public.api_apply_correction(p_correction_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_corr public.correction_requests;
  v_session public.attendance_sessions;
  v_new_late integer := 0;
  v_gross integer := null;
  v_net integer := null;
  v_grace integer := 0;
  v_arrival_status text := 'unscheduled';
  v_user uuid := auth.uid();
  v_employee_user uuid;
  v_original_value timestamptz;
begin
  if v_user is null then
    raise exception 'UNAUTHENTICATED: sign in first';
  end if;

  select * into v_corr
  from public.correction_requests
  where id = p_correction_id
  for update;

  if v_corr.id is null then
    raise exception 'NOT_FOUND: correction request not found';
  end if;
  if not public.has_org_role(
    v_corr.organisation_id,
    array['owner','hr','manager','supervisor']
  ) then
    raise exception 'FORBIDDEN: you cannot review corrections in this organisation';
  end if;
  if v_corr.status <> 'pending' then
    raise exception 'ALREADY_REVIEWED: this correction request was already reviewed';
  end if;

  select * into v_session
  from public.attendance_sessions
  where id = v_corr.session_id
    and organisation_id = v_corr.organisation_id
  for update;

  if v_session.id is null then
    raise exception 'NOT_FOUND: attendance session not found';
  end if;
  if v_corr.field = 'clock_in_at' then
    v_original_value := v_session.clock_in_at;
  else
    v_original_value := v_session.clock_out_at;
  end if;

  if v_corr.new_value > clock_timestamp() + interval '5 minutes' then
    raise exception 'CORRECTION_FUTURE: attendance corrections cannot be in the future';
  end if;
  if v_corr.field = 'clock_in_at' and v_session.clock_out_at is not null
     and v_corr.new_value > v_session.clock_out_at then
    raise exception 'CORRECTION_ORDER: clock-in cannot be later than clock-out';
  end if;
  if v_corr.field = 'clock_out_at' and v_corr.new_value < v_session.clock_in_at then
    raise exception 'CORRECTION_ORDER: clock-out cannot be earlier than clock-in';
  end if;

  if v_corr.field = 'clock_in_at' then
    update public.attendance_sessions set clock_in_at = v_corr.new_value
    where id = v_session.id;
  elsif v_corr.field = 'clock_out_at' then
    update public.attendance_sessions set clock_out_at = v_corr.new_value
    where id = v_session.id;
  else
    raise exception 'CORRECTION_FIELD_INVALID: unsupported attendance field';
  end if;

  select * into v_session
  from public.attendance_sessions
  where id = v_corr.session_id;

  select coalesce(grace_minutes, 0) into v_grace
  from public.shift_templates
  where id = v_session.shift_template_id;

  if v_session.scheduled_start is not null then
    v_new_late := greatest(
      0,
      ceil(extract(epoch from (v_session.clock_in_at - v_session.scheduled_start)) / 60 - coalesce(v_grace, 0))
    )::integer;
    v_arrival_status := case
      when v_session.clock_in_at < v_session.scheduled_start then 'early'
      when v_new_late > 0 then 'late'
      else 'on_time'
    end;
  end if;

  if v_session.clock_out_at is not null then
    v_gross := greatest(
      0,
      floor(extract(epoch from (v_session.clock_out_at - v_session.clock_in_at)) / 60)
    )::integer;
    select greatest(0, v_gross - coalesce(unpaid_break_minutes, 0))
      into v_net
    from public.shift_templates
    where id = v_session.shift_template_id;
    v_net := coalesce(v_net, v_gross);
  end if;

  update public.attendance_sessions
  set late_minutes = v_new_late,
      arrival_status = v_arrival_status,
      gross_minutes = v_gross,
      net_minutes = v_net,
      status = case when v_session.clock_out_at is null then 'open' else 'complete' end
  where id = v_session.id;

  update public.correction_requests
  set status = 'approved', reviewed_by = v_user, reviewed_at = clock_timestamp()
  where id = p_correction_id;

  insert into public.attendance_events (
    organisation_id, session_id, employee_id, event_type, occurred_at, client_at, source, payload
  )
  values (
    v_session.organisation_id, v_session.id, v_session.employee_id,
    'correction_applied', clock_timestamp(), null, 'web',
    jsonb_build_object(
      'correction_id', p_correction_id,
      'field', v_corr.field,
      'previous_value', v_original_value,
      'new_value', v_corr.new_value,
      'reason', v_corr.reason
    )
  );

  select user_id into v_employee_user
  from public.employees where id = v_session.employee_id;

  if v_employee_user is not null then
    perform public.notify_org_user(
      v_session.organisation_id,
      v_employee_user,
      'Attendance correction approved',
      'Your requested attendance correction has been approved.',
      'attendance'
    );
  end if;

  insert into public.audit_logs (organisation_id, actor_id, action, entity, entity_id, metadata)
  values (
    v_session.organisation_id, v_user, 'correction.approved', 'attendance_session',
    v_session.id::text, jsonb_build_object(
      'correction_id', p_correction_id,
      'field', v_corr.field,
      'new_value', v_corr.new_value,
      'reason', v_corr.reason
    )
  );
end;
$$;

create or replace function public.api_reject_correction(p_correction_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_corr public.correction_requests;
  v_user uuid := auth.uid();
  v_employee_user uuid;
begin
  if v_user is null then
    raise exception 'UNAUTHENTICATED: sign in first';
  end if;

  select * into v_corr
  from public.correction_requests
  where id = p_correction_id
  for update;

  if v_corr.id is null then
    raise exception 'NOT_FOUND: correction request not found';
  end if;
  if not public.has_org_role(
    v_corr.organisation_id,
    array['owner','hr','manager','supervisor']
  ) then
    raise exception 'FORBIDDEN: you cannot review corrections in this organisation';
  end if;
  if v_corr.status <> 'pending' then
    raise exception 'ALREADY_REVIEWED: this correction request was already reviewed';
  end if;

  update public.correction_requests
  set status = 'rejected', reviewed_by = v_user, reviewed_at = clock_timestamp()
  where id = p_correction_id;

  select user_id into v_employee_user
  from public.employees where id = v_corr.employee_id;

  if v_employee_user is not null then
    perform public.notify_org_user(
      v_corr.organisation_id,
      v_employee_user,
      'Attendance correction rejected',
      'Your requested attendance correction was not approved.',
      'attendance'
    );
  end if;

  insert into public.audit_logs (organisation_id, actor_id, action, entity, entity_id, metadata)
  values (
    v_corr.organisation_id, v_user, 'correction.rejected', 'correction_request',
    p_correction_id::text, jsonb_build_object('reason', v_corr.reason)
  );
end;
$$;

-- Audit RPC may only append to an organisation the caller belongs to.
create or replace function public.api_audit(
  p_org uuid,
  p_action text,
  p_entity text,
  p_entity_id text default null,
  p_metadata jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'UNAUTHENTICATED: sign in first';
  end if;
  if not public.has_org_role(p_org, array['owner','hr','manager','supervisor']) then
    raise exception 'FORBIDDEN: only authorised managers can append audit entries';
  end if;
  if coalesce(trim(p_action), '') = '' or coalesce(trim(p_entity), '') = '' then
    raise exception 'AUDIT_INVALID: action and entity are required';
  end if;

  insert into public.audit_logs (
    organisation_id, actor_id, action, entity, entity_id, metadata
  )
  values (
    p_org, auth.uid(), left(trim(p_action), 120), left(trim(p_entity), 120),
    p_entity_id, coalesce(p_metadata, '{}'::jsonb)
  );
end;
$$;

revoke execute on function public.api_clock_in(uuid, uuid, double precision, double precision, timestamptz, text)
  from public, anon;
revoke execute on function public.api_clock_out(uuid, double precision, double precision, timestamptz)
  from public, anon;
revoke execute on function public.api_apply_correction(uuid)
  from public, anon;
revoke execute on function public.api_reject_correction(uuid)
  from public, anon;
revoke execute on function public.api_review_leave_request(uuid, text)
  from public, anon;
revoke execute on function public.api_audit(uuid, text, text, text, jsonb)
  from public, anon;

grant execute on function public.api_clock_in(uuid, uuid, double precision, double precision, timestamptz, text)
  to authenticated;
grant execute on function public.api_clock_out(uuid, double precision, double precision, timestamptz)
  to authenticated;
grant execute on function public.api_apply_correction(uuid)
  to authenticated;
grant execute on function public.api_reject_correction(uuid)
  to authenticated;
grant execute on function public.api_review_leave_request(uuid, text)
  to authenticated;
grant execute on function public.api_audit(uuid, text, text, text, jsonb)
  to authenticated;


-- Ensure employees can only create leave/correction requests for their own
-- employee record and within that exact organisation.
drop policy if exists "Employees create own leave_requests" on public.leave_requests;
create policy "Employees create own leave_requests"
  on public.leave_requests for insert to authenticated
  with check (
    organisation_id in (select public.my_org_ids())
    and exists (
      select 1 from public.employees e
      where e.id = leave_requests.employee_id
        and e.user_id = auth.uid()
        and e.organisation_id = leave_requests.organisation_id
    )
  );

drop policy if exists "Employees create own correction_requests" on public.correction_requests;
create policy "Employees create own correction_requests"
  on public.correction_requests for insert to authenticated
  with check (
    organisation_id in (select public.my_org_ids())
    and exists (
      select 1 from public.employees e
      where e.id = correction_requests.employee_id
        and e.user_id = auth.uid()
        and e.organisation_id = correction_requests.organisation_id
    )
    and exists (
      select 1 from public.attendance_sessions s
      where s.id = correction_requests.session_id
        and s.employee_id = correction_requests.employee_id
        and s.organisation_id = correction_requests.organisation_id
    )
  );


-- ---------------------------------------------------------------------------
-- Validate leave submissions on the server. The browser-provided "days"
-- value is informational only and is recalculated from assigned workdays
-- where a schedule exists (Monday-Friday fallback for unscheduled employees).
-- ---------------------------------------------------------------------------

create or replace function public.validate_leave_request()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_has_schedule boolean;
  v_workdays integer;
begin
  if new.start_date is null or new.end_date is null or new.end_date < new.start_date then
    raise exception 'LEAVE_DATES_INVALID: end date must be on or after start date';
  end if;
  if length(coalesce(new.reason, '')) > 2000 then
    raise exception 'LEAVE_REASON_TOO_LONG: leave reason must be 2000 characters or fewer';
  end if;
  if new.status <> 'pending' or new.reviewed_by is not null or new.reviewed_at is not null then
    raise exception 'LEAVE_REVIEW_PROTECTED: employees can only submit pending leave requests';
  end if;

  select exists (
    select 1 from public.schedule_assignments sa
    where sa.employee_id = new.employee_id
      and sa.organisation_id = new.organisation_id
      and sa.effective_from <= new.end_date
      and (sa.effective_to is null or sa.effective_to >= new.start_date)
  ) into v_has_schedule;

  if v_has_schedule then
    select count(*)::integer into v_workdays
    from generate_series(new.start_date, new.end_date, interval '1 day') as d(day)
    where exists (
      select 1 from public.schedule_assignments sa
      where sa.employee_id = new.employee_id
        and sa.organisation_id = new.organisation_id
        and sa.weekday = extract(dow from d.day)::smallint
        and sa.effective_from <= d.day::date
        and (sa.effective_to is null or sa.effective_to >= d.day::date)
    );
  else
    select count(*)::integer into v_workdays
    from generate_series(new.start_date, new.end_date, interval '1 day') as d(day)
    where extract(isodow from d.day) between 1 and 5;
  end if;

  if v_workdays < 1 or v_workdays > 366 then
    raise exception 'LEAVE_DURATION_INVALID: request must contain between 1 and 366 scheduled working days';
  end if;

  if exists (
    select 1 from public.leave_requests lr
    where lr.employee_id = new.employee_id
      and lr.organisation_id = new.organisation_id
      and lr.status in ('pending','approved')
      and daterange(lr.start_date, lr.end_date, '[]') && daterange(new.start_date, new.end_date, '[]')
  ) then
    raise exception 'LEAVE_OVERLAP: another pending or approved leave request overlaps these dates';
  end if;

  new.days := v_workdays;
  return new;
end;
$$;

drop trigger if exists validate_leave_request_before_insert on public.leave_requests;
create trigger validate_leave_request_before_insert
  before insert on public.leave_requests
  for each row execute function public.validate_leave_request();

-- Prevent clients from submitting pre-approved leave or pre-reviewed
-- corrections by writing status/reviewer columns directly.
drop policy if exists "Employees create own leave_requests" on public.leave_requests;
create policy "Employees create own leave_requests"
  on public.leave_requests for insert to authenticated
  with check (
    organisation_id in (select public.my_org_ids())
    and status = 'pending'
    and reviewed_by is null
    and reviewed_at is null
    and exists (
      select 1 from public.employees e
      where e.id = leave_requests.employee_id
        and e.user_id = auth.uid()
        and e.organisation_id = leave_requests.organisation_id
    )
  );

drop policy if exists "Employees create own correction_requests" on public.correction_requests;
create policy "Employees create own correction_requests"
  on public.correction_requests for insert to authenticated
  with check (
    organisation_id in (select public.my_org_ids())
    and status = 'pending'
    and requested_by = auth.uid()
    and reviewed_by is null
    and reviewed_at is null
    and exists (
      select 1 from public.employees e
      where e.id = correction_requests.employee_id
        and e.user_id = auth.uid()
        and e.organisation_id = correction_requests.organisation_id
    )
    and exists (
      select 1 from public.attendance_sessions s
      where s.id = correction_requests.session_id
        and s.employee_id = correction_requests.employee_id
        and s.organisation_id = correction_requests.organisation_id
    )
  );


-- ---------------------------------------------------------------------------
-- Organisation invite onboarding: link a pre-created employee row by email
-- instead of creating a duplicate employee profile when the invitee signs up.
-- ---------------------------------------------------------------------------

create or replace function public.api_join_organisation(p_code text)
returns public.organisations
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_org public.organisations;
  v_profile public.profiles;
  v_role text;
  v_employee_id uuid;
  v_match_count integer := 0;
begin
  if v_user is null then
    raise exception 'UNAUTHENTICATED: sign in first';
  end if;
  if coalesce(trim(p_code), '') = '' then
    raise exception 'CODE_REQUIRED: enter an organisation invite code';
  end if;

  select * into v_org
  from public.organisations
  where invite_code = upper(trim(p_code))
    and status = 'active';

  if v_org.id is null then
    raise exception 'CODE_INVALID: no active organisation matches this invite code';
  end if;

  insert into public.organisation_memberships (organisation_id, user_id, role)
  values (v_org.id, v_user, 'employee')
  on conflict (organisation_id, user_id) do nothing;

  select role into v_role
  from public.organisation_memberships
  where organisation_id = v_org.id and user_id = v_user;

  if v_role <> 'employee' then
    return v_org;
  end if;

  if exists (
    select 1 from public.employees
    where organisation_id = v_org.id and user_id = v_user
  ) then
    return v_org;
  end if;

  select * into v_profile
  from public.profiles
  where id = v_user;

  if v_profile.id is null or coalesce(trim(v_profile.email), '') = '' then
    raise exception 'PROFILE_REQUIRED: complete your account profile before joining';
  end if;

  -- Serialise attempts to claim the same pre-created employee by email.
  perform pg_advisory_xact_lock(
    hashtextextended(v_org.id::text || ':' || lower(v_profile.email), 0)
  );

  select count(*)::integer into v_match_count
  from public.employees
  where organisation_id = v_org.id
    and lower(btrim(email)) = lower(btrim(v_profile.email))
    and user_id is null
    and status = 'active';

  if v_match_count > 1 then
    raise exception 'EMPLOYEE_EMAIL_AMBIGUOUS: more than one unclaimed employee record uses this email. Ask HR to resolve the duplicates';
  end if;

  if v_match_count = 1 then
    select id into v_employee_id
    from public.employees
    where organisation_id = v_org.id
      and lower(btrim(email)) = lower(btrim(v_profile.email))
      and user_id is null
      and status = 'active'
    limit 1
    for update;

    update public.employees
    set user_id = v_user
    where id = v_employee_id;
  else
    if exists (
      select 1 from public.employees
      where organisation_id = v_org.id
        and lower(btrim(email)) = lower(btrim(v_profile.email))
        and user_id is not null
        and user_id <> v_user
    ) then
      raise exception 'EMPLOYEE_EMAIL_ALREADY_LINKED: this email is already linked to another employee account. Contact HR';
    end if;

    insert into public.employees (
      organisation_id, user_id, employee_code, first_name, last_name, email, status
    )
    values (
      v_org.id,
      v_user,
      'EMP-' || upper(substr(md5(v_user::text || clock_timestamp()::text), 1, 6)),
      coalesce(nullif(split_part(v_profile.full_name, ' ', 1), ''), 'New'),
      coalesce(nullif(substr(v_profile.full_name, position(' ' in v_profile.full_name) + 1), ''), 'Employee'),
      v_profile.email,
      'active'
    )
    returning id into v_employee_id;
  end if;

  insert into public.audit_logs (
    organisation_id, actor_id, action, entity, entity_id, metadata
  )
  values (
    v_org.id, v_user, 'organisation.joined', 'employee',
    v_employee_id::text,
    jsonb_build_object('via', 'invite_code', 'existing_employee_linked', v_match_count = 1)
  );

  return v_org;
end;
$$;

revoke execute on function public.api_join_organisation(text) from public, anon;
grant execute on function public.api_join_organisation(text) to authenticated;


-- Authorised audit readers may resolve actor names for entries they are
-- already allowed to see; ordinary employees still see only their own profile.
drop policy if exists "Audit readers can see organisation actors" on public.profiles;
create policy "Audit readers can see organisation actors"
  on public.profiles for select to authenticated
  using (
    exists (
      select 1
      from public.audit_logs al
      join public.organisation_memberships viewer
        on viewer.organisation_id = al.organisation_id
      where al.actor_id = profiles.id
        and viewer.user_id = auth.uid()
        and viewer.role in ('owner','hr','auditor')
    )
  );


-- Audit records are written only by trusted server-side database functions.
-- Do not expose the generic audit helper to a browser-authenticated client.
revoke execute on function public.api_audit(uuid, text, text, text, jsonb)
  from public, anon, authenticated;

-- Employees may mark their own notifications as read, but cannot rewrite
-- notification content or move a notification between organisations.
drop policy if exists "Users update own notifications" on public.notifications;
create policy "Users update own notifications"
  on public.notifications for update to authenticated
  using (user_id = auth.uid() and organisation_id in (select public.my_org_ids()))
  with check (user_id = auth.uid() and organisation_id in (select public.my_org_ids()));

revoke update on public.notifications from authenticated;
grant update (read_at) on public.notifications to authenticated;


-- Validate the organisation time zone at creation so every subsequent date
-- and shift calculation has a real PostgreSQL/IANA time-zone identifier.
create or replace function public.api_create_organisation(
  p_name text,
  p_timezone text default 'Africa/Windhoek'
)
returns public.organisations
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_org public.organisations;
  v_name text := trim(coalesce(p_name, ''));
  v_timezone text := coalesce(nullif(trim(p_timezone), ''), 'Africa/Windhoek');
begin
  if v_user is null then
    raise exception 'UNAUTHENTICATED: sign in first';
  end if;
  if char_length(v_name) < 2 or char_length(v_name) > 120 then
    raise exception 'NAME_INVALID: organisation name must contain between 2 and 120 characters';
  end if;
  if not exists (select 1 from pg_timezone_names where name = v_timezone) then
    raise exception 'TIMEZONE_INVALID: choose a valid IANA time zone, for example Africa/Windhoek';
  end if;

  insert into public.organisations (name, timezone)
  values (v_name, v_timezone)
  returning * into v_org;

  insert into public.organisation_memberships (organisation_id, user_id, role)
  values (v_org.id, v_user, 'owner');

  insert into public.leave_types (organisation_id, name, days_per_year, paid) values
    (v_org.id, 'Annual leave', 20, true),
    (v_org.id, 'Sick leave', 10, true),
    (v_org.id, 'Unpaid leave', 0, false);

  insert into public.shift_templates (
    organisation_id, name, start_time, end_time, grace_minutes, unpaid_break_minutes
  )
  values (v_org.id, 'Day shift', '08:00', '17:00', 10, 60);

  insert into public.audit_logs (
    organisation_id, actor_id, action, entity, entity_id, metadata
  )
  values (
    v_org.id, v_user, 'organisation.created', 'organisation', v_org.id::text,
    jsonb_build_object('name', v_org.name, 'timezone', v_org.timezone)
  );

  return v_org;
end;
$$;

revoke execute on function public.api_create_organisation(text, text) from public, anon;
grant execute on function public.api_create_organisation(text, text) to authenticated;


-- An email may identify only one employee record per organisation. This keeps
-- the invitation-by-email account-linking workflow unambiguous.
do $$
begin
  if exists (
    select 1
    from public.employees
    where email is not null and btrim(email) <> ''
    group by organisation_id, lower(btrim(email))
    having count(*) > 1
  ) then
    raise exception 'EMPLOYEE_EMAIL_DUPLICATES: resolve duplicate employee email addresses within each organisation before applying this migration';
  end if;
end;
$$;

create unique index if not exists uq_employees_org_email_normalized
  on public.employees (organisation_id, lower(btrim(email)))
  where email is not null and btrim(email) <> '';
