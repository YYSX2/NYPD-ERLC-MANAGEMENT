-- Apply this complete script in the Supabase SQL editor before using the website.
-- Create the initial Owner through the one-time invite-code SQL in README.md.

create extension if not exists pgcrypto;

do $$ begin
  create type public.app_role as enum ('owner', 'shr', 'hr', 'officer');
exception when duplicate_object then null;
end $$;

create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null,
  role public.app_role not null default 'officer',
  avatar_path text,
  created_at timestamptz not null default now(),
  constraint profiles_display_name_length check (char_length(display_name) between 1 and 100)
);
alter table public.profiles add column if not exists avatar_path text;
alter table public.profiles add column if not exists username text;
alter table public.profiles add column if not exists contact_handle text;
alter table public.profiles add column if not exists discord_handle text;
alter table public.profiles add column if not exists roblox_username text;
alter table public.profiles add column if not exists must_change_password boolean not null default false;
alter table public.profiles add column if not exists disabled_at timestamptz;
alter table public.profiles add column if not exists last_active_at timestamptz;
alter table public.profiles add column if not exists sessions_revoked_at timestamptz;
do $$ begin
  alter table public.profiles
    add constraint profiles_username_format
    check (username is null or (username = lower(trim(username)) and username ~ '^[a-z0-9._-]{3,24}$'));
exception when duplicate_object then null;
end $$;
do $$ begin
  alter table public.profiles
    add constraint profiles_contact_handles_length
    check (
      (contact_handle is null or char_length(trim(contact_handle)) <= 120)
      and (discord_handle is null or char_length(trim(discord_handle)) <= 80)
      and (roblox_username is null or char_length(trim(roblox_username)) <= 80)
    );
exception when duplicate_object then null;
end $$;
create unique index if not exists profiles_username_unique
  on public.profiles (username) where username is not null;

create table if not exists public.site_control (
  id boolean primary key default true check (id),
  paused boolean not null default false,
  pause_reason text,
  updated_by uuid references public.profiles(user_id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint site_pause_reason_length check (pause_reason is null or char_length(trim(pause_reason)) <= 500)
);
insert into public.site_control (id, paused, pause_reason)
values (true, false, null)
on conflict (id) do nothing;

create table if not exists public.rank_catalog (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  sort_order integer not null default 0,
  created_by uuid references public.profiles(user_id) on delete set null,
  created_at timestamptz not null default now(),
  constraint rank_name_length check (char_length(trim(name)) between 1 and 60)
);
alter table public.profiles
  add column if not exists assigned_rank_id uuid references public.rank_catalog(id) on delete set null;

create table if not exists public.reason_catalog (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('infraction', 'commendation')),
  label text not null,
  points integer not null check (points between 1 and 100),
  created_by uuid references public.profiles(user_id) on delete set null,
  created_at timestamptz not null default now(),
  constraint reason_label_length check (char_length(trim(label)) between 1 and 90),
  constraint reason_catalog_label_unique unique (kind, label)
);

-- Editable starter choices; these are generic policy labels, not officer/demo data.
insert into public.reason_catalog (kind, label, points) values
  ('infraction', 'Minor policy violation', 5),
  ('infraction', 'Unprofessional conduct', 10),
  ('infraction', 'Serious policy violation', 20),
  ('commendation', 'Good service', 5),
  ('commendation', 'Excellent service', 10),
  ('commendation', 'Exceptional service', 20)
on conflict (kind, label) do nothing;

create table if not exists public.officers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  callsign text not null,
  rank_id uuid references public.rank_catalog(id) on delete set null,
  unit text,
  status text not null default 'Active' check (status in ('Active', 'On Leave', 'Inactive')),
  stars integer not null default 0 check (stars between 0 and 5),
  met_quota boolean not null default false,
  score_percent numeric(5,2) not null default 100 check (score_percent between 0 and 100),
  notes text,
  created_by uuid references public.profiles(user_id) on delete set null,
  updated_by uuid references public.profiles(user_id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint officer_name_length check (char_length(trim(name)) between 1 and 120),
  constraint officer_callsign_length check (char_length(trim(callsign)) between 1 and 32),
  constraint officer_unit_length check (unit is null or char_length(trim(unit)) <= 80),
  constraint officer_notes_length check (notes is null or char_length(notes) <= 2000)
);
alter table public.officers add column if not exists met_quota boolean not null default false;
alter table public.profiles add column if not exists officer_id uuid references public.officers(id) on delete set null;
create unique index if not exists profiles_officer_id_unique
  on public.profiles (officer_id) where officer_id is not null;

