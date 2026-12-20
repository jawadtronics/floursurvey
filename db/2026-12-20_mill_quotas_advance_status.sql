-- Mill Quotas: show whether each mill uploaded its expected advance for the
-- date (shops and bags on it), and leave deactivated mills out of the list.
drop function if exists public.get_mill_quotas(date);
CREATE OR REPLACE FUNCTION public.get_mill_quotas(p_date date)
 RETURNS TABLE(mill_id uuid, mill_name text, district text, target_date date, regular_quota integer, pending_quota integer, kpk_quota integer, total_quota integer, issued_today bigint, has_quota boolean, adv_shops integer, adv_bags integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select
    m.id, m.full_name, m.district, p_date,
    coalesce(q.regular_quota,0), coalesce(q.pending_quota,0), coalesce(q.kpk_quota,0),
    coalesce(q.regular_quota,0) + coalesce(q.pending_quota,0) + coalesce(q.kpk_quota,0),
    coalesce((select sum(il.bags_10 * 10 + il.bags_20 * 20)
              from issue_lines il join issues i on i.id = il.issue_id
              where i.flour_mill_id = m.id and i.issue_date = p_date),0),
    (q.id is not null),
    coalesce(adv.shops, 0), coalesce(adv.bags, 0)
  from profiles m
  -- Did this mill put up an expected advance for the date? (lines with bags)
  left join lateral (
    select count(*)::int as shops, sum(al.total_bags)::int as bags
      from advances a join advance_lines al on al.advance_id = a.id
     where a.flour_mill_id = m.id and a.supply_date = p_date and al.total_bags > 0
  ) adv on true
  left join mill_quotas q on q.flour_mill_id = m.id and q.target_date = p_date
  where m.role = 'flour_mill' and m.is_active and (
    my_role() = 'super_admin'
    or (my_role() = 'supervisor' and m.district = any(my_supervision_districts()))
    or (my_role() = 'dfc' and m.district = my_district())
  );
$function$;
revoke execute on function public.get_mill_quotas(date) from public, anon;
grant execute on function public.get_mill_quotas(date) to authenticated;
notify pgrst, 'reload schema';
