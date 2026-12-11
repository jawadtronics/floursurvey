-- Rename district "Lahore" to "Lahore-II", as the Super Admin chose on 11 Dec 2026.
-- The existing empty "Lahore-II" (no people, 3 unused zones) is renamed
-- "Lahore-II (old)" rather than deleted.
--
-- District names are stored as text in several tables, and admin_update_district
-- only renames the districts row, so every text reference is updated here in
-- the same transaction. No row is added or removed except one audit entry.

do $$
declare n_prof int; n_sup int; n_adv int; n_iss int; n_mq int; n_not int; n_pl int;
begin
  if exists (select 1 from districts where name = 'Lahore-II (old)') then
    raise exception 'Lahore-II (old) already exists';
  end if;
  if not exists (select 1 from districts where name = 'Lahore') then
    raise exception 'No district called Lahore';
  end if;

  update districts set name = 'Lahore-II (old)' where name = 'Lahore-II';
  update districts set name = 'Lahore-II'       where name = 'Lahore';

  update profiles set district = 'Lahore-II' where district = 'Lahore';
  get diagnostics n_prof = row_count;
  update profiles set supervision_districts = array_replace(supervision_districts, 'Lahore', 'Lahore-II')
   where 'Lahore' = any(supervision_districts);
  get diagnostics n_sup = row_count;
  update advances    set district = 'Lahore-II' where district = 'Lahore'; get diagnostics n_adv = row_count;
  update issues      set district = 'Lahore-II' where district = 'Lahore'; get diagnostics n_iss = row_count;
  update mill_quotas set district = 'Lahore-II' where district = 'Lahore'; get diagnostics n_mq  = row_count;
  update notices     set district = 'Lahore-II' where district = 'Lahore'; get diagnostics n_not = row_count;
  update public_links set districts = array_replace(districts, 'Lahore', 'Lahore-II')
   where 'Lahore' = any(districts);
  get diagnostics n_pl = row_count;

  insert into audit_log(actor_id, actor_type, action, entity, meta)
  values ('9bc5ee81-15c6-4f90-a866-fb3444f5eb4f', 'user', 'rename_district', 'districts',
          jsonb_build_object('from', 'Lahore', 'to', 'Lahore-II',
                             'old_lahore_ii_renamed_to', 'Lahore-II (old)',
                             'profiles', n_prof, 'supervisors', n_sup, 'advances', n_adv,
                             'issues', n_iss, 'mill_quotas', n_mq, 'notices', n_not,
                             'public_links', n_pl));
  raise notice 'profiles %, supervisors %, advances %, issues %, mill_quotas %, notices %, public_links %',
               n_prof, n_sup, n_adv, n_iss, n_mq, n_not, n_pl;
end $$;
