# Phase 9: Demo and pitch runbook

This runbook is for the local AgentOS build in this repository. The mock store and
database are demo components; describe them as simulations when presenting.

## Pre-demo checklist

Complete this on the demo laptop before each run:

- [ ] Use the dedicated demo Supabase project. Run `db/reset.sql`, then `db/seed.sql`
  once. **Reset deletes all demo agents, policies, transactions, approvals and audit
  rows. Never run it against a shared or production project.**
- [ ] Confirm `.env` points to that project, the approver user is confirmed, and
  `supabase_realtime` includes `audit_log` and `approvals`.
- [ ] Start `npm run dev`; sign in to `http://localhost:5173` on the presentation
  screen. Check Overview, Live activity, Approvals and Audit log.
- [ ] Check that the audit chain is intact. Keep the SQL Editor signed in with
  `db/tamper.sql` ready, but do not run it until the tamper-evidence segment.
- [ ] Open a large-font terminal. Run one throwaway Gemini request to warm the model,
  then clear the terminal. Use a short prompt; do not rely on the model for exact
  product IDs or prices.
- [ ] Keep `npm run try-gateway` ready in a second terminal. It exercises the
  allow/block/pending story without Gemini. Keep `npm run demo:injection` ready too.
- [ ] Prepare a phone hotspot, a recorded full-run video, and key screenshots on the
  demo laptop. These are team-owned deliverables; this repo does not contain a video.
- [ ] Set the browser to 1280×720 and verify the pages at 100% and 125% zoom. Check a
  phone-width view. Use a second person as speaker and driver if available.

## Six-to-seven-minute live script

| Time | Driver action and narration | Expected screen | Fallback |
|---|---|---|---|
| 0:00–0:40 | Describe the problem: agents are given broad credentials to use services made for people, with no dependable spend boundary. Optionally show `npm run demo:naive`. | Human-only mock checkout refuses a plain HTTP submission. | Skip directly to agent registration. |
| 0:40–1:25 | On Agents, register a shopping agent: ₹5,000 per purchase, ₹15,000 daily budget, approval above ₹4,000. Explain that its signed passport carries these limits. | One-time passport modal. Do not expose or copy the token on stream. | Show registration output from `npm run try-gateway`. |
| 1:25–2:10 | Ask the agent to buy a keyboard. Let it identify the real catalog price, then confirm the ₹3,000 purchase. | Green allowed event and updated spend. | Run `npm run try-gateway`; its keyboard example costs ₹3,000. |
| 2:10–2:55 | Ask it to buy the ₹8,000 monitor. Point out that the backend gets the price from the store and blocks it above the passport cap. | Red blocked event and reason. | Use the monitor line from `npm run try-gateway`. |
| 2:55–3:55 | Ask it to buy the ₹4,500 headphones. Open Approvals and approve the pending request; call out the immediate execution and updated budget. | Amber pending request, then green approved order. | `npm run try-gateway` creates the same pending purchase; approve in the dashboard. |
| 3:55–4:40 | Run `npm run demo:injection`. Explain that hostile product text can try to redirect an agent, but the gateway applies the signed limits. | Chair attempts blocked, notebook purchase pending, bounded keyboard spend, alert and audit rows. | The script is deterministic and does not use an LLM. Show the resulting saved rows if the screen transition is slow. |
| 4:40–5:10 | Revoke the demo agent from its detail page, then make one more call with that agent. | Agent marked revoked; gateway rejects its passport. | Show the revoked state and the `agent_revoked` denial in Live activity. |
| 5:10–6:00 | Verify the audit chain while intact. Run `db/tamper.sql` in the SQL Editor, then verify again. | Integrity changes to broken and identifies the changed row. | Show a prepared screenshot of the intact and broken states. |
| 6:00–6:30 | Close with the architecture: identity and scoped passport, one gateway, policies and approval, execution, hash-chained audit. State the real-system integrations still needed. | Architecture slide and roadmap. | Keep the same slide in the deck. |

**Tamper demo caution:** `db/tamper.sql` deliberately disables the append-only trigger
and changes audit row 2. Run it only on the disposable demo project and only after
all other segments. The chain should report invalid afterwards. Restore a clean state
with `db/reset.sql` followed by `db/seed.sql` before another rehearsal.

The deterministic `npm run try-gateway` walkthrough uses its own newly registered
agent and demonstrates search, allowed purchase, over-limit block, pending approval,
invalid price parameter, remaining budget and intact audit chain. `npm run agent`
registers another new agent if `AGENT_PASSPORT` is empty, so match the agent shown in
the terminal to the dashboard row before revoking it.

## If something fails

- Gemini returns 429/503 or stalls: stop waiting on the live prompt and switch to
  `npm run try-gateway`, then `npm run demo:injection`. Both use the gateway directly.
- API, store or Supabase is down: state that the live run is unavailable and use the
  prepared recording/screenshots. Do not reset a shared database to recover.
- Realtime is down: the dashboard should show Polling; refresh can lag. Continue only
  if polling updates the page clearly enough for the audience.
- Any unexplained result: stop the script, explain the behavior accurately, and use
  the recording. Do not claim a blocked or approved result that did not occur.

## Pitch deck outline (10 slides)

1. **AgentOS — trust boundaries for AI agents.** One-liner: a person gives an agent a
   signed, limited passport; one gateway checks every action and records the decision.
2. **The problem.** Agents meet services built for people and are often handed broad
   API keys or payment credentials. One vivid shopping example; avoid claiming this
   demo is connected to real merchants.
3. **The insight.** Agents need scoped identity, budgets, human approval and a shared
   audit trail. Present these as a trust layer across services.
