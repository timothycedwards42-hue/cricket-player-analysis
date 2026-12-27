-- ============================================================================
-- Cricket Player Analysis v2 — Option G (Step 2 of 2): Full Anon Lockdown
-- ============================================================================
-- WARNING:
--   Running this script removes unrestricted `anon` access to your Supabase
--   tables, `run_readonly_query`, and `coach-recordings` Storage bucket.
--   Legacy v1 (`index.html`) will stop talking to Supabase once this runs.
--
-- PRE-REQUISITES (enforced by the pre-flight guard below):
--   1. You already ran 01_option_g_install.sql with your real Owner email.
--   2. You created your Supabase Auth user (Authentication -> Users) or
--      signed in via Magic Link / Password in Cricket Studio v2 so that
--      public.app_user_roles.user_id is linked (non-null).
--
-- SAFE TO RE-RUN: Yes (idempotent).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Pre-Flight Lockout Guard
-- ----------------------------------------------------------------------------

do $$
begin
  if to_regclass('public.app_user_roles') is null
     or to_regclass('public.share_tokens') is null then
    raise exception 'Run 01_option_g_install.sql first before locking down anon access.';
  end if;

  if not exists (
    select 1
    from public.app_user_roles
    where role = 'owner' and user_id is not null
  ) then
    raise exception 'LOCKOUT GUARD: No Owner row has a linked user_id yet. Sign into Cricket Studio v2 with your Owner email first (so app_user_roles.user_id links automatically), then re-run this script.';
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 2. Lock down public.cricket_analyses
-- ----------------------------------------------------------------------------

alter table public.cricket_analyses enable row level security;

do $$
declare
  pol record;
begin
  for pol in
    select policyname from pg_policies
    where schemaname = 'public' and tablename = 'cricket_analyses'
  loop
    execute format('drop policy if exists %I on public.cricket_analyses', pol.policyname);
  end loop;
end $$;

-- Full access for authenticated Owner (Supabase Auth only; never a share token).
create policy "cpa_analyses_owner_all"
  on public.cricket_analyses
  for all
  to authenticated
  using (public.cpa_is_owner())
  with check (public.cpa_is_owner());

-- Authenticated Coach or valid Coach share token: read all rows.
create policy "cpa_analyses_coach_select"
  on public.cricket_analyses
  for select
  to anon, authenticated
  using (public.cpa_is_coach_or_owner());

-- Coach: insert non-clip workspace/coaching records (cannot ingest raw clips).
create policy "cpa_analyses_coach_insert"
  on public.cricket_analyses
  for insert
  to anon, authenticated
  with check (
    public.cpa_is_coach_or_owner()
    and lower(coalesce(discipline, '')) in (
      'training_plan', 'coaching_session', 'coach_team',
      'custom_drills', 'coach_philosophy', 'live_training'
    )
  );

-- Coach: update allowed rows (trigger trg_cpa_guard_coach_update locks clip metadata/frames).
create policy "cpa_analyses_coach_update"
  on public.cricket_analyses
  for update
  to anon, authenticated
  using (public.cpa_is_coach_or_owner())
  with check (public.cpa_is_coach_or_owner());

-- Coach: delete only plans, team records, and companion recording rows (never player clips).
create policy "cpa_analyses_coach_delete"
  on public.cricket_analyses
  for delete
  to anon, authenticated
  using (
    public.cpa_is_coach_or_owner()
    and lower(coalesce(discipline, '')) in ('training_plan', 'coach_team', 'live_training')
  );

-- ----------------------------------------------------------------------------
-- 3. Lock down PlayCricket tables & views (guarded by existence + relkind)
-- ----------------------------------------------------------------------------

do $$
declare
  v_tbl text;
  v_relkind "char";
  pol record;
