-- Expected-advance export needs the mill representative's number (hidden from visitors).
set local lock_timeout = '5s';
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
    COALESCE(x.i20, 0::bigint) - al.bags_20 AS var_20,
        CASE
            WHEN (( SELECT my_role() AS my_role)) = 'visitor'::user_role THEN NULL::text
            ELSE mill.phone
        END AS mill_phone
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

notify pgrst, 'reload schema';
