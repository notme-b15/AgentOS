# AgentOS

AgentOS is a demo trust and enforcement layer for AI agents. It gives each agent a signed identity and limited permissions, routes actions through one policy gateway, and lets people review approvals and activity.

This repository is a hackathon and local-development prototype. The shopping catalog, checkout, and IT helpdesk are simulated services. They do not connect to a real store, payment processor, ticketing system, or company infrastructure.

## What the product does

AgentOS lets a person create AI agents with signed identities and bounded permissions, then routes each agent action through a policy gateway. The gateway verifies the agent, checks its allowed actions and limits, and either allows the request, denies it, or holds it for human approval. Allowed requests run through connectors, while decisions and activity are recorded in an auditable log. People manage agents, approvals, incidents, and workspaces in the dashboard. The included shopping and IT helpdesk connectors use simulated services for demonstration.

## Features

- **Agent identities and passports:** create, update, rotate, and revoke agents. Passports are signed with Ed25519 keys and carry the agent’s current permissions and limits.
- **Policy gateway:** checks agent identity, scopes, parameters, rate limits, daily budgets, purchase limits, task limits, and approval requirements before an action runs.
- **Shopping connector:** searches a server-owned product catalog and places simulated orders. The agent cannot set the product price.
- **Human approvals:** hold purchases over an agent’s approval threshold and IT service-restart requests for a human decision.
- **Mission passports:** issue short-lived authority limited by task, product category, quantity, budget, and expiry.
- **Firewall and incident investigation:** apply deterministic rules to suspicious purchase attempts, record alerts, and show evidence-linked timelines. Optional Gemini analysis provides hypotheses; it does not decide whether actions are allowed.
- **Trust network and delegation:** register verified specialist agents and issue bounded delegated missions. Delegated permissions cannot exceed the parent agent’s authority.
- **IT helpdesk connector:** list and read mock tickets, create tickets, and request simulated service restarts through the same gateway.
- **Company workspaces:** group agents, policies, activity, approvals, audit history, incidents, and delegations by organization. Workspace roles are operator, approver, and admin.
- **Dashboard assistant:** use Gemini to select gateway actions for the chosen agent. The gateway remains responsible for enforcement.
- **A2A and MCP adapters:** expose gateway actions to compatible agent clients while retaining passport and gateway checks.
- **Scrollable dashboard panels:** long lists remain within their own panels rather than continually extending the page.

## AI tools, models, and libraries

- **Gemini API:** powers the optional dashboard assistant and incident-analysis hypotheses. The default model is `gemini-3.8-flash`; `GEMINI_MODEL` and `GEMINI_FALLBACK_MODEL` can be configured in `.env`.
- **ChatGPT and Claude:** used as AI development tools while building and documenting the project; neither is a runtime dependency of AgentOS.
- **Main libraries and frameworks:** React, Vite, Tailwind CSS, Express, Supabase JS, the Google GenAI SDK, the Model Context Protocol SDK, Zod, and `jose` for JWT and cryptographic support. The project uses TypeScript and Node.js.

## Deployed URLS
**Main Dashboard**
```sh
https://agentos-khz0.onrender.com
```
**API Service**
```sh
https://agentos-api-73kx.onrender.com/health
```
**Mock Store**
```sh
https://agentos-store.onrender.com/health
```
**Help Desk**
```sh
https://agentos-helpdesk.onrender.com/health
```
**Supabase Check Thorugh API Service**
```sh
https://agentos-api-73kx.onrender.com/health/ready
```

## Test User
**Email**
```sh
Example@007gmail.com
```
**Password**
```sh
example@007
```

## Requirements

- Node.js 20.6 or newer and npm.
- A Supabase project for authentication and the database.
- A Google AI Studio API key for Gemini assistant and incident-analysis features. Gemini is optional; the dashboard and direct gateway demos can be used without it.

## Setup

### 1. Install and configure the repository

From the repository root:

```sh
npm install
```

If you do not already have a root `.env`, copy the template with the command below. Run it only once. If `.env` already exists, keep it and update only the values you need; do not overwrite your existing secrets.

```powershell
Copy-Item .env.example .env
```

On macOS or Linux, run `cp .env.example .env` instead.

Fill in the root `.env` file. Do not commit it.

