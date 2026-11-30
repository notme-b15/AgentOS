-- Dedicated-demo-project reset: this removes all agents, policies and activity.
-- TRUNCATE is not blocked by the append-only row trigger. Re-run seed.sql once afterwards.
truncate transactions, approvals, audit_log, policies, agents restart identity cascade;
