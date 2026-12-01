import { z } from "zod";
import { formatINR, type PassportClaims, type Product } from "@agentos/shared";
import { missionUsage, spentToday } from "../modules/ledger/service";
import { createOrder, searchStoreProducts } from "./store";

// .strict(): unexpected keys are REJECTED. An agent that tries to pass its own
// `amount` or `price` is not ignored, it is blocked and logged.
export const searchSchema = z.object({ query: z.string().trim().max(100).default("") }).strict();
export const budgetSchema = z.object({}).strict();
export const purchaseSchema = z.object({
  product_id: z.string().min(1).max(64),
  qty: z.number().int().min(1).max(10).default(1),
}).strict();

// Both paise (exact) and rupees (readable) so an LLM never has to guess units
const withInr = (p: Product) => ({
  id: p.id, name: p.name, merchant: p.merchant, description: p.description,
  category: p.category, price_paise: p.price_paise, price_inr: formatINR(p.price_paise),
});

export async function searchProducts(query: string) {
  const items = await searchStoreProducts(query);
  return { count: items.length, products: items.map(withInr) };
}

export async function budgetSummary(agentId: string, claims: PassportClaims) {
  const spent = await spentToday(agentId);
  const remaining = Math.max(claims.daily_budget - spent, 0);
  const result: Record<string, unknown> = {
    daily_budget_paise: claims.daily_budget, daily_budget_inr: formatINR(claims.daily_budget),
    spent_today_paise: spent, spent_today_inr: formatINR(spent),
    remaining_paise: remaining, remaining_inr: formatINR(remaining),
    max_per_purchase_paise: claims.max_per_txn, max_per_purchase_inr: formatINR(claims.max_per_txn),
    approval_needed_above_paise: claims.approval_threshold,
    approval_needed_above_inr: formatINR(claims.approval_threshold),
  };
  if (claims.mission) {
    const childUsage = await missionUsage(claims.mission.id, agentId);
    result.mission = {
      task: claims.mission.task, category: claims.mission.category,
      budget_paise: claims.mission.budget, budget_inr: formatINR(claims.mission.budget),
      spent_paise: childUsage.spent, remaining_paise: Math.max(0, claims.mission.budget - childUsage.spent),
      max_quantity: claims.mission.max_quantity, quantity_used: childUsage.quantity,
      expires_at: new Date(claims.mission.expires_at * 1000).toISOString(),
    };
    if (claims.delegation?.parent_mission) {
      const parentUsage = await missionUsage(claims.delegation.parent_mission.id, agentId);
      result.parent_mission_remaining_paise = Math.max(0,
        claims.delegation.parent_mission.budget - parentUsage.spent);
    }
  }
  return result;
}

export async function placeOrder(
  agentId: string, product: Product, qty: number, transactionId: string
) {
  const order = await createOrder({
    product_id: product.id, qty, agent_id: agentId, transaction_id: transactionId,
  });
  return {
    order_id: order.order_id, product: order.product_name, quantity: order.qty,
    total_paise: order.total_paise, total_inr: formatINR(order.total_paise),
    transaction_id: transactionId,
  };
}
