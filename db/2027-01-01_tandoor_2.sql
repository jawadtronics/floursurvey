-- Shop categories, the Tandoor Adder role, quota percentages per district, and
-- the "how many times, and by whom" report. Needs 2027-01-01_tandoor_1_enum.sql
-- to be committed first. Adds only: no existing entry is changed or removed.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '15s';

-- ---- shop category -------------------------------------------------------
alter table profiles add column shop_category text not null default 'normal';
alter table profiles add constraint shop_category_rules check (
  shop_category in ('normal','tandoor','dealer') and (role = 'shopkeeper' or shop_category = 'normal'));
-- A Tandoor Adder has a district and no zone, exactly like a flour mill.
alter table profiles drop constraint zone_rules;
alter table profiles add constraint zone_rules check (
  (role in ('flour_mill','tandoor_adder') and zone is null)
  or (role = 'shopkeeper' and (zone is not null or needs_details))
  or (role = 'survey' and zone is not null)
  or (role in ('dfc','supervisor','super_admin','visitor','zone_manager') and zone is null));

create function admin_set_shop_category(p_id uuid, p_category text)
 returns void language plpgsql security definer set search_path to 'public'
as $function$
declare c text := coalesce(my_role()::text, ''); r user_role; d text; old text;
begin
  select role, district, shop_category into r, d, old from profiles where id = p_id for update;
  if r is distinct from 'shopkeeper' then raise exception 'Only a shopkeeper has a category'; end if;
  if not (c = 'super_admin'
       or (c = 'supervisor' and coalesce(d = any(my_supervision_districts()), false))
       or (c = 'dfc' and coalesce(d = my_district(), false))) then
    raise exception 'You cannot change this shop''s category';
  end if;
  if coalesce(p_category, '') not in ('normal','tandoor','dealer') then
    raise exception 'Category must be Normal Shopkeeper, Tandoor or Dealer';
  end if;
  if p_category = old then return; end if;
  update profiles set shop_category = p_category where id = p_id;
  insert into audit_log(actor_id, actor_type, action, entity, entity_id, meta)
  values (auth.uid(), 'user', 'set_shop_category', 'profiles', p_id, jsonb_build_object('from', old, 'to', p_category));
end $function$;
revoke all on function admin_set_shop_category(uuid, text) from public, anon;
grant execute on function admin_set_shop_category(uuid, text) to authenticated, service_role;

-- ---- quota percentages ---------------------------------------------------
-- One row per district and start date; each stays in force until a later one.
create table quota_percents(
  district text not null references districts(name) on update cascade,
  effective_from date not null,
  regular numeric(5,2) not null check (regular between 0 and 100),
  kpk numeric(5,2) not null check (kpk between 0 and 100),
  grinding numeric(5,2) not null check (grinding between 0 and 100),
  updated_by uuid references profiles(id),
  updated_at timestamptz not null default now(),
  primary key (district, effective_from));
alter table quota_percents enable row level security;
revoke all on quota_percents from public, anon, authenticated;

-- Until a DFC sets their own: 70% of everything, as the app always did.
create function _quota_pct_on(p_district text, p_date date)
 returns table(regular numeric, kpk numeric, grinding numeric, set_on date)
 language sql stable security definer set search_path to 'public'
as $function$
  select coalesce(q.regular, 70), coalesce(q.kpk, 70), coalesce(q.grinding, 70), q.effective_from
    from (select 1) one
    left join lateral (select * from quota_percents x
                        where x.district = p_district and x.effective_from <= p_date
                        order by x.effective_from desc limit 1) q on true;
$function$;
revoke all on function _quota_pct_on(text, date) from public, anon, authenticated;

create function dfc_set_quota_percents(p_date date, p_regular numeric, p_kpk numeric, p_grinding numeric, p_district text default null)
 returns void language plpgsql security definer set search_path to 'public'
as $function$
declare c text := coalesce(my_role()::text, ''); dist text;
begin
  if c = 'dfc' then dist := my_district();
  elsif c = 'super_admin' then dist := p_district;
  else raise exception 'Only a DFC can set the quota percentages'; end if;
  if dist is null or p_date is null then raise exception 'District and date are required'; end if;
  if p_regular is null or p_kpk is null or p_grinding is null
     or least(p_regular, p_kpk, p_grinding) < 0 or greatest(p_regular, p_kpk, p_grinding) > 100 then
    raise exception 'Each percentage must be between 0 and 100';
  end if;
  insert into quota_percents(district, effective_from, regular, kpk, grinding, updated_by)
  values (dist, p_date, p_regular, p_kpk, p_grinding, auth.uid())
  on conflict (district, effective_from) do update set regular = excluded.regular, kpk = excluded.kpk,
    grinding = excluded.grinding, updated_by = excluded.updated_by, updated_at = now();
  insert into audit_log(actor_id, actor_type, action, entity, meta)
  values (auth.uid(), 'user', 'set_quota_percents', 'quota_percents',
          jsonb_build_object('district', dist, 'from', p_date, 'regular', p_regular, 'kpk', p_kpk, 'grinding', p_grinding));
end $function$;
revoke all on function dfc_set_quota_percents(date, numeric, numeric, numeric, text) from public, anon;
grant execute on function dfc_set_quota_percents(date, numeric, numeric, numeric, text) to authenticated, service_role;

-- ---- existing functions, changed only where the new role / category / percentages need it

CREATE OR REPLACE FUNCTION public.admin_create_user(p_email text, p_password text, p_full_name text, p_role user_role, p_district text, p_zone text, p_cnic text, p_phone text, p_shop_name text, p_latitude numeric, p_longitude numeric, p_address text DEFAULT NULL::text, p_can_reactivate boolean DEFAULT false, p_supervision_districts text[] DEFAULT NULL::text[], p_visitor_any_date boolean DEFAULT false, p_zones text[] DEFAULT NULL::text[], p_permissions text[] DEFAULT NULL::text[])
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'extensions'
AS $function$
declare uid uuid; caller user_role; caller_district text; eff_district text;
        eff_email text; eff_password text; eff_sup text[]; eff_zones text[];
        eff_perms text[]; eff_react boolean;