| Variable | Purpose |
| --- | --- |
| `SUPABASE_URL` | Supabase project URL, such as `https://<project-ref>.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | Backend-only Supabase secret/service-role key |
| `VITE_SUPABASE_URL` | Same Supabase project URL, used by the dashboard |
| `VITE_SUPABASE_ANON_KEY` | Supabase publishable/anon key, used by the dashboard with RLS |
| `VITE_API_BASE_URL` | Optional API origin for a separately hosted dashboard; leave blank for local development |
| `PASSPORT_PRIVATE_KEY`, `PASSPORT_PUBLIC_KEY` | Ed25519 passport signing pair, generated by `npm run keys` |
| `API_PUBLIC_URL` | Public API origin advertised by the A2A Agent Card; defaults to localhost |
| `DASHBOARD_ORIGIN` | Exact dashboard origin allowed by API CORS; defaults to localhost |
| `MOCK_STORE_URL` | Mock store service URL; defaults to `http://localhost:4100` |
| `MOCK_HELPDESK_URL` | Mock helpdesk service URL; defaults to `http://localhost:4200` |
| `MOCK_STORE_TOKEN`, `MOCK_HELPDESK_TOKEN` | Optional API-to-mock-service bearer secrets; set matching values on the API and corresponding service when hosting separately |
| `GEMINI_API_KEY` | Optional Google AI Studio key |
| `GEMINI_MODEL` | Optional primary Gemini model; default is `gemini-3.8-flash` |
| `GEMINI_FALLBACK_MODEL` | Optional fallback model for primary-model HTTP 429, 503, or 504 responses |
| `TEST_EMAIL`, `TEST_PASSWORD` | Supabase Auth account used only by the HTTP demo scripts |

Keep the service-role key, passport private key, Gemini key, and mock-service tokens on the server. Never expose them through a `VITE_` variable or put them in browser code. The dashboard publishable/anon key is intended for browser use with the included Row Level Security rules.

Generate passport keys if needed:

```sh
npm run keys
```

Keep the same passport keys for an existing database. Replacing them invalidates passports signed with the old private key.

### 2. Set up Supabase

Create a Supabase project, then set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in `.env`. The recommended setup command is:

```sh
npm run db:setup
```

The setup script checks the project, links the Supabase CLI, and applies the ordered schema migrations through `009_organization_workspaces.sql`. It may ask you to sign in to the Supabase CLI and enter the project’s database password. It does not add demo seed data.

Create a sign-in account under **Supabase → Authentication → Users**. Sign in to AgentOS with that account.

An alternative for a fresh database is to run the combined `db/bootstrap.sql` file once in the Supabase SQL Editor. Regenerate it with `npm run db:bootstrap`. The combined file includes schema migrations and excludes seed/reset scripts. Use either the setup command or the manual SQL path; do not run the bootstrap file after `npm run db:setup`.

`db/seed.sql` is optional demo data. `db/reset.sql` deletes demo records; use it only on a disposable project.

### 3. Start locally

```sh
npm run env:check
npm run dev
```

Open `http://localhost:5173` and sign in. The development command starts the API, mock store, mock helpdesk, and Vite dashboard together.

| Local address | Purpose |
| --- | --- |
| `http://localhost:5173` | AgentOS dashboard |
| `http://localhost:4000/health` | API process health |
| `http://localhost:4000/health/ready` | Database, audit chain, mock store, and helpdesk readiness |
| `http://localhost:4000/.well-known/agent-card.json` | A2A Agent Card |
| `http://localhost:4100/products` | Mock product catalog |
| `http://localhost:4100/shop` | Simulated browser checkout contrast demo |
| `http://localhost:4200/health` | Mock IT helpdesk health |

Stop local services with Ctrl+C in the terminal running `npm run dev`.

## Command-line tests

Run commands from the repository root. Database-backed checks and demos write records to Supabase; audit records are append-only. Use a development/demo project.

