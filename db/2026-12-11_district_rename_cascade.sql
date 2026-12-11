-- Renaming a district from the Districts & Zones page used to change only the
-- districts row. Shops, staff, advances, quotas, notices and public links keep
-- the district's name as text, so they were left pointing at a name that no
-- longer existed. This version renames every reference in the same
-- transaction, refuses blank or duplicate names, and logs what it changed.
-- Same signature, so the page needs no change.

create or replace function public.admin_update_district(p_id uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare old_name text; new_name text;
        n_prof int; n_sup int; n_adv int; n_iss int; n_mq int; n_not int; n_pl int;
begin
  if coalesce(my_role()::text, '') <> 'super_admin' then
    raise exception 'Only a Super Admin can manage districts';
  end if;

  new_name := btrim(coalesce(p_name, ''));
  if new_name = '' then raise exception 'A district needs a name'; end if;

  select name into old_name from districts where id = p_id for update;
  if old_name is null then raise exception 'District not found'; end if;
  if old_name = new_name then return; end if;
  if exists (select 1 from districts where name = new_name and id <> p_id) then
    raise exception 'There is already a district called %', new_name;
  end if;

  update districts set name = new_name where id = p_id;

  update profiles set district = new_name where district = old_name;
  get diagnostics n_prof = row_count;
  update profiles set supervision_districts = array_replace(supervision_districts, old_name, new_name)
   where old_name = any(supervision_districts);
  get diagnostics n_sup = row_count;
  update advances    set district = new_name where district = old_name; get diagnostics n_adv = row_count;
  update issues      set district = new_name where district = old_name; get diagnostics n_iss = row_count;
  update mill_quotas set district = new_name where district = old_name; get diagnostics n_mq  = row_count;
  update notices     set district = new_name where district = old_name; get diagnostics n_not = row_count;
  update public_links set districts = array_replace(districts, old_name, new_name)
   where old_name = any(districts);
  get diagnostics n_pl = row_count;

  insert into audit_log(actor_id, actor_type, action, entity, entity_id, meta)
  values (auth.uid(), 'user', 'rename_district', 'districts', p_id,
          jsonb_build_object('from', old_name, 'to', new_name,
                             'profiles', n_prof, 'supervisors', n_sup, 'advances', n_adv,
                             'issues', n_iss, 'mill_quotas', n_mq, 'notices', n_not,
                             'public_links', n_pl));
end $$;

revoke all on function public.admin_update_district(uuid, text) from public, anon;
grant execute on function public.admin_update_district(uuid, text) to authenticated;
