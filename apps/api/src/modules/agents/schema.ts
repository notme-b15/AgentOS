import { z } from "zod";
import { PRODUCT_CATEGORIES, SCOPES } from "@agentos/shared";

const money = z.number().int().positive(); // integer paise
const ttl = z.number().int().min(1).max(7 * 24 * 3600).default(2 * 60 * 60);

const policyFields = z.object({
  scopes: z
    .array(z.enum(SCOPES))
    .min(1)
    .refine((a) => new Set(a).size === a.length, "duplicate scopes")
    .refine((a) => !a.includes("delegate") || a.includes("purchase"), "delegate scope requires purchase scope"),
  max_per_txn: money,
  daily_budget: money,
  approval_threshold: money,
});

type Limits = { max_per_txn: number; daily_budget: number; approval_threshold: number };

// Keeps limits coherent: threshold <= per-transaction cap <= daily budget
function limitChecks(p: Limits, ctx: z.RefinementCtx) {
  if (p.approval_threshold > p.max_per_txn) {
    ctx.addIssue({ code: "custom", path: ["approval_threshold"], message: "must be <= max_per_txn" });
  }
  if (p.max_per_txn > p.daily_budget) {
    ctx.addIssue({ code: "custom", path: ["max_per_txn"], message: "must be <= daily_budget" });
  }
}

export const registerSchema = policyFields
  .extend({ name: z.string().trim().min(1).max(80), ttl_seconds: ttl })
  .superRefine(limitChecks);

export const policyUpdateSchema = policyFields
  .extend({ ttl_seconds: ttl })
  .superRefine(limitChecks);

export const rotateSchema = z.object({ ttl_seconds: ttl });

export const missionSchema = z.object({
  task: z.string().trim().min(3).max(160),
  category: z.enum(PRODUCT_CATEGORIES),
  max_quantity: z.number().int().min(1).max(100),
  budget: money,
  ttl_seconds: z.number().int().min(60).max(24 * 60 * 60).default(60 * 60),
}).strict();

export const specialistProfileSchema = z.object({
  agent_id: z.string().min(1).max(64),
  display_name: z.string().trim().min(1).max(80),
  category: z.enum(PRODUCT_CATEGORIES),
  description: z.string().trim().min(10).max(400),
}).strict();

const delegationScopes = ["search_products", "purchase", "check_budget"] as const;
export const delegateTaskSchema = z.object({
  specialist_agent_id: z.string().min(1).max(64),
  task: z.string().trim().min(3).max(160),
  scopes: z.array(z.enum(delegationScopes)).min(1).refine((a) => a.includes("purchase"), "delegated mission requires purchase scope")
    .refine((a) => new Set(a).size === a.length, "duplicate scopes"),
  budget: money,
  max_quantity: z.number().int().min(1).max(100),
  ttl_seconds: z.number().int().min(60).max(24 * 3600).default(15 * 60),
}).strict();
