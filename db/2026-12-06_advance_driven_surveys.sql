-- ============================================================================
-- 2026-12-06  Advance-driven surveys, DFC advance import, deprecable zones
-- ============================================================================
-- Purely additive. New columns all carry defaults, every view and function is
-- REPLACEd in place, and no statement deletes or rewrites an existing row.
--
--  1. helpers: karachi_today(), survey_window_open(), _norm_phone()
--  2. zones.is_active                  — deprecate a zone without deleting it
--  3. profiles.needs_details          — shops auto-created from an import
--  4. surveys.expected_*               — the expected-advance snapshot
--  5. v_survey_pending                 — allotted from expected advances, 8am-8pm
--  6. submit_survey                    — validates against the advance, not dispatch
--  7. v_missed_surveys / dfc_fill_survey
--  8. get_surveyor_stats / get_surveyor_shops
--  9. v_reconciliation                 — declared vs expected AND vs issued
-- 10. admin_set_zone_active
-- 11. admin_create_user / admin_update_user — licence + deprecated-zone guard
-- 12. dfc_import_advances              — bulk + manual DFC advance entry
-- ============================================================================

-- ---------------------------------------------------------------- 1. helpers

-- The whole app works to Karachi day boundaries; these keep that in one place.
create or replace function karachi_today()
returns date language sql stable set search_path to 'public' as $$
  select (now() at time zone 'Asia/Karachi')::date;
$$;

-- Survey persons may only see and record surveys between 8am and 8pm Karachi.
create or replace function survey_window_open()
returns boolean language sql stable set search_path to 'public' as $$
  select (now() at time zone 'Asia/Karachi')::time >= time '08:00'
     and (now() at time zone 'Asia/Karachi')::time <  time '20:00';
$$;

-- Phones are stored inconsistently (some with a leading 0, some without), so
-- every lookup compares the last 10 digits instead of the raw string.
create or replace function _norm_phone(p text)
returns text language sql immutable set search_path to 'public' as $$
  select right(regexp_replace(coalesce(p,''), '[^0-9]', '', 'g'), 10);
$$;

grant execute on function karachi_today(), survey_window_open(), _norm_phone(text) to authenticated;

-- -------------------------------------------------------- 2. deprecable zones

alter table zones add column if not exists is_active boolean not null default true;

-- ------------------------------------------- 3. incomplete shops + licence no

alter table profiles add column if not exists needs_details boolean not null default false;
-- NOTE: shopkeepers already store their LICENCE NUMBER in `cnic` (the user
-- form labels that field "Licence Number" for shops), so no separate licence
-- column is added here.

-- A shop created from an import has no zone and no CNIC yet. Relax those two
-- rules for flagged shops ONLY; every other role keeps the original rule.
alter table profiles drop constraint if exists zone_rules;
alter table profiles add constraint zone_rules check (
  (role = 'flour_mill' and zone is null)
  or (role = 'shopkeeper' and (zone is not null or needs_details))
  or (role = 'survey' and zone is not null)
  or (role in ('dfc','supervisor','super_admin','visitor') and zone is null)
);

alter table profiles drop constraint if exists field_role_ids;
alter table profiles add constraint field_role_ids check (
  role in ('dfc','supervisor','super_admin','visitor')
  or (phone is not null and (cnic is not null or (role = 'shopkeeper' and needs_details)))
);

-- Coordinates may be blank in an uploaded sheet; a flagged shop is allowed to
-- wait for them. shop_name stays required (the importer falls back to the phone).
alter table profiles drop constraint if exists shop_rules;
alter table profiles add constraint shop_rules check (
  role <> 'shopkeeper'
  or (shop_name is not null and ((latitude is not null and longitude is not null) or needs_details))
);

-- Only a shopkeeper can carry the flag.
alter table profiles drop constraint if exists needs_details_rules;
alter table profiles add constraint needs_details_rules
  check (needs_details = false or role = 'shopkeeper');

-- --------------------------------------------- 4. expected-advance  snapshot

-- What the mills had committed for this shop on the survey day, captured at
-- submit time so the reconciliation cannot drift if an advance is edited later.
-- NULL on every survey recorded before this migration.
alter table surveys add column if not exists expected_10 integer;
alter table surveys add column if not exists expected_15 integer;
alter table surveys add column if not exists expected_20 integer;

-- --------------------------------------------- 5. advance-driven survey queue

-- Allotment no longer waits for a mill to dispatch or a shopkeeper to
-- acknowledge: a shop is due a visit because flour was COMMITTED to it today.
-- The surveyor still sees no figures of any kind here.
create or replace view v_survey_pending as
  select
    sk.id                           as shopkeeper_id,
    sk.full_name                    as shopkeeper_name,
    sk.shop_name,
    sk.zone,
    sk.district,
    sk.latitude,
    sk.longitude,
    count(distinct a.flour_mill_id) as pending_deliveries,
    min(a.created_at)               as pending_since,
    a.supply_date
  from advance_lines al
  join advances a   on a.id = al.advance_id
  join profiles  sk on sk.id = al.shopkeeper_id
  where al.total_bags > 0
    and sk.is_active
    and a.supply_date = karachi_today()
    and not exists (
      select 1 from surveys s
      where s.shopkeeper_id = sk.id
        and (s.created_at at time zone 'Asia/Karachi')::date = a.supply_date
    )
    and (
      my_role() = 'super_admin'
      or (my_role() = 'supervisor' and sk.district = any(my_supervision_districts()))
      or (my_role() = 'survey'
          and sk.zone = any(my_zones())
          and sk.district = my_district()
          and survey_window_open())
      or (my_role() = 'dfc' and sk.district = my_district())
    )
  group by sk.id, sk.full_name, sk.shop_name, sk.zone, sk.district,
           sk.latitude, sk.longitude, a.supply_date;

