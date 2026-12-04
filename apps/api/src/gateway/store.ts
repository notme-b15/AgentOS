import type { Product } from "@agentos/shared";
import { config } from "../config";

const TIMEOUT_MS = 5000;

async function storeFetch(path: string, init?: RequestInit) {
  return fetch(`${config.MOCK_STORE_URL}${path}`, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
}

export async function searchStoreProducts(query: string): Promise<Product[]> {
  const res = await storeFetch(`/products?query=${encodeURIComponent(query)}`);
  if (!res.ok) throw new Error(`store search failed: ${res.status}`);
  return res.json() as Promise<Product[]>;
}

/** The REAL price comes from the store, never from the agent. null = no such product. */
export async function getProduct(id: string): Promise<Product | null> {
  const res = await storeFetch(`/products/${encodeURIComponent(id)}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`store lookup failed: ${res.status}`);
  return res.json() as Promise<Product>;
}

export interface StoreOrder {
  order_id: string; product_name: string; qty: number; total_paise: number;
}

export async function createOrder(input: {
  product_id: string; qty: number; agent_id: string; transaction_id: string; organization_id: string;
}): Promise<StoreOrder> {
  const res = await storeFetch("/orders", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.MOCK_STORE_TOKEN}`,
      "X-AgentOS-Organization-ID": input.organization_id,
    },
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error(`store order failed: ${res.status}`);
  return res.json() as Promise<StoreOrder>;
}
