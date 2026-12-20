-- Shop quotas: a daily cap per bag size on how much flour mills may put on one
-- shop's expected advances (all mills together). A DFC sets one district-wide
-- default and can mark shops "special" with their own caps. A blank (null) cap
-- means no limit. Enforced by a trigger on advance_lines, so every path (mill
-- add, mill upload, DFC upload, supervisor edit) obeys it. Lines that were
-- already over the cap before it was set are left alone; they just cannot grow.

create table if not exists shop_quota_defaults (
  district   text primary key,
  q10        integer check (q10 >= 0),
  q15        integer check (q15 >= 0),
  q20        integer check (q20 >= 0),
  updated_by uuid references profiles(id),
  updated_at timestamptz not null default now()
);
alter table shop_quota_defaults enable row level security;

create table if not exists shop_quota_special (
  shopkeeper_id uuid primary key references profiles(id),
  q10        integer check (q10 >= 0),
  q15        integer check (q15 >= 0),
  q20        integer check (q20 >= 0),
  note       text,
  updated_by uuid references profiles(id),
  updated_at timestamptz not null default now()
);
alter table shop_quota_special enable row level security;

-- The quota check and the "quota left" lookups sum a shop's lines per date.
create index if not exists idx_advance_lines_shop on advance_lines (shopkeeper_id);

-- Effective caps for one shop. A special shop's blank cap falls back to the
-- district default; null in the result means "no limit".
create or replace function _shop_caps(p_shop uuid, out q10 int, out q15 int, out q20 int, out special boolean)
language sql stable security definer set search_path = public as $$
  select coalesce(s.q10, d.q10), coalesce(s.q15, d.q15), coalesce(s.q20, d.q20), s.shopkeeper_id is not null
    from profiles p
    left join shop_quota_defaults d on d.district = p.district
    left join shop_quota_special  s on s.shopkeeper_id = p.id
   where p.id = p_shop;
$$;

-- Bags already on a shop for a date across all mills, optionally leaving out
-- one mill (the mill asking, whose own line it is about to replace).
create or replace function _shop_booked(p_shop uuid, p_date date, p_skip_mill uuid default null,
                                        out b10 int, out b15 int, out b20 int)
language sql stable security definer set search_path = public as $$
  select coalesce(sum(al.bags_10),0)::int, coalesce(sum(al.bags_15),0)::int, coalesce(sum(al.bags_20),0)::int
    from advance_lines al join advances a on a.id = al.advance_id
   where al.shopkeeper_id = p_shop and a.supply_date = p_date
     and (p_skip_mill is null or a.flour_mill_id <> p_skip_mill);
$$;

create or replace function _check_shop_quota() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  d date; caps record; others record; nm text;
  o10 int := 0; o15 int := 0; o20 int := 0;
begin
  -- What this shop already had on this same advance. For an UPDATE that is OLD;
  -- for an INSERT it is the row an ON CONFLICT upsert is about to replace.
  if tg_op = 'UPDATE' then o10 := old.bags_10; o15 := old.bags_15; o20 := old.bags_20;
  else
    select bags_10, bags_15, bags_20 into o10, o15, o20 from advance_lines
     where advance_id = new.advance_id and shopkeeper_id = new.shopkeeper_id;
    o10 := coalesce(o10, 0); o15 := coalesce(o15, 0); o20 := coalesce(o20, 0);
  end if;
  -- Nothing grew: always allowed (keeps old over-quota lines editable downward).
  if new.bags_10 <= o10 and new.bags_15 <= o15 and new.bags_20 <= o20 then return new; end if;

  select * into caps from _shop_caps(new.shopkeeper_id);
  if caps.q10 is null and caps.q15 is null and caps.q20 is null then return new; end if;

  select supply_date into d from advances where id = new.advance_id;
  select coalesce(sum(al.bags_10),0) b10, coalesce(sum(al.bags_15),0) b15, coalesce(sum(al.bags_20),0) b20
    into others
    from advance_lines al join advances a on a.id = al.advance_id
   where al.shopkeeper_id = new.shopkeeper_id and a.supply_date = d
     and al.advance_id <> new.advance_id
     and (tg_op = 'INSERT' or al.id <> old.id);

  if (new.bags_10 > o10 and caps.q10 is not null and others.b10 + new.bags_10 > caps.q10)
  or (new.bags_15 > o15 and caps.q15 is not null and others.b15 + new.bags_15 > caps.q15)
  or (new.bags_20 > o20 and caps.q20 is not null and others.b20 + new.bags_20 > caps.q20) then
    select coalesce(shop_name, full_name) into nm from profiles where id = new.shopkeeper_id;
    raise exception 'Over the daily shop quota for % on % — left for this shop: 10 kg %, 15 kg %, 20 kg %',
      nm, to_char(d, 'DD Mon YYYY'),
      case when caps.q10 is null then 'no limit' else greatest(caps.q10 - others.b10, 0)::text end,
      case when caps.q15 is null then 'no limit' else greatest(caps.q15 - others.b15, 0)::text end,
      case when caps.q20 is null then 'no limit' else greatest(caps.q20 - others.b20, 0)::text end;
  end if;
  return new;
