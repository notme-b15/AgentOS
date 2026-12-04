# API contracts (v0, update before changing code)

All money is integer paise. Agent calls carry `Authorization: Bearer <passport>`.
Human (dashboard) write calls carry the Supabase Auth JWT.

| Method | Path | Caller | Purpose |
|---|---|---|---|
| GET | /health | anyone | Process alive |
| GET | /.well-known/agent-card.json | anyone | Public A2A 0.3 Agent Card |
| POST | /a2a | agent | A2A JSON-RPC `message/send`; requires an AgentOS passport and the AgentOS gateway-action extension |
| GET | /assistant/agents | human | List the signed-in owner's active agents for dashboard chat |
| GET | /assistant/status | human | Return whether server-side Gemini is configured (never returns the key) |
| GET | /assistant/diagnose | human | Check API-server reachability and access to the configured Gemini model without generating content |
| POST | /assistant/chat | human | Gemini assistant turn; server issues a short-lived passport and forwards tool actions through the gateway |
| GET | /health/db | human | DB + SQL functions reachable |
| POST | /passports/verify | human | `{ passport }` in JSON body; owner-only diagnostic check |
| POST | /agents | human | Register agent + policy, returns agent and passport |
| POST | /agents/:id/missions | human | Issue a short-lived passport restricted to a task, product category, total quantity, and total budget |
| GET | /agents, /agents/:id | human | List / detail |
| PUT | /agents/:id/policy | human | Change limits, bumps token_version, returns new passport |
| POST | /agents/:id/revoke | human | Kill switch |
| POST | /gateway/execute | agent | `{ action, params }` through the pipeline |
| GET | /transactions | human | History |
| GET | /approvals | human | Pending and decided, including result and note |
| POST | /approvals/:id/decide | human | `{ decision: "approved" \| "denied" }`; claims a pending row once, then executes or denies |
| GET | /audit | human | Log entries |
| GET | /audit/verify | human | Runs verify_audit_chain() |
| GET | /incidents | human | List firewall and repeated-denial alerts |
| GET | /incidents/:alert_id | human | Reconstruct a linked evidence timeline from audit, approval, and transaction rows |
| POST | /incidents/:alert_id/analyze | human | Send a bounded evidence summary to Gemini for explicitly requested, evidence-linked hypotheses |
| GET | /network/specialists | human | List this owner's verified private-network specialists |
| POST | /network/specialists | human | Register or update an owned active agent as a private specialist |
| DELETE | /network/specialists/:agent_id | human | Remove an owned agent from the private specialist registry |
| GET | /network/delegations | human | List this owner's delegations and status |
| DELETE | /network/delegations/:id | human | Revoke a delegation immediately |

## Gateway status codes (POST /gateway/execute)

| HTTP | Meaning | `reason` values |
|---|---|---|
| 200 | Allowed and executed | none (`ok: true`) |
| 202 | Waiting for a human | `pending_approval` or `firewall_hold` (+ `approval_id`) |
| 400 | Malformed request or delegated cap/expiry invalid | `invalid_params`, `delegation_budget_exceeds_parent`, `delegation_budget_exceeds_specialist`, `delegation_exceeds_parent_mission`, `delegation_expiry_exceeds_parent`, `invalid_delegation_target` |
| 401 | Passport problem | `invalid_or_expired_token`, `agent_revoked`, `passport_superseded`, `mission_expired`, `delegation_revoked` |
| 403 | Policy denial | `action_not_permitted`, `exceeds_per_txn_limit`, `exceeds_daily_budget`, `mission_category_mismatch`, `mission_quantity_exceeded`, `mission_budget_exceeded`, `mission_constraints_changed`, `firewall_blocked`, `specialist_unavailable`, `delegation_scope_exceeds_parent`, `delegation_scope_not_supported`, `delegation_category_exceeds_parent`, `nested_delegation_not_allowed` |
| 402 | Test payment failed | `payment_failed` (only when optional Stripe test mode is enabled) |
| 429 | Rate limited | `rate_limited` (30 requests per passport per minute) |
| 404 | Unknown product | `unknown_product` |
| 404 | Unknown IT ticket | `unknown_ticket` |
| 409 | Delegation conflict | `specialist_unavailable`, `agent_revoked` |
| 500 | Failed closed | `internal_error` |