begin
  select role, district into caller, caller_district from profiles where id = auth.uid();
  if caller = 'super_admin' then
    eff_district := p_district;
    eff_sup := p_supervision_districts;
  elsif caller = 'dfc' then
    if p_role not in ('flour_mill','tandoor_adder','shopkeeper','survey','visitor') then
      raise exception 'A DFC can only create Flour Mill, Tandoor Adder, Shopkeeper, Survey or Visitor users';
    end if;
    eff_district := caller_district;
    eff_sup := case when p_role = 'visitor' then array[caller_district] else p_supervision_districts end;
  elsif caller = 'tandoor_adder' and my_role() = 'tandoor_adder' then
    if p_role is distinct from 'shopkeeper' then
      raise exception 'A Tandoor Adder can only register tandoors';
    end if;
    eff_district := caller_district;
    eff_sup := null;
  else
    raise exception 'Not authorised to create users';
  end if;
  if p_role in ('flour_mill','tandoor_adder','shopkeeper','survey','dfc') and eff_district is null then
    raise exception 'District is required for this role';
  end if;
  if p_role = 'visitor' and (eff_sup is null or array_length(eff_sup,1) is null) then
    raise exception 'A visitor needs at least one district';
  end if;

  if p_role = 'survey' then
    eff_zones := _clean_zones(coalesce(nullif(p_zones, '{}'), array[p_zone]));
    if eff_zones is null then raise exception 'A survey person needs at least one zone'; end if;
    if exists (
      select 1 from unnest(eff_zones) z
      where not exists (
        select 1 from zones zz join districts dd on dd.id = zz.district_id
        where zz.name = z and dd.name = eff_district)
    ) then
      raise exception 'Every zone must belong to the selected district';
    end if;
    if exists (select 1 from unnest(eff_zones) z where not _zone_assignable(z, eff_district, '{}')) then
      raise exception 'That zone has been deprecated and can no longer be assigned';
    end if;
  elsif p_role = 'shopkeeper' then
    if not _zone_assignable(p_zone, eff_district, '{}') then
      raise exception 'That zone has been deprecated and can no longer be assigned';
    end if;
  end if;

  -- Only a DFC/Supervisor carries a list; a Super Admin sets it.
  eff_perms := case when p_role in ('dfc','supervisor') then p_permissions else null end;
  -- can_reactivate stays the database's own guard for re-activation, so it is
  -- held in step with the matching permission key instead of being replaced.
  eff_react := case
    when p_role <> 'supervisor' then false
    when eff_perms is null then coalesce(p_can_reactivate, false)
    else 'users.reactivate' = any(eff_perms)
  end;

  eff_email := nullif(trim(coalesce(p_email,'')),'');
  eff_password := nullif(trim(coalesce(p_password,'')),'');
  if p_role = 'shopkeeper' then
    if eff_email is null then
      eff_email := 'shop.' || regexp_replace(coalesce(p_phone,''), '[^0-9]', '', 'g') || '@noreply.flour.pk';
    end if;
    if eff_password is null then
      eff_password := encode(extensions.gen_random_bytes(18), 'hex');
    end if;
  end if;
  if eff_email is null or eff_password is null then
    raise exception 'Email and password are required for this role';
  end if;

  uid := _create_auth_user(eff_email, eff_password);
  insert into profiles(id, full_name, role, district, zone, zones, cnic, phone,
                       shop_name, latitude, longitude, address, created_by,
                       can_reactivate, supervision_districts, visitor_any_date, permissions, shop_category)
  values (uid, p_full_name, p_role,
          case when p_role in ('supervisor','super_admin','visitor','zone_manager') then null else eff_district end,
          case when p_role = 'survey' then eff_zones[1]
               when p_role = 'shopkeeper' then p_zone else null end,
          case when p_role = 'survey' then eff_zones else null end,
          p_cnic, p_phone,
          case when p_role = 'shopkeeper' then p_shop_name else null end,
          case when p_role = 'shopkeeper' then p_latitude else null end,
          case when p_role = 'shopkeeper' then p_longitude else null end,
          case when p_role = 'shopkeeper' then p_address else null end,
          auth.uid(),
          eff_react,
          case when p_role in ('supervisor','visitor') then eff_sup else null end,
          case when p_role = 'visitor' then coalesce(p_visitor_any_date,false) else false end,
          eff_perms,
          -- A Tandoor Adder's shops are tandoors, whatever the form sent.
          case when caller = 'tandoor_adder' then 'tandoor' else 'normal' end);
  insert into audit_log(actor_id, actor_type, action, entity, entity_id, meta)
  values (auth.uid(), 'user', 'create_user', 'profiles', uid,
          jsonb_build_object('role', p_role, 'email', lower(eff_email),
                             'zones', to_jsonb(eff_zones),
                             'permissions', to_jsonb(eff_perms)));
  return uid;
end $function$;

CREATE OR REPLACE FUNCTION public.admin_update_user(p_id uuid, p_full_name text, p_district text, p_zone text, p_phone text, p_cnic text, p_shop_name text, p_latitude numeric, p_longitude numeric, p_address text DEFAULT NULL::text, p_can_reactivate boolean DEFAULT false, p_supervision_districts text[] DEFAULT NULL::text[], p_visitor_any_date boolean DEFAULT false, p_zones text[] DEFAULT NULL::text[], p_permissions text[] DEFAULT NULL::text[], p_role user_role DEFAULT NULL::user_role)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare caller user_role; caller_district text; r user_role; old_role user_role;
        old_district text; old_zone text; old_zones text[]; old_sup text[];
        old_perms text[];
        eff_district text; eff_zone text; eff_zones text[]; prior text[];
        eff_perms text[];
