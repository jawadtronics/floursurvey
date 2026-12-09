-- ============================================================================
-- 2026-12-09  Public (no sign-in) advance pages
-- ============================================================================
-- A Super Admin mints a share link scoped to chosen districts and zones, with
-- an expiry (or none) and a PIN. Anyone with the link sees TODAY's expected
-- advances for that scope, grouped by zone. Looking at any other date needs
-- the PIN.
--
-- Nothing is readable through the normal views: an anonymous visitor has no
-- `my_role()`, so every existing policy already refuses them. These pages are
-- served only by the two SECURITY DEFINER functions below, which take the
-- token as their key and apply the link's own scope.
-- ============================================================================

create table if not exists public_links (
  id          uuid primary key default gen_random_uuid(),
  token       text not null unique,
  label       text not null,
  -- Empty array means "no restriction at this level".
  districts   text[] not null default '{}',
  zones       text[] not null default '{}',
  -- Plain text on purpose: the Super Admin has to read it back to pass it on
  -- to whoever uses the link. It gates a date picker on already-public
  -- distribution figures, it is not an account credential.
  pin         text not null,
  -- NULL = never expires.
  expires_on  date,
  is_active   boolean not null default true,
  created_by  uuid references profiles(id),
  created_at  timestamptz not null default now(),
  constraint public_links_pin_format check (pin ~ '^[0-9]{4,8}$'),
  constraint public_links_label_len check (length(btrim(label)) >= 3)
);

alter table public_links enable row level security;
-- No policies: every read and write goes through the functions below.

create index if not exists idx_public_links_token on public_links(token);

-- --------------------------------------------------------------- helpers

create or replace function _public_link_token()
returns text language sql volatile set search_path to 'public','extensions' as $$
  select encode(extensions.gen_random_bytes(12), 'hex');
$$;

/** The link, if it is usable right now. NULL when unknown, off or expired. */
create or replace function _public_link(p_token text)
returns public_links language sql stable security definer set search_path to 'public' as $$
  select l.* from public_links l
  where l.token = p_token
    and l.is_active
    and (l.expires_on is null or l.expires_on >= karachi_today());
$$;

-- ------------------------------------------------- what the page needs first

/**
 * Opening call for a public page: says whether the link works and what it
 * covers. Never returns the PIN.
 */
create or replace function public_link_open(p_token text)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare l public_links; raw public_links;
begin
  select * into raw from public_links where token = p_token;
  if raw.id is null then
    return jsonb_build_object('ok', false, 'reason', 'unknown');
  end if;
  if not raw.is_active then
    return jsonb_build_object('ok', false, 'reason', 'disabled');
  end if;
  if raw.expires_on is not null and raw.expires_on < karachi_today() then
    return jsonb_build_object('ok', false, 'reason', 'expired',
                              'expires_on', raw.expires_on);
  end if;
  l := raw;
  return jsonb_build_object(
    'ok', true,
    'label', l.label,
    'districts', to_jsonb(l.districts),
    'zones', to_jsonb(l.zones),
    'expires_on', l.expires_on,
    'today', karachi_today()
  );
end $$;

-- ------------------------------------------------------------- the rows

/**
 * Expected advances for one day, inside the link's districts/zones, with the
 * survey photo for shops that have been visited.
 *
 * Today needs no PIN. Any other date does — that is the whole point of the
 * PIN, so a shared link cannot be walked back through history by anyone who
 * happens to receive it.
 */
create or replace function public_link_rows(
  p_token text,
  p_date date default null,
  p_pin text default null
) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare l public_links; d date; res jsonb;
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

  return jsonb_build_object('ok', true, 'date', d, 'rows', res);
end $$;

revoke all on function public_link_open(text) from public;
revoke all on function public_link_rows(text, date, text) from public;
grant execute on function public_link_open(text) to anon, authenticated;
grant execute on function public_link_rows(text, date, text) to anon, authenticated;
revoke all on function _public_link(text) from public, anon, authenticated;

-- ============================================================ management

/** Every link, for the Super Admin's tab. PIN included: he has to share it. */
create or replace view v_public_links as
  select l.id, l.token, l.label, l.districts, l.zones, l.pin, l.expires_on,
         l.is_active, l.created_at, cb.full_name as created_by_name,
         (l.expires_on is not null and l.expires_on < karachi_today()) as is_expired
  from public_links l
  left join profiles cb on cb.id = l.created_by
  where my_role() = 'super_admin';

create or replace function admin_create_public_link(
  p_label text, p_districts text[], p_zones text[], p_pin text, p_expires_on date
) returns text language plpgsql security definer set search_path to 'public' as $$
declare t text;
begin
  if coalesce(my_role()::text, '') <> 'super_admin' then
    raise exception 'Only a Super Admin can create public links';
  end if;
  t := _public_link_token();
  insert into public_links(token, label, districts, zones, pin, expires_on, created_by)
  values (t, btrim(p_label), coalesce(p_districts,'{}'), coalesce(p_zones,'{}'),
          btrim(p_pin), p_expires_on, auth.uid());
  insert into audit_log(actor_id, actor_type, action, entity, entity_id, meta)
  values (auth.uid(), 'user', 'create_public_link', 'public_links', null,
          jsonb_build_object('label', p_label, 'districts', to_jsonb(p_districts),
                             'zones', to_jsonb(p_zones), 'expires_on', p_expires_on));
  return t;
end $$;

create or replace function admin_update_public_link(
  p_id uuid, p_label text, p_districts text[], p_zones text[],
  p_pin text, p_expires_on date
) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if coalesce(my_role()::text, '') <> 'super_admin' then
    raise exception 'Only a Super Admin can change public links';
  end if;
  update public_links set
    label = btrim(p_label),
    districts = coalesce(p_districts,'{}'),
    zones = coalesce(p_zones,'{}'),
    pin = btrim(p_pin),
    expires_on = p_expires_on
  where id = p_id;
  if not found then raise exception 'Link not found'; end if;
end $$;

create or replace function admin_set_public_link_active(p_id uuid, p_active boolean)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if coalesce(my_role()::text, '') <> 'super_admin' then
    raise exception 'Only a Super Admin can enable or disable public links';
  end if;
  update public_links set is_active = coalesce(p_active, true) where id = p_id;
  if not found then raise exception 'Link not found'; end if;
end $$;