Shopping actions: `search_products {query}`, `check_budget {}`, and `purchase {product_id, qty?}`. IT-helpdesk actions: `list_tickets {query?}`, `read_ticket {ticket_id}`, `create_ticket {title, description, priority?}`, and `restart_service {service, reason}`. The IT scopes are `read_tickets`, `create_tickets`, and `restart_service`. Ticket creation executes immediately; a service restart always enters human approval, and the simulated restart is performed only after approval. Network actions `discover_specialists {category?}` and `delegate_task {specialist_agent_id, task, scopes, budget, max_quantity, ttl_seconds}` require `delegate`. `check_approval {approval_id}` requires the passport's existing `purchase` scope and only returns approvals owned by that agent.
The mock helpdesk service on port 4200 also requires a backend-only `MOCK_HELPDESK_TOKEN`, so agents and browsers cannot bypass the gateway by calling its ticket or restart endpoints directly.
Params are strict: unknown keys (for example an agent-supplied `amount`) are rejected.
Every gateway request writes one decision audit entry (allowed, blocked or pending). Three blocked
requests in one minute also create a deduplicated `alert` audit row; five blocked requests in that
window revoke the agent automatically.

The purchase firewall deterministically examines blocked purchase attempts from the previous five
minutes. Fewer than two signals allow the purchase and record an `allow` assessment. Two or three
signals hold a valid purchase in the existing human approval flow (`firewall_hold`). Four or more
signals block the purchase (`firewall_blocked`). The response and audit payload explain the rule,
window, observed count, and prior denial reasons. The AI agent does not decide enforcement outcomes.

Mission passports are separate from the agent's normal passport and do not invalidate it. Their signed
`mission` claim contains a task description, one catalog category, cumulative quantity and paise budget
limits, and an expiry no later than the JWT expiry. The gateway checks category against the mock store's
server-owned product metadata, then atomically reserves mission quantity and spend before approval or
execution. These reservations are cumulative for the life of the mission (including purchases later
denied by a human), preventing concurrent requests or multiple pending approvals from exceeding limits.
The human approval flow rechecks mission expiry and product/category/quantity constraints before ordering.

Specialists are private to the authenticated owner's registry and refer to active AgentOS identities
with an owner-verified category profile. A delegation passport is issued through `delegate_task` and
is bounded by the parent passport's scopes, per-purchase limit, budget, and expiry. It can only purchase
within the specialist's verified category; nested delegation is not granted. The delegate claim is
checked against the current registry and delegation status on every gateway request, so profile removal,
delegation revocation, parent revocation, or passport rotation takes effect immediately.

The A2A bridge supports JSON-RPC 2.0 `message/send` over HTTPS/HTTP and advertises protocol version
0.3.0 in its Agent Card. Every call uses `Authorization: Bearer <AgentOS passport>`. The A2A user
message must list extension `https://agentos.dev/extensions/gateway-action/v1` and put
`{ "action": "...", "params": {} }` in `message.metadata.agentos`. The bridge forwards that action
to the same gateway pipeline; it does not accept a client-supplied price or bypass passport scope,
mission, delegation, approval, rate-limit, or audit checks. The response is an A2A Message with the
gateway outcome in a DataPart. Set `API_PUBLIC_URL` to the externally reachable HTTPS origin when
publishing the Agent Card outside localhost.

## Gateway response shape

```json
{ "ok": true, "result": { } }
{ "ok": false, "reason": "exceeds_per_txn_limit", "detail": "800000 > 500000" }
{ "ok": false, "reason": "pending_approval", "approval_id": "uuid" }
```

## Mock store (port 4100)

| Method | Path | Purpose |
|---|---|---|
| GET | /products?query= | Search catalog |
| GET | /products/:id | One product (gateway uses this for the real price) |
