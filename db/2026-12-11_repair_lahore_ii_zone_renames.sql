-- One-off repair, 11 Dec 2026: 29 Lahore-II zones were renamed from the
-- Districts & Zones page (the number prefix dropped, e.g. "1-Sanda" -> "Sanda")
-- before the rename carried its references along. Each old name maps to the
-- new zone whose name is the old one without its "N-" prefix, but only when
-- the old name no longer exists as a zone and the new one does.

do $$
declare m record; res jsonb; total jsonb := '[]'::jsonb;
begin
  for m in
    select distinct p.zone as old_name, regexp_replace(p.zone, '^\d+-', '') as new_name
      from profiles p
     where p.district = 'Lahore-II' and p.zone ~ '^\d+-'
       and not exists (select 1 from zones z join districts d on d.id = z.district_id
                        where d.name = 'Lahore-II' and z.name = p.zone)
       and exists (select 1 from zones z join districts d on d.id = z.district_id
                    where d.name = 'Lahore-II' and z.name = regexp_replace(p.zone, '^\d+-', ''))
     order by 1
  loop
    res := _cascade_zone_rename('Lahore-II', m.old_name, m.new_name);
    total := total || jsonb_build_array(jsonb_build_object('from', m.old_name, 'to', m.new_name) || res);
  end loop;

  insert into audit_log(actor_id, actor_type, action, entity, meta)
  values ('9bc5ee81-15c6-4f90-a866-fb3444f5eb4f', 'user', 'repair_zone_renames', 'zones',
          jsonb_build_object('district', 'Lahore-II', 'renames', total));
  raise notice 'renames repaired: %', jsonb_array_length(total);
end $$;
