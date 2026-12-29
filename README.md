# OpenConnector · in-place FlarePort adoption

This is the deployment repository for **one existing Worker**, not a new-instance template.
This deployment uses OpenConnector v1.13.0 (FlarePort adapter 0.1.11).
A pull request, a passing build, and a production rollout are separate steps.

| Keep unchanged | Existing target |
| --- | --- |
| Worker and D1 database | `open-connector` (binding `DB`) |
| R2 bucket | `open-connector-transit-files` (binding `TRANSIT_FILES`) |
| Static files | `ASSETS` |
| Maintenance | Every minute via FlarePort's private `FP_JOB_CONNECT` binding; no native Cron |
| Runtime secrets | `OOMOL_CONNECT_ADMIN_TOKEN`, `OOMOL_CONNECT_ENCRYPTION_KEY`, `OOMOL_CONNECT_RUNTIME_TOKEN` |

Do **not** create a Worker, provision storage, or enter replacement secrets. Keep the original hostname and routes.
Wrangler must inherit all three existing secrets. Never put their values in Git, build variables, logs or CI.
A database export does not back up the Worker encryption key. Losing the Worker or replacing its key can permanently prevent access to existing credentials.

## Validate without deploying

Use Node 24.22.1+ on the 24 line or 26.12.1+. In a clean checkout:

```sh
npm test
npm run build
npm run validate:cloudflare
```

The build verifies the pinned archive digest in [upstream.lock.json](upstream.lock.json), applies the reviewed Cloudflare overlay, installs from the upstream lockfile and builds the web assets. GitHub Actions only tests and dry-runs the Worker. It does not receive Cloudflare credentials.
An authorized operator can additionally run `node scripts/adoption.mjs` for a read-only live binding check. This verifies binding metadata, **not** the values or decryptability of the secrets.

The deployment-only [dependency patch](patches/runtime-dependencies.patch) updates the upstream npm lock for mailparser, es-toolkit and Hono within declared ranges before installation. Review it on each upstream change and remove it once upstream includes the fixes. A patch conflict must stop the build.

## Production release checklist

1. Verify the current Worker, routes, live version, original D1 UUID and R2 bucket. Confirm the administrator can load existing connections and OAuth settings. Record the previous version and build configuration securely.
2. Review dependency advisories and the upstream [1.11](https://github.com/oomol-lab/open-connector/releases/tag/v1.11.0), [1.12](https://github.com/oomol-lab/open-connector/releases/tag/v1.12.0), [1.12.1](https://github.com/oomol-lab/open-connector/releases/tag/v1.12.1) and [1.13](https://github.com/oomol-lab/open-connector/releases/tag/v1.13.0) changes, particularly provider replacements and OAuth changes.
3. Disable preview builds, pause the legacy updater and deployment path, and drain outstanding builds. Quiesce writes for the maintenance window. Export D1 privately and capture a fresh Time Travel bookmark. Rehearse restoration and check the pending migration list against the reviewed release (0023–0027 for the initial adoption).
4. Connect **the original Worker** to this repository on `main`. Verify the build token can read deployment, version and D1 metadata before approving the rollout. Use `npm run build` and `npm run deploy` only. Do not override Workers CI variables, set `FLAREPORT_BUILD_SCHEDULE`, or use a direct Wrangler deploy or preview command.
5. In Workers Builds set `OPEN_CONNECT_D1_DATABASE_ID` to the original UUID and `OPEN_CONNECT_R2_BUCKET_NAME` to the original bucket. Only after review, set `OPEN_CONNECT_APPROVED_SHA` to the exact 40-character **main commit** and run that build. Remove the approval immediately after the attempt. This is a guard against mistakes, not a substitute for protected branches and restricted build settings.
6. The deploy command rechecks identities and bindings, writes the D1 ID only into the ephemeral checkout, **applies D1 migrations first**, then publishes the Worker. Never run it as a test. If a check fails, stop and investigate. Do not commit generated configuration.
7. Verify the active version, original hostname, bindings and absence of a native Cron. Confirm the FlarePort scheduler records successful `FP_JOB_CONNECT` calls every minute. Check health, sign-in, existing connections, OAuth settings, provider schemas and error logs before resuming writes. Do not send test actions to third parties.

For a [scheduler rollback](https://github.com/LJAYi/flareport/blob/main/docs/shared-scheduler.md), pause and drain the shared job first. Restore the native minute trigger and native-mode guard together in a reviewed release; retain the live binding check for the transition. Do not use a build override.

**Recovery:** Stop further builds on failure. Inspect applied migrations even if upload failed. Restore the prior Worker version only if compatible with the current data. Worker rollback does not undo D1 changes. A D1 restore needs a separate decision, a recovery point and reconciliation of newer writes. Keep the original Worker and secrets throughout.

## Updates and licensing

Use manual review. Bot registration is separate; no scheduled repository updater or automatic merge is enabled by this configuration. Review any adapter wiring changes manually, preserving the deployment guards and storage bindings.

OpenConnector uses its [own license](licenses/open-connector/LICENSE.txt), including restrictions on hosted or managed services for third parties. See [upstream attribution and notices](UPSTREAM.md). Thanks to the OpenConnector maintainers and contributors.
