-- ============================================================================
-- Cricket Player Analysis v2 — Option G (Step 1 of 2): Safe Install
-- ============================================================================
-- PURPOSE:
--   Installs role management, revocable share tokens, server-side JSONB
--   redaction RPCs, coach-gated query wrapper, and the coach update guard
--   WITHOUT removing legacy `anon` policies. Legacy v1 (`index.html`) keeps
--   working while you sign into v2 as Owner and verify everything.
--
-- HOW TO RUN:
--   1. Open Supabase Dashboard -> SQL Editor -> New query.
--   2. Replace YOUR_OWNER_EMAIL@EXAMPLE.COM in the bootstrap block at the
--      bottom with your own Supabase Auth email (or use the Security SQL tab
--      in v2 Share dialog to pre-fill it automatically).
--   3. Paste and run this entire script. It is safe to re-run (idempotent).
--   4. Sign into v2 with that email (Password or Magic Link) so your user_id
--      links automatically.
--   5. Once verified, run 02_option_g_lockdown.sql to disable open anon access.
-- ============================================================================

create extension if not exists pgcrypto with schema extensions;

-- ----------------------------------------------------------------------------
-- 1. Tables: app_user_roles & share_tokens
-- ----------------------------------------------------------------------------

create table if not exists public.app_user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references auth.users(id) on delete cascade,
  email text not null,
  role text not null check (role in ('owner', 'coach', 'player')),
  display_name text not null default '',
  allowed_players text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null
);

create unique index if not exists app_user_roles_email_lower_idx
  on public.app_user_roles (lower(trim(email)));

alter table public.app_user_roles enable row level security;

create table if not exists public.share_tokens (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  token_prefix text not null default '',
  role text not null check (role in ('player', 'coach')),
  player_name text not null default '',
  label text not null default '',
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  last_used_at timestamptz,
  use_count integer not null default 0,
  constraint share_tokens_player_required check (
    role <> 'player' or length(trim(player_name)) > 0
  )
);

create index if not exists share_tokens_active_hash_idx
  on public.share_tokens (token_hash)
  where revoked_at is null;

alter table public.share_tokens enable row level security;

-- Drop any accidental open policies on these new tables (zero anon access).
do $$
declare
  pol record;
begin
  for pol in
    select policyname from pg_policies
    where schemaname = 'public' and tablename = 'app_user_roles'
  loop
    execute format('drop policy if exists %I on public.app_user_roles', pol.policyname);
  end loop;
  for pol in
    select policyname from pg_policies
    where schemaname = 'public' and tablename = 'share_tokens'
  loop
    execute format('drop policy if exists %I on public.share_tokens', pol.policyname);
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- 2. Security Definer Helper Functions (all pin search_path = public, extensions)
-- ----------------------------------------------------------------------------

create or replace function public.cpa_hash_token(p_token text)
returns text
language sql
immutable
security definer
set search_path = public, extensions
as $$
  select encode(extensions.digest(trim(coalesce(p_token, '')), 'sha256'), 'hex');
$$;

create or replace function public.cpa_request_share_token()
returns text
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_headers_raw text;
  v_headers jsonb;
  v_tok text;
begin
  v_headers_raw := current_setting('request.headers', true);
  if v_headers_raw is null or trim(v_headers_raw) = '' then
    return null;
  end if;
  v_headers := v_headers_raw::jsonb;
  v_tok := nullif(trim(coalesce(v_headers ->> 'x-share-token', '')), '');
  return v_tok;
exception when others then
  return null;
end;
$$;

create or replace function public.cpa_lookup_active_token(p_token text)
returns table (
  id uuid,
  role text,
  player_name text,
  label text,
  expires_at timestamptz
)
language sql
stable
security definer
set search_path = public, extensions
as $$
  select st.id, st.role, st.player_name, st.label, st.expires_at
  from public.share_tokens st
  where nullif(trim(coalesce(p_token, '')), '') is not null
    and st.token_hash = public.cpa_hash_token(p_token)
    and st.revoked_at is null
    and (st.expires_at is null or st.expires_at > now())
  limit 1;
$$;

create or replace function public.cpa_current_auth_role()
returns text
language sql
stable
security definer
set search_path = public, extensions
as $$
  select r.role
  from public.app_user_roles r
  where auth.uid() is not null
    and (
      r.user_id = auth.uid()
      or (
        r.user_id is null
        and exists (
          select 1
          from auth.users u
          where u.id = auth.uid()
            and u.email_confirmed_at is not null
            and lower(trim(u.email)) = lower(trim(r.email))
        )
      )
    )
  order by case when r.user_id = auth.uid() then 0 else 1 end
  limit 1;
$$;

create or replace function public.cpa_current_auth_allowed_players()
returns text[]
language sql
stable
security definer
set search_path = public, extensions
as $$
  select coalesce(r.allowed_players, '{}'::text[])
  from public.app_user_roles r
  where auth.uid() is not null
    and (
      r.user_id = auth.uid()
      or (
        r.user_id is null
        and exists (
          select 1
          from auth.users u
          where u.id = auth.uid()
            and u.email_confirmed_at is not null
            and lower(trim(u.email)) = lower(trim(r.email))
        )
      )
    )
  order by case when r.user_id = auth.uid() then 0 else 1 end
  limit 1;
$$;

-- Owner strictly requires Supabase Auth (never trusts a share token).
create or replace function public.cpa_is_owner()
returns boolean
language sql
stable
security definer
set search_path = public, extensions
as $$
  select coalesce(public.cpa_current_auth_role() = 'owner', false);
