-- Apply this complete script in the Supabase SQL editor before using the website.
-- The initial Owner profile is created separately in README.md after the first Auth user exists.

create extension if not exists pgcrypto;

do $$ begin
  create type public.app_role as enum ('owner', 'shr', 'hr', 'officer');
exception when duplicate_object then null;
end $$;

create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null,
  role public.app_role not null default 'officer',
  created_at timestamptz not null default now(),
  constraint profiles_display_name_length check (char_length(display_name) between 1 and 100)
);

create table if not exists public.rank_catalog (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  sort_order integer not null default 0,
  created_by uuid references public.profiles(user_id) on delete set null,
  created_at timestamptz not null default now(),
  constraint rank_name_length check (char_length(trim(name)) between 1 and 60)
);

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

create table if not exists public.officers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  callsign text not null,
  badge_number text,
  rank_id uuid references public.rank_catalog(id) on delete set null,
  unit text,
  status text not null default 'Active' check (status in ('Active', 'On Leave', 'Inactive')),
  stars integer not null default 0 check (stars between 0 and 5),
  score_percent numeric(5,2) not null default 100 check (score_percent between 0 and 100),
  notes text,
  created_by uuid references public.profiles(user_id) on delete set null,
  updated_by uuid references public.profiles(user_id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint officer_name_length check (char_length(trim(name)) between 1 and 120),
  constraint officer_callsign_length check (char_length(trim(callsign)) between 1 and 32),
  constraint officer_badge_length check (badge_number is null or char_length(trim(badge_number)) <= 32),
  constraint officer_unit_length check (unit is null or char_length(trim(unit)) <= 80),
  constraint officer_notes_length check (notes is null or char_length(notes) <= 2000)
);

create unique index if not exists officers_callsign_unique_lower
  on public.officers (lower(trim(callsign)));
create unique index if not exists officers_badge_unique_lower
  on public.officers (lower(trim(badge_number))) where badge_number is not null;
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
  );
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
begin
  if tg_op = 'INSERT' then
    change_summary := 'Officer added';
    changed_fields := jsonb_build_object('name', new.name, 'callsign', new.callsign, 'status', new.status);
  else
    changed_fields := jsonb_strip_nulls(jsonb_build_object(
      'name', case when old.name is distinct from new.name then jsonb_build_object('before', old.name, 'after', new.name) end,
      'callsign', case when old.callsign is distinct from new.callsign then jsonb_build_object('before', old.callsign, 'after', new.callsign) end,
      'badge_number', case when old.badge_number is distinct from new.badge_number then jsonb_build_object('before', old.badge_number, 'after', new.badge_number) end,
      'rank_id', case when old.rank_id is distinct from new.rank_id then jsonb_build_object('before', old.rank_id, 'after', new.rank_id) end,
      'unit', case when old.unit is distinct from new.unit then jsonb_build_object('before', old.unit, 'after', new.unit) end,
      'status', case when old.status is distinct from new.status then jsonb_build_object('before', old.status, 'after', new.status) end,
      'stars', case when old.stars is distinct from new.stars then jsonb_build_object('before', old.stars, 'after', new.stars) end,
      'notes', case when old.notes is distinct from new.notes then jsonb_build_object('before', old.notes, 'after', new.notes) end
    ));
    if changed_fields = '{}'::jsonb then
      return new;
    end if;
    change_summary := 'Officer record updated';
  end if;
  insert into public.change_logs (officer_id, actor_id, action, summary, details)
  values (new.id, auth.uid(), lower(tg_op), change_summary, changed_fields);
  return new;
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
  select * into catalog_reason
  from public.reason_catalog
  where id = new.reason_id and kind = new.action_type;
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
alter table public.rank_catalog enable row level security;
alter table public.reason_catalog enable row level security;
alter table public.officers enable row level security;
alter table public.officer_adjustments enable row level security;
alter table public.change_logs enable row level security;

drop policy if exists "profiles_select_self_or_admin" on public.profiles;
create policy "profiles_select_self_or_admin" on public.profiles
for select to authenticated
using (user_id = (select auth.uid()) or public.has_any_role(array['owner','shr','hr']::public.app_role[]));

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
create policy "officers_read_authenticated" on public.officers
for select to authenticated using (true);
drop policy if exists "officers_manage_hr_and_above" on public.officers;
create policy "officers_manage_hr_and_above" on public.officers
for all to authenticated
using (public.has_any_role(array['owner','shr','hr']::public.app_role[]))
with check (public.has_any_role(array['owner','shr','hr']::public.app_role[]));

drop policy if exists "adjustments_read_authenticated" on public.officer_adjustments;
create policy "adjustments_read_authenticated" on public.officer_adjustments
for select to authenticated using (true);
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

drop policy if exists "logs_read_managers" on public.change_logs;
create policy "logs_read_managers" on public.change_logs
for select to authenticated
using (public.has_any_role(array['owner','shr','hr']::public.app_role[]));

-- Public website clients cannot assign their own account roles or scores.
revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
revoke all on public.rank_catalog from anon, authenticated;
grant select, insert, update, delete on public.rank_catalog to authenticated;
revoke all on public.reason_catalog from anon, authenticated;
grant select, insert, update, delete on public.reason_catalog to authenticated;
revoke all on public.officers from anon, authenticated;
grant select on public.officers to authenticated;
grant insert (name, callsign, badge_number, rank_id, unit, status, stars, notes) on public.officers to authenticated;
grant update (name, callsign, badge_number, rank_id, unit, status, stars, notes) on public.officers to authenticated;
revoke all on public.officer_adjustments from anon, authenticated;
grant select on public.officer_adjustments to authenticated;
grant insert (officer_id, action_type, reason_id) on public.officer_adjustments to authenticated;
revoke all on public.change_logs from anon, authenticated;
grant select on public.change_logs to authenticated;

revoke all on function public.has_any_role(public.app_role[]) from public, anon;
grant execute on function public.has_any_role(public.app_role[]) to authenticated;
revoke all on function public.set_officer_metadata() from public, anon, authenticated;
revoke all on function public.log_officer_change() from public, anon, authenticated;
revoke all on function public.apply_officer_adjustment() from public, anon, authenticated;