begin
  foreach v_tbl in array array['matches', 'player_match_stats', 'innings', 'deliveries', 'match_tags'] loop
    select c.relkind
    into v_relkind
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = v_tbl
    limit 1;

    if v_relkind in ('r', 'p') then
      execute format('alter table public.%I enable row level security', v_tbl);
      for pol in
        select policyname from pg_policies
        where schemaname = 'public' and tablename = v_tbl
      loop
        execute format('drop policy if exists %I on public.%I', pol.policyname, v_tbl);
      end loop;
      execute format(
        'create policy %I on public.%I for select to anon, authenticated using ((select public.cpa_is_coach_or_owner()))',
        'cpa_' || v_tbl || '_coach_select',
        v_tbl
      );
    end if;
  end loop;

  -- player_season_stats is normally a VIEW in PlayCricket; handle all relkinds safely.
  select c.relkind
  into v_relkind
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname = 'player_season_stats'
  limit 1;

  if v_relkind = 'v' then
    execute 'alter view public.player_season_stats set (security_invoker = true)';
  elsif v_relkind in ('r', 'p') then
    execute 'alter table public.player_season_stats enable row level security';
    for pol in
      select policyname from pg_policies
      where schemaname = 'public' and tablename = 'player_season_stats'
    loop
      execute format('drop policy if exists %I on public.player_season_stats', pol.policyname);
    end loop;
    execute 'create policy "cpa_player_season_stats_coach_select" on public.player_season_stats for select to anon, authenticated using ((select public.cpa_is_coach_or_owner()))';
  elsif v_relkind = 'm' then
    execute 'revoke select on public.player_season_stats from anon, public';
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 4. Revoke direct execution of run_readonly_query (use cpa_coach_readonly_query)
-- ----------------------------------------------------------------------------

do $$
begin
  if to_regprocedure('public.run_readonly_query(text, integer)') is not null then
    revoke execute on function public.run_readonly_query(text, integer) from public, anon, authenticated;
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 5. Lock down coach-recordings Storage bucket (private + staff-only auth)
-- ----------------------------------------------------------------------------

update storage.buckets
set public = false
where id = 'coach-recordings';

do $$
declare
  pol record;
begin
  for pol in
    select policyname from pg_policies
    where schemaname = 'storage'
      and tablename = 'objects'
      and (
        policyname like 'cpa_recordings_%'
        or coalesce(qual, '') ilike '%coach-recordings%'
        or coalesce(with_check, '') ilike '%coach-recordings%'
      )
  loop
    execute format('drop policy if exists %I on storage.objects', pol.policyname);
  end loop;
end $$;

create policy "cpa_recordings_staff_select"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'coach-recordings'
    and public.cpa_current_auth_role() in ('owner', 'coach')
  );

create policy "cpa_recordings_staff_insert"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'coach-recordings'
    and public.cpa_current_auth_role() in ('owner', 'coach')
  );

create policy "cpa_recordings_staff_update"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'coach-recordings'
    and public.cpa_current_auth_role() in ('owner', 'coach')
  )
  with check (
    bucket_id = 'coach-recordings'
    and public.cpa_current_auth_role() in ('owner', 'coach')
  );

create policy "cpa_recordings_staff_delete"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'coach-recordings'
    and public.cpa_current_auth_role() in ('owner', 'coach')
  );

-- Verification output
select
  public.cpa_is_rls_hardened() as rls_hardened,
  (select count(*) from public.app_user_roles where role = 'owner' and user_id is not null) as linked_owners;

-- ============================================================================
-- EMERGENCY ROLLBACK (uncomment ONLY if you need to re-open anon temporarily)
-- ============================================================================
-- create policy "Allow anon read/write for personal lab"
--   on public.cricket_analyses for all using (true) with check (true);
-- create policy "Allow anon read matches"
--   on public.matches for select to anon using (true);
-- create policy "Allow anon read player_match_stats"
--   on public.player_match_stats for select to anon using (true);
-- grant execute on function public.run_readonly_query(text, integer) to anon, authenticated;
-- update storage.buckets set public = true where id = 'coach-recordings';
