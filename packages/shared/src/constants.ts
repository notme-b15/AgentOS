export const SCOPES = [
  "search_products", "purchase", "check_budget", "delegate",
  "read_tickets", "create_tickets", "restart_service",
] as const;
export const PRODUCT_CATEGORIES = ["stationery", "computer_accessories", "computers", "furniture"] as const;

export const DENIAL_REASONS = {
  invalid_or_expired_token: "Passport signature is invalid or it has expired",
  agent_revoked: "Agent has been revoked by its owner",
  passport_superseded: "A newer passport has been issued for this agent",
  action_not_permitted: "Action is not in the passport's scopes",
  exceeds_per_txn_limit: "Amount is above the per-transaction limit",
  exceeds_daily_budget: "Amount would exceed the daily budget",
  mission_category_mismatch: "Product is outside this mission's allowed category",
  mission_quantity_exceeded: "Mission quantity limit would be exceeded",
  mission_budget_exceeded: "Mission budget would be exceeded",
  mission_expired: "Mission passport has expired",
  mission_constraints_changed: "Purchase no longer satisfies mission limits",
  delegation_revoked: "Delegation has been revoked or expired",
  specialist_unavailable: "Specialist is no longer active or verified",
  delegation_scope_exceeds_parent: "Delegated scope exceeds the parent passport",
  delegation_scope_not_supported: "Delegated scope exceeds the specialist's permissions",
  delegation_budget_exceeds_parent: "Delegated budget exceeds the parent passport",
  delegation_budget_exceeds_specialist: "Delegated budget exceeds the specialist's daily policy",
  delegation_exceeds_parent_mission: "Delegated limits exceed the parent mission",
  delegation_category_exceeds_parent: "Delegated category exceeds the parent mission",
  delegation_expiry_exceeds_parent: "Delegation expiry exceeds the parent passport",
  nested_delegation_not_allowed: "This delegation cannot be delegated again",
  invalid_delegation_target: "An agent cannot delegate a task to itself",
  specialist_not_found: "No verified specialist exists in this private network",
  firewall_hold: "Purchase held for human review by the Agent Firewall",
  firewall_blocked: "Purchase blocked by the Agent Firewall",
  rate_limited: "Too many requests in a short period",
  payment_failed: "Test payment could not be completed",
  pending_approval: "Human approval is required before this can run",
  invalid_params: "Request parameters are missing, malformed or not allowed",
  unknown_product: "Product does not exist",
  unknown_ticket: "IT ticket does not exist",
  internal_error: "Internal error (failed closed)",
} as const;

export const PASSPORT_ISSUER = "agentos";

/** Money is integer paise everywhere. Convert only for display. */
export const rupeesToPaise = (rupees: number) => Math.round(rupees * 100);
export const formatINR = (paise: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 })
    .format(paise / 100);
