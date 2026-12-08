-- Handover protocols (פרוטוקולי מסירה): two new gd_records collections, ho_protocols and ho_templates.
-- They belong to the investments area, so members who see 'invest' see them and nobody else does.
-- Rollback: re-run gd_area_of from 20261119000001_gd_hardening.sql (the two collections then fall back to 'shared').
create or replace function gd_area_of(collection text) returns text language sql immutable set search_path = public as $$
  select case
    when collection in ('home_tasks','shopping','transactions','budgets','bills','maintenance','documents','events') then 'home'
    when collection in ('businesses','invoices','clients','biz_expenses','biz_tasks','integrations') then 'business'
    when collection in ('properties','tenants','leases','rent_payments','prop_tasks','photos','alert_rules','ho_protocols','ho_templates') then 'invest'
    when collection in ('wa_messages','wa_pending') then 'owner'
    else 'shared'  -- monitors, members, parameters, settings
  end $$;