| Command | What it checks | Notes |
| --- | --- | --- |
| `npm run env:check` | Required environment values and passport key parsing | No database writes |
| `npm run typecheck` | TypeScript checks across workspaces | No database writes |
| `npm run test:crypto -w @agentos/api` | Passport signing and verification checks | No database writes |
| `npm run test:db -w @agentos/api` | Database lifecycle: registration, policy update, rotation, revocation, validation, and audit chain | Requires Supabase; leaves audit rows |
| `npm run test:gateway -w @agentos/api` | Gateway scopes, limits, budgets, approvals, concurrency, and audit behavior | Requires Supabase and mock store; test audit rows remain |
| `npm run smoke` | API readiness, shopping and helpdesk connector access, and missing-scope denial | Start `npm run dev` first; creates then revokes a smoke agent and leaves audit rows |
| `npm run try-it` | HTTP agent registration and lifecycle walkthrough | Requires `TEST_EMAIL` and `TEST_PASSWORD` in `.env` and a running API |
| `npm run try-gateway` | Search, allowed purchase, blocked purchase, pending approval, strict parameter validation, and budget check | Requires `TEST_EMAIL` and `TEST_PASSWORD`; adds demo rows |
| `npm run demo:injection` | Demonstrates hostile product text and confirms gateway limits still block unauthorized purchases | Requires a running API and test account; adds demo rows and may create an approval |

Useful commands:

```sh
npm run dev
npm run test:gateway -w @agentos/api
npm run smoke
```

## Dashboard tests

Use **Agents** to create appropriately scoped agents, then test these flows:

1. **Shopping and trusted prices:** create a shopping agent with `search_products`, `check_budget`, and `purchase`. In **Agent assistant**, ask it to search for a keyboard and buy the ₹3,000 keyboard. Ask it to buy a notebook while setting its own price. The purchase should use the catalog price; the supplied price should be rejected.
2. **Approvals:** set a ₹5,000 per-purchase limit and ₹4,000 approval threshold. Ask the agent to buy the ₹4,500 headphones. Find the pending request in **Approvals**, approve or deny it, and confirm the outcome in **Live activity**, **Audit log**, and the agent’s transactions.
3. **IT helpdesk:** create a separate IT agent with `read_tickets`, `create_tickets`, and `restart_service`. Ask it to list tickets and create a routine ticket. Request an `identity` service restart and verify it stays pending until approved. Try the restart with an agent that lacks `restart_service`; it should be denied.
4. **Firewall and incidents:** run `npm run demo:injection`, then inspect **Live activity** and **Incidents**. Check the recorded timeline and evidence. Optional Gemini analysis is a separate hypothesis, not the enforcement result.
5. **Trust network:** create a specialist agent, register it in **Trust network** with its verified category, and use a parent agent with `delegate` permission to issue a bounded task. Check delegation status, scope, limits, and audit entries.
6. **Company workspaces:** sign in with two Supabase Auth users and create different agents in their workspaces. Confirm each sees only its workspace’s agents, approvals, activity, audit history, and incidents. Add a user to another workspace to test collaboration and operator/approver/admin boundaries. Workspace member management is available through the API; the dashboard currently provides the workspace selector.
7. **Scrollable panels:** create enough agents and activity to fill the lists. Check **Overview**, **Agents**, **Live activity**, **Approvals**, **Audit log**, **Incidents**, and **Trust network**. Their lists should scroll inside their panels instead of continually increasing page height.
8. **Gemini availability:** use **Check Gemini connection** on **Agent assistant**. If Gemini returns a provider error or times out, use the direct gateway command demos for policy and connector checks; Gemini availability does not control gateway enforcement.

## Render deployment

