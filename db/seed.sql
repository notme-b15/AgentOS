-- Optional demo data. Safe to run repeatedly; this file is not part of bootstrap.sql.
-- Demo policy: Rs 5,000 per transaction, Rs 15,000 per day, approval above Rs 4,000.

insert into agents (id, name, owner) values
  ('agent_shop_01',   'Shopping Agent', 'owner@example.com'),
  ('agent_travel_01', 'Travel Agent',   'owner@example.com')
on conflict (id) do nothing;

insert into policies (agent_id, scopes, max_per_txn, daily_budget, approval_threshold) values
  ('agent_shop_01',   array['search_products','purchase','check_budget'], 500000, 1500000, 400000),
  ('agent_travel_01', array['check_budget'],                              300000,  600000, 200000)
on conflict (agent_id) do nothing;

-- History from earlier days (so today's budget starts clean)
insert into transactions (id, agent_id, amount, merchant, status, created_at)
select '00000000-0000-4000-8000-000000000001', 'agent_shop_01', 50000, 'Campus Store', 'approved', now() - interval '2 days'
where not exists (
  select 1 from transactions where agent_id = 'agent_shop_01' and amount = 50000
    and merchant = 'Campus Store' and status = 'approved'
)
on conflict (id) do nothing;

-- Audit history goes through append_audit so the hash chain stays valid. The
-- legacy payload checks also prevent duplicates if an older seed.sql was already run.
select append_audit('agent_shop_01', 'purchase', 'allowed', 'ok',
  '{"product_id":"p_notebook","amount":50000,"seed_key":"demo_notebook_purchase_v1"}'::jsonb)
where not exists (
  select 1 from audit_log where agent_id = 'agent_shop_01' and action = 'purchase' and reason = 'ok'
    and payload->>'product_id' = 'p_notebook' and payload->>'amount' = '50000'
);
select append_audit('agent_shop_01', 'purchase', 'blocked', 'exceeds_per_txn_limit',
  '{"product_id":"p_monitor","detail":"800000 > 500000","seed_key":"demo_monitor_denial_v1"}'::jsonb)
where not exists (
  select 1 from audit_log where agent_id = 'agent_shop_01' and action = 'purchase'
    and reason = 'exceeds_per_txn_limit' and payload->>'product_id' = 'p_monitor'
);
select append_audit('agent_travel_01', 'search_products', 'blocked', 'action_not_permitted',
  '{"seed_key":"demo_travel_scope_denial_v1"}'::jsonb)
where not exists (
  select 1 from audit_log where agent_id = 'agent_travel_01' and action = 'search_products'
    and decision = 'blocked' and reason = 'action_not_permitted'
);
