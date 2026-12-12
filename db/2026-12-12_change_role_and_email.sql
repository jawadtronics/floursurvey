-- Super Admin can change a person's role (staff roles only), and sees each
-- person's sign-in email on All Users.
--
-- * admin_update_user gains p_role (default null = keep the role). A change is
--   allowed only for a Super Admin, never on their own account, and never to or
--   from shopkeeper (shops have no real login). Role-specific fields that don't
--   fit the new role are cleared by the same update; past surveys, advances
--   and other records are untouched. A 'role' note and an audit entry are kept.
-- * v_users gains `email`, filled only when a Super Admin is looking and only
--   for accounts that are not shopkeepers.

begin;

drop function public.admin_update_user(uuid, text, text, text, text, text, text, numeric, numeric, text, boolean, text[], boolean, text[], text[]);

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
    role      = r,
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

revoke all on function public.admin_update_user(uuid, text, text, text, text, text, text, numeric, numeric, text, boolean, text[], boolean, text[], text[], user_role) from public, anon;
grant execute on function public.admin_update_user(uuid, text, text, text, text, text, text, numeric, numeric, text, boolean, text[], boolean, text[], text[], user_role) to authenticated;

create or replace view public.v_users as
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
            WHEN my_role() = 'super_admin'::user_role AND p.role <> 'shopkeeper'::user_role THEN ( SELECT u.email
               FROM auth.users u
              WHERE u.id = p.id)
            ELSE NULL::character varying
        END AS email
   FROM profiles p
     LEFT JOIN profiles cb ON cb.id = p.created_by
  WHERE my_role() = 'super_admin'::user_role OR my_role() = 'supervisor'::user_role AND (p.district = ANY (my_supervision_districts())) OR my_role() = 'dfc'::user_role AND p.district = my_district() AND (p.role = ANY (ARRAY['flour_mill'::user_role, 'shopkeeper'::user_role, 'survey'::user_role])) OR my_role() = 'dfc'::user_role AND p.role = 'visitor'::user_role AND (my_district() = ANY (COALESCE(p.supervision_districts, '{}'::text[]))) OR p.id = auth.uid();

notify pgrst, 'reload schema';

commit;
