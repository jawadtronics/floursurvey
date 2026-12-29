-- Divisions: a Super Admin groups districts, and can give a supervisor whole
-- divisions. A district is in at most one division. Every supervisor rule in
-- the database already reads my_supervision_districts(), so that is the only
-- access rule that changes.

create table if not exists public.divisions (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) >= 2),
  created_at timestamptz not null default now()
);
create unique index if not exists divisions_name_key on public.divisions (lower(btrim(name)));
alter table public.divisions enable row level security;
revoke all on public.divisions from anon, authenticated;
grant select on public.divisions to authenticated;
drop policy if exists divisions_read on public.divisions;
create policy divisions_read on public.divisions for select to authenticated using (true);

alter table public.districts add column if not exists division_id uuid
  references public.divisions(id) on delete set null;
alter table public.profiles add column if not exists supervision_divisions uuid[];

-- Named districts plus every district now in their divisions, so a district
-- added to a division later is covered by itself. Divisions count only for
-- supervisors; visitors keep exactly their named districts.
create or replace function public.my_supervision_districts()
returns text[] language sql stable security definer set search_path to 'public'
as $function$
  select coalesce(p.supervision_districts, '{}') ||
         case when p.role = 'supervisor' and p.supervision_divisions is not null then
           coalesce((select array_agg(d.name) from districts d
                      where d.division_id = any(p.supervision_divisions)
                        and d.name <> all(coalesce(p.supervision_districts, '{}'))), '{}')
         else '{}'::text[] end
    from profiles p where p.id = auth.uid();
$function$;

create or replace function public.admin_save_division(p_id uuid, p_name text, p_districts uuid[])
returns uuid language plpgsql security definer set search_path to 'public'
as $function$
declare did uuid; nm text := btrim(coalesce(p_name, '')); ds uuid[] := coalesce(p_districts, '{}');
begin
  if coalesce(my_role()::text, '') <> 'super_admin' then
    raise exception 'Only a Super Admin can manage divisions';
  end if;
  if length(nm) < 2 then raise exception 'A division needs a name'; end if;
  if lower(nm) = 'no division' then raise exception 'Choose another name — "No division" is used for districts without one'; end if;
  if exists (select 1 from divisions where lower(btrim(name)) = lower(nm) and id is distinct from p_id) then
    raise exception 'There is already a division called %', nm;
  end if;
  if exists (select 1 from unnest(ds) x where not exists (select 1 from districts d where d.id = x)) then
    raise exception 'District not found';
  end if;
  if p_id is null then
    insert into divisions(name) values (nm) returning id into did;
  else
    update divisions set name = nm where id = p_id returning id into did;
    if did is null then raise exception 'Division not found'; end if;
  end if;
  update districts set division_id = null where division_id = did and id <> all(ds);
  update districts set division_id = did where id = any(ds) and division_id is distinct from did;
  insert into audit_log(actor_id, actor_type, action, entity, entity_id, meta)
  values (auth.uid(), 'user', case when p_id is null then 'create_division' else 'update_division' end,
          'divisions', did, jsonb_build_object('name', nm, 'districts',
            (select coalesce(jsonb_agg(name order by name), '[]') from districts where division_id = did)));
  return did;
end $function$;

-- Removes the grouping only: districts and everything in them stay.
create or replace function public.admin_delete_division(p_id uuid)
returns void language plpgsql security definer set search_path to 'public'
as $function$
declare nm text; ds jsonb; n int;
begin
  if coalesce(my_role()::text, '') <> 'super_admin' then
    raise exception 'Only a Super Admin can manage divisions';
  end if;
  select name into nm from divisions where id = p_id for update;
  if nm is null then raise exception 'Division not found'; end if;
  select coalesce(jsonb_agg(name order by name), '[]') into ds from districts where division_id = p_id;
  update profiles set supervision_divisions = nullif(array_remove(supervision_divisions, p_id), '{}')
   where p_id = any(supervision_divisions);
  get diagnostics n = row_count;
  delete from divisions where id = p_id;
  insert into audit_log(actor_id, actor_type, action, entity, entity_id, meta)
  values (auth.uid(), 'user', 'delete_division', 'divisions', p_id,
          jsonb_build_object('name', nm, 'districts', ds, 'supervisors', n));
end $function$;

