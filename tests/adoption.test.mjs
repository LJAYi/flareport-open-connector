import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { checkBuild, checkConfig, checkLive, required } from "../scripts/adoption.mjs";

const config = JSON.parse(readFileSync(new URL("../wrangler.jsonc", import.meta.url)));
const bucket = "open-connector-transit-files";
const build = {
  WORKERS_CI: "1", WORKERS_CI_BRANCH: "main", WORKERS_CI_COMMIT_SHA: "a".repeat(40),
  OPEN_CONNECT_APPROVED_SHA: "a".repeat(40), OPEN_CONNECT_D1_DATABASE_ID: "test-db",
  OPEN_CONNECT_R2_BUCKET_NAME: bucket,
};

test("only explicitly approved production builds can configure storage", () => {
  checkBuild(build);
  for (const change of [{ WORKERS_CI: "" }, { WORKERS_CI_BRANCH: "canary" },
    { OPEN_CONNECT_APPROVED_SHA: "b".repeat(40) }, { OPEN_CONNECT_D1_DATABASE_ID: "" },
    { OPEN_CONNECT_R2_BUCKET_NAME: "open-connector" }]) {
    assert.throws(() => checkBuild({ ...build, ...change }), /blocked/);
  }
});

test("preview builds and unapproved deployments stop before touching the checkout", () => {
  for (const script of ["prepare-upstream.mjs", "configure-existing-resources.mjs"]) {
    const child = spawnSync(process.execPath, ["scripts/" + script], {
      cwd: new URL("../", import.meta.url), encoding: "utf8",
      env: { ...build, WORKERS_CI_BRANCH: "preview", FLAREPORT_ARCHIVE_PATH: "not-a-fixture" },
    });
    assert.equal(child.status, 1);
    assert.match(child.stderr, /Deployment blocked: approve/);
  }
});

test("no shadowing of runtime Secrets, stale test IDs, previews or schedule overrides", () => {
  checkConfig(config, build);
  for (const name of required) {
    assert.throws(() => checkConfig({ ...config, vars: { ...config.vars, [name]: "" } }, build), /Secret/);
    assert.throws(() => checkConfig(config, { ...build, [name]: "" }), /Secret/);
  }
  assert.throws(() => checkConfig(config, { WRANGLER_CI_OVERRIDE_NAME: "other" }), /override/);
  assert.throws(() => checkConfig(config, { FLAREPORT_BUILD_SCHEDULE: "shared:FP_JOB_CONNECT" }), /maintenance/);
  for (const change of [{ name: "flareport-open-connector" }, { keep_vars: false },
    { d1_databases: [{ ...config.d1_databases[0], database_id: "test" }] },
    { r2_buckets: [{ ...config.r2_buckets[0], preview_bucket_name: "test" }] },
    { assets: {} }, { vars: {} }, { vars: { FLAREPORT_SCHEDULE: "disabled" } },
    { vars: { FLAREPORT_SCHEDULE: "shared:FP_JOB_VAULT" } },
    { triggers: { crons: ["* * * * *"] } }, { triggers: {} }, { triggers: { crons: "" } }, { secrets: {} }]) {
    assert.throws(() => checkConfig({ ...config, ...change }, build), /blocked/);
  }
});

test("compare the active Worker to D1 metadata, original R2, assets and all three Secret types", () => {
  const bindings = [
    { type: "d1", name: "DB", id: "test-db" }, { type: "r2_bucket", name: "TRANSIT_FILES", bucket_name: bucket },
    { type: "assets", name: "ASSETS" }, ...required.map(name => ({ name, type: "secret_text" })),
  ];
  function verify(items, percentage = 100, id = "test-db") {
    checkLive(id, ([cmd]) => ({
      deployments: { versions: [{ version_id: "current", percentage }] },
      versions: { id: "current", resources: { bindings: items } },
      d1: { uuid: "test-db", name: "open-connector" },
    })[cmd]);
  }
  verify(bindings);
  const shared = { name: "FLAREPORT_SCHEDULE", type: "plain_text", text: "shared:FP_JOB_CONNECT" };
  verify([...bindings, shared]);
  assert.throws(() => verify([...bindings, { ...shared, text: "shared:FP_JOB_VAULT" }]), /bindings/);
  assert.throws(() => verify([...bindings, shared, { name: "EXTRA", type: "plain_text" }]), /bindings/);
  assert.throws(() => verify([...bindings, { name: "FLAREPORT_SCHEDULE", type: "plain_text" }]), /bindings/);
  assert.throws(() => verify(bindings, 50), /single active/);
  assert.throws(() => verify(bindings, 100, "stale"), /D1/);
  for (const item of bindings) assert.throws(() => verify(bindings.filter(b => b !== item)), /blocked/);
  assert.throws(() => verify(bindings.map(b => ({ ...b, bucket_name: "wrong" }))), /R2/);
  assert.throws(() => verify(bindings.map(b => ({ ...b, id: "wrong" }))), /D1/);
  assert.throws(() => verify(bindings.map(b => b.type === "secret_text" ? { ...b, type: "plain_text" } : b)), /Secret/);
});
