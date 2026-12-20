-- Speed: the dashboard views called my_role()/my_district()/... once PER ROW
-- (each is a profiles lookup). Wrapping them as (SELECT f()) makes Postgres
-- run each once per query. Same rows, same columns, same rules. Also an index
-- for v_advances' per-line 'issued' lookup.
create index if not exists idx_issues_mill_date on issues (flour_mill_id, issue_date);

create or replace view v_issue_lines_effective as
SELECT il.id,
    il.issue_id,
    il.shopkeeper_id,
    il.bags_10,
    il.bags_15,
    il.bags_20,
    il.total_bags,
    il.total_weight_kg,
    il.status,
    il.received_at,
    il.expired_at,
    il.surveyed_at,
    i.track_number,
    i.issue_date,
    i.vehicle_number,
    i.flour_mill_id,
    i.district AS issue_district,
    mill.full_name AS mill_name,
    sk.full_name AS shopkeeper_name,
    sk.shop_name,
    sk.zone AS shop_zone,
    sk.phone AS shopkeeper_phone,
    line_deadline(i.issue_date) AS deadline,
        CASE
            WHEN il.status = 'issued'::line_status AND now() >= line_deadline(i.issue_date) THEN 'not_received'::line_status
            ELSE il.status
        END AS effective_status,
    sk.latitude AS shop_latitude,
    sk.longitude AS shop_longitude,
    i.photo_url AS issue_photo_url,
    i.photo_lat AS issue_photo_lat,
    i.photo_lng AS issue_photo_lng
   FROM issue_lines il
     JOIN issues i ON i.id = il.issue_id
     JOIN profiles mill ON mill.id = i.flour_mill_id
     JOIN profiles sk ON sk.id = il.shopkeeper_id
  WHERE ( SELECT my_role()) = 'super_admin'::user_role OR ( SELECT my_role()) = 'supervisor'::user_role AND (sk.district = ANY ((( SELECT my_supervision_districts())::text[]))) OR ( SELECT my_role()) = 'dfc'::user_role AND sk.district = ( SELECT my_district()) OR i.flour_mill_id = ( SELECT auth.uid()) OR il.shopkeeper_id = ( SELECT auth.uid());

create or replace view v_advances as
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
    COALESCE(x.i20, 0::bigint) - al.bags_20 AS var_20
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
  WHERE a.flour_mill_id = ( SELECT auth.uid()) OR ( SELECT my_role()) = 'super_admin'::user_role OR ( SELECT my_role()) = 'supervisor'::user_role AND (sk.district = ANY ((( SELECT my_supervision_districts())::text[]))) OR ( SELECT my_role()) = 'dfc'::user_role AND sk.district = ( SELECT my_district()) OR ( SELECT my_role()) = 'visitor'::user_role AND (sk.district = ANY ((( SELECT my_supervision_districts())::text[]))) AND (( SELECT profiles.visitor_any_date
           FROM profiles
          WHERE profiles.id = ( SELECT auth.uid())) OR a.supply_date = (now() AT TIME ZONE 'Asia/Karachi'::text)::date);

create or replace view v_surveys_visible as
SELECT s.id,
    s.created_at,
    s.zone,
    s.declared_bags_10,
    s.declared_bags_15,
    s.declared_bags_20,
    s.declared_total_bags,
    s.notes,
    s.survey_person_id,
    COALESCE(sp.full_name, fb.full_name) AS survey_person_name,
    s.shopkeeper_id,
    sk.full_name AS shopkeeper_name,
    sk.shop_name,
    sk.latitude AS shop_latitude,
    sk.longitude AS shop_longitude,
    s.photo_url AS survey_photo_url,
    s.photo_lat AS survey_photo_lat,
    s.photo_lng AS survey_photo_lng,
    s.source
   FROM surveys s
     LEFT JOIN profiles sp ON sp.id = s.survey_person_id
     LEFT JOIN profiles fb ON fb.id = s.filled_by
     JOIN profiles sk ON sk.id = s.shopkeeper_id
  WHERE ( SELECT my_role()) = 'super_admin'::user_role OR ( SELECT my_role()) = 'supervisor'::user_role AND (sk.district = ANY ((( SELECT my_supervision_districts())::text[]))) OR ( SELECT my_role()) = 'dfc'::user_role AND sk.district = ( SELECT my_district()) OR s.survey_person_id = ( SELECT auth.uid());

create or replace view v_users as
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
            WHEN ( SELECT my_role()) = 'super_admin'::user_role AND p.role <> 'shopkeeper'::user_role THEN ( SELECT u.email
               FROM auth.users u
              WHERE u.id = p.id)
            ELSE NULL::character varying
        END AS email
   FROM profiles p
     LEFT JOIN profiles cb ON cb.id = p.created_by
  WHERE ( SELECT my_role()) = 'super_admin'::user_role OR ( SELECT my_role()) = 'supervisor'::user_role AND (p.district = ANY ((( SELECT my_supervision_districts())::text[]))) OR ( SELECT my_role()) = 'dfc'::user_role AND p.district = ( SELECT my_district()) AND (p.role = ANY (ARRAY['flour_mill'::user_role, 'shopkeeper'::user_role, 'survey'::user_role])) OR ( SELECT my_role()) = 'dfc'::user_role AND p.role = 'visitor'::user_role AND (( SELECT my_district()) = ANY (COALESCE(p.supervision_districts, '{}'::text[]))) OR p.id = ( SELECT auth.uid());

notify pgrst, 'reload schema';
