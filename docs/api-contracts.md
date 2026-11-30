# API contracts (v0, update before changing code)

All money is integer paise. Agent calls carry `Authorization: Bearer <passport>`.
Human (dashboard) write calls carry the Supabase Auth JWT.

| Method | Path | Caller | Purpose |
|---|---|---|---|
| GET | /health | anyone | Process alive |
| GET | /health/db | human | DB + SQL functions reachable |
| POST | /passports/verify | human | `{ passport }` in JSON body; owner-only diagnostic check |
| POST | /agents | human | Register agent + policy, returns agent and passport |
| GET | /agents, /agents/:id | human | List / detail |
| PUT | /agents/:id/policy | human | Change limits, bumps token_version, returns new passport |
| POST | /agents/:id/revoke | human | Kill switch |
| POST | /gateway/execute | agent | `{ action, params }` through the pipeline |
| GET | /transactions | human | History |
| GET | /approvals | human | Pending and decided, including result and note |
| POST | /approvals/:id/decide | human | `{ decision: "approved" \| "denied" }`; claims a pending row once, then executes or denies |
| GET | /audit | human | Log entries |
| GET | /audit/verify | human | Runs verify_audit_chain() |

## Gateway status codes (POST /gateway/execute)

| HTTP | Meaning | `reason` values |
|---|---|---|
| 200 | Allowed and executed | none (`ok: true`) |
| 202 | Waiting for a human | `pending_approval` (+ `approval_id`) |
| 400 | Malformed request | `invalid_params` |
| 401 | Passport problem | `invalid_or_expired_token`, `agent_revoked`, `passport_superseded` |
| 403 | Policy denial | `action_not_permitted`, `exceeds_per_txn_limit`, `exceeds_daily_budget` |
| 402 | Test payment failed | `payment_failed` (only when optional Stripe test mode is enabled) |
| 429 | Rate limited | `rate_limited` (30 requests per passport per minute) |
| 404 | Unknown product | `unknown_product` |
| 500 | Failed closed | `internal_error` |

Actions: `search_products {query}`, `check_budget {}`, `purchase {product_id, qty?}`, `check_approval {approval_id}`. `check_approval` requires the passport's existing `purchase` scope and only returns approvals owned by that agent.
Params are strict: unknown keys (for example an agent-supplied `amount`) are rejected.
Every gateway request writes one decision audit entry (allowed, blocked or pending). Three blocked
requests in one minute also create a deduplicated `alert` audit row; five blocked requests in that
window revoke the agent automatically.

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
