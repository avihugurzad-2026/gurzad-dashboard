-- Tenant document file (ID, payslips, guarantors, securities): owner-only, in its own private bucket.
-- Records: gd_records collection 'tenant_docs' → area 'owner' (nobody's areas list holds it, so only the owner and the server).
-- Files: bucket gd-tenant-docs, path <workspace_id>/<property_id>/<tenant_id>/<uuid>.<ext>.
-- Rollback: re-run gd_area_of from 20261208000001_gd_handover.sql; drop the three gd_tenant_docs_* policies; empty and delete the bucket.
create or replace function gd_area_of(collection text) returns text language sql immutable set search_path = public as $$
  select case
    when collection in ('home_tasks','shopping','transactions','budgets','bills','maintenance','documents','events') then 'home'
    when collection in ('businesses','invoices','clients','biz_expenses','biz_tasks','integrations') then 'business'
    when collection in ('properties','tenants','leases','rent_payments','prop_tasks','photos','alert_rules','ho_protocols','ho_templates') then 'invest'
    when collection in ('wa_messages','wa_pending','tenant_docs') then 'owner'
    else 'shared'  -- monitors, members, parameters, settings
  end $$;

insert into storage.buckets (id, name, public, file_size_limit) values ('gd-tenant-docs', 'gd-tenant-docs', false, 26214400) on conflict (id) do nothing;

create policy gd_tenant_docs_read on storage.objects for select to authenticated
  using (bucket_id = 'gd-tenant-docs' and gd_can_read(((storage.foldername(name))[1])::uuid, 'tenant_docs'));
create policy gd_tenant_docs_write on storage.objects for insert to authenticated
  with check (bucket_id = 'gd-tenant-docs' and gd_can_write(((storage.foldername(name))[1])::uuid, 'tenant_docs'));
create policy gd_tenant_docs_delete on storage.objects for delete to authenticated
  using (bucket_id = 'gd-tenant-docs' and gd_can_write(((storage.foldername(name))[1])::uuid, 'tenant_docs'));
