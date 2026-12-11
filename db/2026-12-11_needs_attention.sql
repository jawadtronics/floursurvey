-- Needs Attention: shops whose zone in an imported list disagrees with the
-- zone they already have. Nothing is moved automatically — each one waits
-- here until a Super Admin or the district's DFC chooses to move it or keep it.
--
-- Additive only: one new table, one view, one function. No existing row is
-- changed by this file.

create table if not exists zone_suggestions (
  id             uuid primary key default gen_random_uuid(),
  profile_id     uuid not null references profiles(id) on delete cascade,
  current_zone   text,                 -- the zone it had when flagged
  suggested_zone text not null,        -- the zone the list gives
  source         text not null,        -- e.g. 'Final LHR-II.xlsx'
  created_by     uuid references profiles(id),
  created_at     timestamptz not null default now(),
  resolved_at    timestamptz,
  resolved_by    uuid references profiles(id),
  resolution     text,
  constraint zone_suggestions_resolution check (
    (resolved_at is null and resolution is null and resolved_by is null)
    or (resolved_at is not null and resolution in ('moved','kept'))
  )
);
-- At most one open question per shop.
create unique index if not exists zone_suggestions_one_open
  on zone_suggestions(profile_id) where resolved_at is null;

alter table zone_suggestions enable row level security;  -- read only through the view below

-- Open suggestions the caller may act on: everything for a Super Admin, their
-- own district for a DFC, their supervised districts for a Supervisor.
create or replace view v_zone_suggestions as
select s.id, s.profile_id, s.current_zone, s.suggested_zone, s.source, s.created_at,
       p.full_name, p.shop_name, p.phone, p.cnic, p.district, p.zone as zone_now,
       p.is_active
  from zone_suggestions s
  join profiles p on p.id = s.profile_id
 where s.resolved_at is null
   and (   coalesce(my_role()::text,'') = 'super_admin'
        or (coalesce(my_role()::text,'') = 'dfc' and p.district = my_district())
        or (coalesce(my_role()::text,'') = 'supervisor'
            and p.district = any(coalesce(my_supervision_districts(), '{}'))));

revoke all on v_zone_suggestions from anon;
grant select on v_zone_suggestions to authenticated;

-- Move the shop to the suggested zone, or keep it where it is.
create or replace function resolve_zone_suggestion(p_id uuid, p_move boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare s zone_suggestions; p profiles; caller text; my_d text;
begin
  caller := coalesce(my_role()::text, '');
  select * into s from zone_suggestions where id = p_id and resolved_at is null for update;
  if s.id is null then raise exception 'This item has already been dealt with'; end if;
  select * into p from profiles where id = s.profile_id;

  if caller = 'super_admin' then
    null;
  elsif caller = 'dfc' then
    my_d := my_district();
    if p.district is distinct from my_d then raise exception 'Not authorised'; end if;
  else
    raise exception 'Not authorised';
  end if;

  if p_move then
    if not _zone_assignable(s.suggested_zone, p.district, '{}') then
      raise exception 'Zone % is not an active zone of %', s.suggested_zone, p.district;
    end if;
    update profiles set zone = s.suggested_zone where id = p.id;
    insert into profile_notes(profile_id, note, kind, created_by)
    values (p.id, format('Zone changed from %s to %s, as given in %s.',
                         coalesce(p.zone, 'none'), s.suggested_zone, s.source),
            'zone', auth.uid());
  end if;

  update zone_suggestions
     set resolved_at = now(), resolved_by = auth.uid(),
         resolution = case when p_move then 'moved' else 'kept' end
   where id = s.id;

  insert into audit_log(actor_id, actor_type, action, entity, entity_id, meta)
  values (auth.uid(), 'user', 'resolve_zone_suggestion', 'profiles', p.id,
          jsonb_build_object('from', p.zone, 'suggested', s.suggested_zone,
                             'moved', p_move, 'source', s.source));
end $$;

revoke all on function resolve_zone_suggestion(uuid, boolean) from public, anon;
grant execute on function resolve_zone_suggestion(uuid, boolean) to authenticated;
