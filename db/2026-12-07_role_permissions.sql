-- ============================================================================
-- 2026-12-07  Per-user permissions for DFCs and Supervisors
-- ============================================================================
-- A Super Admin ticks which pages, dashboard panels and powers each DFC or
-- Supervisor gets. Additive and backward compatible:
--
--   permissions IS NULL  ->  everything (what every existing account has)
--   permissions = '{...}' ->  exactly the listed keys
--   permissions = '{}'    ->  nothing
--
-- Enforcement is in the interface, as specified: the nav hides, pages
-- redirect and buttons disappear. The one permission that was ALREADY
-- enforced in the database — a Supervisor re-activating users — keeps that
-- enforcement, because `profiles.can_reactivate` is held in step with the
-- `users.reactivate` key rather than replaced by it.
-- ============================================================================

alter table profiles add column if not exists permissions text[];

-- Only a DFC or Supervisor carries a permission list; everyone else is NULL.
alter table profiles drop constraint if exists permissions_rules;
alter table profiles add constraint permissions_rules check (
  permissions is null or role in ('dfc', 'supervisor')
);

comment on column profiles.permissions is
  'Granted permission keys for a DFC/Supervisor. NULL means every permission, '
  'which is what every account created before this feature has.';

-- ------------------------------------------------------- v_users: expose it

create or replace view v_users as
  select p.id, p.full_name, p.role, p.district, p.zone, p.cnic, p.phone,
         p.shop_name, p.latitude, p.longitude, p.is_active, p.created_at,
         cb.full_name as created_by_name, p.address, p.can_reactivate,
         p.supervision_districts, p.visitor_any_date, p.zones,
         p.needs_details, p.permissions
  from profiles p
  left join profiles cb on cb.id = p.created_by
  where my_role() = 'super_admin'
     or (my_role() = 'supervisor' and p.district = any(my_supervision_districts()))
     or (my_role() = 'dfc' and p.district = my_district()
         and p.role = any(array['flour_mill','shopkeeper','survey']::user_role[]))
     or (my_role() = 'dfc' and p.role = 'visitor'
         and my_district() = any(coalesce(p.supervision_districts, '{}')))
     or p.id = auth.uid();

-- ------------------------------------------ create/update carry the new list

drop function if exists admin_create_user(text,text,text,user_role,text,text,text,text,text,numeric,numeric,text,boolean,text[],boolean,text[]);
create or replace function admin_create_user(
  p_email text, p_password text, p_full_name text, p_role user_role, p_district text,
  p_zone text, p_cnic text, p_phone text, p_shop_name text, p_latitude numeric,
  p_longitude numeric, p_address text default null, p_can_reactivate boolean default false,
  p_supervision_districts text[] default null, p_visitor_any_date boolean default false,
  p_zones text[] default null, p_permissions text[] default null
) returns uuid language plpgsql security definer set search_path to 'public','auth','extensions' as $$
declare uid uuid; caller user_role; caller_district text; eff_district text;
        eff_email text; eff_password text; eff_sup text[]; eff_zones text[];
        eff_perms text[]; eff_react boolean;
begin
  select role, district into caller, caller_district from profiles where id = auth.uid();
  if caller = 'super_admin' then
    eff_district := p_district;
    eff_sup := p_supervision_districts;
  elsif caller = 'dfc' then
    if p_role not in ('flour_mill','shopkeeper','survey','visitor') then
      raise exception 'A DFC can only create Flour Mill, Shopkeeper, Survey or Visitor users';
    end if;
    eff_district := caller_district;
    eff_sup := case when p_role = 'visitor' then array[caller_district] else p_supervision_districts end;
  else
    raise exception 'Not authorised to create users';
  end if;
  if p_role in ('flour_mill','shopkeeper','survey','dfc') and eff_district is null then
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
                       can_reactivate, supervision_districts, visitor_any_date, permissions)
  values (uid, p_full_name, p_role,
          case when p_role in ('supervisor','super_admin','visitor') then null else eff_district end,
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
          eff_perms);
  insert into audit_log(actor_id, actor_type, action, entity, entity_id, meta)
  values (auth.uid(), 'user', 'create_user', 'profiles', uid,
          jsonb_build_object('role', p_role, 'email', lower(eff_email),
                             'zones', to_jsonb(eff_zones),
                             'permissions', to_jsonb(eff_perms)));
  return uid;
end $$;

drop function if exists admin_update_user(uuid,text,text,text,text,text,text,numeric,numeric,text,boolean,text[],boolean,text[]);
create or replace function admin_update_user(
  p_id uuid, p_full_name text, p_district text, p_zone text, p_phone text, p_cnic text,
  p_shop_name text, p_latitude numeric, p_longitude numeric, p_address text default null,
  p_can_reactivate boolean default false, p_supervision_districts text[] default null,
  p_visitor_any_date boolean default false, p_zones text[] default null,
  p_permissions text[] default null
) returns void language plpgsql security definer set search_path to 'public' as $$
declare caller user_role; caller_district text; r user_role;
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
    elsif r not in ('flour_mill','shopkeeper','survey') or old_district is distinct from caller_district then
      raise exception 'You can only edit users in your district';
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
    full_name = p_full_name,
    district  = case when r in ('supervisor','super_admin','visitor') then null else eff_district end,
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
      when r <> 'supervisor' then can_reactivate
      when eff_perms is null then coalesce(p_can_reactivate, false)
      else 'users.reactivate' = any(eff_perms)
    end,
    supervision_districts = case
      when r = 'supervisor' then p_supervision_districts
      when r = 'visitor' then (case when caller = 'dfc' then array[caller_district] else p_supervision_districts end)
      else supervision_districts end,
    visitor_any_date = case when r = 'visitor' then coalesce(p_visitor_any_date,false) else visitor_any_date end
  where id = p_id;

  if r = 'survey' and (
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

  insert into audit_log(actor_id, actor_type, action, entity, entity_id, meta)
  values (auth.uid(), 'user', 'update_user', 'profiles', p_id,
          jsonb_build_object('permissions', to_jsonb(eff_perms)));
end $$;
