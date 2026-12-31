-- Tehsil of a shop: stored on the shopkeeper, shown with expected advances.
-- The values themselves come from a spreadsheet and are loaded separately,
-- because that list carries phone numbers.

alter table public.profiles add column if not exists tehsil text;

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
    p.supervision_divisions,
    p.tehsil
   FROM profiles p
     LEFT JOIN profiles cb ON cb.id = p.created_by
  WHERE (( SELECT my_role() AS my_role)) = 'super_admin'::user_role OR (( SELECT my_role() AS my_role)) = 'supervisor'::user_role AND (p.district = ANY ((( SELECT my_supervision_districts() AS my_supervision_districts))::text[])) OR (( SELECT my_role() AS my_role)) = 'dfc'::user_role AND p.district = (( SELECT my_district() AS my_district)) AND (p.role = ANY (ARRAY['flour_mill'::user_role, 'shopkeeper'::user_role, 'survey'::user_role])) OR (( SELECT my_role() AS my_role)) = 'dfc'::user_role AND p.role = 'visitor'::user_role AND ((( SELECT my_district() AS my_district)) = ANY (COALESCE(p.supervision_districts, '{}'::text[]))) OR p.id = (( SELECT auth.uid() AS uid));

create or replace view public.v_advances as
 SELECT a.id AS advance_id,
    a.supply_date,
    a.district,
    a.flour_mill_id,
    mill.full_name AS mill_name,
    al.shopkeeper_id,
    sk.full_name AS shopkeeper_name,
    sk.shop_name,
    sk.zone,
    sk.phone,
    sk.address AS shop_address,
    sk.latitude AS shop_latitude,
    sk.longitude AS shop_longitude,
    al.bags_10,
    al.bags_15,
    al.bags_20,
    al.total_bags,
    COALESCE(x.i10, 0::bigint) AS issued_10,
    COALESCE(x.i15, 0::bigint) AS issued_15,
    COALESCE(x.i20, 0::bigint) AS issued_20,
    COALESCE(x.i10, 0::bigint) + COALESCE(x.i15, 0::bigint) + COALESCE(x.i20, 0::bigint) AS issued_bags,
    COALESCE(x.i10, 0::bigint) - al.bags_10 AS var_10,
    COALESCE(x.i15, 0::bigint) - al.bags_15 AS var_15,
    COALESCE(x.i20, 0::bigint) - al.bags_20 AS var_20,
        CASE
            WHEN (( SELECT my_role() AS my_role)) = 'visitor'::user_role THEN NULL::text
            ELSE mill.phone
        END AS mill_phone,
    sk.tehsil
   FROM advances a
     JOIN advance_lines al ON al.advance_id = a.id
     JOIN profiles mill ON mill.id = a.flour_mill_id
     JOIN profiles sk ON sk.id = al.shopkeeper_id
     LEFT JOIN LATERAL ( SELECT sum(il.bags_10) AS i10,
            sum(il.bags_15) AS i15,
            sum(il.bags_20) AS i20
           FROM issue_lines il
             JOIN issues i ON i.id = il.issue_id
          WHERE i.flour_mill_id = a.flour_mill_id AND i.issue_date = a.supply_date AND il.shopkeeper_id = al.shopkeeper_id) x ON true
  WHERE a.flour_mill_id = (( SELECT auth.uid() AS uid)) OR (( SELECT my_role() AS my_role)) = 'super_admin'::user_role OR (( SELECT my_role() AS my_role)) = 'supervisor'::user_role AND (sk.district = ANY ((( SELECT my_supervision_districts() AS my_supervision_districts))::text[])) OR (( SELECT my_role() AS my_role)) = 'dfc'::user_role AND sk.district = (( SELECT my_district() AS my_district)) OR (( SELECT my_role() AS my_role)) = 'visitor'::user_role AND (sk.district = ANY ((( SELECT my_supervision_districts() AS my_supervision_districts))::text[])) AND (( SELECT profiles.visitor_any_date
           FROM profiles
          WHERE profiles.id = (( SELECT auth.uid() AS uid))) OR a.supply_date = (now() AT TIME ZONE 'Asia/Karachi'::text)::date);

