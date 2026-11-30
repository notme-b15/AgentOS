# AgentOS

A trust layer for AI agents: signed scoped passports, one enforcement gateway,
human approvals, and a tamper-evident audit log.

## Repo layout

| Path | What it is |
|---|---|
| `db/` | SQL files you paste into the Supabase SQL Editor (no CLI needed) |
| `packages/shared` | Types and constants shared by every app |
| `apps/api` | AgentOS backend / gateway (Express + TypeScript) |
| `apps/mock-store` | Fake merchant catalog the agent shops from |
| `apps/dashboard` | React + Vite + Tailwind dashboard |
| `docs/` | API contracts, architecture, threat model |

## Setup (no Supabase CLI)

1. Create a project at https://supabase.com (region: Mumbai / ap-south-1). Save the DB password.
2. Open **SQL Editor -> New query** and run, in order, one file at a time:
   `db/001_core_tables.sql`, `002_audit_chain.sql`, `003_spend.sql`,
   `004_rls_realtime.sql`, then `db/seed.sql` (seed once; use `reset.sql` first to re-seed).
3. Open **Project Settings -> API** and copy the project URL, `anon` key and `service_role` key.
4. `cp .env.example .env` and fill in the values.
5. `npm install`
6. `npm run keys` and paste the two printed lines into `.env`.
7. **Authentication -> Users -> Add user**: create an approver (email + password, auto-confirm).
8. **Database -> Publications**: confirm `supabase_realtime` includes `audit_log` and `approvals`.
9. `npm run dev`

## Phase 1 checkpoint

- http://localhost:4000/health returns `{ ok: true }`
- http://localhost:4000/health/db returns `ok: true` with agent count and `audit_chain.valid = true`
- http://localhost:4100/products lists the catalog
- http://localhost:5173 shows three green status cards

## Rules of the repo

- The `service_role` key lives only in `apps/api`.
- Every agent action goes through the gateway (Phase 3). No side doors.
- Money is integer paise everywhere (Rs 3,000 = 300000). Convert only for display.
- Change `docs/api-contracts.md` before changing endpoints.
- Change the database by editing the files in `db/`, not by clicking in the Supabase dashboard.

## Phase 2: identity and credentials

Agents now have identities and signed passports (Ed25519 JWTs). Scopes, per-transaction
cap, daily budget, approval threshold, owner and token version are all inside the token.
The database is consulted only for revocation and token version.

| Endpoint | Caller | Purpose |
|---|---|---|
| `POST /agents` | human (Supabase JWT) | Register agent + policy, returns the passport once |
| `GET /agents`, `GET /agents/:id` | human | List / detail (passports are never stored) |
| `PUT /agents/:id/policy` | human | New limits, bumps `token_version`, returns a new passport |
| `POST /agents/:id/passport` | human | Rotate the passport (same limits) |
| `POST /agents/:id/revoke` | human | Kill switch |
| `POST /passports/verify` | agent (passport) | Introspection; becomes pipeline steps 1-2 in Phase 3 |

Owner comes from the verified login, never from the request body.

### Phase 2 checkpoint

```
npm run test:phase2      # crypto checks (offline) + database checks
npm run dev              # in another terminal, then:
npm run try-it           # end-to-end over HTTP (needs TEST_EMAIL / TEST_PASSWORD in .env)
```

Test runs leave rows in the append-only audit log. Run `db/reset.sql` then `db/seed.sql`
before your demo for a clean slate.

## Phase 3: gateway pipeline and ledger

**Run `db/005_ledger_helpers.sql` once in the SQL Editor** (adds `spent_today()` and makes the
"daily" budget the Indian calendar day, resetting at midnight IST).

`POST /gateway/execute` with `Authorization: Bearer <passport>` and `{ "action", "params" }` is the
only door for agent actions. Order of checks (`apps/api/src/gateway/pipeline.ts`):

1. Passport signature, expiry, claim shape (from the token)
2. Agent active and token version current (the only per-request DB lookup)
3. Action is in the passport's scopes (from the token)
4. Parameters well-formed and allowed (strict: an agent cannot supply its own price)
5. Spending policy from the token: per-purchase cap, daily budget, approval threshold
6. Atomic budget reservation in SQL (per-agent lock)
7. Execute (order placed at the mock store; reservation released if the store fails)
8. One audit entry per request, hash-chained

| Extra endpoints | Purpose |
|---|---|
| `GET /audit`, `GET /audit/verify` | Log and integrity check (human login) |
| `GET /transactions` | Ledger (human login) |

Purchases above the approval threshold create a `pending` row in `approvals` and return 202.
The approve/deny flow arrives in Phase 6.

### Phase 3 checkpoint

```
npm run dev              # api + mock store + dashboard
npm run test:gateway     # in another terminal: full pipeline checks against your database
npm run try-gateway      # the demo story over HTTP (needs TEST_EMAIL / TEST_PASSWORD)
```

## Phase 4: MCP server and AI agent

| App | What it does |
|---|---|
| `apps/mcp-server` | MCP server exposing `search_products`, `check_budget`, `purchase`. Every call is forwarded to `/gateway/execute` with the agent's passport. Holds only the passport and gateway URL. |
| `apps/agent` | Gemini tool-calling agent. Spawns the MCP server, converts its tools into Gemini function declarations, and runs the chat loop. |

Setup: add `GEMINI_API_KEY` to `.env` (https://aistudio.google.com/apikey). Needs Node 20.6 or newer
(the agent starts the MCP server with `node --import tsx`).

```
npm run dev                                   # api + store + dashboard
npm run agent                                 # interactive chat
npm run agent -- "buy a keyboard for 2000"    # one-shot
```

With no `AGENT_PASSPORT` set, the agent registers a fresh demo agent on every run (Rs 5,000 per
purchase, Rs 15,000 per day, approval above Rs 4,000), so every run starts with a fresh budget.
Set `AGENT_PASSPORT` to use a passport you issued yourself. Change the model with `GEMINI_MODEL`.

Security notes: the agent process never loads the Supabase service-role key, and the MCP server
only receives `AGENT_PASSPORT` and `API_URL`. Any MCP-capable client can use the same server:
run `npx tsx apps/mcp-server/src/index.ts` from the repo root with `AGENT_PASSPORT` and `API_URL` set.

## Phase 5: dashboard

Sign in with the approver account you created in Supabase Auth (http://localhost:5173).

| Page | What it shows |
|---|---|
| Overview | Today's allowed / blocked / awaiting-approval counts, spend, per-agent budget meters, recent activity, audit-chain integrity |
| Agents | Register an agent (limits in rupees, permissions, passport lifetime). The passport is shown once in a modal |
| Agent detail | Policy, budget meter, transactions, that agent's activity (`#/agents/<id>`) |
| Live activity | Every gateway decision as it happens, green / red / amber, filter by decision or agent |
| Approvals | Pending and decided approval requests (approve / deny buttons come in Phase 6) |
| Audit log | Hash-chained entries, "Verify now" button, tampered row highlighted |

How it works: the dashboard reads tables directly with your login (Row Level Security allows reads only).
All writes (registering agents) go through the API with your session token. New audit entries arrive over
Supabase Realtime; the other panels refresh when one arrives. If Realtime is not enabled the sidebar says
"Polling" and the page refreshes every few seconds instead. Daily spend uses the Indian calendar day.

Demo tip: open Live activity on a second screen, run `npm run agent`, and watch each decision appear.
