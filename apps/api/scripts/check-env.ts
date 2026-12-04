import { config } from "../src/config";
import { getKeys } from "../src/crypto/keys";

const issues: string[] = [];
const dashboardUrl = process.env.VITE_SUPABASE_URL?.trim();
const dashboardKey = process.env.VITE_SUPABASE_ANON_KEY?.trim();

if (!dashboardUrl) issues.push("VITE_SUPABASE_URL is missing");
else if (dashboardUrl !== config.SUPABASE_URL) issues.push("VITE_SUPABASE_URL must match SUPABASE_URL");
if (!dashboardKey || dashboardKey.length < 20) issues.push("VITE_SUPABASE_ANON_KEY is missing or too short");

try {
  await getKeys();
} catch {
  issues.push("PASSPORT_PRIVATE_KEY / PASSPORT_PUBLIC_KEY are not valid Ed25519 PEM keys; run npm run keys");
}

if (issues.length) {
  console.error("Environment check failed:");
  for (const issue of issues) console.error(`- ${issue}`);
  process.exitCode = 1;
} else {
  console.log("Environment check passed. Required server and dashboard values are present; passport keys parse correctly.");
}
