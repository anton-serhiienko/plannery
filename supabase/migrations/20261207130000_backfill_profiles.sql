-- Users created before the schema existed (e.g. via the dashboard) have no profile row.
insert into public.profiles (user_id)
select u.id from auth.users u
on conflict (user_id) do nothing;
