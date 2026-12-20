-- Deactivating an account now needs a reason, which the person sees when they
-- try to sign in. Deactivated accounts also lose all data access: my_role()
-- returns null for them, so every view and function treats them as nobody.

alter table profiles add column if not exists deactivation_reason text;
alter table profiles add column if not exists deactivated_at timestamptz;
alter table profiles add column if not exists deactivated_by uuid references profiles(id);

create or replace function public.my_role() returns user_role
language sql stable security definer set search_path to 'public' as $$
  select role from profiles where id = auth.uid() and is_active;
$$;

-- What a signed-in user sees about their own account being switched off.
create or replace function public.my_deactivation() returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('inactive', not is_active,
                            'reason', case when is_active then null else deactivation_reason end)
    from profiles where id = auth.uid();
$$;
revoke execute on function public.my_deactivation() from public, anon;
grant execute on function public.my_deactivation() to authenticated;

drop function if exists public.admin_set_active(uuid, boolean);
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
    if r not in ('flour_mill','shopkeeper','survey') or target_district is distinct from caller_district then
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
revoke execute on function public.admin_set_active(uuid, boolean, text) from public, anon;
grant execute on function public.admin_set_active(uuid, boolean, text) to authenticated;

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
            WHEN (( SELECT my_role() AS my_role)) = 'super_admin'::user_role AND p.role <> 'shopkeeper'::user_role THEN ( SELECT u.email
               FROM auth.users u
              WHERE u.id = p.id)
            ELSE NULL::character varying
        END AS email,
    p.deactivation_reason,
    p.deactivated_at
   FROM profiles p
     LEFT JOIN profiles cb ON cb.id = p.created_by
  WHERE (( SELECT my_role() AS my_role)) = 'super_admin'::user_role OR (( SELECT my_role() AS my_role)) = 'supervisor'::user_role AND (p.district = ANY ((( SELECT my_supervision_districts() AS my_supervision_districts))::text[])) OR (( SELECT my_role() AS my_role)) = 'dfc'::user_role AND p.district = (( SELECT my_district() AS my_district)) AND (p.role = ANY (ARRAY['flour_mill'::user_role, 'shopkeeper'::user_role, 'survey'::user_role])) OR (( SELECT my_role() AS my_role)) = 'dfc'::user_role AND p.role = 'visitor'::user_role AND ((( SELECT my_district() AS my_district)) = ANY (COALESCE(p.supervision_districts, '{}'::text[]))) OR p.id = (( SELECT auth.uid() AS uid));

notify pgrst, 'reload schema';