-- ------------------------------------------------------------ 6. submit_survey

create or replace function submit_survey(
  p_shopkeeper uuid, p_b10 integer, p_b15 integer, p_b20 integer, p_notes text,
  p_photo_url text default null, p_photo_lat numeric default null, p_photo_lng numeric default null
) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare
  my_zs text[]; my_d text; new_survey uuid;
  sk_zone text; sk_dist text; today date := karachi_today();
  e10 int; e15 int; e20 int;
begin
  if my_role() is distinct from 'survey' then
    raise exception 'Only survey persons can submit surveys';
  end if;
  if not survey_window_open() then
    raise exception 'Surveys can only be recorded between 8am and 8pm.';
  end if;

  select coalesce(zones, array[zone]), district into my_zs, my_d
    from profiles where id = auth.uid();
  select zone, district into sk_zone, sk_dist from profiles
    where id = p_shopkeeper and role = 'shopkeeper' and is_active = true;
  if sk_zone is null then raise exception 'Shop not found'; end if;
  if not (sk_zone = any(coalesce(my_zs,'{}'))) or sk_dist is distinct from my_d then
    raise exception 'Shop is outside your zones';
  end if;

  -- The visit is due because flour is expected today, whatever the mills have
  -- actually dispatched so far.
  select coalesce(sum(al.bags_10),0), coalesce(sum(al.bags_15),0), coalesce(sum(al.bags_20),0)
    into e10, e15, e20
    from advance_lines al join advances a on a.id = al.advance_id
   where al.shopkeeper_id = p_shopkeeper and a.supply_date = today;
  if coalesce(e10,0) + coalesce(e15,0) + coalesce(e20,0) = 0 then
    raise exception 'No flour is expected at this shop today';
  end if;

  if exists (
    select 1 from surveys s
    where s.shopkeeper_id = p_shopkeeper
      and (s.created_at at time zone 'Asia/Karachi')::date = today
  ) then raise exception 'This shop has already been surveyed today'; end if;

  insert into surveys(survey_person_id, shopkeeper_id, zone,
                      declared_bags_10, declared_bags_15, declared_bags_20,
                      notes, source, photo_url, photo_lat, photo_lng,
                      expected_10, expected_15, expected_20)
  values (auth.uid(), p_shopkeeper, sk_zone,
          coalesce(p_b10,0), coalesce(p_b15,0), coalesce(p_b20,0),
          nullif(trim(coalesce(p_notes,'')),''), 'survey',
          p_photo_url, p_photo_lat, p_photo_lng, e10, e15, e20)
  returning id into new_survey;

  -- Still tie the visit to any dispatch the shopkeeper has acknowledged for
  -- today, so the declared-vs-issued comparison keeps working where it exists.
  insert into survey_lines(survey_id, issue_line_id)
    select new_survey, il.id
      from issue_lines il join issues i on i.id = il.issue_id
     where il.shopkeeper_id = p_shopkeeper and il.status = 'received'
       and il.surveyed_at is null and i.issue_date = today;
  update issue_lines il set surveyed_at = now()
    from issues i
   where i.id = il.issue_id and il.shopkeeper_id = p_shopkeeper
     and il.status = 'received' and il.surveyed_at is null and i.issue_date = today;

  insert into audit_log(actor_id, actor_type, action, entity, entity_id)
  values (auth.uid(), 'user', 'submit_survey', 'surveys', new_survey);
  return new_survey;
end $$;

-- ----------------------------------------------- 7. missed surveys + DFC fill

-- Missed = flour was expected and the day's survey window closed unvisited.
-- Scoped to supply dates from the day this rule took effect, so days that ran
-- under the old dispatch-driven rule are not retroactively marked missed.
create or replace view v_missed_surveys as
  select
    sk.id                  as shopkeeper_id,
    sk.full_name           as shopkeeper_name,
    sk.shop_name,
    sk.zone,
    sk.district,
    sk.latitude,
    sk.longitude,
    count(*)               as missed_lines,
    min(a.supply_date)     as oldest_issue_date,
    sum(al.total_bags)     as missed_bags,
    ( select string_agg(distinct p.full_name, ', ')
        from profiles p
       where p.role = 'survey' and p.is_active
         and sk.zone = any(coalesce(p.zones, array[p.zone]))
         and p.district = sk.district ) as surveyor_name
  from advance_lines al
  join advances a   on a.id = al.advance_id
  join profiles  sk on sk.id = al.shopkeeper_id
  where al.total_bags > 0
    and a.supply_date >= date '2026-12-06'
    and (a.supply_date < karachi_today()
         or (a.supply_date = karachi_today() and not survey_window_open()))
    and not exists (
      select 1 from surveys s
      where s.shopkeeper_id = sk.id
        and (s.created_at at time zone 'Asia/Karachi')::date = a.supply_date
    )
    and (
      my_role() = 'super_admin'
      or (my_role() = 'supervisor' and sk.district = any(my_supervision_districts()))
      or (my_role() = 'dfc' and sk.district = my_district())
    )
  group by sk.id, sk.full_name, sk.shop_name, sk.zone, sk.district,
           sk.latitude, sk.longitude;

