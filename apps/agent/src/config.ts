import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(here, "../../..");

// Read the root .env WITHOUT copying it into process.env, and keep only the keys
// the agent needs. The Supabase service-role key never enters this process.
const file = path.join(REPO_ROOT, ".env");
const fromFile = fs.existsSync(file) ? dotenv.parse(fs.readFileSync(file)) : {};
const NEEDED = [
  "GEMINI_API_KEY", "GEMINI_MODEL", "API_URL", "AGENT_PASSPORT", "DEBUG_AGENT",
  // demo bootstrap only (stands in for "the owner hands the agent a passport")
  "VITE_SUPABASE_URL", "VITE_SUPABASE_ANON_KEY", "TEST_EMAIL", "TEST_PASSWORD",
] as const;

const pick = (k: (typeof NEEDED)[number]) => process.env[k] || fromFile[k] || undefined;

export const cfg = {
  debug: pick("DEBUG_AGENT") === "1",
  geminiKey: pick("GEMINI_API_KEY"),
  model: pick("GEMINI_MODEL") ?? "gemini-2.5-flash",
  apiUrl: pick("API_URL") ?? "http://localhost:4000",
  passport: pick("AGENT_PASSPORT"),
  supabaseUrl: pick("VITE_SUPABASE_URL"),
  supabaseAnon: pick("VITE_SUPABASE_ANON_KEY"),
  email: pick("TEST_EMAIL"),
  password: pick("TEST_PASSWORD"),
};
