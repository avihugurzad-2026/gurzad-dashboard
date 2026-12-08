-- Owner-chosen protection (2026-12-08): which collections need the second verification.
-- Before this, tenant_docs and tenant_private were hard coded (gd_is_sensitive). Now each workspace has a row in
-- gd_security_policy with the list of locked collections; no row = those two (same as before). Server only table:
-- the app reads and changes it through /api/mfa (changing needs the owner + a verified session).
-- Touches only gd_ objects. Rollback: re-create the gd_rec_sensitive_* and gd_tenant_docs_* policies from
-- 20261208000003_gd_security.sql and drop gd_locked() and gd_security_policy.

create table if not exists gd_security_policy (
  workspace_id  uuid primary key references gd_workspaces(id) on delete cascade,
  locked        text[] not null default array['tenant_docs','tenant_private'],  -- collection names
  mask_amounts  boolean not null default false,
  updated_at    timestamptz not null default now(),
  updated_by    uuid references auth.users(id) on delete set null
);
alter table gd_security_policy enable row level security;  -- no policies: server only
revoke all on table gd_security_policy from anon, authenticated;

create or replace function gd_locked(ws uuid, collection text) returns boolean language sql stable security definer set search_path = public as $$
  select collection = any(coalesce((select p.locked from gd_security_policy p where p.workspace_id = ws), array['tenant_docs','tenant_private'])) $$;
revoke execute on function gd_locked(uuid, text) from anon, public;
grant execute on function gd_locked(uuid, text) to authenticated;

drop policy if exists gd_rec_sensitive_read on gd_records;
create policy gd_rec_sensitive_read on gd_records as restrictive for select to authenticated
  using (not gd_locked(workspace_id, collection) or (select gd_elevated()));
drop policy if exists gd_rec_sensitive_insert on gd_records;
create policy gd_rec_sensitive_insert on gd_records as restrictive for insert to authenticated
  with check (not gd_locked(workspace_id, collection) or (select gd_elevated()));
drop policy if exists gd_rec_sensitive_update on gd_records;
create policy gd_rec_sensitive_update on gd_records as restrictive for update to authenticated
  using (not gd_locked(workspace_id, collection) or (select gd_elevated())) with check (not gd_locked(workspace_id, collection) or (select gd_elevated()));
drop policy if exists gd_rec_sensitive_delete on gd_records;
create policy gd_rec_sensitive_delete on gd_records as restrictive for delete to authenticated
  using (not gd_locked(workspace_id, collection) or (select gd_elevated()));

-- tenant document files follow the 'tenant_docs' choice (policies scoped to our bucket; other apps untouched)
drop policy if exists gd_tenant_docs_read on storage.objects;
create policy gd_tenant_docs_read on storage.objects for select to authenticated
  using (bucket_id = 'gd-tenant-docs' and gd_can_read(((storage.foldername(name))[1])::uuid, 'tenant_docs')
         and (not gd_locked(((storage.foldername(name))[1])::uuid, 'tenant_docs') or (select gd_elevated())));
drop policy if exists gd_tenant_docs_write on storage.objects;
create policy gd_tenant_docs_write on storage.objects for insert to authenticated
  with check (bucket_id = 'gd-tenant-docs' and gd_can_write(((storage.foldername(name))[1])::uuid, 'tenant_docs')
              and (not gd_locked(((storage.foldername(name))[1])::uuid, 'tenant_docs') or (select gd_elevated())));
drop policy if exists gd_tenant_docs_delete on storage.objects;
create policy gd_tenant_docs_delete on storage.objects for delete to authenticated
  using (bucket_id = 'gd-tenant-docs' and gd_can_write(((storage.foldername(name))[1])::uuid, 'tenant_docs')
         and (not gd_locked(((storage.foldername(name))[1])::uuid, 'tenant_docs') or (select gd_elevated())));
