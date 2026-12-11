/*
# Attendance engine functions: clock in, clock out, corrections

1. Purpose
- Authoritative attendance engine inside PostgreSQL so clock-in, clock-out and
  corrections can never be faked from the browser.
2. Functions
- api_clock_in(p_work_location_id, p_lat, p_lng, p_client_at, p_idempotency_key)
- api_clock_out(p_lat, p_lng, p_client_at)
- api_apply_correction(p_correction_id)  -- approver action
3. Security
- SECURITY DEFINER, locked search_path, executable by authenticated only.
  The caller's own employee record (or approver role) is verified inside the
  function body; client-supplied ids are never trusted for authorisation.
4. Notes
- Server time is authoritative; client time stored separately as evidence.
- Geofence check uses the haversine formula; distance stored as evidence.
- Duplicate protection: open-session check plus idempotency-key conflict.
- Corrections recalculate punctuality and worked time, preserving history.
*/

create or replace function public.api_clock_in(
  p_work_location_id uuid,
  p_lat double precision default null,
  p_lng double precision default null,
  p_client_at timestamptz default null,
  p_idempotency_key text default null
)
returns public.attendance_sessions
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_employee public.employees;
  v_location public.work_locations;
  v_distance double precision := null;
  v_now timestamptz := now();
  v_shift_date date := (now() at time zone 'UTC')::date;
  v_sched_start timestamptz := null;
  v_sched_end timestamptz := null;
  v_template_start time := null;
  v_template_end time := null;
  v_grace integer := 0;
  v_late integer := 0;
  v_session public.attendance_sessions;
  v_template_id uuid := null;
begin
  select * into v_employee from public.employees
    where user_id = v_user and status <> 'terminated'
    order by created_at desc limit 1;
  if v_employee.id is null then
    raise exception 'NO_EMPLOYEE_RECORD: your account is not linked to an employee record';
  end if;

  if p_work_location_id is null then
    raise exception 'LOCATION_REQUIRED: choose the workplace you are clocking in at';
  end if;

  select * into v_location from public.work_locations
    where id = p_work_location_id and organisation_id = v_employee.organisation_id;
  if v_location.id is null then
    raise exception 'LOCATION_INVALID: unknown workplace';
  end if;

  if v_location.require_gps then
    if p_lat is null or p_lng is null then
      raise exception 'GPS_REQUIRED: location is required for clock-in at this workplace';
    end if;
    v_distance := 6371000 * 2 * asin(sqrt(
      power(sin(radians(v_location.latitude - p_lat) / 2), 2) +
      cos(radians(p_lat)) * cos(radians(v_location.latitude)) *
      power(sin(radians(v_location.longitude - p_lng) / 2), 2)
    ));
    if v_distance > v_location.geofence_radius_m then
      raise exception 'GEOFENCE_FAIL: you appear to be % m from % (limit % m)',
        round(v_distance::numeric, 0), v_location.name, v_location.geofence_radius_m;
    end if;
  end if;

  if exists (
    select 1 from public.attendance_sessions
    where employee_id = v_employee.id and status = 'open'
  ) then
    raise exception 'OPEN_SESSION: you already have an active attendance session';
  end if;

  select st.id, st.start_time, st.end_time, st.grace_minutes
    into v_template_id, v_template_start, v_template_end, v_grace
  from public.schedule_assignments sa
  join public.shift_templates st on st.id = sa.shift_template_id
  where sa.employee_id = v_employee.id
    and sa.weekday = extract(dow from v_shift_date)::smallint
    and sa.effective_from <= v_shift_date
    and (sa.effective_to is null or sa.effective_to >= v_shift_date)
  order by st.start_time
  limit 1;

  if v_template_id is not null then
    v_sched_start := v_shift_date + v_template_start;
    v_sched_end := v_shift_date + v_template_end;
    if v_sched_end < v_sched_start then
      v_sched_end := v_sched_end + interval '1 day';
    end if;
    v_late := greatest(0,
      ceil(extract(epoch from (v_now - v_sched_start)) / 60 - coalesce(v_grace, 0))
    )::integer;
  end if;

  insert into public.attendance_sessions (
    organisation_id, employee_id, work_location_id, shift_template_id, shift_date,
    scheduled_start, scheduled_end, clock_in_at, clock_in_source,
    clock_in_lat, clock_in_lng, clock_in_distance_m, clock_in_verification,
    late_minutes, status, idempotency_key
  ) values (
    v_employee.organisation_id, v_employee.id, p_work_location_id, v_template_id,
    v_shift_date, v_sched_start, v_sched_end, v_now, 'web',
    p_lat, p_lng, v_distance,
    case when v_distance is not null then 'gps' else 'unverified' end,
    v_late, 'open', p_idempotency_key
  )
  on conflict (organisation_id, idempotency_key) do nothing
  returning * into v_session;

  if v_session.id is null and p_idempotency_key is not null then
    select * into v_session from public.attendance_sessions
    where organisation_id = v_employee.organisation_id
      and idempotency_key = p_idempotency_key;
  end if;

  insert into public.attendance_events (
    organisation_id, session_id, employee_id, event_type, occurred_at, client_at, source, payload
  ) values (
    v_employee.organisation_id, v_session.id, v_employee.id, 'clock_in', v_now, p_client_at, 'web',
    jsonb_build_object('lat', p_lat, 'lng', p_lng, 'distance_m', v_distance,
      'work_location_id', p_work_location_id)
  );

  return v_session;