begin
  select role, district into caller, caller_district from profiles where id = auth.uid();
  select role, district, zone, zones, supervision_districts, permissions
    into r, old_district, old_zone, old_zones, old_sup, old_perms
    from profiles where id = p_id;
  if r is null then raise exception 'User not found'; end if;

  -- Role change: Super Admin only, never their own account, and only between
  -- roles that sign in. Shopkeepers have no real login, so they stay shops.
  old_role := r;
  if p_role is not null and p_role <> r then
    if caller is distinct from 'super_admin' then
      raise exception 'Only a Super Admin can change someone''s role';
    end if;
    if p_id = auth.uid() then
      raise exception 'You cannot change your own role';
    end if;
    if r = 'shopkeeper' or p_role = 'shopkeeper' then
      raise exception 'Shopkeepers cannot be given another role, and no one can be made a shopkeeper';
    end if;
    r := p_role;
  end if;

  if caller = 'super_admin' then
    eff_district := p_district;
  elsif caller = 'supervisor' then
    if old_district is null or not (old_district = any(my_supervision_districts())) then
      raise exception 'This user is outside your supervision districts';
    end if;
    if p_district is not null and not (p_district = any(my_supervision_districts())) then
      raise exception 'You can only move users between your supervision districts';
    end if;
    eff_district := p_district;
  elsif caller = 'dfc' then
    if r = 'visitor' then
      if not (caller_district = any(coalesce(old_sup,'{}'))) then
        raise exception 'You can only edit visitors in your district';
      end if;
    elsif r not in ('flour_mill','tandoor_adder','shopkeeper','survey') or old_district is distinct from caller_district then
      raise exception 'You can only edit users in your district';
    end if;
    eff_district := caller_district;
  elsif caller = 'tandoor_adder' and my_role() = 'tandoor_adder' then
    if r <> 'shopkeeper' or old_district is distinct from caller_district
       or not exists (select 1 from profiles where id = p_id and shop_category = 'tandoor') then
      raise exception 'You can only edit tandoors in your district';
    end if;
    eff_district := caller_district;
  else
    raise exception 'Not authorised';
  end if;

  prior := coalesce(old_zones, case when old_zone is null then '{}'::text[] else array[old_zone] end);

  if r = 'survey' then
    eff_zones := _clean_zones(coalesce(nullif(p_zones, '{}'), array[p_zone]));
    if eff_zones is null then raise exception 'A survey person needs at least one zone'; end if;
    if exists (
      select 1 from unnest(eff_zones) z
      where not exists (
        select 1 from zones zz join districts dd on dd.id = zz.district_id
        where zz.name = z and dd.name = eff_district)
    ) then
      raise exception 'Every zone must belong to this survey person''s district';
    end if;
    if exists (select 1 from unnest(eff_zones) z where not _zone_assignable(z, eff_district, prior)) then
      raise exception 'That zone has been deprecated and can no longer be assigned';
    end if;
    eff_zone := eff_zones[1];
  elsif r = 'shopkeeper' then
    if not _zone_assignable(p_zone, eff_district, prior) then
      raise exception 'That zone has been deprecated and can no longer be assigned';
    end if;
    eff_zone := p_zone;
  else
    eff_zone := null;
  end if;

  -- Only a Super Admin may change a permission list; anyone else editing a
  -- DFC/Supervisor leaves it exactly as it was.
  if r in ('dfc','supervisor') and caller = 'super_admin' then
    eff_perms := p_permissions;
  else
    eff_perms := case when r in ('dfc','supervisor') then old_perms else null end;
  end if;

  update profiles set
    role      = r,
    full_name = p_full_name,
    district  = case when r in ('supervisor','super_admin','visitor','zone_manager') then null else eff_district end,
    zone      = eff_zone,
    zones     = eff_zones,
    phone     = p_phone,
    cnic      = p_cnic,
    shop_name = case when r = 'shopkeeper' then p_shop_name else shop_name end,
    latitude  = case when r = 'shopkeeper' then p_latitude else latitude end,
    longitude = case when r = 'shopkeeper' then p_longitude else longitude end,
    address   = case when r = 'shopkeeper' then p_address else address end,
    -- Clears itself the moment the DFC supplies the missing pieces: the
    -- zone, the licence number (stored in `cnic`) and the map pin.
    needs_details = case
      when r = 'shopkeeper' then (eff_zone is null or p_cnic is null
                                  or p_latitude is null or p_longitude is null)
      else false end,
    permissions = eff_perms,
    can_reactivate = case
      when r <> 'supervisor' then (case when r is distinct from old_role then false else can_reactivate end)
      when eff_perms is null then coalesce(p_can_reactivate, false)
      else 'users.reactivate' = any(eff_perms)
    end,
    supervision_districts = case
      when r = 'supervisor' then p_supervision_districts
      when r = 'visitor' then (case when caller = 'dfc' then array[caller_district] else p_supervision_districts end)
      when r is distinct from old_role then null
      else supervision_districts end,
    visitor_any_date = case when r = 'visitor' then coalesce(p_visitor_any_date,false) else visitor_any_date end
  where id = p_id;

  if r = 'survey' and old_role = 'survey' and (
       coalesce(eff_zones,'{}') is distinct from prior
       or eff_district is distinct from old_district) then
    insert into profile_notes(profile_id, note, kind, created_by)
    values (
      p_id,
      'Transferred from ' || coalesce(old_district,'—') || ' / ' ||
        coalesce(array_to_string(prior, ', '), '—') ||
      ' to ' || coalesce(eff_district,'—') || ' / ' ||
        coalesce(array_to_string(eff_zones, ', '), '—'),
      'transfer', auth.uid()
    );
  end if;

  -- A permission change is worth a note on the person's own record.
  if r in ('dfc','supervisor') and eff_perms is distinct from old_perms then
    insert into profile_notes(profile_id, note, kind, created_by)
    values (
      p_id,
      'Permissions changed from ' ||
        coalesce(nullif(array_to_string(old_perms, ', '), ''), case when old_perms is null then 'everything' else 'nothing' end) ||
      ' to ' ||
        coalesce(nullif(array_to_string(eff_perms, ', '), ''), case when eff_perms is null then 'everything' else 'nothing' end),
      'permissions', auth.uid()
    );
  end if;

  if r is distinct from old_role then
    insert into profile_notes(profile_id, note, kind, created_by)
    values (p_id, 'Role changed from ' || old_role || ' to ' || r, 'role', auth.uid());
  end if;

  insert into audit_log(actor_id, actor_type, action, entity, entity_id, meta)
  values (auth.uid(), 'user', 'update_user', 'profiles', p_id,
          jsonb_build_object('permissions', to_jsonb(eff_perms))
          || case when r is distinct from old_role
                  then jsonb_build_object('role_from', old_role, 'role_to', r)
                  else '{}'::jsonb end);
