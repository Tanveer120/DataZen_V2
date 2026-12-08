# DataZen v1 -> v2 Cutover Runbook (`RPTAPP` -> `DZAPP`)

1. **User Reconciliation**: Run `npx tsx database/scripts/reconcile-v1-users.ts` to resolve v1 `sAMAccountName` accounts against Active Directory and generate `docs/cutover-user-map.md`.
2. **Freeze v1 & Backup**: Put v1 in read-only/maintenance mode and export a full `RPTAPP` Data Pump (`expdp`) backup.
3. **Provision `DZAPP` Schema**: Create `DZAPP`, run `npm run migrate` (`V0001`–`V0013` + `S0001`–`S0003`), and seed the initial `SYS_ADMIN` AD group:
   `npx tsx scripts/bootstrap-ad-group.ts --group "<AD_GROUP_NAME>" --role SYS_ADMIN`
4. **Migrate v1 Data**: Run idempotent `npx tsx database/scripts/migrate-from-v1.ts` (re-keys reports, versions, templates, favorites, and permissions by AD identity; never copies password hashes).
5. **Re-Introspect & Re-Describe**: Re-introspect all registered `DZ_DATA_SOURCES` and re-describe migrated SQL versions via Admin UI.
6. **Load Test & UAT**: Run `npx tsx scripts/load-test.ts` with 25–50 concurrent users (mixed paging + XLSX export) to verify p95 latency and RSS stability, complete UAT sign-off, switch DNS, and keep v1 read-only for 2 weeks before archival.
