-- Generated from db/009_organization_workspaces.sql; edit the source file instead.
-- Phase 19: organization ownership, memberships, roles, and tenant RLS.

create table organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 120),
  legacy_owner_email text unique,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table organization_memberships (
  organization_id uuid not null references organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('operator', 'approver', 'admin')),
  created_at timestamptz not null default now(),
  primary key (organization_id, user_id)
);

-- Backfill one workspace per existing agent owner, preserving existing demo access.
insert into organizations(name, legacy_owner_email, created_by)
select initcap(split_part(lower(a.owner), '@', 1)) || ' workspace', lower(a.owner),
       (select u.id from auth.users u where lower(u.email) = lower(a.owner) order by u.created_at limit 1)
from (select distinct owner from agents where owner <> '') a
on conflict (legacy_owner_email) do nothing;

insert into organization_memberships(organization_id, user_id, role)
select o.id, u.id, 'admin'
from organizations o
join auth.users u on lower(u.email) = o.legacy_owner_email
where o.legacy_owner_email is not null
on conflict (organization_id, user_id) do nothing;

alter table agents add column organization_id uuid references organizations(id);
update agents a set organization_id = o.id
from organizations o where lower(a.owner) = o.legacy_owner_email;
alter table agents alter column organization_id set not null;
create index agents_organization on agents(organization_id, created_at desc);

alter table policies add column organization_id uuid references organizations(id);
update policies p set organization_id = a.organization_id from agents a where a.id = p.agent_id;
alter table policies alter column organization_id set not null;

alter table transactions add column organization_id uuid references organizations(id);
update transactions t set organization_id = a.organization_id from agents a where a.id = t.agent_id;
alter table transactions alter column organization_id set not null;

alter table approvals add column organization_id uuid references organizations(id);
update approvals p set organization_id = a.organization_id from agents a where a.id = p.agent_id;
alter table approvals alter column organization_id set not null;

alter table audit_log add column organization_id uuid references organizations(id);
-- Legacy audit rows need workspace tags. organization_id is not part of audit_hash,
-- so this metadata backfill preserves the existing hash chain. Temporarily disable
-- only the append-only trigger inside this migration transaction.
alter table audit_log disable trigger audit_no_mutation;
update audit_log l set organization_id = a.organization_id from agents a where a.id = l.agent_id;
alter table audit_log enable trigger audit_no_mutation;
create index audit_log_organization_id on audit_log(organization_id, id desc);

alter table mission_usage add column organization_id uuid references organizations(id);
update mission_usage u set organization_id = a.organization_id from agents a where a.id = u.agent_id;
alter table mission_usage alter column organization_id set not null;

alter table specialist_registry add column organization_id uuid references organizations(id);
update specialist_registry s set organization_id = a.organization_id from agents a where a.id = s.agent_id;
alter table specialist_registry alter column organization_id set not null;

alter table delegations add column organization_id uuid references organizations(id);
update delegations d set organization_id = a.organization_id from agents a where a.id = d.parent_agent_id;
alter table delegations alter column organization_id set not null;
create index delegations_organization on delegations(organization_id, created_at desc);

-- Preserve the existing write paths while deriving tenant identity from the owning agent.
create or replace function set_agent_organization_id() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_organization_id uuid;
begin
  select organization_id into v_organization_id from agents where id = new.agent_id;
  if v_organization_id is null then
    raise exception 'organization could not be resolved for agent-owned row';
  end if;
  new.organization_id := v_organization_id;
  return new;
end $$;
revoke execute on function set_agent_organization_id() from public, anon, authenticated;

create or replace function set_delegation_organization_id() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_organization_id uuid;
begin
  select organization_id into v_organization_id from agents where id = new.parent_agent_id;
  if v_organization_id is null then
    raise exception 'organization could not be resolved for delegation parent';
  end if;
  new.organization_id := v_organization_id;
  return new;
end $$;
revoke execute on function set_delegation_organization_id() from public, anon, authenticated;

-- Allow organization-only audit events (for example, membership role changes).
drop function append_audit(text, text, text, text, jsonb);
create function append_audit(
  p_agent text, p_action text, p_decision text, p_reason text, p_payload jsonb,
  p_organization_id uuid default null
) returns audit_log language plpgsql security definer set search_path = public as $$
declare
  v_prev text;
  v_ts timestamptz := now();
  v_organization_id uuid := p_organization_id;
  v_row audit_log;
begin
  perform pg_advisory_xact_lock(727001);
  if v_organization_id is null and p_agent is not null then
    select organization_id into v_organization_id from agents where id = p_agent;
  end if;
  select hash into v_prev from audit_log order by id desc limit 1;
  v_prev := coalesce(v_prev, 'GENESIS');
  insert into audit_log(agent_id, organization_id, action, decision, reason, payload, created_at, prev_hash, hash)
  values (p_agent, v_organization_id, p_action, p_decision, p_reason, p_payload, v_ts, v_prev,
          audit_hash(v_prev, p_agent, p_action, p_decision, p_reason, p_payload, v_ts))
  returning * into v_row;
  return v_row;
