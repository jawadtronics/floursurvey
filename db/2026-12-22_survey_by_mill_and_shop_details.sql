-- 1. Surveys can record what arrived from EACH mill (nullable, old rows untouched).
-- 2. Mill phone lookup also returns the shop's address, zone and phone.
-- 3. Survey history exposes the per-mill bags plus shop phone/address for search.
set local lock_timeout = '5s';

alter table surveys add column if not exists mill_breakdown jsonb;

create or replace view v_survey_pending as
 SELECT sk.id AS shopkeeper_id, sk.full_name AS shopkeeper_name, sk.shop_name, sk.zone, sk.district,
    sk.latitude, sk.longitude,
    count(DISTINCT a.flour_mill_id) AS pending_deliveries,
    min(a.created_at) AS pending_since,
    a.supply_date,
    jsonb_agg(jsonb_build_object('mill_id', a.flour_mill_id, 'mill_name', m.full_name, 'bags_10', al.bags_10, 'bags_15', al.bags_15, 'bags_20', al.bags_20) ORDER BY m.full_name, a.flour_mill_id) AS mills,
    sk.phone AS shop_phone,
    sk.address AS shop_address
   FROM advance_lines al
     JOIN advances a ON a.id = al.advance_id
     JOIN profiles sk ON sk.id = al.shopkeeper_id
     JOIN profiles m ON m.id = a.flour_mill_id
  WHERE al.total_bags > 0 AND sk.is_active AND a.supply_date = karachi_today() AND NOT (EXISTS ( SELECT 1
           FROM surveys s
          WHERE s.shopkeeper_id = sk.id AND (s.created_at AT TIME ZONE 'Asia/Karachi'::text)::date = a.supply_date)) AND (my_role() = 'super_admin'::user_role OR my_role() = 'supervisor'::user_role AND (sk.district = ANY (my_supervision_districts())) OR my_role() = 'survey'::user_role AND (sk.zone = ANY (my_zones())) AND sk.district = my_district() AND survey_window_open() OR my_role() = 'dfc'::user_role AND sk.district = my_district())
  GROUP BY sk.id, sk.full_name, sk.shop_name, sk.zone, sk.district, sk.latitude, sk.longitude, a.supply_date;

create or replace view v_surveys_visible as
 SELECT s.id, s.created_at, s.zone,
    s.declared_bags_10, s.declared_bags_15, s.declared_bags_20, s.declared_total_bags,
    s.notes, s.survey_person_id,
    COALESCE(sp.full_name, fb.full_name) AS survey_person_name,
    s.shopkeeper_id, sk.full_name AS shopkeeper_name, sk.shop_name,
    sk.latitude AS shop_latitude, sk.longitude AS shop_longitude,
    s.photo_url AS survey_photo_url, s.photo_lat AS survey_photo_lat, s.photo_lng AS survey_photo_lng,
    s.source,
    s.mill_breakdown,
    sk.phone AS shop_phone,
    sk.address AS shop_address
   FROM surveys s
     LEFT JOIN profiles sp ON sp.id = s.survey_person_id
     LEFT JOIN profiles fb ON fb.id = s.filled_by
     JOIN profiles sk ON sk.id = s.shopkeeper_id
  WHERE (( SELECT my_role() AS my_role)) = 'super_admin'::user_role OR (( SELECT my_role() AS my_role)) = 'supervisor'::user_role AND (sk.district = ANY ((( SELECT my_supervision_districts() AS my_supervision_districts))::text[])) OR (( SELECT my_role() AS my_role)) = 'dfc'::user_role AND sk.district = (( SELECT my_district() AS my_district)) OR s.survey_person_id = (( SELECT auth.uid() AS uid));

