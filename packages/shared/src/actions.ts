/** Domain-neutral request shape shared by agents, connectors, and the gateway. */
export interface ActionEnvelope<TParams extends Record<string, unknown> = Record<string, unknown>> {
  action: string;
  params: TParams;
}

/** Context supplied only by AgentOS after passport authentication. */
export interface ConnectorExecutionContext {
  agentId: string;
  organizationId: string;
  transactionId?: string;
}

/** Trusted cost and resource facts returned by a connector, never by an agent. */
export interface PreparedPurchase<TState = unknown> {
  resourceId: string;
  quantity: number;
  amountPaise: number;
  merchant: string;
  category: string;
  audit: Record<string, unknown>;
  approvalParams: Record<string, unknown>;
  state: TState;
}
