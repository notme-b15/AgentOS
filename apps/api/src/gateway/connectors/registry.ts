import type { AgentConnector, ConnectorAction } from "./contract";

const actions = new Map<string, { connectorId: string; definition: ConnectorAction }>();
const connectors = new Map<string, AgentConnector>();

export function registerConnector(connector: AgentConnector): void {
  if (connectors.has(connector.id)) throw new Error(`connector already registered: ${connector.id}`);
  const names = new Set<string>();
  for (const action of connector.actions) {
    if (names.has(action.name) || actions.has(action.name)) {
      throw new Error(`connector action already registered: ${action.name}`);
    }
    names.add(action.name);
  }
  connectors.set(connector.id, connector);
  for (const definition of connector.actions) {
    actions.set(definition.name, { connectorId: connector.id, definition });
  }
}

export function resolveConnectorAction(name: string): ConnectorAction | undefined {
  return actions.get(name)?.definition;
}

export function getConnectorIdForAction(name: string): string | undefined {
  return actions.get(name)?.connectorId;
}
