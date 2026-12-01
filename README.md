# AgentOS

AgentOS is a trust and enforcement layer for AI agents. Agents receive signed, scoped passports; every action passes through one policy gateway; humans can approve higher-risk purchases; and decisions are recorded in an auditable log.

This repository contains a local development prototype. The merchant is a mock store. Stripe is optional test mode only. Read the deployment notes before treating this as a production service.

## What is included

- **Agent identity and policy:** register, update, rotate, and revoke agents; issue Ed25519-signed passports.
- **Gateway and ledger:** enforce scopes, purchase limits, daily budgets, mission limits, rate limits, and atomic spend reservations.
- **Human controls:** review approvals, see live decisions, and inspect the tamper-evident audit history.
- **Task-bound authority:** issue expiring mission passports restricted by category, quantity, and budget.
- **Firewall and incidents:** deterministic purchase holds/blocks and evidence-linked incident timelines. Gemini hypotheses are optional and do not control enforcement.
- **Private trust network:** verify specialists and delegate bounded missions; delegated permissions cannot exceed the parent.
- **Dashboard assistant:** chat with Gemini; product searches and purchases are executed through the AgentOS gateway.
- **A2A bridge and MCP server:** expose gateway actions to compatible agent clients.

## Requirements

- Node.js 20.6 or newer and npm.
- A Supabase project for the database and dashboard sign-in.
- A Google AI Studio API key for the dashboard assistant and Gemini incident hypotheses (optional for the rest of the dashboard).

## Local setup

### 1. Prepare Supabase

Create a Supabase project. In **SQL Editor**, run each file below, in order, as a separate query:

1. `db/001_core_tables.sql`
2. `db/002_audit_chain.sql`
3. `db/003_spend.sql`
4. `db/004_rls_realtime.sql`
5. `db/005_ledger_helpers.sql`
6. `db/006_approvals_result.sql`
7. `db/007_mission_usage.sql`
8. `db/008_agent_network.sql`

`db/seed.sql` is optional demo data. It assigns its sample agents to `owner@example.com`; use that account or adjust the owner values before running it. Otherwise, leave the database empty and create agents after signing in.

Create a dashboard sign-in user in **Authentication → Users**. Use the email and password you will use on the local dashboard.

### 2. Configure local environment

Copy `.env.example` to `.env` in the repository root and fill in:

| Variable | Value |
|---|---|
| `SUPABASE_URL` | Your Supabase project URL, usually `https://<project-ref>.supabase.co` |
| `VITE_SUPABASE_URL` | The same project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase secret/service-role key; backend only |
| `VITE_SUPABASE_ANON_KEY` | Supabase publishable/anon key; safe for the dashboard when RLS is enabled |
| `PASSPORT_PRIVATE_KEY` and `PASSPORT_PUBLIC_KEY` | Generate as described below if not already present |
| `GEMINI_API_KEY` | Google AI Studio key; required for dashboard Gemini features |
| `GEMINI_MODEL` | Optional model override; default is `gemini-3.8-flash` |
| `GEMINI_FALLBACK_MODEL` | Optional second model ID; tried after primary-model HTTP 429 or 503 responses |

In Supabase, the project URL is under **Project Settings → General** or **Data API**. Keys are under **Project Settings → API Keys**. Keep the secret/service-role key and Gemini key only in the root `.env`; never put them in a `VITE_` variable, browser code, or a screenshot. `.env` is ignored by Git; do not commit it.

If the passport key variables are blank, run `npm run keys` from the repository root and paste the generated private and public key lines into `.env`. Keep the same passport keys for an existing database; replacing them invalidates passports signed with the old key.

### 3. Install and start

From the repository root:

```sh
npm install
npm run dev
```

This starts the API, mock store, and dashboard together. Open `http://localhost:5173`, then sign in with the Supabase Auth user created above. The API health page is `http://localhost:4000/health`; the mock catalog is `http://localhost:4100/products`.

Keep the development process running while using the dashboard. Stop it with Ctrl+C in the terminal that started it. If a port is already in use, close the earlier AgentOS development process before starting another one.

## First dashboard walkthrough

