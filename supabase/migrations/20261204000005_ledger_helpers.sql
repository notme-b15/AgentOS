-- Generated from db/005_ledger_helpers.sql; edit the source file instead.
-- Phase 3: ledger helpers. Run once in the SQL Editor, after 001-004.
-- "Daily" budget now means the Indian calendar day (resets at midnight IST).

create or replace function budget_day_start() returns timestamptz
language sql stable as $$
  select date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
$$;

create or replace function spent_today(p_agent text) returns bigint
language sql stable security definer set search_path = public as $$
  select coalesce(sum(amount), 0)::bigint from transactions
   where agent_id = p_agent and status = 'approved'
     and created_at >= budget_day_start();
$$;

-- Same signature as in 003, so existing privileges are kept. Only the day boundary changes.
create or replace function reserve_spend(
  p_agent text, p_amount bigint, p_merchant text, p_budget bigint
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_spent bigint; v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext(p_agent));       -- per-agent lock
  select coalesce(sum(amount), 0) into v_spent from transactions
   where agent_id = p_agent and status = 'approved'
     and created_at >= budget_day_start();
  if v_spent + p_amount > p_budget then
    return null;                                           -- over budget
  end if;
  insert into transactions(agent_id, amount, merchant, status)
  values (p_agent, p_amount, p_merchant, 'approved') returning id into v_id;
  return v_id;
end $$;

revoke execute on function spent_today(text) from public, anon, authenticated;
grant  execute on function spent_today(text) to service_role;

notify pgrst, 'reload schema';