create or replace function dfc_fill_survey(
  p_shopkeeper uuid, p_b10 integer, p_b15 integer, p_b20 integer, p_notes text
) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare new_survey uuid; sk_zone text; sk_district text; d date;
        e10 int; e15 int; e20 int;
begin
  if coalesce(my_role()::text, '') not in ('dfc','super_admin') then
    raise exception 'Only a DFC can fill missed surveys';
  end if;
  select zone, district into sk_zone, sk_district
    from profiles where id = p_shopkeeper and role = 'shopkeeper';
  if sk_zone is null then raise exception 'Shop not found'; end if;
  if my_role() = 'dfc' and sk_district is distinct from my_district() then
    raise exception 'Shop is outside your district';
  end if;

  -- The most recent closed day where flour was expected but nobody visited.
  select a.supply_date,
         coalesce(sum(al.bags_10),0), coalesce(sum(al.bags_15),0), coalesce(sum(al.bags_20),0)
    into d, e10, e15, e20
    from advance_lines al join advances a on a.id = al.advance_id
   where al.shopkeeper_id = p_shopkeeper and al.total_bags > 0
     and a.supply_date >= date '2026-12-06'
     and (a.supply_date < karachi_today()
          or (a.supply_date = karachi_today() and not survey_window_open()))
     and not exists (
       select 1 from surveys s
       where s.shopkeeper_id = p_shopkeeper
         and (s.created_at at time zone 'Asia/Karachi')::date = a.supply_date)
   group by a.supply_date
   order by a.supply_date desc
   limit 1;
  if d is null then raise exception 'No missed survey to fill for this shop'; end if;

  insert into surveys(survey_person_id, shopkeeper_id, zone,
                      declared_bags_10, declared_bags_15, declared_bags_20,
                      notes, source, filled_by, expected_10, expected_15, expected_20)
  values (null, p_shopkeeper, sk_zone,
          coalesce(p_b10,0), coalesce(p_b15,0), coalesce(p_b20,0),
          nullif(trim(coalesce(p_notes,'')),''), 'dfc', auth.uid(), e10, e15, e20)
  returning id into new_survey;

  insert into survey_lines(survey_id, issue_line_id)
    select new_survey, il.id from issue_lines il join issues i on i.id = il.issue_id
     where il.shopkeeper_id = p_shopkeeper and il.status = 'received'
       and il.surveyed_at is null and i.issue_date = d;
  update issue_lines il set surveyed_at = now()
    from issues i
   where i.id = il.issue_id and il.shopkeeper_id = p_shopkeeper
     and il.status = 'received' and il.surveyed_at is null and i.issue_date = d;

  insert into audit_log(actor_id, actor_type, action, entity, entity_id)
  values (auth.uid(), 'user', 'dfc_fill_survey', 'surveys', new_survey);
  return new_survey;
end $$;

-- ----------------------------------------------------- 8. surveyor statistics

-- "Assigned" now counts the shop-days flour was committed in the surveyor's
-- zones; "visited" counts those with a survey on that same day.
create or replace function get_surveyor_stats(p_from date default null, p_to date default null)
returns table(survey_person_id uuid, survey_person_name text, zone text, district text,
              assigned_surveys bigint, visited_surveys bigint, surveys_submitted bigint)
language sql stable security definer set search_path to 'public' as $$
  with scope as (
    select sp.id, sp.full_name,
           array_to_string(coalesce(sp.zones, array[sp.zone]), ', ') as zone_label,
           coalesce(sp.zones, array[sp.zone]) as zones,
           sp.district
    from profiles sp
    where sp.role = 'survey' and sp.is_active = true and (
      my_role() = 'super_admin'
      or (my_role() = 'supervisor' and sp.district = any(my_supervision_districts()))
      or (my_role() = 'dfc' and sp.district = my_district())
    )
  ),
  due as (
    select sc.id as sid, sk.id as shopkeeper_id, a.supply_date,
           exists (select 1 from surveys s
                   where s.shopkeeper_id = sk.id
                     and (s.created_at at time zone 'Asia/Karachi')::date = a.supply_date) as visited
    from scope sc
    join profiles sk on sk.zone = any(sc.zones) and sk.district = sc.district and sk.role = 'shopkeeper'
    join advance_lines al on al.shopkeeper_id = sk.id and al.total_bags > 0
    join advances a on a.id = al.advance_id
    where (p_from is null or a.supply_date >= p_from)
      and (p_to   is null or a.supply_date <= p_to)
    group by sc.id, sk.id, a.supply_date
  )
  select sc.id, sc.full_name, sc.zone_label, sc.district,
    coalesce((select count(*) from due d where d.sid = sc.id), 0),
    coalesce((select count(*) from due d where d.sid = sc.id and d.visited), 0),
    coalesce((select count(*) from surveys s
              where s.survey_person_id = sc.id
                and (p_from is null or (s.created_at at time zone 'Asia/Karachi')::date >= p_from)
                and (p_to   is null or (s.created_at at time zone 'Asia/Karachi')::date <= p_to)), 0)
  from scope sc;
$$;

