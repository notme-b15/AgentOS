import { readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const supabaseDirectory = path.join(root, "supabase");
const migrationsDirectory = path.join(supabaseDirectory, "migrations");
const agentosTables = [
  "agents",
  "policies",
  "transactions",
  "approvals",
  "audit_log",
  "mission_usage",
  "specialist_registry",
  "delegations",
];
const workspaceTables = ["organizations", "organization_memberships"];
const migrations = [
  { version: "20261204000001", name: "core_tables", source: "001_core_tables.sql" },
  { version: "20261204000002", name: "audit_chain", source: "002_audit_chain.sql" },
  { version: "20261204000003", name: "spend", source: "003_spend.sql" },
  { version: "20261204000004", name: "rls_realtime", source: "004_rls_realtime.sql" },
  { version: "20261204000005", name: "ledger_helpers", source: "005_ledger_helpers.sql" },
  { version: "20261204000006", name: "approvals_result", source: "006_approvals_result.sql" },
  { version: "20261204000007", name: "mission_usage", source: "007_mission_usage.sql" },
  { version: "20261204000008", name: "agent_network", source: "008_agent_network.sql" },
  { version: "20261204000009", name: "organization_workspaces", source: "009_organization_workspaces.sql" },
];

function readEnvValue(text, key) {
  const line = text.split(/\r?\n/).find((entry) => entry.trim().startsWith(`${key}=`));
  if (!line) return undefined;
  let value = line.slice(line.indexOf("=") + 1).trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    value = value.slice(1, -1);
  } else {
    value = value.replace(/\s+#.*$/, "").trim();
  }
  return value;
}

async function loadConfiguration() {
  const envText = await readFile(path.join(root, ".env"), "utf8").catch(() => "");
  const supabaseUrl = process.env.SUPABASE_URL || readEnvValue(envText, "SUPABASE_URL");
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || readEnvValue(envText, "SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) {
    throw new Error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the root .env first.");
  }

  let url;
  try {
    url = new URL(supabaseUrl);
  } catch {
    throw new Error("SUPABASE_URL in the root .env is not a valid URL.");
  }
  const match = url.hostname.match(/^([a-z0-9]{20})\.supabase\.co$/i);
  if (!match) {
    throw new Error("SUPABASE_URL must be a hosted Supabase project URL so the installer can identify the target project.");
  }
  return { url: url.origin, projectRef: match[1], serviceKey };
}

async function inspectExistingSchema({ url, serviceKey }) {
  const results = await Promise.all([...agentosTables, ...workspaceTables].map(async (table) => {
    let response;
    try {
      response = await fetch(`${url}/rest/v1/${table}?select=*&limit=0`, {
        headers: {
          apikey: serviceKey,
          authorization: `Bearer ${serviceKey}`,
        },
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new Error("Could not reach Supabase to check the database. No migrations were applied.");
    }
    const body = await response.text();
    if (response.ok) return { table, exists: true };

    let error;
    try { error = JSON.parse(body); } catch { error = {}; }
    if (response.status === 404 && error.code === "PGRST205") return { table, exists: false };
    throw new Error(`Could not safely inspect table '${table}' (HTTP ${response.status}). No migrations were applied.`);
  }));
  return results.filter((result) => result.exists).map((result) => result.table);
}

async function writeMigrations() {
  await mkdir(migrationsDirectory, { recursive: true });
  for (const migration of migrations) {
    const sourcePath = path.join(root, "db", migration.source);
    const destination = path.join(migrationsDirectory, `${migration.version}_${migration.name}.sql`);
    const sql = await readFile(sourcePath, "utf8");
    const generated = `-- Generated from db/${migration.source}; edit the source file instead.\n${sql.trimEnd()}\n`;
    const existing = await readFile(destination, "utf8").catch(() => undefined);
    if (existing !== undefined && existing !== generated) {
      throw new Error(`Refusing to overwrite changed migration ${path.relative(root, destination)}.`);
    }
    if (existing === undefined) await writeFile(destination, generated, "utf8");
  }
}

function runSupabase(args, capture = false) {
  const executable = process.platform === "win32" ? "npx.cmd" : "npx";
  const result = spawnSync(executable, ["--yes", "supabase@v2.stable", ...args], {
    cwd: root,
    stdio: capture ? "pipe" : "inherit",
    encoding: capture ? "utf8" : undefined,
    shell: process.platform === "win32",
  });
  if (result.error) throw new Error(`Could not start the Supabase CLI: ${result.error.message}`);
  if (capture) {
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
  }
  if (result.status !== 0) throw new Error(`Supabase CLI command failed: supabase ${args.join(" ")}`);
  return capture ? `${result.stdout ?? ""}\n${result.stderr ?? ""}` : "";
}

function remoteMigrationVersions(output) {
  const versions = new Set();
  for (const line of output.split(/\r?\n/)) {
    const columns = line.split(/[│|]/);
    const match = columns[1]?.match(/\b\d{14}\b/);
    if (match) versions.add(match[0]);
  }
  return versions;
}

async function main() {
  const config = await loadConfiguration();
  console.log(`Checking Supabase project ${config.projectRef} before setup...`);
  const existingTables = await inspectExistingSchema(config);
  const corePresent = agentosTables.filter((table) => existingTables.includes(table));
  const workspacePresent = workspaceTables.filter((table) => existingTables.includes(table));

  const freshDatabase = existingTables.length === 0;
  const legacyDatabase = corePresent.length === agentosTables.length && workspacePresent.length === 0;
  const workspaceDatabase = corePresent.length === agentosTables.length && workspacePresent.length === workspaceTables.length;
  if (!freshDatabase && !legacyDatabase && !workspaceDatabase) {
    throw new Error(`Found a partial or mixed AgentOS schema (${existingTables.join(", ")}). Refusing to apply migrations; inspect this database before continuing.`);
  }

  await writeMigrations();
  console.log(`${freshDatabase ? "Fresh" : "Existing"} AgentOS database confirmed. The Supabase CLI will ask you to sign in and link this project if needed.`);
  runSupabase(["login"]);

  const linkedProjectFile = path.join(supabaseDirectory, ".temp", "project-ref");
  const linkedRef = (await readFile(linkedProjectFile, "utf8").catch(() => "")).trim();
  if (linkedRef !== config.projectRef) {
    console.log(`Linking the CLI to project ${config.projectRef}; enter that project's database password when prompted.`);
    runSupabase(["link", "--project-ref", config.projectRef]);
  }

  const output = runSupabase(["migration", "list", "--linked"], true);
  const remote = remoteMigrationVersions(output);
  const baseline = migrations.slice(0, 8).map((migration) => migration.version);
  const workspaceVersion = migrations[8].version;
  const unknownRemote = [...remote].filter((version) => !migrations.some((migration) => migration.version === version));
  if (unknownRemote.length) {
    throw new Error(`Remote database has migrations absent from this checkout (${unknownRemote.join(", ")}). No schema migration was applied.`);
  }

  if (freshDatabase && remote.size > 0) {
    throw new Error("The remote database has migration history but no AgentOS tables. Refusing to apply migrations to this inconsistent state.");
  }
  if (!freshDatabase && remote.size === 0) {
    const alreadyApplied = legacyDatabase ? baseline : [...baseline, workspaceVersion];
    console.log(`Existing AgentOS schema has no Supabase migration history. Recording ${alreadyApplied.length} verified migrations as already applied.`);
    runSupabase(["migration", "repair", ...alreadyApplied, "--status", "applied", "--linked"]);
  } else if (!freshDatabase && !baseline.every((version) => remote.has(version))) {
    throw new Error("Remote migration history does not match the existing AgentOS schema. No schema migration was applied.");
  } else if (legacyDatabase && remote.has(workspaceVersion)) {
    throw new Error("Migration history says the workspace migration was applied, but its tables are missing. No schema migration was applied.");
  } else if (workspaceDatabase && !remote.has(workspaceVersion)) {
    console.log("Workspace tables already exist; recording the workspace migration as applied without rerunning its SQL.");
    runSupabase(["migration", "repair", workspaceVersion, "--status", "applied", "--linked"]);
  }

  console.log("Applying AgentOS migrations to the linked project...");
  runSupabase(["db", "push", "--linked"]);
  console.log("AgentOS database setup completed. Demo seed data was not added.");
}

main().catch((error) => {
  console.error(`\nDatabase setup stopped: ${error.message}`);
  process.exitCode = 1;
});
