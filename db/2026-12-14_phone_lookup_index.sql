-- Advance uploads look shops up by _norm_phone(phone) once per row; with no
-- index that was a full scan per row and large sheets hit the 8s timeout.
create index if not exists idx_profiles_norm_phone on public.profiles (public._norm_phone(phone));
analyze public.profiles;