-- `deliveries` / `issued_bags` keep their names so every caller still works,
-- but now mean expected shop-days and expected bags.
create or replace function get_surveyor_shops(p_surveyor uuid, p_from date default null, p_to date default null)
returns table(shopkeeper_id uuid, shopkeeper_name text, shop_name text, zone text,
              latitude numeric, longitude numeric, deliveries bigint,
              surveyed_deliveries bigint, issued_bags bigint, visited boolean,
              surveys_count bigint, last_survey_at timestamptz, declared_bags bigint)
language sql stable security definer set search_path to 'public' as $$
  with sp as (
    select p.id, coalesce(p.zones, array[p.zone]) as zones, p.district
    from profiles p
    where p.id = p_surveyor and p.role = 'survey' and (
      my_role() = 'super_admin'
      or (my_role() = 'supervisor' and p.district = any(my_supervision_districts()))
      or (my_role() = 'dfc' and p.district = my_district())
    )
  ),
  due as (
    select sk.id as shopkeeper_id, sk.full_name, sk.shop_name, sk.zone,
           sk.latitude, sk.longitude, a.supply_date,
           sum(al.total_bags) as bags,
           exists (select 1 from surveys s
                   where s.shopkeeper_id = sk.id
                     and (s.created_at at time zone 'Asia/Karachi')::date = a.supply_date) as visited
    from sp
    join profiles sk on sk.zone = any(sp.zones) and sk.district = sp.district and sk.role = 'shopkeeper'
    join advance_lines al on al.shopkeeper_id = sk.id and al.total_bags > 0
    join advances a on a.id = al.advance_id
    where (p_from is null or a.supply_date >= p_from)
      and (p_to   is null or a.supply_date <= p_to)
    group by sk.id, sk.full_name, sk.shop_name, sk.zone, sk.latitude, sk.longitude, a.supply_date
  ),
  agg as (
    select d.shopkeeper_id, d.full_name, d.shop_name, d.zone, d.latitude, d.longitude,
           count(*) as deliveries,
           count(*) filter (where d.visited) as surveyed_deliveries,
           coalesce(sum(d.bags),0) as issued_bags
    from due d
    group by d.shopkeeper_id, d.full_name, d.shop_name, d.zone, d.latitude, d.longitude
  ),
  vis as (
    select s.shopkeeper_id, count(*) as n, max(s.created_at) as last_at,
           coalesce(sum(s.declared_bags_10 + s.declared_bags_15 + s.declared_bags_20),0) as declared
    from surveys s
    where s.survey_person_id = p_surveyor
      and (p_from is null or (s.created_at at time zone 'Asia/Karachi')::date >= p_from)
      and (p_to   is null or (s.created_at at time zone 'Asia/Karachi')::date <= p_to)
    group by s.shopkeeper_id
  )
  select a.shopkeeper_id, a.full_name, a.shop_name, a.zone, a.latitude, a.longitude,
         a.deliveries, a.surveyed_deliveries, a.issued_bags,
         (v.shopkeeper_id is not null) as visited,
         coalesce(v.n,0), v.last_at, coalesce(v.declared,0)
  from agg a
  left join vis v on v.shopkeeper_id = a.shopkeeper_id
  order by (v.shopkeeper_id is not null), a.full_name;
$$;

-- ------------------------------------------------------- 9. reconciliation

-- Keeps declared-vs-issued exactly as before and adds declared-vs-expected,
-- which is the comparison the new allotment rule is built to measure.
create or replace view v_reconciliation as
  select
    s.id                                as survey_id,
    s.created_at                        as surveyed_at,
    s.shopkeeper_id,
    sk.full_name                        as shopkeeper_name,
    sk.shop_name,
    sk.zone,
    sk.district,
    coalesce(sp.full_name, fb.full_name) as survey_person_name,
    coalesce(sum(il.total_bags), 0)     as received_bags,
    s.declared_total_bags               as declared_bags,
    s.declared_total_bags - coalesce(sum(il.total_bags), 0)      as variance_bags,
    abs(s.declared_total_bags - coalesce(sum(il.total_bags), 0)) as abs_variance_bags,
    sk.latitude                         as shop_latitude,
    sk.longitude                        as shop_longitude,
    s.photo_url                         as survey_photo_url,
    s.photo_lat                         as survey_photo_lat,
    s.photo_lng                         as survey_photo_lng,
    s.source,
    -- Appended, so every existing consumer keeps its column positions.
    (s.expected_10 + s.expected_15 + s.expected_20)              as expected_bags,
    s.declared_total_bags - (s.expected_10 + s.expected_15 + s.expected_20)      as expected_variance_bags,
    abs(s.declared_total_bags - (s.expected_10 + s.expected_15 + s.expected_20)) as abs_expected_variance_bags
  from surveys s
  join profiles sk on sk.id = s.shopkeeper_id
  left join profiles sp on sp.id = s.survey_person_id
  left join profiles fb on fb.id = s.filled_by
  left join survey_lines sl on sl.survey_id = s.id
  left join issue_lines il on il.id = sl.issue_line_id
  where my_role() = 'super_admin'
     or (my_role() = 'supervisor' and sk.district = any(my_supervision_districts()))
     or (my_role() = 'dfc' and sk.district = my_district())
  group by s.id, s.created_at, s.shopkeeper_id, sk.full_name, sk.shop_name, sk.zone,
           sk.district, sp.full_name, fb.full_name, s.declared_total_bags,
           s.expected_10, s.expected_15, s.expected_20,
           sk.latitude, sk.longitude, s.source;

