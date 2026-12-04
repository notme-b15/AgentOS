-- Generated from db/007_mission_usage.sql; edit the source file instead.
-- Phase 10: atomic cumulative spend and quantity reservations for mission passports.
-- Apply once after 006_approvals_result.sql.

create table mission_usage (
  mission_id uuid primary key,
  agent_id text not null references agents(id),
  budget_limit bigint not null check (budget_limit > 0),
  quantity_limit int not null check (quantity_limit > 0),
  expires_at timestamptz not null,
  spent bigint not null default 0 check (spent >= 0),
  quantity int not null default 0 check (quantity >= 0),
  created_at timestamptz not null default now()
);

alter table mission_usage enable row level security;

create or replace function reserve_mission_usage(
  p_mission uuid, p_agent text, p_amount bigint, p_quantity int,
  p_budget bigint, p_max_quantity int, p_expires_at timestamptz
) returns text language plpgsql security definer set search_path = public as $$
declare v_row mission_usage%rowtype;
begin
  if p_amount <= 0 or p_quantity <= 0 or p_budget <= 0 or p_max_quantity <= 0 then
    return 'mismatch';
  end if;

  insert into mission_usage(mission_id, agent_id, budget_limit, quantity_limit, expires_at)
  values (p_mission, p_agent, p_budget, p_max_quantity, p_expires_at)
  on conflict (mission_id) do nothing;

  select * into v_row from mission_usage where mission_id = p_mission for update;
  if not found or v_row.agent_id <> p_agent or v_row.budget_limit <> p_budget
     or v_row.quantity_limit <> p_max_quantity or v_row.expires_at <> p_expires_at then
    return 'mismatch';
  end if;
  if now() >= v_row.expires_at then return 'expired'; end if;
  if v_row.quantity + p_quantity > v_row.quantity_limit then return 'quantity'; end if;
  if v_row.spent + p_amount > v_row.budget_limit then return 'budget'; end if;

  update mission_usage set spent = spent + p_amount, quantity = quantity + p_quantity
   where mission_id = p_mission;
  return 'ok';
end $$;

revoke execute on function reserve_mission_usage(uuid, text, bigint, int, bigint, int, timestamptz)
  from public, anon, authenticated;
grant execute on function reserve_mission_usage(uuid, text, bigint, int, bigint, int, timestamptz)
  to service_role;

notify pgrst, 'reload schema';
