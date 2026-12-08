-- Security hardening + step-up verification (2026-12-08). Touches only gd_ objects (the Supabase project is shared).
--
-- 1) Sensitive records (tenant ID numbers and details, tenant/property document files) need a recent second
--    verification on THIS session: a passkey (Face ID / Touch ID), an authenticator-app code, or an email code.
--    The server writes gd_elevations (user + Supabase session id + expiry) after a successful check, and the
--    database itself refuses those rows and files without it, so the rule also holds outside the app.
-- 2) gd_area_of fails closed: a collection that is not listed belongs to the owner only (it was "shared" before,
--    which let every invited member read the Meta reports, WhatsApp reminders and agent state).
-- 3) Tenant ID numbers, birth dates and ID details move out of 'tenants' (readable by anyone with the investments
--    area) into 'tenant_private' (owner + verification). Nothing is dropped: the same values are copied first.
-- 4) Signed-out visitors (anon) lose every privilege on the integration tables too.
--
-- Rollback: re-run gd_area_of and the gd_tenant_docs_* policies from 20261208000002_gd_tenant_docs.sql; drop the
-- gd_rec_sensitive_* policies, gd_elevated(), gd_is_sensitive() and the gd_mfa_* / gd_elevations / gd_security_log
-- tables; copy id_number/birth_date/id_details from 'tenant_private' back into the matching 'tenants' rows.

-- ---------- factors, challenges, elevations, audit log (server only, except reading your own log) ----------
create table if not exists gd_mfa_factors (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users(id) on delete cascade,
  kind          text not null check (kind in ('totp','passkey')),
  label         text not null default '',
  secret_enc    text,                 -- totp: AES-256-GCM encrypted secret
  last_step     bigint not null default 0, -- totp: last accepted 30 s step (no replay)
  credential_id text unique,          -- passkey (base64url)
  public_key    text,                 -- passkey (base64url COSE key)
  counter       bigint not null default 0,
  transports    text[],
  rp_id         text,
  created_at    timestamptz not null default now(),
  last_used_at  timestamptz
);
create index if not exists idx_gd_mfa_factors_user on gd_mfa_factors (user_id);

create table if not exists gd_mfa_challenges (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid references auth.users(id) on delete cascade, -- null for a passkey sign-in (user not known yet)
  kind        text not null,          -- email | totp-setup | passkey-reg | passkey-auth | passkey-login
  challenge   text,                   -- WebAuthn challenge, or encrypted pending TOTP secret
  code_hash   text,                   -- email code (HMAC)
  attempts    int not null default 0,
  expires_at  timestamptz not null,
  used_at     timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists idx_gd_mfa_challenges_user on gd_mfa_challenges (user_id, created_at desc);

create table if not exists gd_elevations (
  user_id     uuid not null references auth.users(id) on delete cascade,
  session_id  uuid not null,
  method      text not null,
  expires_at  timestamptz not null,
  created_at  timestamptz not null default now(),
  primary key (user_id, session_id)
);

create table if not exists gd_security_log (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid references auth.users(id) on delete cascade,
  event       text not null,
  ok          boolean not null default true,
  detail      jsonb not null default '{}',
  ip          text,
  user_agent  text,
  created_at  timestamptz not null default now()
);
create index if not exists idx_gd_security_log_user on gd_security_log (user_id, created_at desc);

alter table gd_mfa_factors    enable row level security;  -- no policies: server only (secrets live here)
alter table gd_mfa_challenges enable row level security;  -- no policies: server only
alter table gd_elevations     enable row level security;  -- no policies: server only
alter table gd_security_log   enable row level security;
drop policy if exists gd_seclog_read on gd_security_log;
create policy gd_seclog_read on gd_security_log for select to authenticated using (user_id = (select auth.uid()));
revoke all on table gd_mfa_factors, gd_mfa_challenges, gd_elevations from anon, authenticated;
revoke all on table gd_security_log from anon;
revoke insert, update, delete, truncate on table gd_security_log from authenticated;

-- ---------- is this session verified right now? ----------
create or replace function gd_elevated() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select auth.jwt()->>'aal') = 'aal2', false)
      or exists (select 1 from gd_elevations e
                  where e.user_id = (select auth.uid())
                    and e.session_id::text = (select auth.jwt()->>'session_id')
                    and e.expires_at > now()) $$;
create or replace function gd_is_sensitive(collection text) returns boolean language sql immutable set search_path = public as $$
  select collection in ('tenant_docs','tenant_private') $$;