end $function$;

CREATE OR REPLACE FUNCTION public.admin_set_active(p_id uuid, p_active boolean, p_reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare caller user_role; caller_district text; r user_role; target_district text; can_re boolean;
begin
  select role, district into caller, caller_district from profiles where id = auth.uid();
  select role, district into r, target_district from profiles where id = p_id;
  if r is null then raise exception 'User not found'; end if;
  if caller = 'super_admin' then
    null;
  elsif caller = 'dfc' then
    if p_active then raise exception 'A DFC cannot re-activate users — ask a Supervisor'; end if;
    if r not in ('flour_mill','tandoor_adder','shopkeeper','survey') or target_district is distinct from caller_district then
      raise exception 'You can only deactivate users in your district';
    end if;
  elsif caller = 'supervisor' then
    if not p_active then raise exception 'A Supervisor can only re-activate users'; end if;
    select can_reactivate into can_re from profiles where id = auth.uid();
    if not coalesce(can_re, false) then raise exception 'You are not permitted to re-activate users'; end if;
    if target_district is null or not (target_district = any(my_supervision_districts())) then
      raise exception 'This user is outside your supervision districts';
    end if;
  else
    raise exception 'Not authorised';
  end if;
  if not p_active and length(trim(coalesce(p_reason, ''))) < 3 then
    raise exception 'Please write why this account is being deactivated';
  end if;
  if p_active then
    update profiles set is_active = true, deactivation_reason = null,
           deactivated_at = null, deactivated_by = null where id = p_id;
    insert into profile_notes(profile_id, note, kind, created_by)
    values (p_id, 'Account re-activated.', 'activation', auth.uid());
  else
    update profiles set is_active = false, deactivation_reason = trim(p_reason),
           deactivated_at = now(), deactivated_by = auth.uid() where id = p_id;
    insert into profile_notes(profile_id, note, kind, created_by)
    values (p_id, 'Deactivated: ' || trim(p_reason), 'deactivation', auth.uid());
  end if;
  insert into audit_log(actor_id, actor_type, action, entity, entity_id, meta)
  values (auth.uid(), 'user', 'set_active', 'profiles', p_id,
          jsonb_build_object('is_active', p_active, 'reason', nullif(trim(coalesce(p_reason,'')),'')));
end $function$;

CREATE OR REPLACE FUNCTION public.admin_set_tehsil(p_id uuid, p_tehsil text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c text := coalesce(my_role()::text, ''); r user_role; d text; old text; cat text;
        nw text := nullif(btrim(coalesce(p_tehsil, '')), '');
begin
  select role, district, tehsil, shop_category into r, d, old, cat from profiles where id = p_id for update;
  if r is distinct from 'shopkeeper' then raise exception 'Only a shopkeeper has a tehsil'; end if;
  if not (c = 'super_admin'
       or (c = 'supervisor' and coalesce(d = any(my_supervision_districts()), false))
       or (c = 'dfc' and coalesce(d = my_district(), false))
       or (c = 'tandoor_adder' and cat = 'tandoor' and coalesce(d = my_district(), false))) then
    raise exception 'You can only edit shops in your area';
  end if;
  if length(nw) > 80 then raise exception 'That tehsil name is too long'; end if;
  if nw is not distinct from old then return; end if;
  update profiles set tehsil = nw where id = p_id;
  insert into audit_log(actor_id, actor_type, action, entity, entity_id, meta)
  values (auth.uid(), 'user', 'set_tehsil', 'profiles', p_id, jsonb_build_object('from', old, 'to', nw));
end $function$;

CREATE OR REPLACE FUNCTION public.create_advance(p_supply_date date, p_lines jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare adv uuid; ln jsonb; sid uuid; mdist text; seen uuid[] := '{}';
begin
  if coalesce(my_role()::text, '') not in ('flour_mill','tandoor_adder') then raise exception 'Only flour mills and Tandoor Adders can submit an advance'; end if;
  if p_lines is null or jsonb_array_length(p_lines) = 0 then raise exception 'Add at least one shopkeeper'; end if;
  select district into mdist from profiles where id = auth.uid();
  insert into advances(flour_mill_id, supply_date, district, created_by)
  values (auth.uid(), p_supply_date, mdist, auth.uid())
  on conflict (flour_mill_id, supply_date) do update set district = excluded.district
  returning id into adv;
  for ln in select * from jsonb_array_elements(p_lines) loop
    sid := (ln->>'shopkeeper_id')::uuid;
    if not exists (select 1 from profiles
                   where id = sid and role = 'shopkeeper' and is_active = true and district = mdist) then
      raise exception 'Shopkeeper is not registered in your district';
    end if;
    if my_role() = 'tandoor_adder'
       and not exists (select 1 from profiles where id = sid and shop_category = 'tandoor') then
      raise exception 'A Tandoor Adder can only supply tandoors';
    end if;
    if sid = any(seen) then raise exception 'Duplicate shopkeeper in this advance'; end if;
    seen := seen || sid;
    insert into advance_lines(advance_id, shopkeeper_id, bags_10, bags_15, bags_20)
    values (adv, sid, coalesce((ln->>'bags_10')::int,0), coalesce((ln->>'bags_15')::int,0), coalesce((ln->>'bags_20')::int,0))
    on conflict (advance_id, shopkeeper_id) do update
      set bags_10 = excluded.bags_10, bags_15 = excluded.bags_15, bags_20 = excluded.bags_20;
  end loop;
  insert into audit_log(actor_id, actor_type, action, entity, entity_id)
  values (auth.uid(), 'user', 'create_advance', 'advances', adv);
  return adv;
end $function$;

CREATE OR REPLACE FUNCTION public.create_issue(p_track text, p_date date, p_vehicle text, p_lines jsonb, p_photo_url text DEFAULT NULL::text, p_photo_lat numeric DEFAULT NULL::numeric, p_photo_lng numeric DEFAULT NULL::numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare new_issue uuid; ln jsonb; total int := 0; seen uuid[] := '{}'; mill_district text; sid uuid; b int; adv uuid;
begin
  if coalesce(my_role()::text, '') not in ('flour_mill','tandoor_adder') then raise exception 'Only flour mills and Tandoor Adders can create issues'; end if;
  if p_track is null or length(trim(p_track)) = 0 then raise exception 'Truck number is required'; end if;
  if p_lines is null or jsonb_array_length(p_lines) = 0 then raise exception 'Add at least one shopkeeper'; end if;
  select id into adv from advances where flour_mill_id = auth.uid() and supply_date = p_date;
  if adv is null then
    raise exception 'No Expected Advance submitted for %. Submit one before issuing.', p_date;
  end if;
  select district into mill_district from profiles where id = auth.uid();

  -- Same truck number may be dispatched more than once; each is its own entry.
  insert into issues(track_number, issue_date, vehicle_number, flour_mill_id, district, photo_url, photo_lat, photo_lng)
  values (trim(p_track), p_date, nullif(trim(coalesce(p_vehicle,'')),''), auth.uid(), mill_district, p_photo_url, p_photo_lat, p_photo_lng)
  returning id into new_issue;

  for ln in select * from jsonb_array_elements(p_lines) loop
    sid := (ln->>'shopkeeper_id')::uuid;
    if not exists (select 1 from profiles
                   where id = sid and role = 'shopkeeper' and is_active = true and district = mill_district) then
      raise exception 'Shopkeeper is not registered in your district';
    end if;
    if my_role() = 'tandoor_adder'
       and not exists (select 1 from profiles where id = sid and shop_category = 'tandoor') then
      raise exception 'A Tandoor Adder can only supply tandoors';
    end if;
    if not exists (select 1 from advance_lines where advance_id = adv and shopkeeper_id = sid) then
      raise exception 'This shopkeeper is not in the Expected Advance for %', p_date;
    end if;
    if sid = any(seen) then raise exception 'Duplicate shopkeeper in this issue'; end if;
    seen := seen || sid;
    b := coalesce((ln->>'bags_10')::int,0) + coalesce((ln->>'bags_15')::int,0) + coalesce((ln->>'bags_20')::int,0);
    if b <= 0 then raise exception 'Each shopkeeper needs at least one bag'; end if;
    insert into issue_lines(issue_id, shopkeeper_id, bags_10, bags_15, bags_20, status, received_at)
    values (new_issue, sid, coalesce((ln->>'bags_10')::int,0), coalesce((ln->>'bags_15')::int,0), coalesce((ln->>'bags_20')::int,0), 'received', now());
    total := total + b;
  end loop;

  update issues set total_bags = total where id = new_issue;
  insert into audit_log(actor_id, actor_type, action, entity, entity_id, meta)
  values (auth.uid(), 'user', 'create_issue', 'issues', new_issue, jsonb_build_object('track', p_track, 'total_bags', total));
  return new_issue;
end $function$;

CREATE OR REPLACE FUNCTION public.mill_lookup_shops(p_date date, p_phones text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare mdist text; ph text; out jsonb := '[]'::jsonb; sk record; caps record; bk record;
begin
  if coalesce(my_role()::text, '') not in ('flour_mill','tandoor_adder') then raise exception 'Only flour mills and Tandoor Adders can look up shopkeepers'; end if;
  select district into mdist from profiles where id = auth.uid();
  foreach ph in array coalesce(p_phones, '{}') loop
    sk := null;
    select id, full_name, shop_name, address, zone, phone, shop_category into sk from profiles
     where _norm_phone(phone) = _norm_phone(ph) and length(_norm_phone(ph)) >= 10
       and role = 'shopkeeper' and is_active and district = mdist
     limit 1;
    if sk.id is null then
      out := out || jsonb_build_object('phone', ph, 'found', false);
      continue;
    end if;
    if my_role() = 'tandoor_adder' and sk.shop_category <> 'tandoor' then
      out := out || jsonb_build_object('phone', ph, 'found', false, 'not_tandoor', true);
      continue;
    end if;
    select * into caps from _shop_caps(sk.id);
    select * into bk from _shop_booked(sk.id, p_date, auth.uid());
    out := out || jsonb_build_object('phone', ph, 'found', true, 'shopkeeper_id', sk.id,
      'shopkeeper_name', sk.full_name, 'shop_name', sk.shop_name, 'special', caps.special,
      'shop_address', sk.address, 'zone', sk.zone, 'shop_phone', sk.phone,
      'left10', case when caps.q10 is null then null else greatest(caps.q10 - bk.b10, 0) end,
      'left15', case when caps.q15 is null then null else greatest(caps.q15 - bk.b15, 0) end,
      'left20', case when caps.q20 is null then null else greatest(caps.q20 - bk.b20, 0) end);
  end loop;
  return out;
end $function$;

CREATE OR REPLACE FUNCTION public.verify_shopkeeper(p_phone text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r record; mdist text;
begin
  if coalesce(my_role()::text, '') not in ('flour_mill','tandoor_adder') then
    raise exception 'Only flour mills and Tandoor Adders can verify shopkeepers';
  end if;
  select district into mdist from profiles where id = auth.uid();
  select id, full_name, shop_name into r
    from profiles
    where phone = p_phone and role = 'shopkeeper' and is_active = true
      and (my_role() = 'flour_mill' or shop_category = 'tandoor')
      and district = mdist;               -- district isolation
  if not found then return jsonb_build_object('found', false); end if;
  return jsonb_build_object('found', true, 'shopkeeper_id', r.id,
                            'shopkeeper_name', r.full_name, 'shop_name', r.shop_name);
end $function$;

CREATE OR REPLACE FUNCTION public.supervisor_set_advance_line(p_advance_id uuid, p_shopkeeper uuid, p_b10 integer, p_b15 integer, p_b20 integer, p_remove boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare adist text; sdist text;
begin
  if my_role() not in ('supervisor','super_admin') then
    raise exception 'Only a Supervisor can change an expected advance';
  end if;
  select district into adist from advances where id = p_advance_id;
  if adist is null then raise exception 'Advance not found'; end if;
  if my_role() = 'supervisor' and not (adist = any(my_supervision_districts())) then
    raise exception 'Advance is outside your supervision districts';
  end if;
  if p_remove then
    delete from advance_lines where advance_id = p_advance_id and shopkeeper_id = p_shopkeeper;
  else
    select district into sdist from profiles where id = p_shopkeeper and role = 'shopkeeper';
    if sdist is distinct from adist then
      raise exception 'Shopkeeper is not in this advance''s district';
    end if;
    if not exists (select 1 from advance_lines where advance_id = p_advance_id and shopkeeper_id = p_shopkeeper)
       and exists (select 1 from advances a join profiles g on g.id = a.flour_mill_id
                    where a.id = p_advance_id and g.role = 'tandoor_adder')
       and not exists (select 1 from profiles where id = p_shopkeeper and shop_category = 'tandoor') then
      raise exception 'Only tandoors can be added to a Tandoor Adder''s advance';
    end if;
    insert into advance_lines(advance_id, shopkeeper_id, bags_10, bags_15, bags_20)
    values (p_advance_id, p_shopkeeper, coalesce(p_b10,0), coalesce(p_b15,0), coalesce(p_b20,0))
    on conflict (advance_id, shopkeeper_id) do update
      set bags_10 = excluded.bags_10, bags_15 = excluded.bags_15, bags_20 = excluded.bags_20;
  end if;
  insert into audit_log(actor_id, actor_type, action, entity, entity_id)
  values (auth.uid(), 'user', 'edit_advance', 'advances', p_advance_id);
end $function$;

CREATE OR REPLACE FUNCTION public.get_mill_quota_totals(p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date)
 RETURNS TABLE(mill_id uuid, mill_name text, district text, required_flour bigint, flour_issued bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select
    m.id, m.full_name, m.district,
    round(10 * (
      coalesce((
        select sum(q.regular_quota * pc.regular + q.pending_quota * pc.grinding + q.kpk_quota * pc.kpk)
        from mill_quotas q cross join lateral _quota_pct_on(m.district, q.target_date) pc
        where q.flour_mill_id = m.id
          and (p_from is null or q.target_date >= p_from)
          and (p_to   is null or q.target_date <= p_to)
      ),0)
      -- Days with no row of their own, up to today: the regular quota in force.
      + case when m.is_active then coalesce((
        select sum(r.regular * pc.regular)
        from generate_series(
               greatest(p_from, _mill_quota_carry_start()),
               least(p_to, karachi_today()), interval '1 day') g(d)
        cross join lateral _mill_regular_on(m.id, g.d::date) r
        cross join lateral _quota_pct_on(m.district, g.d::date) pc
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

drop function get_mill_quotas(date);
CREATE OR REPLACE FUNCTION public.get_mill_quotas(p_date date)
 RETURNS TABLE(mill_id uuid, mill_name text, district text, target_date date, regular_quota integer, pending_quota integer, kpk_quota integer, total_quota integer, issued_today bigint, has_quota boolean, adv_shops integer, adv_bags integer, regular_set_on date, regular_pct numeric, kpk_pct numeric, grinding_pct numeric, pct_set_on date, required_kg bigint, expected_kg bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select
    m.id, m.full_name, m.district, p_date,
    coalesce(r.regular,0), coalesce(q.pending_quota,0), coalesce(q.kpk_quota,0),
    coalesce(r.regular,0) + coalesce(q.pending_quota,0) + coalesce(q.kpk_quota,0),
    coalesce((select sum(il.bags_10 * 10 + il.bags_20 * 20)
              from issue_lines il join issues i on i.id = il.issue_id
              where i.flour_mill_id = m.id and i.issue_date = p_date),0),
    (q.id is not null or coalesce(r.regular,0) > 0),
    coalesce(adv.shops, 0), coalesce(adv.bags, 0),
    r.set_on,
    pc.regular, pc.kpk, pc.grinding, pc.set_on,
    round(10 * (coalesce(r.regular,0) * pc.regular + coalesce(q.kpk_quota,0) * pc.kpk
                + coalesce(q.pending_quota,0) * pc.grinding))::bigint,
    coalesce(adv.kg, 0)
  from profiles m
  -- Did this mill put up an expected advance for the date? (lines with bags)
  left join lateral (
    select count(*)::int as shops, sum(al.total_bags)::int as bags,
           sum(al.bags_10 * 10 + al.bags_20 * 20)::bigint as kg
      from advances a join advance_lines al on al.advance_id = a.id
     where a.flour_mill_id = m.id and a.supply_date = p_date and al.total_bags > 0
  ) adv on true
  left join mill_quotas q on q.flour_mill_id = m.id and q.target_date = p_date
  left join lateral _mill_regular_on(m.id, p_date) r on true
  cross join lateral _quota_pct_on(m.district, p_date) pc
  where m.role = 'flour_mill' and m.is_active and (
    my_role() = 'super_admin'
    or (my_role() = 'supervisor' and m.district = any(my_supervision_districts()))
    or (my_role() = 'dfc' and m.district = my_district())
  );
$function$;
revoke all on function get_mill_quotas(date) from public, anon;
grant execute on function get_mill_quotas(date) to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.public_link_rows(p_token text, p_date date DEFAULT NULL::date, p_pin text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
      sk.tehsil,
      sk.shop_category,
      a.flour_mill_id           as giver_id,
      mill.role                 as giver_role,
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
end $function$;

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
    COALESCE(x.i10, (0)::bigint) AS issued_10,
    COALESCE(x.i15, (0)::bigint) AS issued_15,
    COALESCE(x.i20, (0)::bigint) AS issued_20,
    ((COALESCE(x.i10, (0)::bigint) + COALESCE(x.i15, (0)::bigint)) + COALESCE(x.i20, (0)::bigint)) AS issued_bags,
    (COALESCE(x.i10, (0)::bigint) - al.bags_10) AS var_10,
    (COALESCE(x.i15, (0)::bigint) - al.bags_15) AS var_15,
    (COALESCE(x.i20, (0)::bigint) - al.bags_20) AS var_20,
        CASE
            WHEN (( SELECT my_role() AS my_role) = 'visitor'::user_role) THEN NULL::text
            ELSE mill.phone
        END AS mill_phone,
    sk.tehsil,
    CASE WHEN sk.role = 'shopkeeper'::user_role THEN sk.shop_category END AS shop_category,
    mill.role AS giver_role
   FROM ((((advances a
     JOIN advance_lines al ON ((al.advance_id = a.id)))
     JOIN profiles mill ON ((mill.id = a.flour_mill_id)))
     JOIN profiles sk ON ((sk.id = al.shopkeeper_id)))
     LEFT JOIN LATERAL ( SELECT sum(il.bags_10) AS i10,
            sum(il.bags_15) AS i15,
            sum(il.bags_20) AS i20
           FROM (issue_lines il
             JOIN issues i ON ((i.id = il.issue_id)))
          WHERE ((i.flour_mill_id = a.flour_mill_id) AND (i.issue_date = a.supply_date) AND (il.shopkeeper_id = al.shopkeeper_id))) x ON (true))
  WHERE ((a.flour_mill_id = ( SELECT auth.uid() AS uid)) OR (( SELECT my_role() AS my_role) = 'super_admin'::user_role) OR ((( SELECT my_role() AS my_role) = 'supervisor'::user_role) AND (sk.district = ANY (( SELECT my_supervision_districts() AS my_supervision_districts)::text[]))) OR ((( SELECT my_role() AS my_role) = 'dfc'::user_role) AND (sk.district = ( SELECT my_district() AS my_district))) OR ((( SELECT my_role() AS my_role) = 'visitor'::user_role) AND (sk.district = ANY (( SELECT my_supervision_districts() AS my_supervision_districts)::text[])) AND (( SELECT profiles.visitor_any_date
           FROM profiles
          WHERE (profiles.id = ( SELECT auth.uid() AS uid))) OR (a.supply_date = ((now() AT TIME ZONE 'Asia/Karachi'::text))::date))));

create or replace view v_ledger as
 WITH sv_totals AS (
         SELECT sl_1.survey_id,
            sum(il2.bags_10) AS d10,
            sum(il2.bags_15) AS d15,
            sum(il2.bags_20) AS d20,
            count(*) AS line_count
           FROM (survey_lines sl_1
             JOIN issue_lines il2 ON ((il2.id = sl_1.issue_line_id)))
          GROUP BY sl_1.survey_id
        )
 SELECT il.id AS line_id,
    i.created_at AS issued_at,
    i.issue_date,
    i.track_number,
    sk.id AS shopkeeper_id,
    sk.full_name AS shopkeeper_name,
    sk.shop_name,
    sk.zone,
    sk.district,
    sk.latitude AS shop_latitude,
    sk.longitude AS shop_longitude,
    mill.full_name AS mill_name,
    i.flour_mill_id,
    COALESCE(sp.full_name, fb.full_name) AS survey_person_name,
    s.id AS survey_id,
    s.source AS survey_source,
    il.bags_10 AS disp_10,
    il.bags_15 AS disp_15,
    il.bags_20 AS disp_20,
    il.total_bags AS disp_total,
    s.declared_bags_10 AS rec_10,
    s.declared_bags_15 AS rec_15,
    s.declared_bags_20 AS rec_20,
    s.declared_total_bags AS rec_total,
    st.line_count AS survey_line_count,
    (s.declared_bags_10 - st.d10) AS var_10,
    (s.declared_bags_15 - st.d15) AS var_15,
    (s.declared_bags_20 - st.d20) AS var_20,
    i.photo_url AS issue_photo_url,
    i.photo_lat AS issue_photo_lat,
    i.photo_lng AS issue_photo_lng,
    s.photo_url AS survey_photo_url,
    s.photo_lat AS survey_photo_lat,
    s.photo_lng AS survey_photo_lng,
        CASE
            WHEN (il.surveyed_at IS NOT NULL) THEN 'surveyed'::text
            WHEN (now() < line_deadline(i.issue_date)) THEN 'pending'::text
            ELSE 'missed'::text
        END AS status,
        CASE
            WHEN (s.id IS NOT NULL) THEN 'variance'::text
            ELSE 'not_received'::text
        END AS dispute_kind,
    COALESCE(s.id, il.id) AS dispute_ref,
    ( SELECT n.status
           FROM notices n
          WHERE (n.ref_id = COALESCE(s.id, il.id))
          ORDER BY
                CASE
                    WHEN (n.status = 'open'::text) THEN 0
                    ELSE 1
                END
         LIMIT 1) AS dispute_status,
    CASE WHEN sk.role = 'shopkeeper'::user_role THEN sk.shop_category END AS shop_category,
    mill.role AS giver_role
   FROM ((((((((issue_lines il
     JOIN issues i ON ((i.id = il.issue_id)))
     JOIN profiles mill ON ((mill.id = i.flour_mill_id)))
     JOIN profiles sk ON ((sk.id = il.shopkeeper_id)))
     LEFT JOIN survey_lines sl ON ((sl.issue_line_id = il.id)))
     LEFT JOIN surveys s ON ((s.id = sl.survey_id)))
     LEFT JOIN sv_totals st ON ((st.survey_id = s.id)))
     LEFT JOIN profiles sp ON ((sp.id = s.survey_person_id)))
     LEFT JOIN profiles fb ON ((fb.id = s.filled_by)))
  WHERE ((my_role() = 'super_admin'::user_role) OR ((my_role() = 'supervisor'::user_role) AND (sk.district = ANY (my_supervision_districts()))) OR ((my_role() = 'dfc'::user_role) AND (sk.district = my_district())) OR (i.flour_mill_id = auth.uid()));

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
            WHEN ((( SELECT my_role() AS my_role) = 'super_admin'::user_role) AND (p.role <> 'shopkeeper'::user_role)) THEN ( SELECT u.email
               FROM auth.users u
              WHERE (u.id = p.id))
            ELSE NULL::character varying
        END AS email,
    p.deactivation_reason,
    p.deactivated_at,
    p.supervision_divisions,
    p.tehsil,
    CASE WHEN p.role = 'shopkeeper'::user_role THEN p.shop_category END AS shop_category
   FROM (profiles p
     LEFT JOIN profiles cb ON ((cb.id = p.created_by)))
  WHERE ((( SELECT my_role() AS my_role) = 'super_admin'::user_role) OR ((( SELECT my_role() AS my_role) = 'supervisor'::user_role) AND (p.district = ANY (( SELECT my_supervision_districts() AS my_supervision_districts)::text[]))) OR ((( SELECT my_role() AS my_role) = 'dfc'::user_role) AND (p.district = ( SELECT my_district() AS my_district)) AND (p.role = ANY (ARRAY['flour_mill'::user_role, 'tandoor_adder'::user_role, 'shopkeeper'::user_role, 'survey'::user_role]))) OR ((( SELECT my_role() AS my_role) = 'dfc'::user_role) AND (p.role = 'visitor'::user_role) AND (( SELECT my_district() AS my_district) = ANY (COALESCE(p.supervision_districts, '{}'::text[])))) OR ((( SELECT my_role() AS my_role) = 'tandoor_adder'::user_role) AND (p.role = 'shopkeeper'::user_role) AND (p.shop_category = 'tandoor') AND (p.district = ( SELECT my_district() AS my_district))) OR (p.id = ( SELECT auth.uid() AS uid)));

-- ---- how many times, and by whom -----------------------------------------
-- One line per day, giver (mill or Tandoor Adder) and shop: bags expected
-- beside bags issued. Lines point into the givers/shops lists by position, so
-- a month of a large district stays small. Null scope arguments mean "all".
create function _advance_report(p_from date, p_to date, p_districts text[], p_zones text[], p_giver uuid, p_trucks boolean)
 returns jsonb language sql stable security definer set search_path to 'public'
as $function$
  with e as (
    select a.supply_date d, a.flour_mill_id g, al.shopkeeper_id s, al.bags_10 b10, al.bags_15 b15, al.bags_20 b20
      from advances a join advance_lines al on al.advance_id = a.id
     where a.supply_date between p_from and p_to and al.total_bags > 0
       and (p_giver is null or a.flour_mill_id = p_giver)
  ), i as (
    select i.issue_date d, i.flour_mill_id g, il.shopkeeper_id s,
           sum(il.bags_10) b10, sum(il.bags_15) b15, sum(il.bags_20) b20, count(*) n,
           string_agg(distinct i.track_number, ', ') trucks
      from issues i join issue_lines il on il.issue_id = i.id
     where i.issue_date between p_from and p_to
       and (p_giver is null or i.flour_mill_id = p_giver)
     group by 1, 2, 3
  ), x as (
    select d, g, s, coalesce(e.b10,0) e10, coalesce(e.b15,0) e15, coalesce(e.b20,0) e20,
           coalesce(i.b10,0) i10, coalesce(i.b15,0) i15, coalesce(i.b20,0) i20, coalesce(i.n,0) n, i.trucks
      from e full join i using (d, g, s)
      join profiles sk on sk.id = s
     where (p_districts is null or sk.district = any(p_districts))
       and (p_zones is null or sk.zone = any(p_zones))
  ), sv as (
    select distinct shopkeeper_id s, (created_at at time zone 'Asia/Karachi')::date d from surveys
     where created_at >= p_from::timestamp at time zone 'Asia/Karachi'
       and created_at < (p_to + 1)::timestamp at time zone 'Asia/Karachi'
  ), gs as (
    select g, row_number() over (order by g) - 1 n from (select distinct g from x) t
  ), ss as (
    select s, row_number() over (order by s) - 1 n from (select distinct s from x) t
  )
  select jsonb_build_object(
    'givers', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'role', p.role) order by gs.n)
                          from gs join profiles p on p.id = gs.g), '[]'),
    'shops', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'shop', p.shop_name,
                                'phone', p.phone, 'zone', p.zone, 'district', p.district,
                                'category', p.shop_category) order by ss.n)
                         from ss join profiles p on p.id = ss.s), '[]'),
    'lines', coalesce((select jsonb_agg(jsonb_build_array(x.d, gs.n, ss.n, x.e10, x.e15, x.e20, x.i10, x.i15, x.i20, x.n,
                                case when sv.s is null then 0 else 1 end, case when p_trucks then x.trucks end)
                                order by x.d desc)
                         from x join gs using (g) join ss using (s) left join sv using (s, d)), '[]'));
$function$;
revoke all on function _advance_report(date, date, text[], text[], uuid, boolean) from public, anon, authenticated;

create function get_advance_report(p_from date, p_to date)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $function$
declare c text := coalesce(my_role()::text, ''); ds text[]; giver uuid;
begin
  if p_from is null or p_to is null or p_from > p_to then raise exception 'Pick a from date and a to date'; end if;
  if p_to - p_from > 366 then raise exception 'Pick a year or less'; end if;
  if c = 'super_admin' then null;
  elsif c = 'supervisor' then ds := coalesce(my_supervision_districts(), '{}');
  elsif c = 'dfc' then ds := array[my_district()];
  elsif c = 'tandoor_adder' then giver := auth.uid();
  else raise exception 'Not allowed'; end if;
  return _advance_report(p_from, p_to, ds, null, giver, true);
end $function$;
revoke all on function get_advance_report(date, date) from public, anon;
grant execute on function get_advance_report(date, date) to authenticated, service_role;

-- The same report on a public link: today is open, any other day needs the PIN.
create function public_link_report(p_token text, p_from date, p_to date, p_pin text default null)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $function$
declare l public_links; t date := karachi_today();
begin
  l := _public_link(p_token);
  if l.id is null then return jsonb_build_object('ok', false, 'reason', 'unavailable'); end if;
  if p_from is null or p_to is null or p_from > p_to then return jsonb_build_object('ok', false, 'reason', 'bad_dates'); end if;
  if p_from <> t or p_to <> t then
    if p_pin is null or btrim(p_pin) = '' then return jsonb_build_object('ok', false, 'reason', 'pin_required'); end if;
    if btrim(p_pin) <> l.pin then return jsonb_build_object('ok', false, 'reason', 'pin_wrong'); end if;
  end if;
  if p_to - p_from > 30 then return jsonb_build_object('ok', false, 'reason', 'too_long'); end if;
  return jsonb_build_object('ok', true) || _advance_report(p_from, p_to,
    nullif(l.districts, '{}'), nullif(l.zones, '{}'), null, false);
end $function$;
revoke all on function public_link_report(text, date, date, text) from public;
grant execute on function public_link_report(text, date, date, text) to anon, authenticated, service_role;

commit;
