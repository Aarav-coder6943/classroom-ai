-- =====================================================================
-- 0005_grants.sql — role privileges for PostgREST access
-- RLS (0004) decides which ROWS a role sees; these grants decide WHETHER
-- the role may touch the table at all. Without them PostgREST returns
-- 42501 "permission denied" before policies are even evaluated.
-- `anon` intentionally receives no table access: every policy in 0004 is
-- `to authenticated`, and nothing unauthenticated reads the database.
-- =====================================================================

grant usage on schema public to authenticated, service_role;

grant select on all tables in schema public to authenticated, service_role;
grant insert, update, delete on all tables in schema public to authenticated, service_role;

grant usage, select on all sequences in schema public to authenticated, service_role;

-- Tables created by later migrations (run as `postgres`) get the same
-- privileges automatically.
alter default privileges in schema public
  grant select, insert, update, delete on tables to authenticated, service_role;
alter default privileges in schema public
  grant usage, select on sequences to authenticated, service_role;
