-- Code-review hardening (Nov 30). Fixes from docs/code-review: H2, H3, H4, M1, M2, M11, L1, L2.
--
--  * schema_migrations  – records which migration files have run (the API's /health reports it)
--  * offices.join_code  – joining an existing office now needs its code (no more "type the name")
--  * exercise_logs      – client_session_id (idempotent uploads), received_at (server timestamp),
--                         one manual check-off per plan per day, range CHECKs mirroring the API
--  * plans              – range CHECKs mirroring the program editor (sets 1–10, reps 1–50)
--  * RLS                – clients can no longer write plans / exercise_logs directly; every write goes
--                         through the Flask backend, which validates it (service role bypasses RLS)
--  * save_program()     – applies a whole program edit in ONE transaction (all or nothing)
--  * cleanup            – drops push tokens (push was removed from the app), health_profiles,
--                         users.assigned_therapist_id and is_therapist(), none of which are used
--
-- Safe to run once on a database that has 0001–0008. Run it in the SQL Editor (or `supabase db push`).

-- ---------- migration tracking ----------
create table if not exists public.schema_migrations (
  version    int primary key,
  name       text not null,
  applied_at timestamptz not null default now()
);
alter table public.schema_migrations enable row level security;  -- no client policies: backend only
insert into public.schema_migrations (version, name) values
  (1, '0001_core_schema'), (2, '0002_signup_full_name'), (3, '0003_first_last_name'),
  (4, '0004_users_active'), (5, '0005_invitations_linking'), (6, '0006_exercise_library_schedule'),
  (7, '0007_seed_exercise_library'), (8, '0008_manual_activities')
on conflict (version) do nothing;

-- ---------- offices: join codes ----------
create or replace function public.new_office_code() returns text
language sql volatile as $$
  select string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789', 1 + floor(random() * 31)::int, 1), '')
  from generate_series(1, 8);
$$;
alter table public.offices add column if not exists join_code text;
update public.offices set join_code = public.new_office_code() where join_code is null;
alter table public.offices alter column join_code set default public.new_office_code();
alter table public.offices alter column join_code set not null;
create unique index if not exists offices_join_code_uq on public.offices (join_code);

-- ---------- exercise_logs ----------
alter table public.exercise_logs
  add column if not exists client_session_id uuid,
  add column if not exists received_at       timestamptz not null default now();
create unique index if not exists exercise_logs_client_session_uq
  on public.exercise_logs (client_session_id) where client_session_id is not null;

-- A manual activity can be checked off at most once per day. Remove any duplicates a double tap
-- created before adding the rule (keeps the earliest row).
delete from public.exercise_logs l
 using public.exercise_logs keep
 where l.plan_id = keep.plan_id and l.local_date = keep.local_date
   and l.summary ->> 'manual' = 'true' and keep.summary ->> 'manual' = 'true'
   and (keep.completed_at, keep.id::text) < (l.completed_at, l.id::text);
create unique index if not exists exercise_logs_manual_day_uq
  on public.exercise_logs (plan_id, local_date) where (summary ->> 'manual') = 'true';

-- Defense in depth: the same limits the API enforces. NOT VALID = checked for new rows only, so old
-- demo data can't block the migration.
alter table public.exercise_logs drop constraint if exists exercise_logs_ranges_chk;
alter table public.exercise_logs add constraint exercise_logs_ranges_chk check (
      (reps_completed   is null or reps_completed   between 0 and 10000)
  and (sets_completed   is null or sets_completed   between 0 and 100)
  and (target_sets      is null or target_sets      between 1 and 100)
  and (target_reps      is null or target_reps      between 1 and 1000)
  and (duration_seconds is null or duration_seconds between 0 and 14400)
  and (avg_rom_degrees  is null or avg_rom_degrees  between 0 and 360)
  and (form_score       is null or form_score       between 0 and 100)
  and pg_column_size(summary) <= 20000
) not valid;

-- ---------- plans ----------
alter table public.plans drop constraint if exists plans_ranges_chk;
alter table public.plans add constraint plans_ranges_chk check (
  sets between 1 and 10 and reps between 1 and 50
) not valid;

-- ---------- RLS: reads only for clients ----------
-- The app and portal never write these tables directly (they call the API). Leaving write policies in
-- place let a signed-in client skip every validation rule, so they're gone. Nobody should re-add them.
drop policy if exists plans_insert_therapist on public.plans;
drop policy if exists plans_update_therapist on public.plans;
drop policy if exists plans_delete_therapist on public.plans;
drop policy if exists logs_insert_patient    on public.exercise_logs;

-- ---------- save_program(): one transaction ----------
-- The backend validates the edit and computes exactly what changes (p_ops); this applies all of it or
-- none of it. Re-checks the care link and ownership so it can never touch another clinician's rows.
create or replace function public.save_program(p_patient uuid, p_therapist uuid, p_ops jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  r       jsonb;
  v_start date := (p_ops ->> 'start_date')::date;
begin
  if not exists (select 1 from public.care_links
                  where therapist_id = p_therapist and patient_id = p_patient and status = 'active') then
    raise exception 'program_error: that patient isn''t on your caseload';
  end if;

  for r in select * from jsonb_array_elements(coalesce(p_ops -> 'exercise_inserts', '[]'::jsonb)) loop
    insert into public.exercises (id, slug, name, description, instructions, body_area, sensor_mode, diagram,
                                  default_sets, default_reps, est_minutes, equipment, tags, created_by, active)
    values ((r ->> 'id')::uuid, r ->> 'slug', r ->> 'name', r ->> 'description',
            coalesce(r -> 'instructions', '[]'::jsonb), 'Custom', 'manual', 'dial', 1, 1, 5, 'none', '{}',
            p_therapist, true);
  end loop;

  for r in select * from jsonb_array_elements(coalesce(p_ops -> 'exercise_updates', '[]'::jsonb)) loop
    update public.exercises
       set name = r ->> 'name', description = r ->> 'description',
           instructions = coalesce(r -> 'instructions', '[]'::jsonb)
     where id = (r ->> 'id')::uuid and created_by = p_therapist and sensor_mode = 'manual';
  end loop;

  for r in select * from jsonb_array_elements(coalesce(p_ops -> 'plan_updates', '[]'::jsonb)) loop
    update public.plans
       set sets = (r ->> 'sets')::int, reps = (r ->> 'reps')::int,
           days_of_week = array(select jsonb_array_elements_text(r -> 'days_of_week')::int),
           sort_order = (r ->> 'sort_order')::int, status = 'active', end_date = null
     where id = (r ->> 'id')::uuid and patient_id = p_patient and therapist_id = p_therapist;
  end loop;

  for r in select * from jsonb_array_elements(coalesce(p_ops -> 'plan_inserts', '[]'::jsonb)) loop
    insert into public.plans (patient_id, therapist_id, exercise_id, sets, reps, days_of_week, sort_order,
                              start_date, status)
    values (p_patient, p_therapist, (r ->> 'exercise_id')::uuid, (r ->> 'sets')::int, (r ->> 'reps')::int,
            array(select jsonb_array_elements_text(r -> 'days_of_week')::int), (r ->> 'sort_order')::int,
            v_start, 'active');
  end loop;

  update public.plans set end_date = v_start - 1
   where id in (select (jsonb_array_elements_text(coalesce(p_ops -> 'plan_ends', '[]'::jsonb)))::uuid)
     and patient_id = p_patient and therapist_id = p_therapist;
end;
$$;
revoke all on function public.save_program(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.save_program(uuid, uuid, jsonb) to service_role;

-- ---------- cleanup: unused objects ----------
drop table if exists public.device_push_tokens;
drop table if exists public.health_profiles;
drop function if exists public.is_therapist();
drop index if exists public.users_assigned_therapist_id_idx;
alter table public.users drop column if exists assigned_therapist_id;

insert into public.schema_migrations (version, name) values (9, '0009_hardening')
on conflict (version) do nothing;