-- ------------------------------------------------------ 10. zone deprecation

-- Deprecating hides a zone from every picker from then on. Nothing already
-- assigned to it changes: existing shops, surveyors, advances, surveys and
-- exports all keep the zone exactly as it is.
create or replace function admin_set_zone_active(p_id uuid, p_active boolean)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  -- NOTE: `my_role() <> 'x'` is NULL for a signed-in user with no profile
  -- row, and `if NULL then` does not fire, so the guard must be NULL-safe.
  if coalesce(my_role()::text, '') <> 'super_admin' then
    raise exception 'Only a Super Admin can manage zones';
  end if;
  update zones set is_active = coalesce(p_active, true) where id = p_id;
  insert into audit_log(actor_id, actor_type, action, entity, entity_id, meta)
  values (auth.uid(), 'user',
          case when coalesce(p_active,true) then 'restore_zone' else 'deprecate_zone' end,
          'zones', p_id, jsonb_build_object('is_active', coalesce(p_active, true)));
end $$;

-- ---------------------------------------- 11. user create/update: new fields

-- Reject assigning a DEPRECATED zone to someone who wasn't already in it, so
-- existing members of a deprecated zone can still be edited normally.
create or replace function _zone_assignable(p_zone text, p_district text, p_old_zones text[])
returns boolean language sql stable set search_path to 'public' as $$
  select p_zone is null
      or p_zone = any(coalesce(p_old_zones, '{}'))
      or exists (
        select 1 from zones z join districts d on d.id = z.district_id
        where z.name = p_zone and d.name = p_district and z.is_active
      );
$$;
grant execute on function _zone_assignable(text, text, text[]) to authenticated;

-- admin_create_user: carries a licence number and refuses a deprecated zone.
drop function if exists admin_create_user(text,text,text,user_role,text,text,text,text,text,numeric,numeric,text,boolean,text[],boolean,text[]);
create or replace function admin_create_user(
  p_email text, p_password text, p_full_name text, p_role user_role, p_district text,
  p_zone text, p_cnic text, p_phone text, p_shop_name text, p_latitude numeric,
  p_longitude numeric, p_address text default null, p_can_reactivate boolean default false,
  p_supervision_districts text[] default null, p_visitor_any_date boolean default false,
  p_zones text[] default null
) returns uuid language plpgsql security definer set search_path to 'public','auth','extensions' as $$
declare uid uuid; caller user_role; caller_district text; eff_district text;
        eff_email text; eff_password text; eff_sup text[]; eff_zones text[];
begin
  select role, district into caller, caller_district from profiles where id = auth.uid();
  if caller = 'super_admin' then
    eff_district := p_district;
    eff_sup := p_supervision_districts;
  elsif caller = 'dfc' then
    if p_role not in ('flour_mill','shopkeeper','survey','visitor') then
      raise exception 'A DFC can only create Flour Mill, Shopkeeper, Survey or Visitor users';
    end if;
    eff_district := caller_district;
    eff_sup := case when p_role = 'visitor' then array[caller_district] else p_supervision_districts end;
  else
    raise exception 'Not authorised to create users';
  end if;
  if p_role in ('flour_mill','shopkeeper','survey','dfc') and eff_district is null then
    raise exception 'District is required for this role';
  end if;
  if p_role = 'visitor' and (eff_sup is null or array_length(eff_sup,1) is null) then
    raise exception 'A visitor needs at least one district';
  end if;

  if p_role = 'survey' then
    eff_zones := _clean_zones(coalesce(nullif(p_zones, '{}'), array[p_zone]));
    if eff_zones is null then raise exception 'A survey person needs at least one zone'; end if;
    if exists (
      select 1 from unnest(eff_zones) z
      where not exists (
        select 1 from zones zz join districts dd on dd.id = zz.district_id
        where zz.name = z and dd.name = eff_district)
    ) then
      raise exception 'Every zone must belong to the selected district';
    end if;
    if exists (select 1 from unnest(eff_zones) z where not _zone_assignable(z, eff_district, '{}')) then
      raise exception 'That zone has been deprecated and can no longer be assigned';
    end if;
  elsif p_role = 'shopkeeper' then
    if not _zone_assignable(p_zone, eff_district, '{}') then
      raise exception 'That zone has been deprecated and can no longer be assigned';
    end if;
  end if;

  eff_email := nullif(trim(coalesce(p_email,'')),'');
  eff_password := nullif(trim(coalesce(p_password,'')),'');
  if p_role = 'shopkeeper' then
    if eff_email is null then
      eff_email := 'shop.' || regexp_replace(coalesce(p_phone,''), '[^0-9]', '', 'g') || '@noreply.flour.pk';
    end if;
    if eff_password is null then
      eff_password := encode(extensions.gen_random_bytes(18), 'hex');
    end if;
  end if;
  if eff_email is null or eff_password is null then
    raise exception 'Email and password are required for this role';
  end if;

  uid := _create_auth_user(eff_email, eff_password);
  insert into profiles(id, full_name, role, district, zone, zones, cnic, phone,
                       shop_name, latitude, longitude, address, created_by,
                       can_reactivate, supervision_districts, visitor_any_date)
  values (uid, p_full_name, p_role,
          case when p_role in ('supervisor','super_admin','visitor') then null else eff_district end,
          case when p_role = 'survey' then eff_zones[1]
               when p_role = 'shopkeeper' then p_zone else null end,
          case when p_role = 'survey' then eff_zones else null end,
          p_cnic, p_phone,
          case when p_role = 'shopkeeper' then p_shop_name else null end,
          case when p_role = 'shopkeeper' then p_latitude else null end,
          case when p_role = 'shopkeeper' then p_longitude else null end,
          case when p_role = 'shopkeeper' then p_address else null end,
          auth.uid(),
          case when p_role = 'supervisor' then coalesce(p_can_reactivate,false) else false end,
          case when p_role in ('supervisor','visitor') then eff_sup else null end,
          case when p_role = 'visitor' then coalesce(p_visitor_any_date,false) else false end);
  insert into audit_log(actor_id, actor_type, action, entity, entity_id, meta)
  values (auth.uid(), 'user', 'create_user', 'profiles', uid,
          jsonb_build_object('role', p_role, 'email', lower(eff_email),
                             'zones', to_jsonb(eff_zones)));
  return uid;
