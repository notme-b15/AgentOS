-- Reset is deliberately disabled by default. Edit the confirmation value below to the
-- exact phrase shown here only when resetting a disposable AgentOS demo database.
-- Run seed.sql separately afterwards if you want the demo agents restored.
do $agentos_demo_reset$
declare
  confirmation constant text := 'RESET_DISABLED';
begin
  if confirmation <> 'I UNDERSTAND THIS DELETES ALL AGENTOS DEMO DATA' then
    raise notice 'Reset skipped. Edit the confirmation value in db/reset.sql only for a disposable demo database.';
    return;
  end if;

  truncate transactions, approvals, audit_log, policies, agents restart identity cascade;
end
$agentos_demo_reset$;
