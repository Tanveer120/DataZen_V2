import { AdminShell } from "../layouts/AdminShell.js";
import { Badge, SurfacePanel, EmptyState } from "../components/Primitives.js";
import { esc } from "../html.js";
import type {
  DataSourceRow,
  AvailableOracleObject,
} from "../../../server/repositories/dataSourceRepo.js";
import type {
  ReportListItem,
  ReportVersionRow,
  ReportPermissionEntry,
} from "../../../server/repositories/reportRepo.js";
import type { ExportFormat, VisualizationType } from "../../../server/domain/reports/reportCapabilities.js";
import type { AdminUserRow, RoleSummary } from "../../../server/repositories/adminIdentityRepo.js";

export function AdminDataSourcesView(props: {
  registered: DataSourceRow[];
  available: AvailableOracleObject[];
  csrfToken?: string;
  username?: string;
}) {
  return AdminShell({
    title: "Data Sources",
    activeTab: "datasources",
    csrfToken: props.csrfToken,
    username: props.username,
    children: (
      <div class="space-y-4">
        <SurfacePanel title="Register Oracle View / Table (Granted to DZAPP)">
          {props.available.length === 0 ? (
            <EmptyState
              title="No unregistered Oracle objects found"
              description="Ask a DBA to GRANT SELECT on reporting views to DZAPP_READ."
            />
          ) : (
            <form method="post" action="/admin/datasources" class="flex flex-wrap gap-3 items-end">
              <input type="hidden" name="_csrf" value={props.csrfToken ?? ""} />
              <div>
                <label class="block text-xs text-[var(--ink-500)] mb-1">Oracle Object</label>
                <select name="objectRef" class="px-3 py-1.5 rounded-lg border border-[var(--border-strong)] text-sm font-mono">
                  {props.available.map((o) => (
                    <option value={`${esc(o.owner)}.${esc(o.objectName)}`}>
                      {esc(o.owner)}.{esc(o.objectName)} ({esc(o.objectType)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label class="block text-xs text-[var(--ink-500)] mb-1">Display Name</label>
                <input
                  type="text"
                  name="displayName"
                  required
                  placeholder="Policy Master View"
                  class="px-3 py-1.5 rounded-lg border border-[var(--border-strong)] text-sm w-64"
                />
              </div>
              <button type="submit" class="px-3 py-1.5 rounded-lg dz-btn-primary text-sm font-medium">
                Register & Introspect
              </button>
            </form>
          )}
        </SurfacePanel>

        <SurfacePanel title="Registered Data Sources">
          {props.registered.length === 0 ? (
            <EmptyState title="No registered data sources" description="Register a view above." />
          ) : (
            <table class="w-full text-sm text-left border-collapse">
              <thead>
                <tr class="border-b border-[var(--border)] text-xs text-[var(--ink-500)]">
                  <th class="py-2">Display Name</th>
                  <th class="py-2">Oracle Object</th>
                  <th class="py-2">Status</th>
                  <th class="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {props.registered.map((ds) => (
                  <tr class="border-b border-[var(--border)]">
                    <td class="py-2 font-medium">{esc(ds.displayName)}</td>
                    <td class="py-2 font-mono text-xs">{esc(ds.oracleOwner)}.{esc(ds.oracleName)}</td>
                    <td class="py-2">
                      <Badge tone={ds.isActive ? "ok" : "neutral"}>{ds.isActive ? "Active" : "Inactive"}</Badge>
                    </td>
                    <td class="py-2 text-right">
                      <form method="post" action={`/admin/datasources/${esc(ds.sourceId)}/reintrospect`} class="inline">
                        <input type="hidden" name="_csrf" value={props.csrfToken ?? ""} />
                        <button type="submit" class="text-xs px-2 py-1 rounded-lg border border-[var(--border-strong)]">
                          Re-Introspect
                        </button>
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </SurfacePanel>
      </div>
    ),
  });
}

export function AdminReportsView(props: {
  reports: ReportListItem[];
  csrfToken?: string;
  username?: string;
}) {
  return AdminShell({
    title: "Report Administration",
    activeTab: "reports",
    csrfToken: props.csrfToken,
    username: props.username,
    children: (
      <div class="space-y-4">
        <SurfacePanel title="Create New Report">
          <form method="post" action="/admin/reports" class="flex flex-wrap gap-3 items-end">
            <input type="hidden" name="_csrf" value={props.csrfToken ?? ""} />
            <div>
              <label class="block text-xs text-[var(--ink-500)] mb-1">Report Name</label>
              <input type="text" name="reportName" required placeholder="Monthly Revenue" class="px-3 py-1.5 rounded-lg border border-[var(--border-strong)] text-sm w-56" />
            </div>
            <div>
              <label class="block text-xs text-[var(--ink-500)] mb-1">Report Code</label>
              <input type="text" name="reportCode" required placeholder="MTH_REV_01" class="px-3 py-1.5 rounded-lg border border-[var(--border-strong)] text-sm font-mono w-40" />
            </div>
            <div>
              <label class="block text-xs text-[var(--ink-500)] mb-1">Build Mode</label>
              <select name="reportMode" class="px-3 py-1.5 rounded-lg border border-[var(--border-strong)] text-sm">
                <option value="VISUAL">Visual Builder</option>
                <option value="SQL">Existing SQL</option>
              </select>
            </div>
            <button type="submit" class="px-3 py-1.5 rounded-lg dz-btn-primary text-sm font-medium">
              Create Draft
            </button>
          </form>
        </SurfacePanel>

        <SurfacePanel title="All Reports">
          {props.reports.length === 0 ? (
            <EmptyState title="No reports" description="Create your first report above." />
          ) : (
            <table class="w-full text-sm text-left border-collapse">
              <thead>
                <tr class="border-b border-[var(--border)] text-xs text-[var(--ink-500)]">
                  <th class="py-2">Name</th>
                  <th class="py-2">Code</th>
                  <th class="py-2">Mode</th>
                  <th class="py-2">Status</th>
                  <th class="py-2 text-right">Manage</th>
                </tr>
              </thead>
              <tbody>
                {props.reports.map((r) => (
                  <tr class="border-b border-[var(--border)]">
                    <td class="py-2 font-medium">{esc(r.reportName)}</td>
                    <td class="py-2 font-mono text-xs">{esc(r.reportCode)}</td>
                    <td class="py-2 font-mono text-xs">{esc(r.currentReportMode ?? "—")}</td>
                    <td class="py-2">
                      <Badge tone={r.currentVersionStatus === "PUBLISHED" ? "ok" : "warn"}>
                        {esc(r.currentVersionStatus ?? "DRAFT")}
                      </Badge>
                    </td>
                    <td class="py-2 text-right">
                      <a href={`/admin/reports/${esc(r.reportId)}`} class="text-xs text-[var(--accent-600)] hover:underline">
                        Versions & Permissions
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </SurfacePanel>
      </div>
    ),
  });
}

export function AdminReportDetailView(props: {
  reportId: string;
  versions: ReportVersionRow[];
  permissions: ReportPermissionEntry[];
  allowedExports?: ExportFormat[];
  allowedVisualizations?: VisualizationType[];
  isRestricted?: boolean;
  roles?: RoleSummary[];
  users?: AdminUserRow[];
  csrfToken?: string;
  username?: string;
}) {
  const roles = props.roles ?? [];
  const users = props.users ?? [];
  const allowedExports = props.allowedExports ?? ["xlsx"];
  const allowedVisualizations = props.allowedVisualizations ?? [];
  const isRestricted = props.isRestricted !== false;
  const roleNameMap = new Map(roles.map((r) => [r.roleId, `${r.roleCode} (${r.roleName})`]));
  const userNameMap = new Map(users.map((u) => [u.userId, `${u.displayName} (${u.samAccountName})`]));
  const hasActiveDraft = props.versions.some((v) => v.status === "DRAFT" || v.status === "TESTING");
  const nextVersionNumber = (props.versions[0]?.versionNumber ?? 0) + 1;

  return AdminShell({
    title: "Report Versions & Permissions",
    activeTab: "reports",
    csrfToken: props.csrfToken,
    username: props.username,
    children: (
      <div class="space-y-4">
        <SurfacePanel title="Version History">
          <table class="w-full text-sm text-left border-collapse">
            <thead>
              <tr class="border-b border-[var(--border)] text-xs text-[var(--ink-500)]">
                <th class="py-2">Version</th>
                <th class="py-2">Mode</th>
                <th class="py-2">Status</th>
                <th class="py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {props.versions.map((v) => (
                <tr class="border-b border-[var(--border)]">
                  <td class="py-2 font-mono">v{v.versionNumber}</td>
                  <td class="py-2 font-mono text-xs">{esc(v.reportMode)}</td>
                  <td class="py-2">
                    <Badge tone={v.status === "PUBLISHED" ? "ok" : "warn"}>{esc(v.status)}</Badge>
                  </td>
                  <td class="py-2 text-right space-x-2">
                    {v.status === "DRAFT" || v.status === "TESTING" ? (
                      <>
                        <a
                          href={`/reports/${esc(props.reportId)}/${v.reportMode === "VISUAL" ? "build-visual" : "build-sql"}`}
                          class="px-2.5 py-1 rounded-lg border border-[var(--border-strong)] text-xs"
                        >
                          {v.reportMode === "VISUAL" ? "Visual Builder" : "SQL Builder"}
                        </a>
                        <form method="post" action={`/admin/reports/${esc(props.reportId)}/versions/${esc(v.versionId)}/publish`} class="inline">
                          <input type="hidden" name="_csrf" value={props.csrfToken ?? ""} />
                          <button type="submit" class="px-2.5 py-1 rounded-lg bg-[var(--ok-600)] text-white hover:opacity-90 text-xs">
                            Publish
                          </button>
                        </form>
                      </>
                    ) : !hasActiveDraft ? (
                      <form method="post" action={`/admin/reports/${esc(props.reportId)}/versions/new-draft`} class="inline">
                        <input type="hidden" name="_csrf" value={props.csrfToken ?? ""} />
                        <input type="hidden" name="sourceVersionId" value={esc(v.versionId)} />
                        <button type="submit" class="px-2.5 py-1 rounded-lg border border-[var(--border-strong)] text-xs font-medium">
                          Edit as v{nextVersionNumber}
                        </button>
                      </form>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </SurfacePanel>

        <SurfacePanel title="Export & Visualization Controls">
          <p class="text-xs text-[var(--ink-500)] mb-3">
            Control which export formats and chart visualizations users are allowed to use for this report.
            By default, only Excel (XLSX) export is enabled and visualizations are disabled.
          </p>
          <form method="post" action={`/admin/reports/${esc(props.reportId)}/settings`} class="space-y-4 text-xs">
            <input type="hidden" name="_csrf" value={props.csrfToken ?? ""} />
            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div class="p-3 rounded-lg border border-[var(--border)] bg-[var(--accent-050)]/30 space-y-2">
                <div class="font-semibold text-[var(--ink-800)]">Allowed Export Formats</div>
                <div class="flex flex-wrap gap-4">
                  <label class="flex items-center gap-1.5">
                    <input type="checkbox" name="allowedExports" value="xlsx" checked={allowedExports.includes("xlsx")} />
                    Excel (XLSX)
                  </label>
                  <label class="flex items-center gap-1.5">
                    <input type="checkbox" name="allowedExports" value="csv" checked={allowedExports.includes("csv")} />
                    CSV
                  </label>
                  <label class="flex items-center gap-1.5">
                    <input type="checkbox" name="allowedExports" value="json" checked={allowedExports.includes("json")} />
                    JSON
                  </label>
                </div>
              </div>
              <div class="p-3 rounded-lg border border-[var(--border)] bg-[var(--accent-050)]/30 space-y-2">
                <div class="font-semibold text-[var(--ink-800)]">Allowed Visualizations</div>
                <div class="flex flex-wrap gap-4">
                  <label class="flex items-center gap-1.5">
                    <input type="checkbox" name="allowedVisualizations" value="BAR" checked={allowedVisualizations.includes("BAR")} />
                    Bar Chart
                  </label>
                  <label class="flex items-center gap-1.5">
                    <input type="checkbox" name="allowedVisualizations" value="LINE" checked={allowedVisualizations.includes("LINE")} />
                    Line Chart
                  </label>
                  <label class="flex items-center gap-1.5">
                    <input type="checkbox" name="allowedVisualizations" value="PIE" checked={allowedVisualizations.includes("PIE")} />
                    Pie Chart
                  </label>
                  <label class="flex items-center gap-1.5">
                    <input type="checkbox" name="allowedVisualizations" value="KPI" checked={allowedVisualizations.includes("KPI")} />
                    KPI Card
                  </label>
                </div>
              </div>
            </div>
            <div class="p-3 rounded-lg border border-[var(--border)] bg-[var(--accent-050)]/30">
              <label class="flex items-center gap-2 font-semibold text-[var(--ink-800)]">
                <input type="checkbox" name="isRestricted" value="Y" checked={isRestricted} />
                Restrict visibility &amp; execution to explicit role/user grants (fail closed)
              </label>
              <p class="text-[11px] text-[var(--ink-500)] mt-1">
                Recommended. When enabled, only the report owner, data admins, and explicitly granted roles/users below can see or run this report.
              </p>
            </div>
            <button type="submit" class="px-3 py-1.5 rounded-lg dz-btn-primary font-semibold">
              Save Export &amp; Access Settings
            </button>
          </form>
        </SurfacePanel>

        <SurfacePanel title="Role & User Visibility (Per-Report Access Grants)">
          <p class="text-xs text-[var(--ink-500)] mb-4">
            Restricted reports deny access unless at least one matching role or user grant is present (or the user is the owner / has <span class="font-mono">report.access.all</span>).
            Unrestricted reports with zero grants allow all users with global <span class="font-mono">report.run</span>.
          </p>

          <div class="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
            {roles.length > 0 ? (
              <form
                method="post"
                action={`/admin/reports/${esc(props.reportId)}/permissions`}
                class="p-3 rounded-lg border border-[var(--border)] bg-[var(--accent-050)]/40 space-y-2 text-xs"
              >
                <input type="hidden" name="_csrf" value={props.csrfToken ?? ""} />
                <input type="hidden" name="granteeType" value="ROLE" />
                <div class="font-semibold text-[var(--ink-800)]">Grant Role Access</div>
                <select name="roleId" class="w-full px-2.5 py-1.5 rounded-lg border border-[var(--border-strong)]">
                  {roles.map((r) => (
                    <option value={esc(r.roleId)}>
                      {esc(r.roleCode)} — {esc(r.roleName)}
                    </option>
                  ))}
                </select>
                <div class="flex flex-wrap gap-3">
                  <label class="flex items-center gap-1"><input type="checkbox" name="canRun" checked /> Can Run &amp; View</label>
                  <label class="flex items-center gap-1"><input type="checkbox" name="canExport" checked /> Can Export</label>
                  <label class="flex items-center gap-1"><input type="checkbox" name="canEdit" /> Can Edit</label>
                </div>
                <button type="submit" class="px-3 py-1.5 rounded-lg dz-btn-primary font-semibold">
                  + Grant Role
                </button>
              </form>
            ) : null}

            {users.length > 0 ? (
              <form
                method="post"
                action={`/admin/reports/${esc(props.reportId)}/permissions`}
                class="p-3 rounded-lg border border-[var(--border)] bg-[var(--accent-050)]/40 space-y-2 text-xs"
              >
                <input type="hidden" name="_csrf" value={props.csrfToken ?? ""} />
                <input type="hidden" name="granteeType" value="USER" />
                <div class="font-semibold text-[var(--ink-800)]">Grant Specific AD User Access</div>
                <select name="userId" class="w-full px-2.5 py-1.5 rounded-lg border border-[var(--border-strong)]">
                  {users.map((u) => (
                    <option value={esc(u.userId)}>
                      {esc(u.displayName)} ({esc(u.samAccountName)})
                    </option>
                  ))}
                </select>
                <div class="flex flex-wrap gap-3">
                  <label class="flex items-center gap-1"><input type="checkbox" name="canRun" checked /> Can Run &amp; View</label>
                  <label class="flex items-center gap-1"><input type="checkbox" name="canExport" checked /> Can Export</label>
                  <label class="flex items-center gap-1"><input type="checkbox" name="canEdit" /> Can Edit</label>
                </div>
                <button type="submit" class="px-3 py-1.5 rounded-lg dz-btn-primary font-semibold">
                  + Grant User
                </button>
              </form>
            ) : null}
          </div>

          {props.permissions.length === 0 ? (
            <EmptyState
              title="Open to all authorized users"
              description="No role/user restrictions configured yet. Add a role above to restrict visibility (e.g. OPS only or SALES only)."
            />
          ) : (
            <table class="w-full text-xs text-left border-collapse">
              <thead>
                <tr class="border-b border-[var(--border)] text-[var(--ink-500)] uppercase">
                  <th class="py-2 pr-3">Type</th>
                  <th class="py-2 pr-3">Grantee</th>
                  <th class="py-2 pr-3">Permissions</th>
                  <th class="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {props.permissions.map((p) => (
                  <tr class="border-b border-[var(--border)]">
                    <td class="py-2 pr-3 font-mono">{esc(p.granteeType)}</td>
                    <td class="py-2 pr-3 font-medium">
                      {esc(
                        p.granteeType === "ROLE"
                          ? (roleNameMap.get(p.granteeId) ?? p.granteeId)
                          : (userNameMap.get(p.granteeId) ?? p.granteeId)
                      )}
                    </td>
                    <td class="py-2 pr-3 space-x-1">
                      {p.canRun ? <Badge tone="ok">Run</Badge> : null}
                      {p.canExport ? <Badge tone="ok">Export</Badge> : null}
                      {p.canEdit ? <Badge tone="warn">Edit</Badge> : null}
                    </td>
                    <td class="py-2 text-right">
                      <form
                        method="post"
                        action={`/admin/reports/${esc(props.reportId)}/permissions/${esc(p.permissionId)}/delete`}
                        class="inline"
                      >
                        <input type="hidden" name="_csrf" value={props.csrfToken ?? ""} />
                        <button type="submit" class="text-[var(--err-600)] hover:underline">
                          Remove
                        </button>
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </SurfacePanel>
      </div>
    ),
  });
}
