import type { SCOPES, DENIAL_REASONS } from "./constants";

export type Scope = (typeof SCOPES)[number];
export type DenialReason = keyof typeof DENIAL_REASONS;
export type AgentStatus = "active" | "revoked";
export type Decision = "allowed" | "blocked" | "pending";

/** Everything the gateway needs to enforce lives INSIDE the signed token. */
export interface PassportClaims {
  sub: string;                 // agent id
  scopes: Scope[];
  max_per_txn: number;         // paise
  daily_budget: number;        // paise
  approval_threshold: number;  // paise
  mission?: MissionClaims;
  delegation?: DelegationClaims;
  owner: string;
  organization_id?: string;
  ver: number;                 // must match agents.token_version
  jti?: string;
  iss?: string;
  iat?: number;
  exp?: number;
}

export interface MissionClaims {
  id: string;
  task: string;
  category: ProductCategory;
  max_quantity: number;
  budget: number;              // paise, cumulative across this mission
  expires_at: number;          // Unix seconds
}

export interface DelegationClaims {
  id: string;
  specialist_agent_id: string;
  mission_id: string;
  parent_mission?: MissionClaims;
}

export type ProductCategory = "stationery" | "computer_accessories" | "computers" | "furniture";

export interface Product {
  id: string;
  name: string;
  merchant: string;
  price_paise: number;
  description: string;
  category: ProductCategory;
}

export type GatewayResponse =
  | { ok: true; result: unknown; firewall?: FirewallOutcome }
  | { ok: false; reason: DenialReason; detail?: string; approval_id?: string; firewall?: FirewallOutcome };

export interface FirewallOutcome {
  outcome: "allow" | "hold" | "block";
  summary: string;
  signal_count: number;
  window_seconds: number;
}

export interface AuditRow {
  id: number;
  agent_id: string | null;
  action: string;
  decision: Decision;
  reason: string | null;
  payload: Record<string, unknown> | null;
  created_at: string;
  prev_hash: string;
  hash: string;
}

export interface Policy {
  agent_id: string;
  scopes: Scope[];
  max_per_txn: number;         // paise
  daily_budget: number;        // paise
  approval_threshold: number;  // paise
  updated_at: string;
}

export interface Agent {
  id: string;
  organization_id: string;
  name: string;
  owner: string;
  status: AgentStatus;
  token_version: number;
  created_at: string;
}