CREATE OR REPLACE FUNCTION public.public_link_rows(p_token text, p_date date DEFAULT NULL::date, p_pin text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare l public_links; d date; res jsonb; sv jsonb;
begin
  l := _public_link(p_token);
  if l.id is null then
    return jsonb_build_object('ok', false, 'reason', 'unavailable');
  end if;

  d := coalesce(p_date, karachi_today());
  if d <> karachi_today() then
    if p_pin is null or btrim(p_pin) = '' then
      return jsonb_build_object('ok', false, 'reason', 'pin_required');
    end if;
    if btrim(p_pin) <> l.pin then
      return jsonb_build_object('ok', false, 'reason', 'pin_wrong');
    end if;
  end if;

  select coalesce(jsonb_agg(r order by r.zone, r.shopkeeper_name), '[]'::jsonb)
    into res
  from (
    select
      sk.zone,
      sk.district,
      mill.full_name            as mill_name,
      sk.full_name              as shopkeeper_name,
      sk.shop_name,
      sk.address                as shop_address,
      sk.tehsil,
      sk.phone,
      sk.latitude               as shop_latitude,
      sk.longitude              as shop_longitude,
      al.bags_10, al.bags_15, al.bags_20, al.total_bags,
      coalesce(x.i10,0) + coalesce(x.i15,0) + coalesce(x.i20,0) as issued_bags,
      coalesce(x.i10,0) as issued_10,
      coalesce(x.i15,0) as issued_15,
      coalesce(x.i20,0) as issued_20,
      sv.photo_url              as survey_photo,
      sv.photo_lat              as survey_lat,
      sv.photo_lng              as survey_lng,
      sv.created_at             as surveyed_at,
      al.shopkeeper_id          as shopkeeper_id
    from advances a
    join advance_lines al on al.advance_id = a.id
    join profiles mill     on mill.id = a.flour_mill_id
    join profiles sk       on sk.id = al.shopkeeper_id
    left join lateral (
      select sum(il.bags_10) i10, sum(il.bags_15) i15, sum(il.bags_20) i20
      from issue_lines il join issues i on i.id = il.issue_id
      where i.flour_mill_id = a.flour_mill_id
        and i.issue_date = a.supply_date
        and il.shopkeeper_id = al.shopkeeper_id
    ) x on true
    -- The survey is matched on the shop and the day rather than through
    -- issue_lines, so advance-driven surveys with no dispatch still show.
    left join lateral (
      select s.photo_url, s.photo_lat, s.photo_lng, s.created_at
      from surveys s
      where s.shopkeeper_id = al.shopkeeper_id
        and (s.created_at at time zone 'Asia/Karachi')::date = a.supply_date
      order by s.created_at desc
      limit 1
    ) sv on true
    where a.supply_date = d
      and (cardinality(l.districts) = 0 or sk.district = any(l.districts))
      and (cardinality(l.zones) = 0 or sk.zone = any(l.zones))
  ) r;

  -- Survey officers per zone. A person may cover several zones, so they are
  -- unnested and appear under each one they are responsible for.
  select coalesce(jsonb_agg(s order by s.zone, s.full_name), '[]'::jsonb)
    into sv
  from (
    select distinct z as zone, p.full_name, p.phone
    from profiles p,
         lateral unnest(coalesce(nullif(p.zones, '{}'), array[p.zone])) z
    where p.role = 'survey'
      and p.is_active
      and z is not null
      and (cardinality(l.districts) = 0 or p.district = any(l.districts))
      and (cardinality(l.zones) = 0 or z = any(l.zones))
  ) s;

  return jsonb_build_object('ok', true, 'date', d, 'rows', res, 'surveyors', sv);
end $function$;

-- Saved on its own so admin_create_user / admin_update_user keep their
-- signatures. Same reach as editing the shop itself.
create or replace function public.admin_set_tehsil(p_id uuid, p_tehsil text)
returns void language plpgsql security definer set search_path to 'public'
as $function$
declare c text := coalesce(my_role()::text, ''); r user_role; d text; old text;
        nw text := nullif(btrim(coalesce(p_tehsil, '')), '');
begin
  select role, district, tehsil into r, d, old from profiles where id = p_id for update;
  if r is distinct from 'shopkeeper' then raise exception 'Only a shopkeeper has a tehsil'; end if;
  if not (c = 'super_admin'
       or (c = 'supervisor' and coalesce(d = any(my_supervision_districts()), false))
       or (c = 'dfc' and coalesce(d = my_district(), false))) then
    raise exception 'You can only edit shops in your area';
  end if;
  if length(nw) > 80 then raise exception 'That tehsil name is too long'; end if;
  if nw is not distinct from old then return; end if;
  update profiles set tehsil = nw where id = p_id;
  insert into audit_log(actor_id, actor_type, action, entity, entity_id, meta)
  values (auth.uid(), 'user', 'set_tehsil', 'profiles', p_id, jsonb_build_object('from', old, 'to', nw));
end $function$;
revoke execute on function public.admin_set_tehsil(uuid, text) from public, anon;
grant execute on function public.admin_set_tehsil(uuid, text) to authenticated;
