-- ============================================================================
-- Cricket Studio v2 — RLS InitPlan Performance Fix for PlayCricket Tables
-- ============================================================================
-- Fixes "canceling statement due to statement timeout" by:
--   1. Wrapping public.cpa_is_coach_or_owner() in (select ...) so Postgres
--      evaluates the auth check ONCE per query (InitPlan) instead of per row.
--   2. Adding a case-insensitive player_name + match_date index on
--      public.player_match_stats for instant Player Portal lookups.
-- Safe and idempotent to run multiple times in Supabase SQL Editor.
-- ============================================================================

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

  -- Also optimize player_season_stats if it is a table
  select c.relkind
  into v_relkind
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname = 'player_season_stats'
  limit 1;

  if v_relkind in ('r', 'p') then
    for pol in
      select policyname from pg_policies
      where schemaname = 'public' and tablename = 'player_season_stats'
    loop
      execute format('drop policy if exists %I on public.player_season_stats', pol.policyname);
    end loop;
    execute 'create policy "cpa_player_season_stats_coach_select" on public.player_season_stats for select to anon, authenticated using ((select public.cpa_is_coach_or_owner()))';
  end if;
end $$;

-- Fast case-insensitive index for Player Portal match stats lookups
do $$
begin
  if to_regclass('public.player_match_stats') is not null then
    execute 'create index if not exists idx_pms_lower_player_date on public.player_match_stats (lower(player_name), match_date desc)';
  end if;
end $$;
