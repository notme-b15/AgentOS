import type { ActionEnvelope, ConnectorExecutionContext, PreparedPurchase } from "@agentos/shared";

export type ParseResult<T> =
  | { success: true; data: T }
  | { success: false; detail: string };

export interface ConnectorReadAction<TParams = unknown> {
  name: string;
  scope: string;
  mode: "read";
  parse(input: unknown): ParseResult<TParams>;
  execute(params: TParams, context: ConnectorExecutionContext): Promise<unknown>;
  audit(params: TParams, result: unknown): Record<string, unknown>;
}

export interface ConnectorWriteAction<TParams = unknown> {
  name: string;
  scope: string;
  mode: "write";
  parse(input: unknown): ParseResult<TParams>;
  execute(params: TParams, context: ConnectorExecutionContext): Promise<unknown>;
  audit(params: TParams, result: unknown): Record<string, unknown>;
}

export interface ConnectorPurchaseAction<TParams = unknown, TState = unknown> {
  name: string;
  scope: string;
  mode: "purchase";
  parse(input: unknown): ParseResult<TParams>;
  /** Recover the connector-owned input from persisted approval data. */
  parseApproval(input: unknown): ParseResult<TParams>;
  prepare(params: TParams): Promise<PreparedPurchase<TState> | null>;
  notFoundDetail?(params: TParams): string;
  execute(
    params: TParams,
    prepared: PreparedPurchase<TState>,
    context: Required<ConnectorExecutionContext>,
  ): Promise<unknown>;
}

export interface ConnectorApprovalAction<TParams = unknown> {
  name: string;
  scope: string;
  mode: "approval";
  parse(input: unknown): ParseResult<TParams>;
  parseApproval(input: unknown): ParseResult<TParams>;
  approvalParams(params: TParams): Record<string, unknown>;
  summary(params: TParams): string;
  execute(params: TParams, context: ConnectorExecutionContext): Promise<unknown>;
  audit(params: TParams, result?: unknown): Record<string, unknown>;
}

export type ConnectorAction = ConnectorReadAction<any> | ConnectorWriteAction<any>
  | ConnectorApprovalAction<any> | ConnectorPurchaseAction<any, any>;

export interface AgentConnector {
  id: string;
  actions: readonly ConnectorAction[];
}

/** The action envelope is the stable boundary; connector internals stay private to the API. */
export type ConnectorRequest = ActionEnvelope;