1. Open **Agents** and register an agent with `search_products` permission. Add `purchase` if it should buy, and `delegate` if it should discover and delegate to specialists. Configure realistic per-purchase and daily limits.
2. Open **Agent assistant**, select that agent, and ask it to search the catalog. Confirm the result is shown in the chat and **Live activity**.
3. To try approvals, ask the assistant to buy a product that is above the agent's approval threshold but within its other limits. Decide the request on **Approvals** and review the result in **Live activity** or the agent's transaction history.
4. To try delegation, create a second active agent, register it as a specialist with a category in **Trust network**, then ask the parent agent to delegate a task in that category. Check the delegation and audit trail in the dashboard.
5. Use **Incidents** to inspect firewall alerts and their evidence-linked timelines. Gemini analysis is optional; recorded facts remain distinct from generated hypotheses.

No Postman or separate agent terminal is needed for this dashboard walkthrough.

## Useful local pages

| URL | Purpose |
|---|---|
| `http://localhost:5173` | Signed-in AgentOS dashboard |
| `http://localhost:4000/health` | API process health |
| `http://localhost:4000/.well-known/agent-card.json` | A2A Agent Card |
| `http://localhost:4100/products` | Mock product catalog |
| `http://localhost:4100/shop` | Mock checkout contrast demo |

## Troubleshooting

- **Dashboard cannot load data:** confirm the API and mock-store processes are running and the root `.env` has the matching Supabase URL and keys. Check `http://localhost:4000/health`.
- **Database setup errors:** confirm migrations `001` through `008` were run in order. The dashboard needs the Supabase Auth user to be signed in.
- **Gemini says it is not configured:** add `GEMINI_API_KEY` to the root `.env`, then restart the development process.
- **Gemini connection check fails:** use **Check Gemini connection** on **Agent assistant**. It checks server reachability and model access without sending a chat prompt. Ensure the API process has internet access and that the configured model is available to the Google AI Studio project.
- **A gateway action is blocked:** read the displayed reason in **Live activity**. Check the agent's permissions, per-purchase/daily limits, mission category/quantity/budget/expiry, and any pending approval.
- **Chat history:** it is saved in this browser tab's session storage per signed-in owner and selected agent; closing the browser session can clear it.

## Data and safety notes

- All amounts are integer paise in the API and database (`₹1,200` is `120000` paise); the dashboard displays rupees.
- The gateway obtains product prices from the server-side mock catalog. The agent cannot submit its own price.
- The dashboard uses the Supabase publishable/anon key with Row Level Security. The Supabase secret/service-role key and passport signing key are backend secrets.
- `db/reset.sql` permanently removes demo records. Run it only against a disposable AgentOS demo project, never a production database.
- Stripe is off by default. If used, use a Stripe test key only; this prototype does not process live payments.

## Developer commands

Run these from the repository root:

| Command | Purpose |
|---|---|
| `npm run typecheck` | Type-check all workspaces |
| `npm run test:phase2` | Passport crypto and database checks |
| `npm run test:phase3` | Gateway policy and ledger checks |
| `npm run try-it` | HTTP agent lifecycle walkthrough; needs `TEST_EMAIL` and `TEST_PASSWORD` in `.env` |
| `npm run try-gateway` | Gateway demo walkthrough |
| `npm run demo:injection` | Deterministic prompt-injection/gateway demo |
| `npm run agent` | Optional terminal Gemini/MCP agent, separate from dashboard assistant |

These scripts are for development; the dashboard walkthrough above does not need them.

## Repository map

| Path | Contents |
|---|---|
| `apps/api` | Express API, gateway, policies, assistant, incidents, trust network, A2A bridge |
| `apps/dashboard` | React dashboard |
| `apps/mock-store` | Local demo catalog and order API |
| `apps/agent` and `apps/mcp-server` | Optional terminal/MCP agent integration |
| `packages/shared` | Shared types and constants |
| `db` | Ordered Supabase SQL migrations, demo seed, and reset script |
| `docs/api-contracts.md` | API contract and gateway behavior |
| `docs/phase9-demo-and-pitch.md` | Demo runbook, pitch, and threat model |

## Deployment handoff

The local prototype is intended for development and demonstrations. Before a client deployment, review `docs/phase9-demo-and-pitch.md` and complete the operational work there, including live database checks, visual checks, backup recording, and rehearsals. A deployment also needs an externally reachable HTTPS API, server-side secrets, production authentication/RLS review, monitoring, and a real merchant integration; the mock store is not a production commerce adapter.