$$;

create or replace function public.cpa_is_coach_or_owner()
returns boolean
language sql
stable
security definer
set search_path = public, extensions
as $$
  select coalesce(public.cpa_current_auth_role() in ('owner', 'coach'), false)
    or exists (
      select 1
      from public.cpa_lookup_active_token(public.cpa_request_share_token()) t
      where t.role = 'coach'
    );
$$;

create or replace function public.cpa_is_rls_hardened()
returns boolean
language sql
stable
security definer
set search_path = public, extensions
as $$
  select coalesce((
    select c.relrowsecurity
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = 'cricket_analyses'
    limit 1
  ), false)
  and not exists (
    select 1
    from pg_policies p
    where p.schemaname = 'public'
      and p.tablename = 'cricket_analyses'
      and ('anon' = any(p.roles) or 'public' = any(p.roles))
      and lower(regexp_replace(coalesce(p.qual, ''), '\s+', '', 'g')) in ('true', '(true)')
  );
$$;

-- Server-side JSONB redaction for Player Views (strips coach-only drills, notes, and voiceovers).
create or replace function public.cpa_redact_report_for_player(p_discipline text, p_report jsonb)
returns jsonb
language plpgsql
immutable
security definer
set search_path = public, extensions
as $$
declare
  v_disc text := lower(trim(coalesce(p_discipline, '')));
  v_rep jsonb := coalesce(p_report, '{}'::jsonb);
  v_sm jsonb;
  v_filtered_drills jsonb;
  v_filtered_vos jsonb;
begin
  if jsonb_typeof(v_rep) <> 'object' then
    return '{}'::jsonb;
  end if;

  -- Training plan: drop coach-only drills completely
  if v_disc = 'training_plan' or (v_rep ? '_trainingPlan') then
    if jsonb_typeof(v_rep -> 'drills') = 'array' then
      select coalesce(jsonb_agg(d), '[]'::jsonb)
      into v_filtered_drills
      from jsonb_array_elements(v_rep -> 'drills') d
      where lower(coalesce(d ->> 'visibility', 'player')) <> 'coach';
    else
      v_filtered_drills := '[]'::jsonb;
    end if;
    return jsonb_set(v_rep, '{drills}', v_filtered_drills, true);
  end if;

  -- Coaching session: strip private coach fields and coach-only recordings
  if v_disc = 'coaching_session' or (v_rep ? '_coachingSession') then
    v_sm := case
      when jsonb_typeof(v_rep -> 'sessionMeta') = 'object' then v_rep -> 'sessionMeta'
      else '{}'::jsonb
    end;
    v_sm := v_sm - 'comments' - 'plan' - 'outcomes' - 'prepNotes' - 'reviewNotes';

    if jsonb_typeof(v_sm -> 'coachVoiceovers') = 'array' then
      select coalesce(jsonb_agg(v), '[]'::jsonb)
      into v_filtered_vos
      from jsonb_array_elements(v_sm -> 'coachVoiceovers') v
      where lower(coalesce(v ->> 'visibility', 'player')) <> 'coach';
      v_sm := jsonb_set(v_sm, '{coachVoiceovers}', v_filtered_vos, true);
    end if;

    return jsonb_build_object('_coachingSession', true, 'sessionMeta', v_sm);
  end if;

  return v_rep;
end;
$$;

-- Owner-only policy on app_user_roles (share_tokens stays RPC-only).
create policy "cpa_user_roles_owner_all"
  on public.app_user_roles
  for all
  to authenticated
  using (public.cpa_is_owner())
  with check (public.cpa_is_owner());

-- ----------------------------------------------------------------------------
-- 3. Defense-in-Depth Update Guard on cricket_analyses
-- ----------------------------------------------------------------------------

create or replace function public.cpa_guard_coach_update()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  -- Privileged roles and verified Owner can update all columns.
  if current_user in ('postgres', 'supabase_admin', 'service_role') or public.cpa_is_owner() then
    return new;
  end if;

  -- Phase 1 compatibility: allow unauthenticated legacy v1 updates until Step 2 lockdown.
  if not public.cpa_is_rls_hardened()
     and auth.uid() is null
     and public.cpa_request_share_token() is null then
    return new;
  end if;

  -- Coaches may update report JSON & session_tag on clips, but not clip metadata or frames.
  if public.cpa_is_coach_or_owner()
     and lower(coalesce(old.discipline, '')) in ('batting', 'bowling', 'lbw', 'fielding') then
    if new.player_name is distinct from old.player_name
       or new.discipline is distinct from old.discipline
       or new.file_stamp is distinct from old.file_stamp
       or new.thumbnail is distinct from old.thumbnail
       or new.clips_meta is distinct from old.clips_meta then
      raise exception 'Only the owner can edit clip metadata or frames' using errcode = '42501';
    end if;
    return new;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_cpa_guard_coach_update on public.cricket_analyses;
create trigger trg_cpa_guard_coach_update
  before update on public.cricket_analyses
  for each row
  execute function public.cpa_guard_coach_update();

-- ----------------------------------------------------------------------------
-- 4. Identity & Token Resolution RPCs
-- ----------------------------------------------------------------------------

create or replace function public.cpa_whoami()
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_confirmed timestamptz;
  v_role_row record;
  v_tok_row record;
  v_hardened boolean := public.cpa_is_rls_hardened();
