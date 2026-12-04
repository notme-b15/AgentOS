import type { Agent, AuditRow, MissionClaims, Policy } from "@agentos/shared";

export type { AuditRow };
export type AgentView = Agent & { policy: Policy | null };

export interface ApprovalRow {
  id: string;
  agent_id: string;
  action: string;
  params: {
    product_id?: string; qty?: number;
    firewall?: { summary?: string; rule?: string; signal_count?: number; window_seconds?: number };
    request_summary?: string; title?: string; ticket_id?: string; service?: string; reason?: string;
    [key: string]: any;
  };
  amount: number | null;
  status: "pending" | "processing" | "approved" | "denied";
  decided_by: string | null;
  decided_at: string | null;
  result: { order_id?: string; transaction_id?: string; id?: string; status?: string; [key: string]: unknown } | null;
  note: string | null;
  created_at: string;
}

export interface TxRow {
  id: string;
  agent_id: string;
  amount: number;
  merchant: string | null;
  status: string;
  reason: string | null;
  created_at: string;
}

export interface Integrity {
  valid: boolean | null;       // null = not checked yet / could not check
  broken_at: number | null;
  checking: boolean;
  error?: string;
}

export interface IncidentAlert {
  id: number;
  agent_id: string | null;
  action: "alert" | "firewall_alert";
  decision: string;
  reason: string | null;
  payload: Record<string, any> | null;
  created_at: string;
  hash: string;
}

export interface IncidentEvidence {
  id: string;
  source_table: "audit_log" | "approvals" | "transactions";
  source_id: string;
  occurred_at: string;
  title: string;
  summary: string;
  recorded: Record<string, unknown>;
}

export interface IncidentDetail {
  alert: IncidentAlert;
  window: { from: string; to: string };
  facts: Array<{ evidence_id: string; occurred_at: string; statement: string }>;
  timeline: IncidentEvidence[];
}

export interface IncidentAnalysis {
  kind: "ai_generated_hypotheses";
  label: string;
  model: string;
  generated_at: string;
  summary: string;
  hypotheses: Array<{
    statement: string;
    confidence: "low" | "medium";
    evidence_ids: string[];
  }>;
}

export interface NetworkSpecialist {
  agent_id: string;
  owner: string;
  display_name: string;
  category: string;
  description: string;
  verified_at: string;
  created_at: string;
  agent_name?: string;
}

export interface DelegationView {
  id: string;
  parent_agent_id: string;
  specialist_agent_id: string;
  mission_id: string;
  status: "active" | "revoked";
  task: string;
  category: string;
  scopes: string[];
  budget: number;
  max_quantity: number;
  created_at: string;
  expires_at: string;
  parent_name?: string;
  specialist_name?: string;
}

export interface DelegationView {
  id: string;
  parent_agent_id: string;
  specialist_agent_id: string;
  mission_id: string;
  status: "active" | "revoked";
  created_at: string;
  expires_at: string;
  parent_name?: string;
  specialist_name?: string;
}

export interface NetworkSpecialist {
  agent_id: string;
  owner: string;
  display_name: string;
  category: string;
  description: string;
  verified_at: string;
  created_at: string;
  agent_name?: string;
}

export interface RegisterResult {
  agent: AgentView;
  policy: Policy;
  passport: string;
  expires_at: string;
  mission?: MissionClaims;
}
