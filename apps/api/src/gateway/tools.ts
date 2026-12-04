import { z } from "zod";
import { formatINR, type PassportClaims } from "@agentos/shared";
import { missionUsage, spentToday } from "../modules/ledger/service";

export const budgetSchema = z.object({}).strict();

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