begin
  if v_uid is not null then
    select u.email, u.email_confirmed_at
    into v_email, v_confirmed
    from auth.users u
    where u.id = v_uid;

    -- Auto-link pre-invited role row on first sign-in once email is confirmed.
    if v_confirmed is not null and v_email is not null then
      update public.app_user_roles
      set user_id = v_uid, updated_at = now()
      where user_id is null
        and lower(trim(email)) = lower(trim(v_email));
    end if;

    select r.role, r.display_name, r.allowed_players, r.email
    into v_role_row
    from public.app_user_roles r
    where r.user_id = v_uid
    limit 1;

    return jsonb_build_object(
      'authenticated', true,
      'user_id', v_uid,
      'email', coalesce(v_email, v_role_row.email, ''),
      'role', coalesce(v_role_row.role, 'none'),
      'display_name', coalesce(v_role_row.display_name, ''),
      'allowed_players', coalesce(to_jsonb(v_role_row.allowed_players), '[]'::jsonb),
      'requires_auth', v_hardened
    );
  end if;

  select * into v_tok_row
  from public.cpa_lookup_active_token(public.cpa_request_share_token());

  if found then
    return jsonb_build_object(
      'authenticated', false,
      'token_valid', true,
      'role', v_tok_row.role,
      'player_name', v_tok_row.player_name,
      'label', v_tok_row.label,
      'expires_at', v_tok_row.expires_at,
      'requires_auth', v_hardened
    );
  end if;

  return jsonb_build_object(
    'authenticated', false,
    'token_valid', false,
    'role', 'anon',
    'requires_auth', v_hardened
  );
end;
$$;

