import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const worker = "open-connector";
const schedule = "shared:FP_JOB_CONNECT";
const bucket = "open-connector-transit-files";
export const required = ["OOMOL_CONNECT_ADMIN_TOKEN", "OOMOL_CONNECT_ENCRYPTION_KEY", "OOMOL_CONNECT_RUNTIME_TOKEN"];

function ensure(ok, message) {
  if (!ok) throw new Error("Deployment blocked: " + message);
}

export function checkConfig(config, env) {
  ensure(config.name === worker && config.keep_vars === true && !config.env && !config.account_id, "unexpected Worker configuration");
  ensure(!env.CLOUDFLARE_ENV && (!env.WRANGLER_CI_OVERRIDE_NAME || env.WRANGLER_CI_OVERRIDE_NAME === worker), "Worker override");
  ensure(config.d1_databases?.length === 1 && config.d1_databases[0].binding === "DB" &&
    config.d1_databases[0].database_name === worker && !config.d1_databases[0].database_id &&
    config.d1_databases[0].migrations_dir === ".flareport/upstream/migrations", "expected unconfigured production DB binding");
  ensure(config.r2_buckets?.length === 1 && config.r2_buckets[0].binding === "TRANSIT_FILES" &&
    config.r2_buckets[0].bucket_name === bucket && !config.r2_buckets[0].preview_bucket_name, "wrong R2 binding");
  ensure(env.FLAREPORT_BUILD_SCHEDULE === undefined && config.vars?.FLAREPORT_SCHEDULE === schedule &&
    Array.isArray(config.triggers?.crons) && config.triggers.crons.length === 0, "expected shared maintenance only");
  ensure(config.assets?.binding === "ASSETS" && config.main === "worker.mjs", "unexpected assets or entry point");
  ensure(Array.isArray(config.secrets?.required) && config.secrets.required.length === required.length, "unexpected Secret list");
  for (const name of required) {
    ensure(config.secrets.required.includes(name) && !Object.hasOwn(config.vars ?? {}, name) && !(name in env),
      "runtime Secret must stay on the Worker: " + name);
  }
}

export function checkBuild(env) {
  ensure(env.WORKERS_CI === "1" && env.WORKERS_CI_BRANCH === "main" &&
    /^[a-f0-9]{40}$/.test(env.WORKERS_CI_COMMIT_SHA ?? "") &&
    env.OPEN_CONNECT_APPROVED_SHA === env.WORKERS_CI_COMMIT_SHA, "approve the exact main commit in Workers Builds");
  ensure(env.OPEN_CONNECT_D1_DATABASE_ID && env.OPEN_CONNECT_R2_BUCKET_NAME === bucket, "missing or incorrect existing resource settings");
}

function inspect(args) {
  try {
    return JSON.parse(execFileSync("npx", ["--yes", "wrangler@4.149.0", ...args, "--json"], {
      encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60000,
    }));
  } catch {
    throw new Error("Read-only Cloudflare check failed: " + args.slice(0, 2).join(" "));
  }
}

export function checkLive(expectedId, read = inspect) {
  const deployment = read(["deployments", "status", "--name", worker]);
  const [active] = deployment.versions;
  ensure(deployment.versions.length === 1 && active.percentage === 100 && active.version_id, "expected a single active version");
  const version = read(["versions", "view", active.version_id, "--name", worker]);
  ensure(version.id === active.version_id, "unexpected version");
  const bindings = version.resources.bindings;
  const has = (name, type, matches = () => true) =>
    bindings.some(item => item.name === name && item.type === type && matches(item));
  const database = read(["d1", "info", worker]);
  ensure(database.name === worker && database.uuid && expectedId === database.uuid &&
    has("DB", "d1", b => b.id === database.uuid), "D1 identity mismatch");
  ensure(has("TRANSIT_FILES", "r2_bucket", b => b.bucket_name === bucket), "R2 identity mismatch");
  // First cutover: the native deployment has no mode binding. Later releases
  // must still verify the exact shared mode, not merely allow any extra binding.
  const shared = has("FLAREPORT_SCHEDULE", "plain_text", b => b.text === schedule);
  ensure(has("ASSETS", "assets") && bindings.length === required.length + (shared ? 4 : 3), "review changed live bindings");
  for (const name of required) ensure(has(name, "secret_text"), "missing Worker Secret: " + name);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const config = JSON.parse(await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
  checkConfig(config, process.env);
  checkLive(process.env.OPEN_CONNECT_D1_DATABASE_ID ?? inspect(["d1", "info", worker]).uuid);
  console.log("Read-only verification passed: Worker, DB, R2, assets and three runtime Secret bindings.");
}