create or replace function public.mill_lookup_shops(p_date date, p_phones text[])
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $function$
declare mdist text; ph text; out jsonb := '[]'::jsonb; sk record; caps record; bk record;
begin
  if my_role() is distinct from 'flour_mill' then raise exception 'Only flour mills can look up shopkeepers'; end if;
  select district into mdist from profiles where id = auth.uid();
  foreach ph in array coalesce(p_phones, '{}') loop
    sk := null;
    select id, full_name, shop_name, address, zone, phone into sk from profiles
     where _norm_phone(phone) = _norm_phone(ph) and length(_norm_phone(ph)) >= 10
       and role = 'shopkeeper' and is_active and district = mdist
     limit 1;
    if sk.id is null then
      out := out || jsonb_build_object('phone', ph, 'found', false);
      continue;
    end if;
    select * into caps from _shop_caps(sk.id);
    select * into bk from _shop_booked(sk.id, p_date, auth.uid());
    out := out || jsonb_build_object('phone', ph, 'found', true, 'shopkeeper_id', sk.id,
      'shopkeeper_name', sk.full_name, 'shop_name', sk.shop_name, 'special', caps.special,
      'shop_address', sk.address, 'zone', sk.zone, 'shop_phone', sk.phone,
      'left10', case when caps.q10 is null then null else greatest(caps.q10 - bk.b10, 0) end,
      'left15', case when caps.q15 is null then null else greatest(caps.q15 - bk.b15, 0) end,
      'left20', case when caps.q20 is null then null else greatest(caps.q20 - bk.b20, 0) end);
  end loop;
  return out;
end $function$;

-- Replaced (not overloaded) so calls without p_mills keep working unchanged.
drop function public.submit_survey(uuid, integer, integer, integer, text, text, numeric, numeric);
create function public.submit_survey(p_shopkeeper uuid, p_b10 integer, p_b15 integer, p_b20 integer, p_notes text, p_photo_url text DEFAULT NULL::text, p_photo_lat numeric DEFAULT NULL::numeric, p_photo_lng numeric DEFAULT NULL::numeric, p_mills jsonb DEFAULT NULL::jsonb)
 returns uuid language plpgsql security definer set search_path to 'public'
as $function$
declare
  my_zs text[]; my_d text; new_survey uuid;
  sk_zone text; sk_dist text; today date := karachi_today();
  e10 int; e15 int; e20 int;
  d10 int := coalesce(p_b10,0); d15 int := coalesce(p_b15,0); d20 int := coalesce(p_b20,0);
  breakdown jsonb;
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

  -- One entry per mill expected today; the survey's totals are their sum.
  if p_mills is not null then
    if jsonb_typeof(p_mills) <> 'array' then raise exception 'Invalid mill bags'; end if;
    if exists (select 1 from jsonb_to_recordset(p_mills) as x(mill_id uuid, bags_10 int, bags_15 int, bags_20 int)
                where least(coalesce(bags_10,0), coalesce(bags_15,0), coalesce(bags_20,0)) < 0) then
      raise exception 'Bags cannot be negative';
    end if;
    if (select coalesce(array_agg(x.mill_id order by x.mill_id), '{}') from jsonb_to_recordset(p_mills) as x(mill_id uuid))
       is distinct from
       (select coalesce(array_agg(a.flour_mill_id order by a.flour_mill_id), '{}')
          from advance_lines al join advances a on a.id = al.advance_id
         where al.shopkeeper_id = p_shopkeeper and a.supply_date = today and al.total_bags > 0) then
      raise exception 'The mills sending flour to this shop have just changed. Check the mill rows and submit again.';
    end if;
    select jsonb_agg(jsonb_build_object('mill_id', a.flour_mill_id, 'mill_name', m.full_name,
             'bags_10', coalesce(x.bags_10,0), 'bags_15', coalesce(x.bags_15,0), 'bags_20', coalesce(x.bags_20,0),
             'expected_10', al.bags_10, 'expected_15', al.bags_15, 'expected_20', al.bags_20) order by m.full_name),
           sum(coalesce(x.bags_10,0)), sum(coalesce(x.bags_15,0)), sum(coalesce(x.bags_20,0))
      into breakdown, d10, d15, d20
      from jsonb_to_recordset(p_mills) as x(mill_id uuid, bags_10 int, bags_15 int, bags_20 int)
      join advances a on a.flour_mill_id = x.mill_id and a.supply_date = today
      join advance_lines al on al.advance_id = a.id and al.shopkeeper_id = p_shopkeeper
      join profiles m on m.id = a.flour_mill_id;
  end if;

  insert into surveys(survey_person_id, shopkeeper_id, zone,
                      declared_bags_10, declared_bags_15, declared_bags_20,
                      notes, source, photo_url, photo_lat, photo_lng,
                      expected_10, expected_15, expected_20, mill_breakdown)
  values (auth.uid(), p_shopkeeper, sk_zone, d10, d15, d20,
          nullif(trim(coalesce(p_notes,'')),''), 'survey',
          p_photo_url, p_photo_lat, p_photo_lng, e10, e15, e20, breakdown)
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
end $function$;

notify pgrst, 'reload schema';