create or replace function public.cpa_resolve_share_token(p_token text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, extensions
as $$
declare
  v_row record;
  v_hardened boolean := public.cpa_is_rls_hardened();
begin
  select * into v_row
  from public.cpa_lookup_active_token(p_token);

  if not found then
    return jsonb_build_object(
      'valid', false,
      'reason', 'invalid_or_expired',
      'requires_auth', v_hardened
    );
  end if;

  update public.share_tokens
  set last_used_at = now(), use_count = use_count + 1
  where id = v_row.id;

  return jsonb_build_object(
    'valid', true,
    'role', v_row.role,
    'player_name', v_row.player_name,
    'label', v_row.label,
    'expires_at', v_row.expires_at,
    'requires_auth', v_hardened
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 5. Owner Management RPCs (Supabase Auth Owner only)
-- ----------------------------------------------------------------------------

create or replace function public.cpa_create_share_token(
  p_role text,
  p_player_name text default '',
  p_label text default '',
  p_expires_in_days integer default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, extensions
as $$
declare
  v_role text := lower(trim(coalesce(p_role, '')));
  v_player text := trim(coalesce(p_player_name, ''));
  v_label text := trim(coalesce(p_label, ''));
  v_raw_token text;
  v_prefix text;
  v_hash text;
  v_expires timestamptz := null;
  v_row public.share_tokens%rowtype;
begin
  if not public.cpa_is_owner() then
    raise exception 'Owner access required' using errcode = '42501';
  end if;

  if v_role not in ('player', 'coach') then
    raise exception 'Invalid share token role: %', v_role using errcode = '22023';
  end if;

  if v_role = 'player' and v_player = '' then
    raise exception 'Player name is required for player share links' using errcode = '22023';
  end if;

  if p_expires_in_days is not null and p_expires_in_days > 0 then
    v_expires := now() + make_interval(days => least(p_expires_in_days, 3650));
  end if;

  -- Generate 32 cryptographically random bytes encoded as URL-safe base64.
  v_raw_token := replace(rtrim(translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'), '='), E'\n', '');
  v_prefix := left(v_raw_token, 6);
  v_hash := public.cpa_hash_token(v_raw_token);

  insert into public.share_tokens (
    token_hash, token_prefix, role, player_name, label, created_by, expires_at
  ) values (
    v_hash, v_prefix, v_role, case when v_role = 'player' then v_player else '' end, v_label, auth.uid(), v_expires
  )
  returning * into v_row;

  return jsonb_build_object(
    'id', v_row.id,
    'token', v_raw_token,
    'token_prefix', v_row.token_prefix,
    'role', v_row.role,
    'player_name', v_row.player_name,
    'label', v_row.label,
    'created_at', v_row.created_at,
    'expires_at', v_row.expires_at
  );
end;
$$;

create or replace function public.cpa_list_share_tokens()
returns table (
  id uuid,
  token_prefix text,
  role text,
  player_name text,
  label text,
  created_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz,
  last_used_at timestamptz,
  use_count integer
)
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
begin
  if not public.cpa_is_owner() then
    raise exception 'Owner access required' using errcode = '42501';
  end if;

  return query
  select
    st.id, st.token_prefix, st.role, st.player_name, st.label,
    st.created_at, st.expires_at, st.revoked_at, st.last_used_at, st.use_count
  from public.share_tokens st
  order by st.created_at desc
  limit 200;
end;
$$;

create or replace function public.cpa_revoke_share_token(p_id uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = public, extensions
as $$
declare
  v_count integer;
begin
  if not public.cpa_is_owner() then
    raise exception 'Owner access required' using errcode = '42501';
  end if;

  update public.share_tokens
  set revoked_at = coalesce(revoked_at, now())
  where id = p_id;
  get diagnostics v_count = row_count;
  return v_count > 0;
end;
$$;

create or replace function public.cpa_list_user_roles()
returns table (
  id uuid,
  user_id uuid,
  email text,
  role text,
  display_name text,
  allowed_players text[],
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
begin
  if not public.cpa_is_owner() then
    raise exception 'Owner access required' using errcode = '42501';
  end if;

  return query
  select r.id, r.user_id, r.email, r.role, r.display_name, r.allowed_players, r.created_at, r.updated_at
  from public.app_user_roles r
  order by
    case r.role when 'owner' then 0 when 'coach' then 1 else 2 end,
    lower(r.email) asc;
end;
$$;

create or replace function public.cpa_upsert_user_role(
  p_email text,
  p_role text,
  p_display_name text default '',
  p_allowed_players text[] default '{}'
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, extensions
as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_role text := lower(trim(coalesce(p_role, '')));
  v_name text := trim(coalesce(p_display_name, ''));
  v_allowed text[] := coalesce(p_allowed_players, '{}'::text[]);
  v_existing public.app_user_roles%rowtype;
  v_owner_count integer;
  v_auth_uid uuid;
  v_saved public.app_user_roles%rowtype;
begin
  if not public.cpa_is_owner() then
    raise exception 'Owner access required' using errcode = '42501';
  end if;

  if v_email = '' or position('@' in v_email) = 0 then
    raise exception 'Valid email address is required' using errcode = '22023';
  end if;

  if v_role not in ('owner', 'coach', 'player') then
    raise exception 'Invalid role: %', v_role using errcode = '22023';
  end if;

  select * into v_existing
  from public.app_user_roles
  where lower(trim(email)) = v_email
  limit 1;

  if found and v_existing.role = 'owner' and v_role <> 'owner' then
    select count(*) into v_owner_count
    from public.app_user_roles
    where role = 'owner';
    if v_owner_count <= 1 then
      raise exception 'Cannot demote the last remaining owner account' using errcode = '22023';
    end if;
  end if;

  -- Clean empty strings from allowed_players for player role.
  if v_role = 'player' then
    select coalesce(array_agg(distinct trim(p)), '{}'::text[])
    into v_allowed
    from unnest(v_allowed) p
    where trim(coalesce(p, '')) <> '';
  else
    v_allowed := '{}'::text[];
  end if;

  -- Link immediately if a confirmed Supabase Auth user already exists.
  select u.id into v_auth_uid
  from auth.users u
  where lower(trim(u.email)) = v_email
    and u.email_confirmed_at is not null
  limit 1;

  if v_existing.id is not null then
    update public.app_user_roles
    set
      role = v_role,
      display_name = v_name,
      allowed_players = v_allowed,
      user_id = coalesce(user_id, v_auth_uid),
      updated_at = now()
    where id = v_existing.id
    returning * into v_saved;
  else
    insert into public.app_user_roles (
      user_id, email, role, display_name, allowed_players, created_by
    ) values (
      v_auth_uid, v_email, v_role, v_name, v_allowed, auth.uid()
    )
    returning * into v_saved;
  end if;

  return jsonb_build_object(
    'id', v_saved.id,
    'user_id', v_saved.user_id,
    'email', v_saved.email,
    'role', v_saved.role,
    'display_name', v_saved.display_name,
    'allowed_players', coalesce(to_jsonb(v_saved.allowed_players), '[]'::jsonb),
    'created_at', v_saved.created_at,
    'updated_at', v_saved.updated_at
  );
end;
$$;

create or replace function public.cpa_delete_user_role(p_id uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = public, extensions
as $$
declare
  v_row public.app_user_roles%rowtype;
  v_owner_count integer;
begin
  if not public.cpa_is_owner() then
    raise exception 'Owner access required' using errcode = '42501';
  end if;

  select * into v_row
  from public.app_user_roles
  where id = p_id;

  if not found then
    return false;
  end if;

  if v_row.role = 'owner' then
    select count(*) into v_owner_count
    from public.app_user_roles
    where role = 'owner';
    if v_owner_count <= 1 then
      raise exception 'Cannot delete the last remaining owner account' using errcode = '22023';
    end if;
  end if;

  delete from public.app_user_roles where id = p_id;
  return true;
end;
$$;

-- ----------------------------------------------------------------------------
-- 6. Server-Redacted Player-Scoped RPCs
--    When p_token is explicitly provided (non-empty), authorization evaluates
--    STRICTLY against p_token so an Owner testing a Player share link in the
--    same browser sees genuine server-redacted Player data.
-- ----------------------------------------------------------------------------

create or replace function public.cpa_player_workspace(
  p_player_name text default '',
  p_token text default null
)
returns table (
  id text,
  saved_at timestamptz,
  file_stamp text,
  player_name text,
  discipline text,
  session_tag text,
  handedness text,
  style text,
  thumbnail text,
  report jsonb
)
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_explicit_tok text := nullif(trim(coalesce(p_token, '')), '');
  v_tok text := coalesce(v_explicit_tok, public.cpa_request_share_token());
  v_tok_row record;
  v_role text;
  v_target_player text := trim(coalesce(p_player_name, ''));
  v_allowed text[] := '{}'::text[];
begin
  if v_explicit_tok is not null then
    select * into v_tok_row from public.cpa_lookup_active_token(v_explicit_tok);
    if not found then
      raise exception 'Invalid or expired share token' using errcode = '42501';
    end if;
    v_role := v_tok_row.role;
    if v_role = 'player' then
      v_target_player := trim(v_tok_row.player_name);
    end if;
  else
    v_role := public.cpa_current_auth_role();
    if v_role is null then
      select * into v_tok_row from public.cpa_lookup_active_token(v_tok);
      if not found then
        raise exception 'Authentication or valid share token required' using errcode = '42501';
      end if;
      v_role := v_tok_row.role;
      if v_role = 'player' then
        v_target_player := trim(v_tok_row.player_name);
      end if;
    elsif v_role = 'player' then
      v_allowed := public.cpa_current_auth_allowed_players();
      if v_target_player = '' then
        v_target_player := trim(coalesce(v_allowed[1], ''));
      end if;
      if v_target_player = '' or not exists (
        select 1 from unnest(v_allowed) a where lower(trim(a)) = lower(v_target_player)
      ) then
        raise exception 'Not authorized for this player' using errcode = '42501';
      end if;
    end if;
  end if;

  if v_role not in ('owner', 'coach', 'player') then
    raise exception 'Access denied' using errcode = '42501';
  end if;

  if v_target_player = '' then
    return;
  end if;

  return query
  select
    ca.id,
    ca.saved_at,
    ca.file_stamp,
    ca.player_name,
    ca.discipline,
    ca.session_tag,
    ca.handedness,
    ca.style,
    ca.thumbnail,
    case
      when v_role = 'player' then public.cpa_redact_report_for_player(ca.discipline, ca.report)
      else ca.report
    end as report
  from public.cricket_analyses ca
  where lower(trim(ca.player_name)) = lower(v_target_player)
    and lower(coalesce(ca.discipline, '')) not in (
      'live_training', 'custom_drills', 'coach_team', 'coach_philosophy', 'model_vault', 'progress_report'
    )
  order by ca.saved_at desc
  limit 400;
end;
$$;

create or replace function public.cpa_clip_frames(
  p_session_id text,
  p_token text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_explicit_tok text := nullif(trim(coalesce(p_token, '')), '');
  v_tok text := coalesce(v_explicit_tok, public.cpa_request_share_token());
  v_tok_row record;
  v_role text;
  v_target_player text := '';
  v_allowed text[] := '{}'::text[];
  v_row public.cricket_analyses%rowtype;
  v_is_model boolean;
  v_is_allowed_player boolean := false;
begin
  if v_explicit_tok is not null then
    select * into v_tok_row from public.cpa_lookup_active_token(v_explicit_tok);
    if not found then
      raise exception 'Invalid or expired share token' using errcode = '42501';
    end if;
    v_role := v_tok_row.role;
    if v_role = 'player' then
      v_target_player := trim(v_tok_row.player_name);
    end if;
  else
    v_role := public.cpa_current_auth_role();
    if v_role is null then
      select * into v_tok_row from public.cpa_lookup_active_token(v_tok);
      if not found then
        raise exception 'Authentication or valid share token required' using errcode = '42501';
      end if;
      v_role := v_tok_row.role;
      if v_role = 'player' then
        v_target_player := trim(v_tok_row.player_name);
      end if;
    elsif v_role = 'player' then
      v_allowed := public.cpa_current_auth_allowed_players();
    end if;
  end if;

  select * into v_row
  from public.cricket_analyses ca
  where ca.id = p_session_id
  limit 1;

  if not found then
    return jsonb_build_object('clips_meta', '[]'::jsonb, 'reference_frames', '[]'::jsonb);
  end if;

  if v_role = 'player' then
    v_is_model := coalesce((v_row.report -> '_modelMeta' ->> 'isModelClip') = 'true', false);
    if v_target_player <> '' then
      v_is_allowed_player := lower(trim(v_row.player_name)) = lower(v_target_player);
    else
      v_is_allowed_player := exists (
        select 1 from unnest(v_allowed) a where lower(trim(a)) = lower(trim(v_row.player_name))
      );
    end if;

    if not (
      v_is_model
      or (v_is_allowed_player and lower(coalesce(v_row.discipline, '')) in ('batting', 'bowling', 'lbw', 'fielding'))
    ) then
      raise exception 'Not authorized to view this clip' using errcode = '42501';
    end if;
  end if;

  return jsonb_build_object(
    'clips_meta', coalesce(v_row.clips_meta, '[]'::jsonb),
    'reference_frames', coalesce(v_row.report -> '_referenceFrames', '[]'::jsonb)
  );
end;
$$;

create or replace function public.cpa_recording_blob(
  p_blob_row_id text,
  p_token text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_explicit_tok text := nullif(trim(coalesce(p_token, '')), '');
  v_tok text := coalesce(v_explicit_tok, public.cpa_request_share_token());
  v_tok_row record;
  v_role text;
  v_target_player text := '';
  v_allowed text[] := '{}'::text[];
  v_row public.cricket_analyses%rowtype;
  v_player_matches boolean := false;
  v_is_player_visible boolean := false;
begin
  if v_explicit_tok is not null then
    select * into v_tok_row from public.cpa_lookup_active_token(v_explicit_tok);
    if not found then
      raise exception 'Invalid or expired share token' using errcode = '42501';
    end if;
    v_role := v_tok_row.role;
    if v_role = 'player' then
      v_target_player := trim(v_tok_row.player_name);
    end if;
  else
    v_role := public.cpa_current_auth_role();
    if v_role is null then
      select * into v_tok_row from public.cpa_lookup_active_token(v_tok);
      if not found then
        raise exception 'Authentication or valid share token required' using errcode = '42501';
      end if;
      v_role := v_tok_row.role;
      if v_role = 'player' then
        v_target_player := trim(v_tok_row.player_name);
      end if;
    elsif v_role = 'player' then
      v_allowed := public.cpa_current_auth_allowed_players();
    end if;
  end if;

  select * into v_row
  from public.cricket_analyses ca
  where ca.id = p_blob_row_id
    and lower(coalesce(ca.discipline, '')) = 'live_training'
    and coalesce((ca.report ->> '_recordingBlob') = 'true', false)
  limit 1;

  if not found then
    return '[]'::jsonb;
  end if;

  if v_role = 'player' then
    if v_target_player <> '' then
      v_player_matches := lower(trim(v_row.player_name)) = lower(v_target_player);
    else
      v_player_matches := exists (
        select 1 from unnest(v_allowed) a where lower(trim(a)) = lower(trim(v_row.player_name))
      );
    end if;

    if not v_player_matches then
      raise exception 'Not authorized to play this recording' using errcode = '42501';
    end if;

    -- Confirm the recording is linked from a player-visible voiceover entry.
    select exists (
      select 1
      from public.cricket_analyses cs
      where lower(trim(cs.player_name)) = lower(trim(v_row.player_name))
        and (lower(coalesce(cs.discipline, '')) = 'coaching_session' or (cs.report ? '_coachingSession'))
        and jsonb_typeof(cs.report -> 'sessionMeta' -> 'coachVoiceovers') = 'array'
        and exists (
          select 1
          from jsonb_array_elements(cs.report -> 'sessionMeta' -> 'coachVoiceovers') vo
          where vo ->> 'cloudBlobRowId' = p_blob_row_id
            and lower(coalesce(vo ->> 'visibility', 'player')) <> 'coach'
        )
    ) into v_is_player_visible;

    if not v_is_player_visible then
      raise exception 'This recording is marked coach-only' using errcode = '42501';
    end if;
  end if;

  return coalesce(v_row.clips_meta, '[]'::jsonb);
end;
$$;

create or replace function public.cpa_model_clips(p_token text default null)
returns table (
  id text,
  saved_at timestamptz,
  file_stamp text,
  player_name text,
  discipline text,
  session_tag text,
  handedness text,
  style text,
  thumbnail text,
  report jsonb
)
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_explicit_tok text := nullif(trim(coalesce(p_token, '')), '');
  v_tok text := coalesce(v_explicit_tok, public.cpa_request_share_token());
  v_tok_row record;
  v_role text;
begin
  if v_explicit_tok is not null then
    select * into v_tok_row from public.cpa_lookup_active_token(v_explicit_tok);
    if not found then
      raise exception 'Invalid or expired share token' using errcode = '42501';
    end if;
    v_role := v_tok_row.role;
  else
    v_role := public.cpa_current_auth_role();
    if v_role is null then
      select * into v_tok_row from public.cpa_lookup_active_token(v_tok);
      if not found then
        raise exception 'Authentication or valid share token required' using errcode = '42501';
      end if;
      v_role := v_tok_row.role;
    end if;
  end if;

  if v_role not in ('owner', 'coach', 'player') then
    raise exception 'Access denied' using errcode = '42501';
  end if;

  return query
  select
    ca.id, ca.saved_at, ca.file_stamp, ca.player_name, ca.discipline,
    ca.session_tag, ca.handedness, ca.style, ca.thumbnail, ca.report
  from public.cricket_analyses ca
  where (ca.report -> '_modelMeta' ->> 'isModelClip') = 'true'
  order by ca.saved_at desc
  limit 200;
end;
$$;

create or replace function public.cpa_player_matches(
  p_player_name text default '',
  p_token text default null
)
returns table (
  match_key text,
  season text,
  team text,
  opponent text,
  round integer,
  match_date date,
  player_name text,
  batted boolean,
  runs integer,
  balls integer,
  fours integer,
  sixes integer,
  dismissal text,
  dismissal_type text,
  not_out boolean,
  bowled boolean,
  overs text,
  balls_bowled integer,
  maidens integer,
  runs_conceded integer,
  wickets integer,
  wides integer,
  no_balls integer
)
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_explicit_tok text := nullif(trim(coalesce(p_token, '')), '');
  v_tok text := coalesce(v_explicit_tok, public.cpa_request_share_token());
  v_tok_row record;
  v_role text;
  v_target_player text := trim(coalesce(p_player_name, ''));
  v_allowed text[] := '{}'::text[];
  v_parts text[];
  v_init_pattern text := '';
begin
  if v_explicit_tok is not null then
    select * into v_tok_row from public.cpa_lookup_active_token(v_explicit_tok);
    if not found then
      raise exception 'Invalid or expired share token' using errcode = '42501';
    end if;
    v_role := v_tok_row.role;
    if v_role = 'player' then
      v_target_player := trim(v_tok_row.player_name);
    end if;
  else
    v_role := public.cpa_current_auth_role();
    if v_role is null then
      select * into v_tok_row from public.cpa_lookup_active_token(v_tok);
      if not found then
        raise exception 'Authentication or valid share token required' using errcode = '42501';
      end if;
      v_role := v_tok_row.role;
      if v_role = 'player' then
        v_target_player := trim(v_tok_row.player_name);
      end if;
    elsif v_role = 'player' then
      v_allowed := public.cpa_current_auth_allowed_players();
      if v_target_player = '' then
        v_target_player := trim(coalesce(v_allowed[1], ''));
      end if;
      if v_target_player = '' or not exists (
        select 1 from unnest(v_allowed) a where lower(trim(a)) = lower(v_target_player)
      ) then
        raise exception 'Not authorized for this player' using errcode = '42501';
      end if;
    end if;
  end if;

  if v_target_player = '' or to_regclass('public.player_match_stats') is null then
    return;
  end if;

  return query
  select
    pm.match_key::text, pm.season::text, pm.team::text, pm.opponent::text,
    pm.round::integer, pm.match_date::date, pm.player_name::text,
    pm.batted::boolean, pm.runs::integer, pm.balls::integer, pm.fours::integer,
    pm.sixes::integer, pm.dismissal::text, pm.dismissal_type::text, pm.not_out::boolean,
    pm.bowled::boolean, pm.overs::text, pm.balls_bowled::integer, pm.maidens::integer,
    pm.runs_conceded::integer, pm.wickets::integer, pm.wides::integer, pm.no_balls::integer
  from public.player_match_stats pm
  where pm.player_name ilike v_target_player
  order by pm.match_date desc
  limit 300;

  if not found then
    v_parts := regexp_split_to_array(v_target_player, '\s+');
    if array_length(v_parts, 1) >= 2 then
      v_init_pattern := left(v_parts[1], 1) || '% ' || v_parts[array_length(v_parts, 1)];
      return query
      select
        pm.match_key::text, pm.season::text, pm.team::text, pm.opponent::text,
        pm.round::integer, pm.match_date::date, pm.player_name::text,
        pm.batted::boolean, pm.runs::integer, pm.balls::integer, pm.fours::integer,
        pm.sixes::integer, pm.dismissal::text, pm.dismissal_type::text, pm.not_out::boolean,
        pm.bowled::boolean, pm.overs::text, pm.balls_bowled::integer, pm.maidens::integer,
        pm.runs_conceded::integer, pm.wickets::integer, pm.wides::integer, pm.no_balls::integer
      from public.player_match_stats pm
      where pm.player_name ilike v_init_pattern
      order by pm.match_date desc
      limit 300;
    end if;
  end if;
end;
$$;

create or replace function public.cpa_log_drill_practice(
  p_player_name text,
  p_drill_id text,
  p_date text default null,
  p_token text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, extensions
as $$
declare
  v_explicit_tok text := nullif(trim(coalesce(p_token, '')), '');
  v_tok text := coalesce(v_explicit_tok, public.cpa_request_share_token());
  v_tok_row record;
  v_role text;
  v_target_player text := trim(coalesce(p_player_name, ''));
  v_allowed text[] := '{}'::text[];
  v_date text := trim(coalesce(p_date, ''));
  v_canonical_id text;
  v_row public.cricket_analyses%rowtype;
  v_drills jsonb;
  v_new_drills jsonb := '[]'::jsonb;
  v_d jsonb;
  v_key text;
  v_found boolean := false;
  v_updated jsonb := null;
begin
  if v_explicit_tok is not null then
    select * into v_tok_row from public.cpa_lookup_active_token(v_explicit_tok);
    if not found then
      raise exception 'Invalid or expired share token' using errcode = '42501';
    end if;
    v_role := v_tok_row.role;
    if v_role = 'player' then
      v_target_player := trim(v_tok_row.player_name);
    end if;
  else
    v_role := public.cpa_current_auth_role();
    if v_role is null then
      select * into v_tok_row from public.cpa_lookup_active_token(v_tok);
      if not found then
        raise exception 'Authentication or valid share token required' using errcode = '42501';
      end if;
      v_role := v_tok_row.role;
      if v_role = 'player' then
        v_target_player := trim(v_tok_row.player_name);
      end if;
    elsif v_role = 'player' then
      v_allowed := public.cpa_current_auth_allowed_players();
      if v_target_player = '' then
        v_target_player := trim(coalesce(v_allowed[1], ''));
      end if;
      if v_target_player = '' or not exists (
        select 1 from unnest(v_allowed) a where lower(trim(a)) = lower(v_target_player)
      ) then
        raise exception 'Not authorized for this player' using errcode = '42501';
      end if;
    end if;
  end if;

  if v_date !~ '^\d{4}-\d{2}-\d{2}$' then
    v_date := to_char(now() at time zone 'Australia/Sydney', 'YYYY-MM-DD');
  end if;

  v_canonical_id := 'plan_' || regexp_replace(lower(v_target_player), '[^a-z0-9]+', '_', 'g');

  select * into v_row
  from public.cricket_analyses ca
  where ca.id = v_canonical_id
  limit 1;

  if not found then
    select * into v_row
    from public.cricket_analyses ca
    where lower(trim(ca.player_name)) = lower(v_target_player)
      and (lower(coalesce(ca.discipline, '')) = 'training_plan' or (ca.report ? '_trainingPlan'))
    order by ca.saved_at desc
    limit 1;
  end if;

  if not found then
    raise exception 'Training plan not found for player' using errcode = 'P0002';
  end if;

  v_drills := case
    when jsonb_typeof(v_row.report -> 'drills') = 'array' then v_row.report -> 'drills'
    else '[]'::jsonb
  end;

  for v_d in select elem from jsonb_array_elements(v_drills) as elem loop
    v_key := coalesce(
      nullif(v_d ->> 'id', ''),
      lower(coalesce(v_d ->> 'title', v_d ->> 'name', '')) || '|' || coalesce(v_d ->> 'addedAt', '')
    );

    if not v_found and lower(v_key) = lower(trim(coalesce(p_drill_id, ''))) then
      if v_role = 'player' and lower(coalesce(v_d ->> 'visibility', 'player')) = 'coach' then
        raise exception 'Not authorized to update a coach-only drill' using errcode = '42501';
      end if;
      v_updated := v_d || jsonb_build_object(
        'practiceCount', coalesce((v_d ->> 'practiceCount')::integer, 0) + 1,
        'lastPracticedAt', v_date
      );
      v_new_drills := v_new_drills || jsonb_build_array(v_updated);
      v_found := true;
    else
      v_new_drills := v_new_drills || jsonb_build_array(v_d);
    end if;
  end loop;

  if not v_found then
    raise exception 'Drill not found in training plan' using errcode = 'P0002';
  end if;

  update public.cricket_analyses
  set
    report = jsonb_set(report, '{drills}', v_new_drills, true),
    saved_at = now()
  where id = v_row.id;

  return v_updated;
end;
$$;

-- ----------------------------------------------------------------------------
-- 7. Coach-Gated PlayCricket Read-Only Query Wrapper
-- ----------------------------------------------------------------------------

create or replace function public.cpa_coach_readonly_query(
  query_sql text,
  max_rows integer default 500
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_retset boolean;
  v_res jsonb;
  v_limit integer := least(greatest(coalesce(max_rows, 500), 1), 1000);
begin
  if not public.cpa_is_coach_or_owner() then
    raise exception 'Coach or Owner access required' using errcode = '42501';
  end if;

  select p.proretset
  into v_retset
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'run_readonly_query'
  limit 1;

  if v_retset is null then
    raise exception 'run_readonly_query function is not installed' using errcode = '42883';
  end if;

  if v_retset then
    execute 'select coalesce(jsonb_agg(to_jsonb(r)), ''[]''::jsonb) from public.run_readonly_query($1, $2) r'
      into v_res using query_sql, v_limit;
  else
    execute 'select coalesce(to_jsonb(public.run_readonly_query($1, $2)), ''[]''::jsonb)'
      into v_res using query_sql, v_limit;
  end if;

  return coalesce(v_res, '[]'::jsonb);
end;
$$;

-- ----------------------------------------------------------------------------
-- 8. Explicit Function Execution Grants
-- ----------------------------------------------------------------------------

revoke all on function public.cpa_hash_token(text) from public, anon, authenticated;
revoke all on function public.cpa_lookup_active_token(text) from public, anon, authenticated;
revoke all on function public.cpa_current_auth_allowed_players() from public, anon, authenticated;
revoke all on function public.cpa_redact_report_for_player(text, jsonb) from public, anon, authenticated;
revoke all on function public.cpa_request_share_token() from public;

grant execute on function public.cpa_current_auth_role() to anon, authenticated;
grant execute on function public.cpa_is_owner() to anon, authenticated;
grant execute on function public.cpa_is_coach_or_owner() to anon, authenticated;
grant execute on function public.cpa_is_rls_hardened() to anon, authenticated;

grant execute on function public.cpa_whoami() to anon, authenticated;
grant execute on function public.cpa_resolve_share_token(text) to anon, authenticated;

revoke all on function public.cpa_create_share_token(text, text, text, integer) from public, anon;
revoke all on function public.cpa_list_share_tokens() from public, anon;
revoke all on function public.cpa_revoke_share_token(uuid) from public, anon;
revoke all on function public.cpa_list_user_roles() from public, anon;
revoke all on function public.cpa_upsert_user_role(text, text, text, text[]) from public, anon;
revoke all on function public.cpa_delete_user_role(uuid) from public, anon;

grant execute on function public.cpa_create_share_token(text, text, text, integer) to authenticated;
grant execute on function public.cpa_list_share_tokens() to authenticated;
grant execute on function public.cpa_revoke_share_token(uuid) to authenticated;
grant execute on function public.cpa_list_user_roles() to authenticated;
grant execute on function public.cpa_upsert_user_role(text, text, text, text[]) to authenticated;
grant execute on function public.cpa_delete_user_role(uuid) to authenticated;

grant execute on function public.cpa_player_workspace(text, text) to anon, authenticated;
grant execute on function public.cpa_clip_frames(text, text) to anon, authenticated;
grant execute on function public.cpa_recording_blob(text, text) to anon, authenticated;
grant execute on function public.cpa_model_clips(text) to anon, authenticated;
grant execute on function public.cpa_player_matches(text, text) to anon, authenticated;
grant execute on function public.cpa_log_drill_practice(text, text, text, text) to anon, authenticated;
grant execute on function public.cpa_coach_readonly_query(text, integer) to anon, authenticated;

-- ----------------------------------------------------------------------------
-- 9. Owner Bootstrap Seed
--    Replace YOUR_OWNER_EMAIL@EXAMPLE.COM with your Supabase Auth email!
-- ----------------------------------------------------------------------------

do $$
declare
  v_owner_email text := lower(trim('YOUR_OWNER_EMAIL@EXAMPLE.COM'));
  v_auth_uid uuid;
begin
  if v_owner_email = 'your_owner_email@example.com' or v_owner_email = '' then
    raise notice 'Option G Step 1 installed. Replace YOUR_OWNER_EMAIL@EXAMPLE.COM and re-run to seed your Owner account.';
    return;
  end if;

  select u.id into v_auth_uid
  from auth.users u
  where lower(trim(u.email)) = v_owner_email
    and u.email_confirmed_at is not null
  limit 1;

  insert into public.app_user_roles (user_id, email, role, display_name)
  values (v_auth_uid, v_owner_email, 'owner', 'Owner')
  on conflict ((lower(trim(email)))) do update
    set
      role = 'owner',
      user_id = coalesce(public.app_user_roles.user_id, excluded.user_id),
      updated_at = now();

  raise notice 'Option G Owner seeded for % (user_id linked: %).', v_owner_email, (v_auth_uid is not null);
end $$;