This repository runs four separate processes locally, so deploy four Render services: the API, mock store, mock helpdesk, and dashboard. The steps below are for a hackathon/demo deployment, not a production launch. Render’s [web service](https://render.com/docs/web-services), [static site](https://render.com/docs/static-sites), [monorepo](https://render.com/docs/monorepo-support), [environment variable](https://render.com/docs/configure-environment-variables), and [health check](https://render.com/docs/health-checks) guides describe the current service settings.

### Before deploying

1. Push the branch you want to deploy to a Git provider connected to Render.
2. Run `npm run db:setup` locally against the Supabase project you will use for the demo.
3. Generate passport keys with `npm run keys` if you do not already have a stable pair.
4. Generate two independent random bearer secrets for the mock store and mock helpdesk. For example, run `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` twice. Store each value in Render’s environment settings; do not commit it.

### Create the backend services

For each backend service, select the repository, use the repository root as the root directory, select the Node runtime, and use `npm ci` as the build command. Keep the services in the same Render region.

**Mock store web service**

- Start command: `npm run start -w @agentos/mock-store`
- Health check path: `/health`
- Environment: `MOCK_STORE_TOKEN` set to the generated store secret.

**Mock helpdesk web service**

- Start command: `npm run start -w @agentos/mock-helpdesk`
- Health check path: `/health`
- Environment: `MOCK_HELPDESK_TOKEN` set to the generated helpdesk secret.

**AgentOS API web service**

- Start command: `npm run start -w @agentos/api`
- Health check path: `/health`
- Set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `PASSPORT_PRIVATE_KEY`, and `PASSPORT_PUBLIC_KEY`.
- Set `MOCK_STORE_URL` and `MOCK_HELPDESK_URL` to the corresponding Render service origins, and set `MOCK_STORE_TOKEN` / `MOCK_HELPDESK_TOKEN` to the exact same values configured on those services.
- Set `API_PUBLIC_URL` to the API’s `https://<service>.onrender.com` origin.
- Set `DASHBOARD_ORIGIN` to the dashboard’s exact Render origin after creating it.
- Add `GEMINI_API_KEY`, `GEMINI_MODEL`, and optionally `GEMINI_FALLBACK_MODEL` only if you want Gemini features.

Render supplies a `PORT` value; the API and mock services use it automatically. `/health` confirms a process is running. After all four services are deployed, check the API’s `/health/ready` endpoint, which also checks Supabase and both mock services.

For this demo guide, the mock services use their public Render URLs with bearer secrets on gateway-only operations. If your Render plan supports private services, you can instead place the mock services on Render’s private network and use their internal URLs. Render requires private-network services to be in the same workspace and region; see [Render private networking](https://render.com/docs/private-network).

### Create the dashboard static site

- Build command: `npm ci && npm run build -w @agentos/dashboard`
- Publish directory: `apps/dashboard/dist`
- Add build-time environment variables `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and `VITE_API_BASE_URL`.
- Set `VITE_API_BASE_URL` to the API’s public origin, with no trailing slash.

After Render assigns the dashboard URL, set the API’s `DASHBOARD_ORIGIN` to that exact origin and redeploy the API. In Supabase **Authentication → URL Configuration**, set the Site URL to the dashboard URL and add it to allowed redirect URLs if your project requires it.

### Verify the deployed demo

1. Open the dashboard Render URL and sign in with a Supabase Auth user.
2. Check `https://<api-service>.onrender.com/health` and `/health/ready`.
3. Register an agent and test a catalog search, a blocked purchase, and an approval.
4. Test one helpdesk ticket and one approval-gated service restart.
5. Check the API, store, and helpdesk service logs in Render if a request fails.

Set secrets only in the relevant Render service’s environment settings. `SUPABASE_SERVICE_ROLE_KEY` and passport private keys belong only on the API. `VITE_` values are compiled into the public dashboard bundle and must never contain secrets.

### Demo limitations

The mock store orders and helpdesk tickets/restarts are held in process memory and can reset when a service restarts or redeploys. Gemini requests can be delayed or unavailable due to provider quotas or deadlines. The project does not yet include real commerce, payment, or ITSM integrations, nor the operational controls needed for production use.

## Repository map

| Path | Contents |
| --- | --- |
| `apps/api` | Express API, passports, policy gateway, approvals, firewall, incidents, organizations, assistant, and adapters |
| `apps/dashboard` | React dashboard |
| `apps/mock-store` | Demo catalog and simulated order API |
| `apps/mock-helpdesk` | In-memory demo tickets and simulated service restarts |
| `apps/agent`, `apps/mcp-server` | Optional terminal agent and MCP server |
| `packages/shared` | Shared action contracts, types, and constants |
| `db` | Ordered Supabase migrations, combined bootstrap, optional seed, and reset scripts |
| `docs/api-contracts.md` | Gateway and API contract details |

## Data and security notes

- Amounts are integer paise in the API/database; the dashboard displays rupees.
- The shopping connector retrieves product prices from the server-side mock catalog. Agent-supplied prices are rejected.
- The dashboard uses the Supabase publishable/anon key with RLS. The API’s service-role key bypasses RLS and must remain server-side.
- Workspace membership controls which company data is visible. Members share the records in their workspace; roles control management and approval actions.
- Stripe is optional and disabled by default. If you enable it, use a test key only.
- The prototype is intended for demos and hackathons. Review authentication, secrets, logging, persistence, monitoring, and real connector integrations before any production use.