end $$;

-- admin_update_user: licence number, deprecated-zone guard, and the
-- needs-details flag clears itself once zone and CNIC are filled in.
drop function if exists admin_update_user(uuid,text,text,text,text,text,text,numeric,numeric,text,boolean,text[],boolean,text[]);
create or replace function admin_update_user(
  p_id uuid, p_full_name text, p_district text, p_zone text, p_phone text, p_cnic text,
  p_shop_name text, p_latitude numeric, p_longitude numeric, p_address text default null,
  p_can_reactivate boolean default false, p_supervision_districts text[] default null,
  p_visitor_any_date boolean default false, p_zones text[] default null
) returns void language plpgsql security definer set search_path to 'public' as $$
declare caller user_role; caller_district text; r user_role;
        old_district text; old_zone text; old_zones text[]; old_sup text[];
        eff_district text; eff_zone text; eff_zones text[]; prior text[];
begin
  select role, district into caller, caller_district from profiles where id = auth.uid();
  select role, district, zone, zones, supervision_districts
    into r, old_district, old_zone, old_zones, old_sup
    from profiles where id = p_id;
  if r is null then raise exception 'User not found'; end if;

  if caller = 'super_admin' then
    eff_district := p_district;
  elsif caller = 'supervisor' then
    if old_district is null or not (old_district = any(my_supervision_districts())) then
      raise exception 'This user is outside your supervision districts';
    end if;
    if p_district is not null and not (p_district = any(my_supervision_districts())) then
      raise exception 'You can only move users between your supervision districts';
    end if;
    eff_district := p_district;
  elsif caller = 'dfc' then
    if r = 'visitor' then
      if not (caller_district = any(coalesce(old_sup,'{}'))) then
        raise exception 'You can only edit visitors in your district';
      end if;
    elsif r not in ('flour_mill','shopkeeper','survey') or old_district is distinct from caller_district then
      raise exception 'You can only edit users in your district';
    end if;
    eff_district := caller_district;
  else
    raise exception 'Not authorised';
  end if;

  -- Zones this person already held stay assignable even once deprecated.
  prior := coalesce(old_zones, case when old_zone is null then '{}'::text[] else array[old_zone] end);

  if r = 'survey' then
    eff_zones := _clean_zones(coalesce(nullif(p_zones, '{}'), array[p_zone]));
    if eff_zones is null then raise exception 'A survey person needs at least one zone'; end if;
    if exists (
      select 1 from unnest(eff_zones) z
      where not exists (
        select 1 from zones zz join districts dd on dd.id = zz.district_id
        where zz.name = z and dd.name = eff_district)
    ) then
      raise exception 'Every zone must belong to this survey person''s district';
    end if;
    if exists (select 1 from unnest(eff_zones) z where not _zone_assignable(z, eff_district, prior)) then
      raise exception 'That zone has been deprecated and can no longer be assigned';
    end if;
    eff_zone := eff_zones[1];
  elsif r = 'shopkeeper' then
    if not _zone_assignable(p_zone, eff_district, prior) then
      raise exception 'That zone has been deprecated and can no longer be assigned';
    end if;
    eff_zone := p_zone;
  else
    eff_zone := null;
  end if;

  update profiles set
    full_name = p_full_name,
    district  = case when r in ('supervisor','super_admin','visitor') then null else eff_district end,
    zone      = eff_zone,
    zones     = eff_zones,
    phone     = p_phone,
    cnic      = p_cnic,
    shop_name = case when r = 'shopkeeper' then p_shop_name else shop_name end,
    latitude  = case when r = 'shopkeeper' then p_latitude else latitude end,
    longitude = case when r = 'shopkeeper' then p_longitude else longitude end,
    address   = case when r = 'shopkeeper' then p_address else address end,
    -- Clears itself the moment the DFC supplies the missing pieces: the
    -- zone, the licence number (stored in `cnic`) and the map pin.
    needs_details = case
      when r = 'shopkeeper' then (eff_zone is null or p_cnic is null
                                  or p_latitude is null or p_longitude is null)
      else false end,
    can_reactivate = case when r = 'supervisor' then coalesce(p_can_reactivate,false) else can_reactivate end,
    supervision_districts = case
      when r = 'supervisor' then p_supervision_districts
      when r = 'visitor' then (case when caller = 'dfc' then array[caller_district] else p_supervision_districts end)
      else supervision_districts end,
    visitor_any_date = case when r = 'visitor' then coalesce(p_visitor_any_date,false) else visitor_any_date end
  where id = p_id;

  if r = 'survey' and (
       coalesce(eff_zones,'{}') is distinct from prior
       or eff_district is distinct from old_district) then
    insert into profile_notes(profile_id, note, kind, created_by)
    values (
      p_id,
      'Transferred from ' || coalesce(old_district,'—') || ' / ' ||
        coalesce(array_to_string(prior, ', '), '—') ||
      ' to ' || coalesce(eff_district,'—') || ' / ' ||
        coalesce(array_to_string(eff_zones, ', '), '—'),
      'transfer', auth.uid()
    );
  end if;

  insert into audit_log(actor_id, actor_type, action, entity, entity_id)
  values (auth.uid(), 'user', 'update_user', 'profiles', p_id);
