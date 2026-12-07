-- =============================================================================
-- Local development seed (runs on `supabase db reset`, never on `db push`).
-- Login: dev@plannery.local / plannery-dev-123
-- =============================================================================

do $$
declare
  v_uid  uuid := '00000000-0000-4000-8000-000000000001';
  v_task uuid := '00000000-0000-4000-8000-0000000000a1';
begin
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, email_change, email_change_token_new, recovery_token
  ) values (
    '00000000-0000-0000-0000-000000000000', v_uid, 'authenticated', 'authenticated',
    'dev@plannery.local', extensions.crypt('plannery-dev-123', extensions.gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"]}', '{}', now(), now(),
    '', '', '', ''
  );

  insert into auth.identities (
    id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at
  ) values (
    gen_random_uuid(), v_uid, v_uid::text,
    jsonb_build_object('sub', v_uid::text, 'email', 'dev@plannery.local', 'email_verified', true),
    'email', now(), now(), now()
  );

  -- profiles row is created by the on_auth_user_created trigger.
  -- The dev user is the approved admin (new sign-ups start as 'pending').
  update public.profiles
  set status = 'approved', is_admin = true, decided_at = now()
  where user_id = v_uid;

  insert into public.tasks (id, user_id, title, duration_min, schedule_days)
  values (v_task, v_uid, 'Испанский', 20, array[1, 2, 3, 4, 5, 6, 7]::smallint[]);

  perform public.set_plan(
    v_task,
    'Базовый испанский: уверенно строить простые фразы в настоящем времени',
    array[
      'Алфавит и произношение + 10 базовых слов',
      'Артикли el/la/los/las + 10 новых слов',
      'Глаголы ser и estar: разница и спряжение + повторить слова',
      'Числа 1–100 и дни недели',
      'Правильные глаголы на -ar в настоящем времени + 5 фраз о себе'
    ],
    p_user_id => v_uid
  );
end;
$$;