4. **Architecture.** `Human → Agent + passport → MCP → Gateway [verify → scope → price/policy → budget/approval → execute → audit] → adapters/services`; dashboard beside the gateway. The current merchant is a mock store.
5. **Live demo.** Show allowed, blocked, pending/approved, injection attempt, revoke,
   then audit tampering. Keep `try-gateway` and the recording as fallbacks.
6. **What is different.** Limits are inside a signed Ed25519 passport and enforced by
   backend code; the model does not set prices or make policy decisions; MCP provides
   an agent-facing interface; the audit chain makes edits detectable.
7. **Real-world connection.**

   | Demo component | Real counterpart |
   |---|---|
   | Mock store | Merchant API or MCP adapter |
   | Simulated ledger / optional Stripe test mode | Payment processor or card/UPI network using reserve-then-execute |
   | Supabase approver login | Enterprise identity via OIDC/SSO |
   | Passport policy claims | Policy engine such as Cedar or OPA |
   | Local signing key pair | Managed key service with rotation |

8. **Threat model.** Use the concise table below. Distinguish implemented controls
   from gaps; do not call the prototype production-ready.
9. **Why this could be a company.** Possible buyers: teams deploying agents, merchants
   verifying agent traffic, and enterprises needing controls and audit. Explain the
   initial wedge and validate willingness to pay as a next step; do not present it as
   proven market demand.
10. **Roadmap and ask.** Per-owner access control, key-bound passports, externally
    anchored audit head, production adapters/SDKs, and a merchant verification library.
    End with a specific ask (design partner, technical feedback, or pilot).

## Threat model talking points

| Threat | Control in this build | Remaining gap to say out loud |
|---|---|---|
| Prompt injection fools the model | Gateway validates signed limits, catalog price and action parameters; large spend pauses for approval. | An agent can still spend up to the limits it was granted. |
| Passport is stolen | Two-hour default expiry, rotation and revocation/version checks. | No proof of possession; key-bound passports are future work. |
| Passport is forged or edited | Ed25519 signature checked by the gateway. | Signing key storage and operational rotation need a managed service. |
| Agent process is compromised | Agent/MCP receives a passport, not the Supabase service-role key; spend is bounded. | A compromised process can act within its granted scope and budget. |
| Audit rows are edited | Append-only trigger and hash-chain verification detect edits. | Deleting the newest rows is not detected without external head anchoring. |
| Merchant price is spoofed | Agent cannot submit a price; gateway reads price from the store. | The store/adapter is trusted and the current store is only a mock. |
| Concurrent spend races | SQL reservation function serializes spend checks. | Current design assumes one database authority. |
| Human account is over-privileged | Human login required for dashboard/API actions. | No per-owner scoping: any signed-in human can manage any agent. |
| Audit write fails after an action | The flow records failures and spend state. | No transactional outbox/two-phase commit across DB and external service. |
| Service-role key leaks | Key is kept server-side and ignored by Git. | Production needs a secret manager, access controls and a rotation process. |

## Q&A reminders

- **Why not OAuth scopes alone?** OAuth grants access to a service; this adds budgets,
  per-action approval and a unified audit trail across services, and could integrate
  with OAuth/OIDC.
- **Can the agent lie about price?** It cannot provide an amount in purchase params;
  the gateway looks up the catalog price and rejects unknown fields.
- **What if the gateway is down?** Calls fail closed; the agent cannot act. This
  favors safety over availability.
- **Is the audit log a blockchain?** No. It is a hash chain; external anchoring of its
  head is a roadmap item.
- **What is real versus simulated?** Passport verification, policy enforcement,
  approvals and audit run in the app; the merchant is a mock store and payment is
  optional Stripe test mode, not a live payment rail.

## Rehearsal record

Complete three timed end-to-end runs in a row. If one fails, fix the cause and restart
the count. Include one run for someone outside the team; ask them to explain AgentOS
back in their own words. Agree who drives, who speaks, and the signal to switch to
backup video.

| Run | Date | Duration | Clean, no code changes/restarts? | Notes |
|---|---|---:|---|---|
| 1 |  |  |  |  |
| 2 |  |  |  |  |
| 3 |  |  |  |  |

Phase 9 is ready when the demo fits its slot, three consecutive runs are clean, the
backup video exists, and an outside listener can explain the idea back.

## Phase 14: dashboard Gemini and delegation walkthrough

Before deployment, configure `GEMINI_API_KEY` as a server-side secret for the API service and confirm
the deployed API can reach Gemini. Do not put the key in dashboard settings, browser storage, or
client code. The dashboard displays a clear setup error if the server has no key. Use the disposable
demo project with the Phase 10 and Phase 13 migrations applied.

In the dashboard, register or choose a parent agent with **Purchase** and **Discover and delegate**
permissions. The assistant creates a short-lived passport from the current policy when a chat turn
starts, so no passport needs to be copied into the chat. In **Trust network**, verify a different active agent as a specialist in the
computer-accessories category. Open **Agent assistant**, select the parent, and ask: “Find a computer
accessories specialist and delegate buying one wireless mouse under ₹2,000.” The assistant discovers
the specialist, creates a bounded mission, and runs the specialist with the delegated passport held
server-side. The passport is never shown in the browser. Confirm the allowed or pending outcome in
the chat, **Live activity**, and **Audit log**. If approval is pending, make the human decision on
**Approvals** and confirm the result there.

Open **Trust network** to confirm the delegation and revoke it. A repeat run should create a new
delegation; the revoked mission is no longer usable. For rehearsals, reuse the test agent names and
catalog item, note the expected gateway decision, and complete three clean runs. Keep all credentials
off screen and use a disposable demo database.