end $$;

drop trigger if exists trg_shop_quota on advance_lines;
create trigger trg_shop_quota before insert or update of bags_10, bags_15, bags_20, shopkeeper_id, advance_id
  on advance_lines for each row execute function _check_shop_quota();

-- ---- reading (DFC: own district; supervisor: supervised districts; admin: all)
create or replace function get_shop_quotas()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r user_role := my_role(); ds text[];
begin
  if r = 'dfc' then ds := array[my_district()];
  elsif r = 'supervisor' then ds := my_supervision_districts();
  elsif r = 'super_admin' then ds := array(select distinct district from profiles where district is not null);
  else raise exception 'Not allowed';
  end if;
  return jsonb_build_object(
    'districts', ds,
    'defaults', coalesce((select jsonb_agg(to_jsonb(d) - 'updated_by') from shop_quota_defaults d
                           where d.district = any(ds)), '[]'::jsonb),
    'special', coalesce((select jsonb_agg(jsonb_build_object(
                  'shopkeeper_id', s.shopkeeper_id, 'q10', s.q10, 'q15', s.q15, 'q20', s.q20,
                  'note', s.note, 'updated_at', s.updated_at,
                  'shop_name', p.shop_name, 'full_name', p.full_name, 'phone', p.phone,
                  'zone', p.zone, 'district', p.district) order by p.shop_name)
                 from shop_quota_special s join profiles p on p.id = s.shopkeeper_id
                where p.district = any(ds)), '[]'::jsonb));
end $$;

-- ---- writing (DFC for own district; Super Admin anywhere) ------------------
create or replace function dfc_set_shop_quota_default(p_q10 int, p_q15 int, p_q20 int, p_district text default null)
returns void language plpgsql security definer set search_path = public as $$
declare dist text;
begin
  if my_role() = 'dfc' then dist := my_district();
  elsif my_role() = 'super_admin' then dist := p_district;
  else raise exception 'Only a DFC can set shop quotas'; end if;
  if dist is null then raise exception 'No district'; end if;
  if coalesce(p_q10,0) < 0 or coalesce(p_q15,0) < 0 or coalesce(p_q20,0) < 0 then
    raise exception 'Quotas cannot be negative'; end if;
  insert into shop_quota_defaults(district, q10, q15, q20, updated_by)
  values (dist, p_q10, p_q15, p_q20, auth.uid())
  on conflict (district) do update set q10 = excluded.q10, q15 = excluded.q15, q20 = excluded.q20,
    updated_by = auth.uid(), updated_at = now();
  insert into audit_log(actor_id, actor_type, action, entity, meta)
  values (auth.uid(), 'user', 'set_shop_quota_default', 'shop_quota_defaults',
          jsonb_build_object('district', dist, 'q', jsonb_build_array(p_q10, p_q15, p_q20)));
end $$;