revoke execute on function gd_elevated() from anon, public;
grant execute on function gd_elevated() to authenticated;

-- ---------- areas: fail closed ----------
create or replace function gd_area_of(collection text) returns text language sql immutable set search_path = public as $$
  select case
    when collection in ('home_tasks','shopping','transactions','budgets','bills','maintenance','documents','events') then 'home'
    when collection in ('businesses','invoices','clients','biz_expenses','biz_tasks','integrations',
                        'meta_snapshots','meta_agent_logs','meta_agent_reviews','meta_rec_states','meta_ad_accounts') then 'business'
    when collection in ('properties','tenants','leases','rent_payments','prop_tasks','photos','alert_rules','ho_protocols','ho_templates') then 'invest'
    when collection in ('monitors','members','parameters','settings','sys_heartbeat') then 'shared'
    else 'owner'  -- wa_messages, wa_pending, wa_meta, wa_reminders, meta_wa_schedule, farm_nonces, tenant_docs, tenant_private, and anything new
  end $$;

-- ---------- records: sensitive collections need a verified session (restrictive = ANDed with the other policies) ----------
drop policy if exists gd_rec_sensitive_read on gd_records;
create policy gd_rec_sensitive_read on gd_records as restrictive for select to authenticated
  using (not gd_is_sensitive(collection) or (select gd_elevated()));
drop policy if exists gd_rec_sensitive_insert on gd_records;
create policy gd_rec_sensitive_insert on gd_records as restrictive for insert to authenticated
  with check (not gd_is_sensitive(collection) or (select gd_elevated()));
drop policy if exists gd_rec_sensitive_update on gd_records;
create policy gd_rec_sensitive_update on gd_records as restrictive for update to authenticated
  using (not gd_is_sensitive(collection) or (select gd_elevated())) with check (not gd_is_sensitive(collection) or (select gd_elevated()));
drop policy if exists gd_rec_sensitive_delete on gd_records;
create policy gd_rec_sensitive_delete on gd_records as restrictive for delete to authenticated
  using (not gd_is_sensitive(collection) or (select gd_elevated()));

-- ---------- tenant document files: same rule (policies are scoped to our bucket, so other apps are untouched) ----------
drop policy if exists gd_tenant_docs_read on storage.objects;
create policy gd_tenant_docs_read on storage.objects for select to authenticated
  using (bucket_id = 'gd-tenant-docs' and gd_can_read(((storage.foldername(name))[1])::uuid, 'tenant_docs') and (select gd_elevated()));
drop policy if exists gd_tenant_docs_write on storage.objects;
create policy gd_tenant_docs_write on storage.objects for insert to authenticated
  with check (bucket_id = 'gd-tenant-docs' and gd_can_write(((storage.foldername(name))[1])::uuid, 'tenant_docs') and (select gd_elevated()));
drop policy if exists gd_tenant_docs_delete on storage.objects;
create policy gd_tenant_docs_delete on storage.objects for delete to authenticated
  using (bucket_id = 'gd-tenant-docs' and gd_can_write(((storage.foldername(name))[1])::uuid, 'tenant_docs') and (select gd_elevated()));

-- ---------- move tenant ID details into the protected collection (copy, then clear; nothing is lost) ----------
insert into gd_records (id, workspace_id, collection, data)
select 'tp-' || t.id, t.workspace_id, 'tenant_private',
       jsonb_strip_nulls(jsonb_build_object('tenant_id', t.id, 'property_id', t.data->'property_id',
         'id_number', t.data->'id_number', 'birth_date', t.data->'birth_date', 'id_details', t.data->'id_details'))
  from gd_records t
 where t.collection = 'tenants' and (t.data ?| array['id_number','birth_date','id_details'])
on conflict (id) do update set data = gd_records.data || excluded.data;
update gd_records set data = data - 'id_number' - 'birth_date' - 'id_details'
 where collection = 'tenants' and (data ?| array['id_number','birth_date','id_details'])
   and exists (select 1 from gd_records p where p.id = 'tp-' || gd_records.id and p.collection = 'tenant_private');

-- ---------- signed-out visitors: no privileges on any dashboard table (incl. ones created after 2026-11-19) ----------
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'public' and tablename like 'gd\_%' loop
    execute format('revoke all on table public.%I from anon', t);
  end loop;
end $$;
revoke execute on function gd_touch_updated_at() from anon, public;
