import type { Agent, AuditRow, Policy } from "@agentos/shared";

export type { AuditRow };
export type AgentView = Agent & { policy: Policy | null };

export interface ApprovalRow {
  id: string;
  agent_id: string;
  action: string;
  params: { product_id?: string; qty?: number };
  amount: number | null;
  status: "pending" | "processing" | "approved" | "denied";
  decided_by: string | null;
  decided_at: string | null;
  result: { order_id?: string; transaction_id?: string; [key: string]: unknown } | null;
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

export interface RegisterResult {
  agent: AgentView;
  policy: Policy;
  passport: string;
  expires_at: string;
}