create or replace function dfc_set_special_shop(p_shop uuid, p_special boolean,
                                                p_q10 int default null, p_q15 int default null,
                                                p_q20 int default null, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare sr user_role; sd text;
begin
  if my_role() not in ('dfc','super_admin') then raise exception 'Only a DFC can set shop quotas'; end if;
  select role, district into sr, sd from profiles where id = p_shop;
  if sr is distinct from 'shopkeeper' then raise exception 'Not a shop'; end if;
  if my_role() = 'dfc' and sd is distinct from my_district() then raise exception 'Shop is outside your district'; end if;
  if coalesce(p_q10,0) < 0 or coalesce(p_q15,0) < 0 or coalesce(p_q20,0) < 0 then
    raise exception 'Quotas cannot be negative'; end if;
  if p_special then
    insert into shop_quota_special(shopkeeper_id, q10, q15, q20, note, updated_by)
    values (p_shop, p_q10, p_q15, p_q20, nullif(trim(coalesce(p_note,'')),''), auth.uid())
    on conflict (shopkeeper_id) do update set q10 = excluded.q10, q15 = excluded.q15, q20 = excluded.q20,
      note = excluded.note, updated_by = auth.uid(), updated_at = now();
  else
    delete from shop_quota_special where shopkeeper_id = p_shop;
  end if;
  insert into audit_log(actor_id, actor_type, action, entity, entity_id, meta)
  values (auth.uid(), 'user', case when p_special then 'set_special_shop' else 'unset_special_shop' end,
          'shop_quota_special', p_shop, jsonb_build_object('q', jsonb_build_array(p_q10, p_q15, p_q20)));
end $$;

-- ---- mill lookups: find shops by phone, with the quota still open -----------
-- "left" excludes the asking mill's own line for that date, because what the
-- mill submits replaces that line. null = no limit.
create or replace function mill_lookup_shops(p_date date, p_phones text[])
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare mdist text; ph text; out jsonb := '[]'::jsonb; sk record; caps record; bk record;
begin
  if my_role() is distinct from 'flour_mill' then raise exception 'Only flour mills can look up shopkeepers'; end if;
  select district into mdist from profiles where id = auth.uid();
  foreach ph in array coalesce(p_phones, '{}') loop
    sk := null;
    select id, full_name, shop_name into sk from profiles
     where _norm_phone(phone) = _norm_phone(ph) and length(_norm_phone(ph)) >= 10
       and role = 'shopkeeper' and is_active and district = mdist
     limit 1;
    if sk.id is null then
      out := out || jsonb_build_object('phone', ph, 'found', false);
      continue;
    end if;
    select * into caps from _shop_caps(sk.id);
    select * into bk from _shop_booked(sk.id, p_date, auth.uid());
    out := out || jsonb_build_object('phone', ph, 'found', true, 'shopkeeper_id', sk.id,
      'shopkeeper_name', sk.full_name, 'shop_name', sk.shop_name, 'special', caps.special,
      'left10', case when caps.q10 is null then null else greatest(caps.q10 - bk.b10, 0) end,
      'left15', case when caps.q15 is null then null else greatest(caps.q15 - bk.b15, 0) end,
      'left20', case when caps.q20 is null then null else greatest(caps.q20 - bk.b20, 0) end);
  end loop;
  return out;
end $$;

revoke execute on function _shop_caps(uuid), _shop_booked(uuid, date, uuid) from public, anon, authenticated;
revoke execute on function get_shop_quotas(), dfc_set_shop_quota_default(int,int,int,text),
  dfc_set_special_shop(uuid,boolean,int,int,int,text), mill_lookup_shops(date,text[]) from public, anon;
grant execute on function get_shop_quotas(), dfc_set_shop_quota_default(int,int,int,text),
  dfc_set_special_shop(uuid,boolean,int,int,int,text), mill_lookup_shops(date,text[]) to authenticated;


-- Would putting these bags on a shop for a date (replacing this mill's own
-- line) break its daily quota? Returns the message, or null when it fits.
create or replace function _shop_quota_problem(p_shop uuid, p_date date, p_mill uuid,
                                               p10 int, p15 int, p20 int)
returns text language plpgsql stable security definer set search_path = public as $$
declare caps record; bk record; nm text;
begin
  select * into caps from _shop_caps(p_shop);
  select * into bk from _shop_booked(p_shop, p_date, p_mill);
  if (caps.q10 is not null and bk.b10 + p10 > caps.q10)
  or (caps.q15 is not null and bk.b15 + p15 > caps.q15)
  or (caps.q20 is not null and bk.b20 + p20 > caps.q20) then
    select coalesce(shop_name, full_name) into nm from profiles where id = p_shop;
    return format('Over the daily shop quota for %s — left for this shop: 10 kg %s, 15 kg %s, 20 kg %s', nm,
      case when caps.q10 is null then 'no limit' else greatest(caps.q10 - bk.b10, 0)::text end,
      case when caps.q15 is null then 'no limit' else greatest(caps.q15 - bk.b15, 0)::text end,
      case when caps.q20 is null then 'no limit' else greatest(caps.q20 - bk.b20, 0)::text end);
  end if;
  return null;
end $$;
revoke execute on function _shop_quota_problem(uuid, date, uuid, int, int, int) from public, anon, authenticated;

-- DFC upload: same quota check in the preview (from the live definition).
CREATE OR REPLACE FUNCTION public.dfc_import_advances(p_rows jsonb, p_commit boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'extensions'
AS $function$
declare
  res jsonb := '[]'::jsonb;
  rw jsonb; n int := 0;
  my_d text; today date := karachi_today();
  d date; ph text; em text; mill_id uuid; mill_nm text;
  sk_id uuid; sk_nm text; sk_active boolean; sk_role user_role;
  b10 int; b15 int; b20 int;
  old10 int; old15 int; old20 int;
  adv uuid; made_shop boolean; eml text; act text; qmsg text;
begin
  if coalesce(my_role()::text, '') not in ('dfc','super_admin') then
    raise exception 'Only a DFC can enter advances for a mill';
  end if;
  select district into my_d from profiles where id = auth.uid();
  if my_d is null then raise exception 'Your account has no district'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'Nothing to import';
  end if;

  for rw in select * from jsonb_array_elements(p_rows) loop
    n := n + 1;
    made_shop := false; mill_id := null; sk_id := null;
    old10 := null; old15 := null; old20 := null;
    begin
      -- ---- date -------------------------------------------------------
      begin
        d := (nullif(trim(coalesce(rw->>'date','')),''))::date;
      exception when others then
        raise exception 'Date is not a valid date (use YYYY-MM-DD)';
      end;
      if d is null then raise exception 'Date is missing'; end if;
      if d < today then
        raise exception 'That date has already passed — a sheet can only be uploaded on its own date or the day before';
      end if;
      if d > today + 1 then
        raise exception 'Too early — a sheet can only be uploaded on its own date or the day before';
      end if;

      -- ---- bags -------------------------------------------------------
      b10 := coalesce((nullif(trim(coalesce(rw->>'b10','')),''))::int, 0);
      b15 := coalesce((nullif(trim(coalesce(rw->>'b15','')),''))::int, 0);
      b20 := coalesce((nullif(trim(coalesce(rw->>'b20','')),''))::int, 0);
      if b10 < 0 or b15 < 0 or b20 < 0 then raise exception 'Bag counts cannot be negative'; end if;

      -- ---- mill: by login email (uploads) or by id (manual entry) ----
      em := lower(nullif(trim(coalesce(rw->>'mill_email','')),''));
      if nullif(trim(coalesce(rw->>'mill_id','')),'') is not null then
        select p.id, p.full_name into mill_id, mill_nm
          from profiles p
         where p.id = (rw->>'mill_id')::uuid and p.role = 'flour_mill'
           and p.is_active and p.district = my_d;
        if mill_id is null then
          raise exception 'That flour mill is not active in your district';
        end if;
      elsif em is not null then
        select p.id, p.full_name into mill_id, mill_nm
          from auth.users u join profiles p on p.id = u.id
         where lower(u.email) = em and p.role = 'flour_mill'
           and p.is_active and p.district = my_d
         limit 1;
        if mill_id is null then
          raise exception 'No flour mill with this email in your district';
        end if;
      else
        raise exception 'Flour mill email is missing';
      end if;

      -- ---- shopkeeper, by phone --------------------------------------
      ph := nullif(trim(coalesce(rw->>'phone','')),'');
      if _norm_phone(ph) = '' or length(_norm_phone(ph)) < 10 then
        raise exception 'Shopkeeper number is missing or too short';
      end if;
      select p.id, p.full_name, p.is_active, p.role
        into sk_id, sk_nm, sk_active, sk_role
        from profiles p
       where _norm_phone(p.phone) = _norm_phone(ph)
         and (p.district = my_d or p.role <> 'shopkeeper')
       order by (p.role = 'shopkeeper') desc
       limit 1;

      if sk_id is not null and sk_role <> 'shopkeeper' then
        raise exception 'That number already belongs to a % account', sk_role;
      end if;
      if sk_id is not null and not sk_active then
        raise exception 'That shopkeeper is deactivated — reactivate them first';
      end if;

      if sk_id is null then
        -- New shop: everything the sheet gives us, flagged for the DFC to finish.
        sk_nm := coalesce(nullif(trim(coalesce(rw->>'shop_name','')),''), 'Shop ' || _norm_phone(ph));
        made_shop := true;
        if p_commit then
          eml := 'shop.' || regexp_replace(ph, '[^0-9]', '', 'g') || '@noreply.flour.pk';
          sk_id := _create_auth_user(eml, encode(extensions.gen_random_bytes(18), 'hex'));
          insert into profiles(id, full_name, role, district, phone, shop_name,
                               address, latitude, longitude, created_by, needs_details)
          values (sk_id, sk_nm, 'shopkeeper', my_d, ph, sk_nm,
                  nullif(trim(coalesce(rw->>'address','')),''),
                  (nullif(trim(coalesce(rw->>'lat','')),''))::numeric,
                  (nullif(trim(coalesce(rw->>'lng','')),''))::numeric,
                  auth.uid(), true);
          insert into profile_notes(profile_id, note, kind, created_by)
          values (sk_id, 'Created from an advance upload. Zone, licence number and map location still need to be filled in.',
                  'needs_details', auth.uid());
        end if;
      end if;

      -- ---- what is already on file (for the preview) ------------------
      if sk_id is not null then
        select al.bags_10, al.bags_15, al.bags_20 into old10, old15, old20
          from advance_lines al join advances a on a.id = al.advance_id
         where a.flour_mill_id = mill_id and a.supply_date = d
           and al.shopkeeper_id = sk_id;
      end if;

      -- Daily shop quota: catch it in the preview too, not only on save.
      if sk_id is not null then
        qmsg := _shop_quota_problem(sk_id, d, mill_id, b10, b15, b20);
        if qmsg is not null then raise exception '%', qmsg; end if;
      end if;

      act := case when made_shop then 'new_shop'
                  when old10 is null then 'add'
                  else 'replace' end;

      -- ---- write ------------------------------------------------------
      if p_commit then
        insert into advances(flour_mill_id, supply_date, district, created_by)
        values (mill_id, d, my_d, auth.uid())
        on conflict (flour_mill_id, supply_date) do update set district = excluded.district
        returning id into adv;
        insert into advance_lines(advance_id, shopkeeper_id, bags_10, bags_15, bags_20)
        values (adv, sk_id, b10, b15, b20)
        on conflict (advance_id, shopkeeper_id) do update
          set bags_10 = excluded.bags_10,
              bags_15 = excluded.bags_15,
              bags_20 = excluded.bags_20;
        insert into audit_log(actor_id, actor_type, action, entity, entity_id, meta)
        values (auth.uid(), 'user', 'dfc_import_advance', 'advances', adv,
                jsonb_build_object('shopkeeper_id', sk_id, 'supply_date', d,
                                   'bags', jsonb_build_array(b10, b15, b20),
                                   'was', case when old10 is null then null
                                          else jsonb_build_array(old10, old15, old20) end,
                                   'new_shop', made_shop));
      end if;

      res := res || jsonb_build_object(
        'row', coalesce((rw->>'row')::int, n), 'ok', true, 'action', act,
        'supply_date', d, 'mill_name', mill_nm, 'shop_name', sk_nm,
        'phone', ph, 'shopkeeper_id', sk_id,
        'bags', jsonb_build_array(b10, b15, b20),
        'was', case when old10 is null then null else jsonb_build_array(old10, old15, old20) end,
        'new_shop', made_shop);

    exception when others then
      res := res || jsonb_build_object(
        'row', coalesce((rw->>'row')::int, n), 'ok', false,
        'error', SQLERRM, 'phone', nullif(trim(coalesce(rw->>'phone','')),''),
        'mill_email', lower(nullif(trim(coalesce(rw->>'mill_email','')),'')),
        'shop_name', nullif(trim(coalesce(rw->>'shop_name','')),''));
    end;
  end loop;

  return jsonb_build_object('committed', coalesce(p_commit,false), 'rows', res);
end $function$;

notify pgrst, 'reload schema';
