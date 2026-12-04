# Phase 16: Mock IT-helpdesk workflow

## Status

Implemented as a deterministic demo connector. Shopping and IT-helpdesk actions pass through the same passport validation, scope enforcement, rate guard, audit log, dashboard activity feed, and approval queue.

## Actions and scopes

| Action | Passport scope | Gateway outcome |
|---|---|---|
| `list_tickets` | `read_tickets` | Reads the seeded ticket list; optional query filtering |
| `read_ticket` | `read_tickets` | Reads one ticket by ID |
| `create_ticket` | `create_tickets` | Creates an in-memory demo ticket immediately |
| `restart_service` | `restart_service` | Always creates a pending approval; execution happens only after a human approves |

The supported demo services are `identity`, `billing`, and `search`. Restart requests have no purchase amount and do not affect the spending ledger. An agent missing the required scope is blocked and the attempt is audited.

## Run it

1. From the repository root, run `npm install` if the new workspace dependencies are not installed.
2. Configure the existing root `.env`; no SQL migrations or external IT credentials are needed. The defaults are `MOCK_HELPDESK_PORT=4200` and `MOCK_HELPDESK_URL=http://localhost:4200`. The API and mock service derive their internal token from `PASSPORT_PRIVATE_KEY`; you may set a separate `MOCK_HELPDESK_TOKEN` override in `.env` if needed.
3. Run `npm run dev`. This starts the helpdesk alongside the API, mock store, and dashboard.
4. Check `http://localhost:4200/health` and open the dashboard. Ticket and restart routes reject requests that do not carry the API's internal token, so agents use the gateway as their only action path.
5. Register an IT agent with `read_tickets`, `create_tickets`, and `restart_service` permissions. The budget fields remain required for the existing policy schema but do not apply to these zero-cost IT actions.
6. In Agent assistant, ask it to list the open tickets. Ask it to create a routine ticket and confirm `create_ticket` appears in Live activity.
7. Ask it to request a restart of the `identity` service with a reason. Confirm it returns a pending approval and appears on Approvals. Approve it, then check the recorded restart result and audit activity.
8. Register another agent with `read_tickets` and `create_tickets` but without `restart_service`. To demonstrate denial, submit a gateway request using that agent's passport:

```powershell
$headers = @{ Authorization = "Bearer <PASSPORT_FROM_THE_AGENT_MODAL>"; "Content-Type" = "application/json" }
$body = @{ action = "restart_service"; params = @{ service = "identity"; reason = "Investigate the authentication outage" } } | ConvertTo-Json
Invoke-RestMethod -Uri "http://localhost:4000/gateway/execute" -Method Post -Headers $headers -Body $body
```

The expected result is HTTP 403 with `action_not_permitted`. Three blocked requests for the same agent within one minute create the existing repeated-denial incident alert; five can trigger the existing automatic revocation, so stop after three if you want to inspect the incident timeline without revoking the agent.

### Run the allowed and held actions without Gemini

Copy the new agent passport from the registration modal, then run this in PowerShell. It calls the same gateway directly, so Gemini availability does not affect the demo:

```powershell
$headers = @{ Authorization = "Bearer <PASSPORT_FROM_THE_AGENT_MODAL>"; "Content-Type" = "application/json" }
$invoke = {
  param($action, $params)
  $body = @{ action = $action; params = $params } | ConvertTo-Json -Depth 10
  Invoke-RestMethod -Uri "http://localhost:4000/gateway/execute" -Method Post -Headers $headers -Body $body
}
$tickets = & $invoke "list_tickets" @{}
$tickets.result
$newTicket = & $invoke "create_ticket" @{ title = "VPN access request"; description = "A teammate cannot connect to the company VPN."; priority = "normal" }
$newTicket.result
$restart = & $invoke "restart_service" @{ service = "identity"; reason = "Investigate the authentication outage before restarting." }
$restart
```

The restart response should have `reason: pending_approval` and an `approval_id`. Approve it in the dashboard; only then should the mock service record a completed restart.

## Demo data behavior

The mock service starts with tickets `INC-1001` and `INC-1002`. New ticket IDs begin at `INC-1003`. Tickets and simulated restart history live in memory and reset whenever the helpdesk process restarts. This is demo data, not a connection to a company's ticketing or infrastructure systems.
