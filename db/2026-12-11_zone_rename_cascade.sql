-- Renaming a zone from Districts & Zones used to change only the zones row.
-- Shops, survey persons, survey records, public links and zone questions keep
-- the zone's name as text, so they stayed on the old name. This version
-- renames every reference inside the zone's district in the same transaction,
-- refuses blank or duplicate names, and logs the counts. Same signature.

create or replace function public.admin_update_zone(p_id uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare old_name text; new_name text; dist text; dist_id uuid; res jsonb;
begin
  if coalesce(my_role()::text, '') <> 'super_admin' then
    raise exception 'Only a Super Admin can manage zones';
  end if;
  new_name := btrim(coalesce(p_name, ''));
  if new_name = '' then raise exception 'A zone needs a name'; end if;

  select z.name, d.name, d.id into old_name, dist, dist_id
    from zones z join districts d on d.id = z.district_id where z.id = p_id for update of z;
  if old_name is null then raise exception 'Zone not found'; end if;
  if old_name = new_name then return; end if;
  if exists (select 1 from zones where district_id = dist_id and name = new_name and id <> p_id) then
    raise exception 'There is already a zone called % in %', new_name, dist;
  end if;

  update zones set name = new_name where id = p_id;
  res := _cascade_zone_rename(dist, old_name, new_name);

  insert into audit_log(actor_id, actor_type, action, entity, entity_id, meta)
  values (auth.uid(), 'user', 'rename_zone', 'zones', p_id,
          jsonb_build_object('district', dist, 'from', old_name, 'to', new_name) || res);
end $$;

revoke all on function public.admin_update_zone(uuid, text) from public, anon;
grant execute on function public.admin_update_zone(uuid, text) to authenticated;

-- Moves every text reference to a zone, within one district, to a new name.
-- Used by admin_update_zone, and once below to repair the renames made today.
create or replace function public._cascade_zone_rename(p_district text, p_old text, p_new text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare n_prof int; n_sv int; n_surv int; n_pl int; n_zs1 int; n_zs2 int;
begin
  -- Shops carry one zone; survey persons carry a list whose first entry must
  -- equal their zone, so both columns change in the same statement.
  update profiles
     set zone  = case when zone = p_old then p_new else zone end,
         zones = case when p_old = any(zones) then array_replace(zones, p_old, p_new) else zones end
   where district = p_district and (zone = p_old or p_old = any(coalesce(zones, '{}')));
  get diagnostics n_prof = row_count;
  select count(*) into n_sv from profiles
   where district = p_district and role = 'survey' and p_new = any(coalesce(zones, '{}'));
  -- past survey records for shops in this district
  update surveys s set zone = p_new
    from profiles p
   where p.id = s.shopkeeper_id and p.district = p_district and s.zone = p_old;
  get diagnostics n_surv = row_count;
  -- public links that list this zone and cover this district
  update public_links set zones = array_replace(zones, p_old, p_new)
   where p_old = any(zones) and (cardinality(districts) = 0 or p_district = any(districts));
  get diagnostics n_pl = row_count;
  -- open and past zone questions for shops in this district
  update zone_suggestions s set current_zone = p_new
    from profiles p where p.id = s.profile_id and p.district = p_district and s.current_zone = p_old;
  get diagnostics n_zs1 = row_count;
  update zone_suggestions s set suggested_zone = p_new
    from profiles p where p.id = s.profile_id and p.district = p_district and s.suggested_zone = p_old;
  get diagnostics n_zs2 = row_count;
  return jsonb_build_object('profiles', n_prof, 'survey_persons_now_on_it', n_sv, 'surveys', n_surv,
                            'public_links', n_pl, 'zone_questions', n_zs1 + n_zs2);
end $$;

revoke all on function public._cascade_zone_rename(text, text, text) from public, anon, authenticated;