end $$;

-- v_users: expose the two new profile fields (appended, so column order and
-- every existing consumer is untouched).
create or replace view v_users as
  select p.id, p.full_name, p.role, p.district, p.zone, p.cnic, p.phone,
         p.shop_name, p.latitude, p.longitude, p.is_active, p.created_at,
         cb.full_name as created_by_name, p.address, p.can_reactivate,
         p.supervision_districts, p.visitor_any_date, p.zones,
         p.needs_details
  from profiles p
  left join profiles cb on cb.id = p.created_by
  where my_role() = 'super_admin'
     or (my_role() = 'supervisor' and p.district = any(my_supervision_districts()))
     or (my_role() = 'dfc' and p.district = my_district()
         and p.role = any(array['flour_mill','shopkeeper','survey']::user_role[]))
     or (my_role() = 'dfc' and p.role = 'visitor'
         and my_district() = any(coalesce(p.supervision_districts, '{}')))
     or p.id = auth.uid();

-- ------------------------------------------- 12. DFC advance import / manual

-- One row of an uploaded sheet, or one manual entry. Runs in preview mode
-- (p_commit = false) to show exactly what would change, then again to write.
-- Bad rows are reported and skipped; the good ones still go in.
create or replace function dfc_import_advances(p_rows jsonb, p_commit boolean default false)
returns jsonb language plpgsql security definer
set search_path to 'public','auth','extensions' as $$
declare
  res jsonb := '[]'::jsonb;
  rw jsonb; n int := 0;
  my_d text; today date := karachi_today();
  d date; ph text; em text; mill_id uuid; mill_nm text;
  sk_id uuid; sk_nm text; sk_active boolean; sk_role user_role;
  b10 int; b15 int; b20 int;
  old10 int; old15 int; old20 int;
  adv uuid; made_shop boolean; eml text; act text;
