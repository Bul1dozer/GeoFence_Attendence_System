/*
# Auto-create profile for every new user

1. Functions
- `handle_new_user()`: trigger function that inserts a `profiles` row whenever a
  user is created in the auth system, using their email.
2. Notes
- SECURITY DEFINER so the trigger can insert into profiles for the new user.
- Email confirmation stays off; sign-up creates the profile immediately.
*/

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'full_name', ''))
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

revoke execute on function public.handle_new_user() from public, anon;