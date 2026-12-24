-- A mill's regular quota stays in force from the day it is set until the next
-- time it is set. Nothing is copied into mill_quotas: the figure is looked up
-- when a date has no row of its own. Grinding and KPK stay one-day only.
--
-- Carrying starts on 2026-12-22 so that required-flour totals for earlier
-- dates, when quotas really were per day, do not change.

create or replace function public._mill_quota_carry_start()
returns date language sql immutable set search_path to 'public'
as $$ select date '2026-12-22' $$;

-- The regular quota in force for a mill on a date, and the date it was set.
create or replace function public._mill_regular_on(p_mill uuid, p_date date)
returns table(regular integer, set_on date)
language sql stable security definer set search_path to 'public'
as $$
  select q.regular_quota, q.target_date
    from mill_quotas q
   where q.flour_mill_id = p_mill
     and (q.target_date = p_date
          or (q.target_date < p_date and p_date >= _mill_quota_carry_start()))
   order by q.target_date desc
   limit 1
$$;
revoke execute on function public._mill_regular_on(uuid, date) from public, anon, authenticated;
revoke execute on function public._mill_quota_carry_start() from public, anon, authenticated;

drop function if exists public.get_mill_quotas(date);
create function public.get_mill_quotas(p_date date)
returns table(mill_id uuid, mill_name text, district text, target_date date,
  regular_quota integer, pending_quota integer, kpk_quota integer, total_quota integer,
  issued_today bigint, has_quota boolean, adv_shops integer, adv_bags integer,
  regular_set_on date)
language sql stable security definer set search_path to 'public'
as $function$
  select
    m.id, m.full_name, m.district, p_date,
    coalesce(r.regular,0), coalesce(q.pending_quota,0), coalesce(q.kpk_quota,0),
    coalesce(r.regular,0) + coalesce(q.pending_quota,0) + coalesce(q.kpk_quota,0),
    coalesce((select sum(il.bags_10 * 10 + il.bags_20 * 20)
              from issue_lines il join issues i on i.id = il.issue_id
              where i.flour_mill_id = m.id and i.issue_date = p_date),0),
    (q.id is not null or coalesce(r.regular,0) > 0),
    coalesce(adv.shops, 0), coalesce(adv.bags, 0),
    r.set_on
  from profiles m
  -- Did this mill put up an expected advance for the date? (lines with bags)
  left join lateral (
    select count(*)::int as shops, sum(al.total_bags)::int as bags
      from advances a join advance_lines al on al.advance_id = a.id
     where a.flour_mill_id = m.id and a.supply_date = p_date and al.total_bags > 0
  ) adv on true
  left join mill_quotas q on q.flour_mill_id = m.id and q.target_date = p_date
  left join lateral _mill_regular_on(m.id, p_date) r on true
  where m.role = 'flour_mill' and m.is_active and (
    my_role() = 'super_admin'
    or (my_role() = 'supervisor' and m.district = any(my_supervision_districts()))
    or (my_role() = 'dfc' and m.district = my_district())
  );
$function$;
revoke execute on function public.get_mill_quotas(date) from public, anon;
grant execute on function public.get_mill_quotas(date) to authenticated;

create or replace function public.get_mill_quota_totals(p_from date default null, p_to date default null)
returns table(mill_id uuid, mill_name text, district text, required_flour bigint, flour_issued bigint)
language sql stable security definer set search_path to 'public'
as $function$
  select
    m.id, m.full_name, m.district,
    round(0.7 * 1000 * (
      coalesce((
        select sum(q.regular_quota + q.pending_quota + q.kpk_quota)
        from mill_quotas q
        where q.flour_mill_id = m.id
          and (p_from is null or q.target_date >= p_from)
          and (p_to   is null or q.target_date <= p_to)
      ),0)
      -- Days with no row of their own, up to today: the regular quota in force.
      + case when m.is_active then coalesce((
        select sum(r.regular)
        from generate_series(
               greatest(p_from, _mill_quota_carry_start()),
               least(p_to, karachi_today()), interval '1 day') g(d)
        cross join lateral _mill_regular_on(m.id, g.d::date) r
        where not exists (select 1 from mill_quotas x
                           where x.flour_mill_id = m.id and x.target_date = g.d::date)
      ),0) else 0 end
    ))::bigint,
    coalesce((
      select sum(il.bags_10 * 10 + il.bags_20 * 20)
      from issue_lines il join issues i on i.id = il.issue_id
      where i.flour_mill_id = m.id
        and (p_from is null or i.issue_date >= p_from)
        and (p_to   is null or i.issue_date <= p_to)
    ),0)::bigint
  from profiles m
  where m.role = 'flour_mill' and (
    my_role() = 'super_admin'
    or (my_role() = 'supervisor' and m.district = any(my_supervision_districts()))
    or (my_role() = 'dfc' and m.district = my_district())
  );
$function$;

-- p_regular null = "not filled in": keep the regular quota already in force,
-- so saving only grinding or KPK can't reset it to 0 for the days after.
create or replace function public.dfc_upsert_quota(p_mill_id uuid, p_date date, p_regular integer, p_pending integer, p_kpk integer)
returns void language plpgsql security definer set search_path to 'public'
as $function$
declare mrole user_role; mdist text; reg integer;
begin
  if coalesce(my_role()::text, '') not in ('dfc','super_admin') then raise exception 'Only a DFC can set quotas'; end if;
  select role, district into mrole, mdist from profiles where id = p_mill_id;
  if mrole is distinct from 'flour_mill' then raise exception 'Not a flour mill'; end if;
  if my_role() = 'dfc' and mdist is distinct from my_district() then raise exception 'Mill is outside your district'; end if;
  reg := coalesce(p_regular, (select r.regular from _mill_regular_on(p_mill_id, p_date) r), 0);
  insert into mill_quotas(flour_mill_id, target_date, regular_quota, pending_quota, kpk_quota, district, updated_by)
  values (p_mill_id, p_date, reg, coalesce(p_pending,0), coalesce(p_kpk,0), mdist, auth.uid())
  on conflict (flour_mill_id, target_date) do update
    set regular_quota = excluded.regular_quota, pending_quota = excluded.pending_quota,
        kpk_quota = excluded.kpk_quota, updated_by = auth.uid(), updated_at = now();
end $function$;
