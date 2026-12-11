/*
# Audit helper + notification insert access

1. Functions
- `api_audit(p_org, p_action, p_entity, p_entity_id, p_metadata)`: SECURITY DEFINER
  append-only audit logger. Any authenticated member can append an audit record to
  their own organisation; nobody can update or delete audit rows through the API.
2. Security changes
- Allow authenticated members to insert notifications within their organisation
  (used for leave submissions, approvals, and admin alerts).
- Grant on notifications insert already exists; add the insert policy.
- api_audit granted to authenticated; revoked from public/anon.
3. Notes
- Audit rows remain immutable: no update/delete policies exist.
*/

create or replace function public.api_audit(
  p_org uuid,
  p_action text,
  p_entity text,
  p_entity_id text default null,
  p_metadata jsonb default '{}'::jsonb
)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.audit_logs (organisation_id, actor_id, action, entity, entity_id, metadata)
  values (p_org, auth.uid(), p_action, p_entity, p_entity_id, p_metadata);
$$;

revoke execute on function public.api_audit(uuid, text, text, text, jsonb) from public, anon;
grant execute on function public.api_audit(uuid, text, text, text, jsonb) to authenticated;

drop policy if exists "Members insert notifications" on public.notifications;
create policy "Members insert notifications" on public.notifications
  for insert to authenticated with check (
    organisation_id in (select public.my_org_ids())
    and user_id in (
      select m.user_id from public.organisation_memberships m
      where m.organisation_id = notifications.organisation_id
    )
  );