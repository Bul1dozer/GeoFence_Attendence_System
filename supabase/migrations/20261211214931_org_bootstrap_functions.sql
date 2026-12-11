/*
# Organisation bootstrap: create organisation, join by invite code

1. Functions
- `api_create_organisation(p_name, p_timezone)`: authenticated user creates a new
  organisation and becomes its owner (membership row) in one trusted step.
  Returns the new organisation.
- `api_join_organisation(p_code)`: authenticated user joins an existing
  organisation using its invite code, as role `employee`. If the user has no
  employee record there yet, one is created from their profile name.
  Returns the organisation.
2. Security
- Both SECURITY DEFINER with locked search_path, executable by authenticated
  only. They operate solely on the caller (auth.uid()) — no arbitrary
  user ids accepted.
3. Notes
- These exist because the membership-insert policy requires an existing role,
  which cannot exist before the first member joins.
*/

create or replace function public.api_create_organisation(p_name text, p_timezone text default 'Africa/Windhoek')
returns public.organisations
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_org public.organisations;
begin
  if v_user is null then
    raise exception 'UNAUTHENTICATED: sign in first';
  end if;
  if coalesce(trim(p_name), '') = '' then
    raise exception 'NAME_REQUIRED: organisation name is required';
  end if;

  insert into public.organisations (name, timezone)
  values (trim(p_name), coalesce(nullif(trim(p_timezone), ''), 'Africa/Windhoek'))
  returning * into v_org;

  insert into public.organisation_memberships (organisation_id, user_id, role)
  values (v_org.id, v_user, 'owner');

  -- Seed default leave types so the org is usable immediately
  insert into public.leave_types (organisation_id, name, days_per_year, paid) values
    (v_org.id, 'Annual leave', 20, true),
    (v_org.id, 'Sick leave', 10, true),
    (v_org.id, 'Unpaid leave', 0, false);

  -- Seed a default day shift template
  insert into public.shift_templates (organisation_id, name, start_time, end_time, grace_minutes, unpaid_break_minutes)
  values (v_org.id, 'Day shift', '08:00', '17:00', 10, 60);

  insert into public.audit_logs (organisation_id, actor_id, action, entity, entity_id, metadata)
  values (v_org.id, v_user, 'organisation.created', 'organisation', v_org.id::text,
    jsonb_build_object('name', v_org.name));

  return v_org;
end;
$$;

create or replace function public.api_join_organisation(p_code text)
returns public.organisations
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_org public.organisations;
  v_profile public.profiles;
begin
  if v_user is null then
    raise exception 'UNAUTHENTICATED: sign in first';
  end if;

  select * into v_org from public.organisations
    where invite_code = upper(trim(p_code)) and status = 'active';
  if v_org.id is null then
    raise exception 'CODE_INVALID: no organisation matches this invite code';
  end if;

  if exists (
    select 1 from public.organisation_memberships
    where organisation_id = v_org.id and user_id = v_user
  ) then
    return v_org;
  end if;

  insert into public.organisation_memberships (organisation_id, user_id, role)
  values (v_org.id, v_user, 'employee');

  select * into v_profile from public.profiles where id = v_user;

  -- Create the linked employee record if none exists
  insert into public.employees (organisation_id, user_id, employee_code, first_name, last_name, email, status)
  values (
    v_org.id, v_user,
    'EMP-' || upper(substr(md5(v_user::text || clock_timestamp()::text), 1, 6)),
    coalesce(nullif(split_part(v_profile.full_name, ' ', 1), ''), 'New'),
    coalesce(nullif(substr(v_profile.full_name, position(' ' in v_profile.full_name) + 1), ''), 'Employee'),
    v_profile.email, 'active'
  );

  insert into public.audit_logs (organisation_id, actor_id, action, entity, entity_id, metadata)
  values (v_org.id, v_user, 'organisation.joined', 'organisation', v_org.id::text,
    jsonb_build_object('via', 'invite_code'));

  return v_org;
end;
$$;

revoke execute on function public.api_create_organisation(text, text) from public, anon;
revoke execute on function public.api_join_organisation(text) from public, anon;
grant execute on function public.api_create_organisation(text, text) to authenticated;
grant execute on function public.api_join_organisation(text) to authenticated;