begin
  if coalesce(my_role()::text, '') not in ('dfc','super_admin') then
    raise exception 'Only a DFC can enter advances for a mill';
  end if;
  select district into my_d from profiles where id = auth.uid();
  if my_d is null then raise exception 'Your account has no district'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'Nothing to import';
  end if;

  for rw in select * from jsonb_array_elements(p_rows) loop
    n := n + 1;
    made_shop := false; mill_id := null; sk_id := null;
    old10 := null; old15 := null; old20 := null;
    begin
      -- ---- date -------------------------------------------------------
      begin
        d := (nullif(trim(coalesce(rw->>'date','')),''))::date;
      exception when others then
        raise exception 'Date is not a valid date (use YYYY-MM-DD)';
      end;
      if d is null then raise exception 'Date is missing'; end if;
      if d < today then
        raise exception 'That date has already passed — a sheet can only be uploaded on its own date or the day before';
      end if;
      if d > today + 1 then
        raise exception 'Too early — a sheet can only be uploaded on its own date or the day before';
      end if;

      -- ---- bags -------------------------------------------------------
      b10 := coalesce((nullif(trim(coalesce(rw->>'b10','')),''))::int, 0);
      b15 := coalesce((nullif(trim(coalesce(rw->>'b15','')),''))::int, 0);
      b20 := coalesce((nullif(trim(coalesce(rw->>'b20','')),''))::int, 0);
      if b10 < 0 or b15 < 0 or b20 < 0 then raise exception 'Bag counts cannot be negative'; end if;

      -- ---- mill: by login email (uploads) or by id (manual entry) ----
      em := lower(nullif(trim(coalesce(rw->>'mill_email','')),''));
      if nullif(trim(coalesce(rw->>'mill_id','')),'') is not null then
        select p.id, p.full_name into mill_id, mill_nm
          from profiles p
         where p.id = (rw->>'mill_id')::uuid and p.role = 'flour_mill'
           and p.is_active and p.district = my_d;
        if mill_id is null then
          raise exception 'That flour mill is not active in your district';
        end if;
      elsif em is not null then
        select p.id, p.full_name into mill_id, mill_nm
          from auth.users u join profiles p on p.id = u.id
         where lower(u.email) = em and p.role = 'flour_mill'
           and p.is_active and p.district = my_d
         limit 1;
        if mill_id is null then
          raise exception 'No flour mill with this email in your district';
        end if;
      else
        raise exception 'Flour mill email is missing';
      end if;

      -- ---- shopkeeper, by phone --------------------------------------
      ph := nullif(trim(coalesce(rw->>'phone','')),'');
      if _norm_phone(ph) = '' or length(_norm_phone(ph)) < 10 then
        raise exception 'Shopkeeper number is missing or too short';
      end if;
      select p.id, p.full_name, p.is_active, p.role
        into sk_id, sk_nm, sk_active, sk_role
        from profiles p
       where _norm_phone(p.phone) = _norm_phone(ph)
         and (p.district = my_d or p.role <> 'shopkeeper')
       order by (p.role = 'shopkeeper') desc
       limit 1;

      if sk_id is not null and sk_role <> 'shopkeeper' then
        raise exception 'That number already belongs to a % account', sk_role;
      end if;
      if sk_id is not null and not sk_active then
        raise exception 'That shopkeeper is deactivated — reactivate them first';
      end if;

      if sk_id is null then
        -- New shop: everything the sheet gives us, flagged for the DFC to finish.
        sk_nm := coalesce(nullif(trim(coalesce(rw->>'shop_name','')),''), 'Shop ' || _norm_phone(ph));
        made_shop := true;
        if p_commit then
          eml := 'shop.' || regexp_replace(ph, '[^0-9]', '', 'g') || '@noreply.flour.pk';
          sk_id := _create_auth_user(eml, encode(extensions.gen_random_bytes(18), 'hex'));
          insert into profiles(id, full_name, role, district, phone, shop_name,
                               address, latitude, longitude, created_by, needs_details)
          values (sk_id, sk_nm, 'shopkeeper', my_d, ph, sk_nm,
                  nullif(trim(coalesce(rw->>'address','')),''),
                  (nullif(trim(coalesce(rw->>'lat','')),''))::numeric,
                  (nullif(trim(coalesce(rw->>'lng','')),''))::numeric,
                  auth.uid(), true);
          insert into profile_notes(profile_id, note, kind, created_by)
          values (sk_id, 'Created from an advance upload. Zone, licence number and map location still need to be filled in.',
                  'needs_details', auth.uid());
        end if;
      end if;

      -- ---- what is already on file (for the preview) ------------------
      if sk_id is not null then
        select al.bags_10, al.bags_15, al.bags_20 into old10, old15, old20
          from advance_lines al join advances a on a.id = al.advance_id
         where a.flour_mill_id = mill_id and a.supply_date = d
           and al.shopkeeper_id = sk_id;
      end if;

      act := case when made_shop then 'new_shop'
                  when old10 is null then 'add'
                  else 'replace' end;

      -- ---- write ------------------------------------------------------
      if p_commit then
        insert into advances(flour_mill_id, supply_date, district, created_by)
        values (mill_id, d, my_d, auth.uid())
        on conflict (flour_mill_id, supply_date) do update set district = excluded.district
        returning id into adv;
        insert into advance_lines(advance_id, shopkeeper_id, bags_10, bags_15, bags_20)
        values (adv, sk_id, b10, b15, b20)
        on conflict (advance_id, shopkeeper_id) do update
          set bags_10 = excluded.bags_10,
              bags_15 = excluded.bags_15,
              bags_20 = excluded.bags_20;
        insert into audit_log(actor_id, actor_type, action, entity, entity_id, meta)
        values (auth.uid(), 'user', 'dfc_import_advance', 'advances', adv,
                jsonb_build_object('shopkeeper_id', sk_id, 'supply_date', d,
                                   'bags', jsonb_build_array(b10, b15, b20),
                                   'was', case when old10 is null then null
                                          else jsonb_build_array(old10, old15, old20) end,
                                   'new_shop', made_shop));
      end if;

      res := res || jsonb_build_object(
        'row', coalesce((rw->>'row')::int, n), 'ok', true, 'action', act,
        'supply_date', d, 'mill_name', mill_nm, 'shop_name', sk_nm,
        'phone', ph, 'shopkeeper_id', sk_id,
        'bags', jsonb_build_array(b10, b15, b20),
        'was', case when old10 is null then null else jsonb_build_array(old10, old15, old20) end,
        'new_shop', made_shop);

    exception when others then
      res := res || jsonb_build_object(
        'row', coalesce((rw->>'row')::int, n), 'ok', false,
        'error', SQLERRM, 'phone', nullif(trim(coalesce(rw->>'phone','')),''),
        'mill_email', lower(nullif(trim(coalesce(rw->>'mill_email','')),'')),
        'shop_name', nullif(trim(coalesce(rw->>'shop_name','')),''));
    end;
  end loop;

  return jsonb_build_object('committed', coalesce(p_commit,false), 'rows', res);
end $$;

grant execute on function dfc_import_advances(jsonb, boolean) to authenticated;
grant execute on function admin_set_zone_active(uuid, boolean) to authenticated;

-- The two existing zone functions carry the same NULL-guard flaw described
-- above; hardened here while this area is being touched. Behaviour for every
-- real Super Admin is unchanged.
create or replace function admin_create_zone(p_district_id uuid, p_name text)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare zid uuid;
begin
  if coalesce(my_role()::text, '') <> 'super_admin' then
    raise exception 'Only a Super Admin can manage zones';
  end if;
  insert into zones(district_id, name) values (p_district_id, trim(p_name)) returning id into zid;
  return zid;
end $$;

create or replace function admin_update_zone(p_id uuid, p_name text)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if coalesce(my_role()::text, '') <> 'super_admin' then
    raise exception 'Only a Super Admin can manage zones';
  end if;
  update zones set name = trim(p_name) where id = p_id;
end $$;
