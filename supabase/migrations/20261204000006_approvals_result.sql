-- Generated from db/006_approvals_result.sql; edit the source file instead.
-- Phase 6: record approval outcomes and claim decisions atomically.
-- Apply after 005_ledger_helpers.sql.
alter table approvals
  add column if not exists result jsonb,
  add column if not exists note text;

-- `processing` is the compare-and-set claim state. It prevents two humans (or
-- a double-click) from executing the same approved purchase concurrently.
alter table approvals drop constraint if exists approvals_status_check;
alter table approvals add constraint approvals_status_check
  check (status in ('pending', 'processing', 'approved', 'denied'));

notify pgrst, 'reload schema';