end $$;
revoke execute on function append_audit(text, text, text, text, jsonb, uuid) from public, anon, authenticated;
grant execute on function append_audit(text, text, text, text, jsonb, uuid) to service_role;

create trigger policies_set_organization before insert or update on policies
for each row execute function set_agent_organization_id();
create trigger transactions_set_organization before insert or update on transactions
for each row execute function set_agent_organization_id();
create trigger approvals_set_organization before insert or update on approvals
for each row execute function set_agent_organization_id();
create trigger audit_log_set_organization before insert or update on audit_log
for each row when (new.agent_id is not null) execute function set_agent_organization_id();
create trigger mission_usage_set_organization before insert or update on mission_usage
for each row execute function set_agent_organization_id();
create trigger specialist_registry_set_organization before insert or update on specialist_registry
for each row execute function set_agent_organization_id();
create trigger delegations_set_organization before insert or update on delegations
for each row execute function set_delegation_organization_id();

-- Authenticated API users get a private workspace on first use. This is service-role only.
create or replace function ensure_default_organization(p_user_id uuid, p_email text)
returns uuid language plpgsql security definer set search_path = public, auth as $$
declare v_organization_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));
  select organization_id into v_organization_id from organization_memberships
    where user_id = p_user_id order by created_at limit 1;
  if v_organization_id is not null then return v_organization_id; end if;

  -- A legacy owner may not have had a Supabase Auth user when this migration ran.
  select id into v_organization_id from organizations
    where legacy_owner_email = lower(p_email) limit 1;
  if v_organization_id is not null then
    insert into organization_memberships(organization_id, user_id, role)
    values (v_organization_id, p_user_id, 'admin')
    on conflict (organization_id, user_id) do nothing;
    return v_organization_id;
  end if;

  insert into organizations(name, created_by)
  values (coalesce(nullif(trim(split_part(p_email, '@', 1)), ''), 'My') || ' workspace', p_user_id)
  returning id into v_organization_id;
  insert into organization_memberships(organization_id, user_id, role)
  values (v_organization_id, p_user_id, 'admin');
  return v_organization_id;
end $$;
revoke execute on function ensure_default_organization(uuid, text) from public, anon, authenticated;
grant execute on function ensure_default_organization(uuid, text) to service_role;

create or replace function is_organization_member(p_organization_id uuid)
returns boolean language sql stable security definer set search_path = public, auth as $$
  select exists (select 1 from organization_memberships
    where organization_id = p_organization_id and user_id = auth.uid());
$$;
revoke execute on function is_organization_member(uuid) from public, anon;
grant execute on function is_organization_member(uuid) to authenticated, service_role;

alter table organizations enable row level security;
alter table organization_memberships enable row level security;
grant all on organizations, organization_memberships to service_role;
grant select on organizations, organization_memberships to authenticated;

drop policy if exists "read agents" on agents;
drop policy if exists "read policies" on policies;
drop policy if exists "read transactions" on transactions;
drop policy if exists "read approvals" on approvals;
drop policy if exists "read audit" on audit_log;
drop policy if exists "owner reads private specialists" on specialist_registry;
drop policy if exists "owner reads delegations" on delegations;

create policy "members read organizations" on organizations for select to authenticated
  using (is_organization_member(id));
create policy "members read memberships" on organization_memberships for select to authenticated
  using (is_organization_member(organization_id));

create policy "members read agents" on agents for select to authenticated
  using (is_organization_member(organization_id));
create policy "members read policies" on policies for select to authenticated
  using (is_organization_member(organization_id));
create policy "members read transactions" on transactions for select to authenticated
  using (is_organization_member(organization_id));
create policy "members read approvals" on approvals for select to authenticated
  using (is_organization_member(organization_id));
create policy "members read audit" on audit_log for select to authenticated
  using (organization_id is not null and is_organization_member(organization_id));
create policy "members read mission usage" on mission_usage for select to authenticated
  using (is_organization_member(organization_id));
create policy "members read private specialists" on specialist_registry for select to authenticated
  using (is_organization_member(organization_id));
create policy "members read delegations" on delegations for select to authenticated
  using (is_organization_member(organization_id));

create or replace function verify_organization_audit_chain(p_organization_id uuid)
returns table(valid boolean, broken_at bigint)
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in
    select chain.*, lag(chain.hash) over (order by chain.id) as prior_global_hash
    from audit_log chain
  loop
    if r.organization_id = p_organization_id and (
      r.prev_hash <> coalesce(r.prior_global_hash, 'GENESIS')
      or r.hash <> audit_hash(r.prev_hash, r.agent_id, r.action, r.decision,
                              r.reason, r.payload, r.created_at)
    ) then
      return query select false, r.id;
      return;
    end if;
  end loop;
  return query select true, null::bigint;
end $$;
revoke execute on function verify_organization_audit_chain(uuid) from public, anon, authenticated;
grant execute on function verify_organization_audit_chain(uuid) to service_role;

notify pgrst, 'reload schema';
