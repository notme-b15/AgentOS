import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";
import { createHash } from "node:crypto";

// Load the single .env at the repo root
const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, "../../../.env") });

const schema = z.object({
  SUPABASE_URL: z.string().url(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20),
  // Ed25519 passport keys: generate with `npm run keys`
  PASSPORT_PRIVATE_KEY: z.string().min(50),
  PASSPORT_PUBLIC_KEY: z.string().min(50),
  API_PORT: z.coerce.number().default(Number(process.env.PORT ?? 4000)),
  API_PUBLIC_URL: z.string().url().default("http://localhost:4000"),
  MOCK_STORE_URL: z.string().url().default("http://localhost:4100"),
  MOCK_STORE_TOKEN: z.string().min(16).optional(),
  MOCK_HELPDESK_URL: z.string().url().default("http://localhost:4200"),
  MOCK_HELPDESK_TOKEN: z.string().min(16).optional(),
  DASHBOARD_ORIGIN: z.string().url().default("http://localhost:5173"),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().default("gemini-3.8-flash"),
  GEMINI_FALLBACK_MODEL: z.string().optional(),
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_CURRENCY: z.string().regex(/^inr$/i).default("inr").transform((v) => v.toLowerCase()),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error("\nInvalid environment. Check your root .env (copy from .env.example).");
  console.error("Passport keys missing? Run `npm run keys` and paste both lines into .env.\n");
  console.error(parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const config = {
  ...parsed.data,
  MOCK_HELPDESK_TOKEN: parsed.data.MOCK_HELPDESK_TOKEN
    ?? createHash("sha256").update(parsed.data.PASSPORT_PRIVATE_KEY).update("agentos-mock-helpdesk").digest("hex"),
  MOCK_STORE_TOKEN: parsed.data.MOCK_STORE_TOKEN
    ?? createHash("sha256").update(parsed.data.PASSPORT_PRIVATE_KEY).update("agentos-mock-store").digest("hex"),
};
