# Phase 15: Domain-neutral action and connector contract

## Status

Implemented on the current branch. Shopping search and purchase now run through the connector registry. The gateway remains the authority for passport validation, scope checks, rate limits, mission limits, firewall decisions, spend reservations, approvals, payment handling, and audit records.

## Request boundary

Agents send the shared `ActionEnvelope` shape:

```ts
{ action: string, params: Record<string, unknown> }
```

The shape is shared by the API, MCP adapter, and A2A adapter. Each connector registers named actions in `apps/api/src/gateway/connectors/registry.ts`. Action definitions own their input parsing and domain execution. A purchase action also prepares a trusted quote containing amount in paise, merchant, category, resource identity, and connector state. The quote is loaded by the connector, never accepted from the agent.

## Shopping connector

`apps/api/src/gateway/connectors/shopping.ts` registers:

- `search_products`: validates a strict search request, queries the mock store, and returns catalog facts.
- `purchase`: validates product ID and quantity, reads the product and price from the store, and creates the order only when the gateway calls its executor after enforcement.

The same connector quote is reloaded when a human approves a pending request. The API compares the current quote with the approved amount before payment and execution.

## Adding another connector

1. Create a connector implementing `AgentConnector` in `apps/api/src/gateway/connectors/`.
2. Define each action's name, required passport scope, strict parser, and executor.
3. For purchases, implement `prepare` with server-owned cost/category/resource data, `parseApproval`, and an executor. Never accept cost from agent parameters.
4. Register the connector once during API startup by importing its module from the gateway bootstrap.
5. Add its allowed scope to passport issuance and expose its action to the intended agent interface.
6. Keep domain checks in the connector and shared identity/spending/security enforcement in the gateway.

## Validation performed

`npm run typecheck` passed across all workspaces after this change. Gateway integration scripts were not run in this environment; use the existing `npm run test:gateway` and a manual approval flow with the local Supabase and mock-store services before merging.