drop index if exists public.officers_badge_unique_lower;
alter table public.officers drop column if exists badge_number;
create unique index if not exists officers_callsign_unique_lower
  on public.officers (lower(trim(callsign)));
create index if not exists officers_name_idx on public.officers (lower(name));
create index if not exists officers_status_idx on public.officers (status);

create table if not exists public.officer_adjustments (
  id uuid primary key default gen_random_uuid(),
  officer_id uuid not null references public.officers(id) on delete restrict,
  action_type text not null check (action_type in ('infraction', 'commendation')),
  reason_id uuid references public.reason_catalog(id) on delete set null,
  reason text not null,
  points integer not null check (points between 1 and 100),
  actor_id uuid not null references public.profiles(user_id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint adjustment_reason_length check (char_length(trim(reason)) between 1 and 90)
);
create index if not exists officer_adjustments_officer_idx
  on public.officer_adjustments (officer_id, created_at desc);

create table if not exists public.commendation_requests (
  id uuid primary key default gen_random_uuid(),
  officer_id uuid not null references public.officers(id) on delete cascade,
  requester_id uuid not null references public.profiles(user_id) on delete cascade,
  reason_id uuid not null references public.reason_catalog(id) on delete restrict,
  details text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  reviewed_by uuid references public.profiles(user_id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint commendation_request_details_length check (details is null or char_length(details) <= 500)
);
create index if not exists commendation_requests_status_created_idx
  on public.commendation_requests (status, created_at desc);
create index if not exists commendation_requests_officer_created_idx
  on public.commendation_requests (officer_id, created_at desc);

create table if not exists public.change_logs (
  id uuid primary key default gen_random_uuid(),
  officer_id uuid references public.officers(id) on delete set null,
  actor_id uuid references public.profiles(user_id) on delete set null,
  action text not null,
  summary text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists change_logs_created_at_idx on public.change_logs (created_at desc);
create index if not exists change_logs_officer_idx on public.change_logs (officer_id, created_at desc);
update public.change_logs
set details = details - 'badge_number'
where details ? 'badge_number';

create or replace function public.portal_auth_session_exists()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null and exists (
    select 1
    from auth.sessions s
    where s.user_id = (select auth.uid())
      and s.id::text = (select auth.jwt() ->> 'session_id')
  );
$$;

create or replace function public.current_portal_session_valid()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.portal_auth_session_exists()
    and exists (
      select 1
      from public.profiles p
      where p.user_id = (select auth.uid())
        and p.disabled_at is null
        and not p.must_change_password
    );
$$;

create table if not exists public.portal_invites (
  id uuid primary key default gen_random_uuid(),
  code_hash text not null unique,
  username text not null,
  role public.app_role not null,
  rank_id uuid references public.rank_catalog(id) on delete set null,
  target_user_id uuid references public.profiles(user_id) on delete cascade,
  created_by uuid references public.profiles(user_id) on delete set null,
  used_by uuid references public.profiles(user_id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  revoked_at timestamptz,
  constraint portal_invite_username_format check (username = lower(trim(username)) and username ~ '^[a-z0-9._-]{3,24}$'),
  constraint portal_invite_expiry check (expires_at > created_at),
  constraint portal_invite_rank_role check (rank_id is null or role = 'officer')
);
create index if not exists portal_invites_pending_idx
  on public.portal_invites (expires_at desc) where used_at is null and revoked_at is null;

create table if not exists public.portal_login_limits (
  username text primary key,
  failed_attempts integer not null default 0 check (failed_attempts >= 0),
  locked_until timestamptz,
  updated_at timestamptz not null default now(),
  constraint portal_login_username_format check (username = lower(trim(username)) and username ~ '^[a-z0-9._-]{3,24}$')
);

create or replace function public.has_any_role(required_roles public.app_role[])
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    where p.user_id = (select auth.uid())
      and p.role = any (required_roles)
  ) and public.current_portal_session_valid();
$$;

create or replace function public.site_access_allowed()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    public.current_portal_session_valid()
    and (
      not coalesce((select sc.paused from public.site_control sc where sc.id), false)
      or public.has_any_role(array['owner','shr']::public.app_role[])
    );
$$;

create or replace function public.get_site_status()
returns table(paused boolean, reason text, access_allowed boolean)
language sql
stable
security definer
set search_path = public
as $$
  select
    coalesce(sc.paused, false),
    coalesce(sc.pause_reason, ''),
    (auth.uid() is null or public.current_portal_session_valid())
      and (
        not coalesce(sc.paused, false)
        or public.has_any_role(array['owner','shr']::public.app_role[])
      )
  from (select true as id) singleton
  left join public.site_control sc on sc.id = singleton.id;
$$;

create or replace function public.set_website_pause(p_paused boolean, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  clean_reason text := nullif(trim(p_reason), '');
begin
  if not public.has_any_role(array['owner','shr']::public.app_role[]) then
    raise exception 'Only the Owner or an SHR can pause or resume the website.';
  end if;
  if p_paused and clean_reason is null then
    raise exception 'Enter a reason before pausing the website.';
  end if;
  if clean_reason is not null and char_length(clean_reason) > 500 then
    raise exception 'The pause reason must be 500 characters or fewer.';
  end if;

  update public.site_control
    set paused = p_paused,
        pause_reason = case when p_paused then clean_reason else null end,
        updated_by = auth.uid(),
        updated_at = now()
    where id = true;
  if not found then
    raise exception 'Website control settings are not initialized. Rerun supabase/schema.sql.';
  end if;
end;
$$;

create or replace function public.award_officer_star(p_officer_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  awarded_stars integer;
begin
  if not public.has_any_role(array['hr','shr']::public.app_role[]) then
    raise exception 'Only HR or SHR can award stars.';
  end if;

  update public.officers
  set stars = stars + 1
  where id = p_officer_id and stars < 5
  returning stars into awarded_stars;

  if not found then
    if exists (select 1 from public.officers where id = p_officer_id) then
      raise exception 'This officer already has the maximum of five stars.';
    end if;
    raise exception 'Officer record not found.';
  end if;
  return awarded_stars;
end;
$$;

create or replace function public.set_officer_metadata()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(new.created_by, auth.uid());
    new.score_percent := 100;
  elsif new.stars is distinct from old.stars
      and not public.has_any_role(array['hr','shr']::public.app_role[]) then
    raise exception 'Only HR or SHR can award stars.';
  end if;
  new.updated_by := auth.uid();
  new.updated_at := now();
  return new;
end;
$$;

create or replace function public.log_officer_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  changed_fields jsonb;
  change_summary text;
  change_action text;
begin
  if tg_op = 'INSERT' then
    change_summary := 'Officer added';
    changed_fields := jsonb_build_object('name', new.name, 'callsign', new.callsign, 'status', new.status);
    change_action := 'insert';
  else
    changed_fields := jsonb_strip_nulls(jsonb_build_object(
      'name', case when old.name is distinct from new.name then jsonb_build_object('before', old.name, 'after', new.name) end,
      'callsign', case when old.callsign is distinct from new.callsign then jsonb_build_object('before', old.callsign, 'after', new.callsign) end,
      'rank_id', case when old.rank_id is distinct from new.rank_id then jsonb_build_object('before', old.rank_id, 'after', new.rank_id) end,
      'unit', case when old.unit is distinct from new.unit then jsonb_build_object('before', old.unit, 'after', new.unit) end,
      'status', case when old.status is distinct from new.status then jsonb_build_object('before', old.status, 'after', new.status) end,
      'stars', case when old.stars is distinct from new.stars then jsonb_build_object('before', old.stars, 'after', new.stars) end,
      'met_quota', case when old.met_quota is distinct from new.met_quota then jsonb_build_object('before', old.met_quota, 'after', new.met_quota) end,
      'notes', case when old.notes is distinct from new.notes then jsonb_build_object('before', old.notes, 'after', new.notes) end
    ));
    if changed_fields = '{}'::jsonb then
      return new;
    end if;
    change_action := 'update';
    if changed_fields ? 'stars' and changed_fields - 'stars' = '{}'::jsonb then
      change_summary := 'Star awarded';
      change_action := 'star_award';
    else
      change_summary := 'Officer record updated';
    end if;
  end if;
  insert into public.change_logs (officer_id, actor_id, action, summary, details)
  values (new.id, auth.uid(), change_action, change_summary, changed_fields);
  return new;
end;
$$;

create or replace function public.assign_profile_to_officer(p_user_id uuid, p_officer_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_any_role(array['owner','shr','hr']::public.app_role[]) then
    raise exception 'Only HR, SHR, or Owner can link portal accounts to officers.';
  end if;
  if not exists (select 1 from public.officers where id = p_officer_id) then
    raise exception 'Officer record not found.';
  end if;
  if p_user_id is null then
    update public.profiles set officer_id = null where officer_id = p_officer_id;
    return;
  end if;
  if not exists (select 1 from public.profiles where user_id = p_user_id) then
    raise exception 'Portal account not found.';
  end if;
  if not exists (
    select 1 from public.profiles
    where user_id = p_user_id and role = 'officer'
  ) then
    raise exception 'Only an Officer account can be linked to an officer record.';
  end if;
  update public.profiles set officer_id = null
    where officer_id = p_officer_id or user_id = p_user_id;
  update public.profiles
    set officer_id = p_officer_id
    where user_id = p_user_id;
  update public.officers o
    set rank_id = p.assigned_rank_id
    from public.profiles p
    where p.user_id = p_user_id
      and p.officer_id = p_officer_id
      and p.assigned_rank_id is not null
      and o.id = p_officer_id;
end;
$$;

create or replace function public.review_commendation_request(
  p_request_id uuid,
  p_status text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  request_row public.commendation_requests%rowtype;
begin
  if not public.has_any_role(array['owner','shr','hr']::public.app_role[]) then
    raise exception 'Only HR, SHR, or Owner can review commendation requests.';
  end if;
  if p_status not in ('approved', 'rejected') then
    raise exception 'Choose approve or decline for this request.';
  end if;
  select * into request_row
    from public.commendation_requests
    where id = p_request_id and status = 'pending'
    for update;
  if not found then
    raise exception 'This request is no longer pending.';
  end if;

  update public.commendation_requests
    set status = p_status, reviewed_by = auth.uid(), reviewed_at = now()
    where id = p_request_id;

  if p_status = 'approved' then
    insert into public.officer_adjustments (officer_id, action_type, reason_id, actor_id)
    values (request_row.officer_id, 'commendation', request_row.reason_id, auth.uid());
  end if;
end;
$$;

create or replace function public.apply_officer_adjustment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  catalog_reason public.reason_catalog%rowtype;
  point_change integer;
begin
  if new.reason_id is not null then
    select * into catalog_reason
      from public.reason_catalog
      where id = new.reason_id and kind = new.action_type;
  elsif nullif(trim(new.reason), '') is not null then
    -- Resolve legacy clients that submit a reason label instead of reason_id.
    select * into catalog_reason
      from public.reason_catalog
      where kind = new.action_type and lower(trim(label)) = lower(trim(new.reason))
      order by created_at
      limit 1;
    if found then
      new.reason_id := catalog_reason.id;
    end if;
  end if;
  if not found then
    raise exception 'Select a configured reason for this adjustment.';
  end if;
  new.reason := catalog_reason.label;
  new.points := catalog_reason.points;
  new.actor_id := auth.uid();

  point_change := case when new.action_type = 'infraction' then -new.points else new.points end;
  update public.officers
    set score_percent = greatest(0, least(100, score_percent + point_change))
    where id = new.officer_id;
  if not found then
    raise exception 'Officer record not found.';
  end if;
  insert into public.change_logs (officer_id, actor_id, action, summary, details)
  values (
    new.officer_id,
    auth.uid(),
    new.action_type,
    case when new.action_type = 'infraction'
      then format('Infraction: %s (−%s points)', new.reason, new.points)
      else format('Commendation: %s (+%s points)', new.reason, new.points)
    end,
    jsonb_build_object('reason', new.reason, 'points', new.points, 'point_change', point_change)
  );
  return new;
end;
$$;

drop trigger if exists officers_metadata_before_write on public.officers;
create trigger officers_metadata_before_write
before insert or update on public.officers
for each row execute function public.set_officer_metadata();

drop trigger if exists officers_change_log_after_write on public.officers;
create trigger officers_change_log_after_write
after insert or update on public.officers
for each row execute function public.log_officer_change();

drop trigger if exists officer_adjustment_apply_before_insert on public.officer_adjustments;
create trigger officer_adjustment_apply_before_insert
before insert on public.officer_adjustments
for each row execute function public.apply_officer_adjustment();

alter table public.profiles enable row level security;
alter table public.site_control enable row level security;
alter table public.rank_catalog enable row level security;
alter table public.reason_catalog enable row level security;
alter table public.officers enable row level security;
alter table public.officer_adjustments enable row level security;
alter table public.commendation_requests enable row level security;
alter table public.change_logs enable row level security;

drop policy if exists "profiles_select_self_or_admin" on public.profiles;
create policy "profiles_select_self_or_admin" on public.profiles
for select to authenticated
using (user_id = (select auth.uid()) or public.has_any_role(array['owner','shr','hr']::public.app_role[]));
drop policy if exists "profiles_update_self" on public.profiles;
create policy "profiles_update_self" on public.profiles
for update to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

drop policy if exists "site_control_manage_owner_shr" on public.site_control;
create policy "site_control_manage_owner_shr" on public.site_control
for select to authenticated
using (public.has_any_role(array['owner','shr']::public.app_role[]));
revoke all on public.site_control from anon, authenticated;
grant select on public.site_control to authenticated;

drop policy if exists "site_pause_guard" on public.profiles;
create policy "site_pause_guard" on public.profiles
as restrictive for all to authenticated
using (public.site_access_allowed())
with check (public.site_access_allowed());

drop policy if exists "site_pause_guard" on public.officers;
create policy "site_pause_guard" on public.officers
as restrictive for all to authenticated
using (public.site_access_allowed())
with check (public.site_access_allowed());

drop policy if exists "site_pause_guard" on public.rank_catalog;
create policy "site_pause_guard" on public.rank_catalog
as restrictive for all to authenticated
using (public.site_access_allowed())
with check (public.site_access_allowed());

drop policy if exists "site_pause_guard" on public.reason_catalog;
create policy "site_pause_guard" on public.reason_catalog
as restrictive for all to authenticated
using (public.site_access_allowed())
with check (public.site_access_allowed());

drop policy if exists "site_pause_guard" on public.officer_adjustments;
create policy "site_pause_guard" on public.officer_adjustments
as restrictive for all to authenticated
using (public.site_access_allowed())
with check (public.site_access_allowed());

drop policy if exists "site_pause_guard" on public.commendation_requests;
create policy "site_pause_guard" on public.commendation_requests
as restrictive for all to authenticated
using (public.site_access_allowed())
with check (public.site_access_allowed());

drop policy if exists "site_pause_guard" on public.change_logs;
create policy "site_pause_guard" on public.change_logs
as restrictive for all to authenticated
using (public.site_access_allowed())
with check (public.site_access_allowed());

drop policy if exists "officers_read_authenticated" on public.officers;
drop policy if exists "officers_read_managers_and_self" on public.officers;
create policy "officers_read_managers_and_self" on public.officers
for select to authenticated
using (
  public.has_any_role(array['owner','shr','hr']::public.app_role[])
  or exists (
    select 1 from public.profiles p
    where p.user_id = (select auth.uid()) and p.officer_id = officers.id
  )
);

drop policy if exists "officers_update_self_quota" on public.officers;
create policy "officers_update_self_quota" on public.officers
for update to authenticated
using (
  exists (
    select 1 from public.profiles p
    where p.user_id = (select auth.uid()) and p.officer_id = officers.id
  )
)
with check (
  exists (
    select 1 from public.profiles p
    where p.user_id = (select auth.uid()) and p.officer_id = officers.id
  )
);

drop policy if exists "ranks_read_authenticated" on public.rank_catalog;
create policy "ranks_read_authenticated" on public.rank_catalog
for select to authenticated using (true);
drop policy if exists "ranks_manage_owner_shr" on public.rank_catalog;
create policy "ranks_manage_owner_shr" on public.rank_catalog
for all to authenticated
using (public.has_any_role(array['owner','shr']::public.app_role[]))
with check (public.has_any_role(array['owner','shr']::public.app_role[]));

drop policy if exists "reasons_read_authenticated" on public.reason_catalog;
create policy "reasons_read_authenticated" on public.reason_catalog
for select to authenticated using (true);
drop policy if exists "reasons_manage_owner_shr" on public.reason_catalog;
create policy "reasons_manage_owner_shr" on public.reason_catalog
for all to authenticated
using (public.has_any_role(array['owner','shr']::public.app_role[]))
with check (public.has_any_role(array['owner','shr']::public.app_role[]));

drop policy if exists "officers_read_authenticated" on public.officers;
drop policy if exists "officers_read_managers_and_self" on public.officers;
create policy "officers_read_managers_and_self" on public.officers
for select to authenticated
using (
  public.has_any_role(array['owner','shr','hr']::public.app_role[])
  or exists (
    select 1 from public.profiles p
    where p.user_id = (select auth.uid()) and p.officer_id = officers.id
  )
);
drop policy if exists "officers_manage_hr_and_above" on public.officers;
create policy "officers_manage_hr_and_above" on public.officers
for all to authenticated
using (public.has_any_role(array['owner','shr','hr']::public.app_role[]))
with check (public.has_any_role(array['owner','shr','hr']::public.app_role[]));

drop policy if exists "adjustments_read_authenticated" on public.officer_adjustments;
create policy "adjustments_read_authenticated" on public.officer_adjustments
for select to authenticated
using (
  public.has_any_role(array['owner','shr','hr']::public.app_role[])
  or exists (
    select 1 from public.profiles p
    where p.user_id = (select auth.uid()) and p.officer_id = officer_adjustments.officer_id
  )
);
drop policy if exists "adjustments_create_hr_and_above" on public.officer_adjustments;
create policy "adjustments_create_hr_and_above" on public.officer_adjustments
for insert to authenticated
with check (
  public.has_any_role(array['owner','shr','hr']::public.app_role[])
  and exists (
    select 1 from public.reason_catalog rc
    where rc.id = reason_id and rc.kind = action_type
  )
);

drop policy if exists "commendation_requests_read_own_or_manager" on public.commendation_requests;
create policy "commendation_requests_read_own_or_manager" on public.commendation_requests
for select to authenticated
using (
  requester_id = (select auth.uid())
  or public.has_any_role(array['owner','shr','hr']::public.app_role[])
);

drop policy if exists "commendation_requests_insert_own" on public.commendation_requests;
create policy "commendation_requests_insert_own" on public.commendation_requests
for insert to authenticated
with check (
  requester_id = (select auth.uid())
  and exists (
    select 1 from public.profiles p
    where p.user_id = (select auth.uid())
      and p.role = 'officer'
      and p.officer_id = commendation_requests.officer_id
  )
  and exists (
    select 1 from public.reason_catalog r
    where r.id = commendation_requests.reason_id and r.kind = 'commendation'
  )
);

drop policy if exists "logs_read_managers" on public.change_logs;
create policy "logs_read_managers" on public.change_logs
for select to authenticated
using (public.has_any_role(array['owner','shr','hr']::public.app_role[]));

create or replace function public.complete_portal_invite(
  p_code_hash text,
  p_user_id uuid,
  p_display_name text,
  p_contact_handle text default null,
  p_discord_handle text default null,
  p_roblox_username text default null
)
returns table(invited_username text, invited_role public.app_role, invited_rank_id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  invite_row public.portal_invites%rowtype;
  clean_name text;
begin
  select * into invite_row
  from public.portal_invites
  where code_hash = p_code_hash
    and used_at is null
    and revoked_at is null
    and expires_at > now()
  for update;
  if not found then
    raise exception 'This invite code is invalid, expired, or already used.';
  end if;
  if invite_row.target_user_id is not null and invite_row.target_user_id <> p_user_id then
    raise exception 'This invite code is assigned to a different existing account.';
  end if;
  if exists (
    select 1 from public.profiles p
    where p.username = invite_row.username
      and p.user_id <> coalesce(invite_row.target_user_id, p_user_id)
  ) then
    raise exception 'That username is already in use.';
  end if;
  clean_name := coalesce(nullif(trim(p_display_name), ''), invite_row.username);
  if char_length(clean_name) > 100 then
    raise exception 'Display name must be 100 characters or fewer.';
  end if;

  if invite_row.target_user_id is null then
    insert into public.profiles (
      user_id, username, display_name, role, assigned_rank_id,
      contact_handle, discord_handle, roblox_username
    ) values (
      p_user_id, invite_row.username, clean_name, invite_row.role, invite_row.rank_id,
      nullif(trim(p_contact_handle), ''), nullif(trim(p_discord_handle), ''), nullif(trim(p_roblox_username), '')
    );
  else
    update public.profiles
      set username = invite_row.username,
          display_name = clean_name,
          role = invite_row.role,
          assigned_rank_id = invite_row.rank_id,
          contact_handle = nullif(trim(p_contact_handle), ''),
          discord_handle = nullif(trim(p_discord_handle), ''),
          roblox_username = nullif(trim(p_roblox_username), '')
      where user_id = invite_row.target_user_id;
    if invite_row.rank_id is not null then
      update public.officers
        set rank_id = invite_row.rank_id
        where id = (select p.officer_id from public.profiles p where p.user_id = invite_row.target_user_id);
    end if;
  end if;

  update public.portal_invites
    set used_by = p_user_id, used_at = now()
    where id = invite_row.id;
  insert into public.change_logs (officer_id, actor_id, action, summary, details)
  values (
    (select p.officer_id from public.profiles p where p.user_id = p_user_id),
    p_user_id,
    'account_invite_redeemed',
    format('Account invite redeemed: %s (%s)', invite_row.username, invite_row.role),
    jsonb_build_object('target_username', invite_row.username, 'role', invite_row.role, 'rank_id', invite_row.rank_id, 'invited_by', invite_row.created_by)
  );
  return query select invite_row.username, invite_row.role, invite_row.rank_id;
end;
$$;

create or replace function public.register_portal_login_failure(p_username text)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  new_lock timestamptz;
begin
  insert into public.portal_login_limits (username, failed_attempts, locked_until, updated_at)
  values (p_username, 1, null, now())
  on conflict (username) do update
    set failed_attempts = case
          when portal_login_limits.locked_until is not null and portal_login_limits.locked_until <= now() then 1
          else portal_login_limits.failed_attempts + 1
        end,
        locked_until = case
          when portal_login_limits.locked_until > now() then portal_login_limits.locked_until
          when portal_login_limits.locked_until is not null and portal_login_limits.locked_until <= now() then null
          when portal_login_limits.failed_attempts + 1 >= 5 then now() + interval '15 minutes'
          else null
        end,
        updated_at = now()
  returning locked_until into new_lock;
  return new_lock;
end;
$$;

create or replace function public.clear_portal_login_failures(p_username text)
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.portal_login_limits where username = p_username;
$$;

create or replace function public.revoke_portal_sessions(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.profiles set sessions_revoked_at = now() where user_id = p_user_id;
  delete from auth.sessions where user_id = p_user_id;
end;
$$;

alter table public.portal_invites enable row level security;
alter table public.portal_login_limits enable row level security;

-- Public website clients cannot assign their own account roles or scores.
revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (display_name, avatar_path, contact_handle, discord_handle, roblox_username) on public.profiles to authenticated;
revoke all on public.rank_catalog from anon, authenticated;
grant select, insert, update, delete on public.rank_catalog to authenticated;
revoke all on public.reason_catalog from anon, authenticated;
grant select, insert, update, delete on public.reason_catalog to authenticated;
revoke all on public.officers from anon, authenticated;
grant select on public.officers to authenticated;
revoke insert (stars) on public.officers from anon, authenticated;
revoke update (stars) on public.officers from anon, authenticated;
grant insert (name, callsign, rank_id, unit, status, notes) on public.officers to authenticated;
grant update (name, callsign, rank_id, unit, status, notes) on public.officers to authenticated;
grant update (met_quota) on public.officers to authenticated;
revoke all on public.officer_adjustments from anon, authenticated;
grant select on public.officer_adjustments to authenticated;
grant insert (officer_id, action_type, reason_id, reason, points) on public.officer_adjustments to authenticated;
revoke all on public.commendation_requests from anon, authenticated;
grant select on public.commendation_requests to authenticated;
grant insert (officer_id, requester_id, reason_id, details) on public.commendation_requests to authenticated;
revoke all on public.change_logs from anon, authenticated;
grant select on public.change_logs to authenticated;
revoke all on public.portal_invites, public.portal_login_limits from anon, authenticated;
grant all on public.portal_invites, public.portal_login_limits to service_role;

revoke all on function public.has_any_role(public.app_role[]) from public, anon;
grant execute on function public.has_any_role(public.app_role[]) to authenticated;
revoke all on function public.current_portal_session_valid() from public, anon;
grant execute on function public.current_portal_session_valid() to authenticated, service_role;
revoke all on function public.portal_auth_session_exists() from public, anon;
grant execute on function public.portal_auth_session_exists() to authenticated, service_role;
revoke all on function public.site_access_allowed() from public, anon;
grant execute on function public.site_access_allowed() to authenticated;
revoke all on function public.get_site_status() from public;
grant execute on function public.get_site_status() to anon, authenticated;
revoke all on function public.set_website_pause(boolean, text) from public, anon;
grant execute on function public.set_website_pause(boolean, text) to authenticated;
revoke all on function public.award_officer_star(uuid) from public, anon;
grant execute on function public.award_officer_star(uuid) to authenticated;
revoke all on function public.assign_profile_to_officer(uuid, uuid) from public, anon;
grant execute on function public.assign_profile_to_officer(uuid, uuid) to authenticated;
revoke all on function public.review_commendation_request(uuid, text) from public, anon;
grant execute on function public.review_commendation_request(uuid, text) to authenticated;
revoke all on function public.set_officer_metadata() from public, anon, authenticated;
revoke all on function public.log_officer_change() from public, anon, authenticated;
revoke all on function public.apply_officer_adjustment() from public, anon, authenticated;
revoke all on function public.complete_portal_invite(text, uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.complete_portal_invite(text, uuid, text, text, text, text) to service_role;
revoke all on function public.register_portal_login_failure(text) from public, anon, authenticated;
grant execute on function public.register_portal_login_failure(text) to service_role;
revoke all on function public.clear_portal_login_failures(text) from public, anon, authenticated;
grant execute on function public.clear_portal_login_failures(text) to service_role;
revoke all on function public.revoke_portal_sessions(uuid) from public, anon, authenticated;
grant execute on function public.revoke_portal_sessions(uuid) to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('profile-avatars', 'profile-avatars', false, 3145728, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "profile_avatars_read_authenticated" on storage.objects;
create policy "profile_avatars_read_authenticated" on storage.objects
for select to authenticated
using (bucket_id = 'profile-avatars');

drop policy if exists "profile_avatars_insert_own" on storage.objects;
create policy "profile_avatars_insert_own" on storage.objects
for insert to authenticated
with check (
  bucket_id = 'profile-avatars'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop policy if exists "profile_avatars_update_own" on storage.objects;
create policy "profile_avatars_update_own" on storage.objects
for update to authenticated
using (
  bucket_id = 'profile-avatars'
  and (storage.foldername(name))[1] = (select auth.uid())::text
)
with check (
  bucket_id = 'profile-avatars'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop policy if exists "site_pause_guard" on storage.objects;
create policy "site_pause_guard" on storage.objects
as restrictive for all to authenticated
using (public.site_access_allowed())
with check (public.site_access_allowed());