create or replace function public.admin_set_supervision_divisions(p_id uuid, p_divisions uuid[])
returns void language plpgsql security definer set search_path to 'public'
as $function$
declare old uuid[]; nw uuid[]; r user_role;
begin
  if coalesce(my_role()::text, '') <> 'super_admin' then
    raise exception 'Only a Super Admin can give a supervisor a division';
  end if;
  select role, supervision_divisions into r, old from profiles where id = p_id for update;
  if r is distinct from 'supervisor' then raise exception 'Only a supervisor can be given a division'; end if;
  select array_agg(distinct x) into nw from unnest(p_divisions) x;
  if exists (select 1 from unnest(nw) x where not exists (select 1 from divisions d where d.id = x)) then
    raise exception 'Division not found';
  end if;
  if nw is not distinct from old then return; end if;
  update profiles set supervision_divisions = nw where id = p_id;
  insert into audit_log(actor_id, actor_type, action, entity, entity_id, meta)
  values (auth.uid(), 'user', 'set_supervision_divisions', 'profiles', p_id,
          jsonb_build_object('from', to_jsonb(old), 'to', to_jsonb(nw)));
end $function$;

revoke execute on function public.admin_save_division(uuid, text, uuid[]) from public, anon;
revoke execute on function public.admin_delete_division(uuid) from public, anon;
revoke execute on function public.admin_set_supervision_divisions(uuid, uuid[]) from public, anon;
grant execute on function public.admin_save_division(uuid, text, uuid[]) to authenticated;
grant execute on function public.admin_delete_division(uuid) to authenticated;
grant execute on function public.admin_set_supervision_divisions(uuid, uuid[]) to authenticated;

-- Someone who stops being a supervisor does not keep divisions for later.
create or replace function public._clear_supervision_divisions()
returns trigger language plpgsql set search_path to 'public'
as $function$ begin new.supervision_divisions := null; return new; end $function$;
drop trigger if exists clear_supervision_divisions on public.profiles;
create trigger clear_supervision_divisions before update of role on public.profiles
  for each row when (new.role <> 'supervisor' and new.supervision_divisions is not null)
  execute function public._clear_supervision_divisions();

create or replace view public.v_users as
 SELECT p.id,
    p.full_name,
    p.role,
    p.district,
    p.zone,
    p.cnic,
    p.phone,
    p.shop_name,
    p.latitude,
    p.longitude,
    p.is_active,
    p.created_at,
    cb.full_name AS created_by_name,
    p.address,
    p.can_reactivate,
    p.supervision_districts,
    p.visitor_any_date,
    p.zones,
    p.needs_details,
    p.permissions,
        CASE
            WHEN (( SELECT my_role() AS my_role)) = 'super_admin'::user_role AND p.role <> 'shopkeeper'::user_role THEN ( SELECT u.email
               FROM auth.users u
              WHERE u.id = p.id)
            ELSE NULL::character varying
        END AS email,
    p.deactivation_reason,
    p.deactivated_at,
    p.supervision_divisions
   FROM profiles p
     LEFT JOIN profiles cb ON cb.id = p.created_by
  WHERE (( SELECT my_role() AS my_role)) = 'super_admin'::user_role OR (( SELECT my_role() AS my_role)) = 'supervisor'::user_role AND (p.district = ANY ((( SELECT my_supervision_districts() AS my_supervision_districts))::text[])) OR (( SELECT my_role() AS my_role)) = 'dfc'::user_role AND p.district = (( SELECT my_district() AS my_district)) AND (p.role = ANY (ARRAY['flour_mill'::user_role, 'shopkeeper'::user_role, 'survey'::user_role])) OR (( SELECT my_role() AS my_role)) = 'dfc'::user_role AND p.role = 'visitor'::user_role AND ((( SELECT my_district() AS my_district)) = ANY (COALESCE(p.supervision_districts, '{}'::text[]))) OR p.id = (( SELECT auth.uid() AS uid));

-- The link page groups its districts by division.
CREATE OR REPLACE FUNCTION public.public_link_open(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare l public_links; raw public_links;
begin
  select * into raw from public_links where token = p_token;
  if raw.id is null then
    return jsonb_build_object('ok', false, 'reason', 'unknown');
  end if;
  if not raw.is_active then
    return jsonb_build_object('ok', false, 'reason', 'disabled');
  end if;
  if raw.expires_on is not null and raw.expires_on < karachi_today() then
    return jsonb_build_object('ok', false, 'reason', 'expired',
                              'expires_on', raw.expires_on);
  end if;
  l := raw;
  return jsonb_build_object(
    'ok', true,
    'label', l.label,
    'districts', to_jsonb(l.districts),
    'zones', to_jsonb(l.zones),
    'expires_on', l.expires_on,
    'today', karachi_today(),
    'divisions', (
      select coalesce(jsonb_agg(jsonb_build_object('name', v.name, 'districts', v.ds) order by v.name), '[]'::jsonb)
      from (select dv.name, jsonb_agg(d.name order by d.name) ds
              from divisions dv join districts d on d.division_id = dv.id
             where cardinality(l.districts) = 0 or d.name = any(l.districts)
             group by dv.id, dv.name) v)
  );
end $function$;
