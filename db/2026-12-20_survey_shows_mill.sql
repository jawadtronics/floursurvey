-- Surveyors now see which mill is sending flour to each pending shop and how
-- many 10/15/20 kg bags are expected (requested 20 Dec 2026). Adds one column.
create or replace view v_survey_pending as
SELECT sk.id AS shopkeeper_id,
    sk.full_name AS shopkeeper_name,
    sk.shop_name,
    sk.zone,
    sk.district,
    sk.latitude,
    sk.longitude,
    count(DISTINCT a.flour_mill_id) AS pending_deliveries,
    min(a.created_at) AS pending_since,
    a.supply_date,
    jsonb_agg(jsonb_build_object('mill_name', m.full_name, 'bags_10', al.bags_10, 'bags_15', al.bags_15, 'bags_20', al.bags_20) ORDER BY m.full_name) AS mills
   FROM advance_lines al
     JOIN advances a ON a.id = al.advance_id
     JOIN profiles sk ON sk.id = al.shopkeeper_id
     JOIN profiles m ON m.id = a.flour_mill_id
  WHERE al.total_bags > 0 AND sk.is_active AND a.supply_date = karachi_today() AND NOT (EXISTS ( SELECT 1
           FROM surveys s
          WHERE s.shopkeeper_id = sk.id AND (s.created_at AT TIME ZONE 'Asia/Karachi'::text)::date = a.supply_date)) AND (my_role() = 'super_admin'::user_role OR my_role() = 'supervisor'::user_role AND (sk.district = ANY (my_supervision_districts())) OR my_role() = 'survey'::user_role AND (sk.zone = ANY (my_zones())) AND sk.district = my_district() AND survey_window_open() OR my_role() = 'dfc'::user_role AND sk.district = my_district())
  GROUP BY sk.id, sk.full_name, sk.shop_name, sk.zone, sk.district, sk.latitude, sk.longitude, a.supply_date;

notify pgrst, 'reload schema';
