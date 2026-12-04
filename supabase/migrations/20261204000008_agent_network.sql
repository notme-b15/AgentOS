-- Generated from db/008_agent_network.sql; edit the source file instead.
-- Phase 13: owner-private specialist discovery and revocable scoped delegations.
-- Apply once after db/007_mission_usage.sql.

create table specialist_registry (
  agent_id text primary key references agents(id) on delete cascade,
  owner text not null,
  display_name text not null,
  category text not null check (category in ('stationery','computer_accessories','computers','furniture')),
  description text not null,
  verified_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

alter table specialist_registry enable row level security;
grant all on specialist_registry to service_role;
grant select on specialist_registry to authenticated;
create policy "owner reads private specialists" on specialist_registry
  for select to authenticated using (owner = (auth.jwt() ->> 'email'));

create table delegations (
  id uuid primary key,
  owner text not null,
  parent_agent_id text not null references agents(id) on delete cascade,
  specialist_agent_id text not null references agents(id) on delete cascade,
  mission_id uuid not null unique,
  task text not null,
  category text not null check (category in ('stationery','computer_accessories','computers','furniture')),
  scopes text[] not null,
  budget bigint not null check (budget > 0),
  max_quantity int not null check (max_quantity > 0),
  status text not null default 'active' check (status in ('active','revoked')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  check (parent_agent_id <> specialist_agent_id)
);
create index delegations_parent_active on delegations(parent_agent_id, status, expires_at);
create index delegations_specialist on delegations(specialist_agent_id, status, expires_at);

alter table delegations enable row level security;
grant all on delegations to service_role;
grant select on delegations to authenticated;
create policy "owner reads delegations" on delegations
  for select to authenticated using (owner = (auth.jwt() ->> 'email'));

create or replace function get_mission_usage(p_mission uuid, p_agent text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'spent', coalesce((select spent from mission_usage where mission_id = p_mission and agent_id = p_agent), 0),
    'quantity', coalesce((select quantity from mission_usage where mission_id = p_mission and agent_id = p_agent), 0)
  );
$$;
revoke execute on function get_mission_usage(uuid, text) from public, anon, authenticated;
grant execute on function get_mission_usage(uuid, text) to service_role;

notify pgrst, 'reload schema';
