-- ============================================================================
-- 2026-12-09  Zone surveyors on the public page
-- ============================================================================
-- Each zone card lists the survey officers who cover it, with their phone
-- numbers, so whoever is reading the page knows who to ring about a shop.
--
-- Replaces public_link_rows in place: the payload gains a `surveyors` key and
-- keeps every existing one, so nothing that already reads it breaks.
-- ============================================================================

create or replace function public_link_rows(
  p_token text,
  p_date date default null,
  p_pin text default null
) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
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
end $$;

revoke all on function public_link_rows(text, date, text) from public;
grant execute on function public_link_rows(text, date, text) to anon, authenticated;