end;
$$;

create or replace function public.api_clock_out(
  p_lat double precision default null,
  p_lng double precision default null,
  p_client_at timestamptz default null
)
returns public.attendance_sessions
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_employee public.employees;
  v_location public.work_locations;
  v_distance double precision := null;
  v_now timestamptz := now();
  v_session public.attendance_sessions;
  v_gross integer;
  v_net integer;
begin
  select * into v_employee from public.employees
    where user_id = v_user and status <> 'terminated'
    order by created_at desc limit 1;
  if v_employee.id is null then
    raise exception 'NO_EMPLOYEE_RECORD: your account is not linked to an employee record';
  end if;

  select * into v_session from public.attendance_sessions
    where employee_id = v_employee.id and status = 'open'
  order by clock_in_at desc limit 1;
  if v_session.id is null then
    raise exception 'NO_OPEN_SESSION: you have no active attendance session to close';
  end if;

  if v_session.work_location_id is not null then
    select * into v_location from public.work_locations where id = v_session.work_location_id;
    if v_location.require_gps then
      if p_lat is null or p_lng is null then
        raise exception 'GPS_REQUIRED: location is required for clock-out at this workplace';
      end if;
      v_distance := 6371000 * 2 * asin(sqrt(
        power(sin(radians(v_location.latitude - p_lat) / 2), 2) +
        cos(radians(p_lat)) * cos(radians(v_location.latitude)) *
        power(sin(radians(v_location.longitude - p_lng) / 2), 2)
      ));
      if v_distance > v_location.geofence_radius_m then
        raise exception 'GEOFENCE_FAIL: you appear to be % m from % (limit % m)',
          round(v_distance::numeric, 0), v_location.name, v_location.geofence_radius_m;
      end if;
    end if;
  end if;

  v_gross := greatest(0, extract(epoch from (v_now - v_session.clock_in_at)) / 60)::integer;
  v_net := v_gross;
  if v_session.shift_template_id is not null then
    select v_gross - unpaid_break_minutes into v_net from public.shift_templates
      where id = v_session.shift_template_id;
  end if;
  v_net := greatest(0, coalesce(v_net, v_gross));

  update public.attendance_sessions set
    clock_out_at = v_now,
    clock_out_lat = p_lat,
    clock_out_lng = p_lng,
    clock_out_distance_m = v_distance,
    clock_out_verification = case when v_distance is not null then 'gps' else 'unverified' end,
    gross_minutes = v_gross,
    net_minutes = v_net,
    status = 'complete'
  where id = v_session.id
  returning * into v_session;

  insert into public.attendance_events (
    organisation_id, session_id, employee_id, event_type, occurred_at, client_at, source, payload
  ) values (
    v_session.organisation_id, v_session.id, v_employee.id, 'clock_out', v_now, p_client_at, 'web',
    jsonb_build_object('lat', p_lat, 'lng', p_lng, 'distance_m', v_distance)
  );

  return v_session;
end;
$$;

create or replace function public.api_apply_correction(p_correction_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_corr public.correction_requests;
  v_session public.attendance_sessions;
  v_new_late integer := 0;
  v_gross integer := null;
  v_net integer := null;
  v_org uuid;
  v_grace integer := 0;
begin
  select organisation_id into v_org from public.correction_requests where id = p_correction_id;
  if v_org is null then
    raise exception 'NOT_FOUND: correction request not found';
  end if;

  if not public.has_org_role(v_org, array['owner','hr','manager']) then
    raise exception 'FORBIDDEN: only owners, HR and managers can apply corrections';
  end if;

  select * into v_corr from public.correction_requests where id = p_correction_id;
  if v_corr.status <> 'pending' then
    raise exception 'ALREADY_REVIEWED: this correction request was already reviewed';
  end if;

  select * into v_session from public.attendance_sessions where id = v_corr.session_id;
  if v_session.id is null then
    raise exception 'NOT_FOUND: attendance session not found';
  end if;

  if v_corr.field = 'clock_in_at' then
    update public.attendance_sessions set clock_in_at = v_corr.new_value
      where id = v_session.id;
  else
    update public.attendance_sessions set clock_out_at = v_corr.new_value
      where id = v_session.id;
  end if;

  select * into v_session from public.attendance_sessions where id = v_corr.session_id;

  select coalesce(grace_minutes, 0) into v_grace
    from public.shift_templates where id = v_session.shift_template_id;

  if v_session.scheduled_start is not null and v_session.clock_in_at is not null then
    v_new_late := greatest(0, ceil(extract(epoch from (v_session.clock_in_at - v_session.scheduled_start)) / 60 - v_grace))::integer;
  end if;

  if v_session.clock_in_at is not null and v_session.clock_out_at is not null then
    v_gross := greatest(0, extract(epoch from (v_session.clock_out_at - v_session.clock_in_at)) / 60)::integer;
    v_net := greatest(0, v_gross - coalesce((
      select unpaid_break_minutes from public.shift_templates where id = v_session.shift_template_id
    ), 0));
  end if;

  update public.attendance_sessions set
    late_minutes = v_new_late,
    gross_minutes = v_gross,
    net_minutes = v_net,
    status = 'complete'
  where id = v_session.id;

  update public.correction_requests set
    status = 'approved', reviewed_by = auth.uid(), reviewed_at = now()
  where id = p_correction_id;

  insert into public.attendance_events (
    organisation_id, session_id, employee_id, event_type, occurred_at, client_at, source, payload
  ) values (
    v_session.organisation_id, v_session.id, v_session.employee_id,
    'correction_applied', now(), null, 'web',
    jsonb_build_object('correction_id', p_correction_id, 'field', v_corr.field, 'new_value', v_corr.new_value)
  );

  insert into public.audit_logs (organisation_id, actor_id, action, entity, entity_id, metadata)
  values (
    v_session.organisation_id, auth.uid(), 'correction.applied', 'attendance_session',
    v_session.id::text, jsonb_build_object('correction_id', p_correction_id,
      'field', v_corr.field, 'new_value', v_corr.new_value)
  );
end;
$$;

revoke execute on function public.api_clock_in(uuid, double precision, double precision, timestamptz, text) from public, anon;
revoke execute on function public.api_clock_out(double precision, double precision, timestamptz) from public, anon;
revoke execute on function public.api_apply_correction(uuid) from public, anon;
grant execute on function public.api_clock_in(uuid, double precision, double precision, timestamptz, text) to authenticated;
grant execute on function public.api_clock_out(double precision, double precision, timestamptz) to authenticated;
grant execute on function public.api_apply_correction(uuid) to authenticated;
