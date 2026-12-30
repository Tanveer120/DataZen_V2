import { AdminShell } from "../layouts/AdminShell.js";
import { Badge, EmptyState, SurfacePanel } from "../components/Primitives.js";
import { esc } from "../html.js";
import { formatDateTime } from "../../../server/domain/dates/dateFormat.js";
import { auditArtifactExists } from "../../../server/services/executionAuditFiles.js";
import type { AuditEventRow, AuditFilter } from "../../../server/services/auditService.js";
import type {
  AdminExecutionRow,
  ExecutionLatencyStats,
  SystemStatusSnapshot,
} from "../../../server/services/adminOpsService.js";
import type { AppSettingItem } from "../../../server/services/settingsService.js";

function outcomeTone(outcome: string): "ok" | "warn" | "err" | "neutral" {
  if (outcome === "SUCCESS") return "ok";
  if (outcome === "FAILURE") return "warn";
  return "err";
}

function extractArtifactFiles(detailJson: string | null): { inputFile?: string; outputFile?: string } {
  if (!detailJson) return {};
  try {
    const parsed = JSON.parse(detailJson) as { inputFile?: unknown; outputFile?: unknown };
    return {
      inputFile: typeof parsed.inputFile === "string" ? parsed.inputFile : undefined,
      outputFile: typeof parsed.outputFile === "string" ? parsed.outputFile : undefined,
    };
  } catch {
    return {};
  }
}

export function AuditTablePartial(props: { events: AuditEventRow[] }) {
  if (props.events.length === 0) {
    return <EmptyState title="No audit events match" description="Adjust your filters and try again." />;
  }
  return (
    <table class="w-full text-xs text-left border-collapse">
      <thead>
        <tr class="border-b border-[var(--border)] text-[var(--ink-500)] uppercase">
          <th class="py-2 pr-3">Time</th>
          <th class="py-2 pr-3">Category</th>
          <th class="py-2 pr-3">Event Type</th>
          <th class="py-2 pr-3">Outcome</th>
          <th class="py-2 pr-3">Actor</th>
          <th class="py-2 pr-3">Target</th>
          <th class="py-2 pr-3">Execution Files</th>
          <th class="py-2 text-right">Details</th>
        </tr>
      </thead>
      <tbody>
        {props.events.map((ev) => {
          const files = extractArtifactFiles(ev.detailJson);
          return (
            <tr class="border-b border-[var(--border)] hover:bg-[var(--surface-sunken)]">
              <td class="py-2 pr-3 font-mono text-[var(--ink-500)]">
                {esc(formatDateTime(ev.occurredAt))}
              </td>
              <td class="py-2 pr-3 font-mono">{esc(ev.eventCategory)}</td>
              <td class="py-2 pr-3 font-mono font-medium">{esc(ev.eventType)}</td>
              <td class="py-2 pr-3">
                <Badge tone={outcomeTone(ev.outcome)}>{esc(ev.outcome)}</Badge>
              </td>
              <td class="py-2 pr-3">{esc(ev.actorUsername ?? "system")}</td>
              <td class="py-2 pr-3">
                {ev.targetType ? `${esc(ev.targetType)}: ${esc(ev.targetLabel ?? ev.targetId ?? "")}` : "—"}
              </td>
              <td class="py-2 pr-3 space-x-2 whitespace-nowrap">
                {files.inputFile && auditArtifactExists(files.inputFile) ? (
                  <a
                    href={`/admin/audit/artifacts/${encodeURIComponent(files.inputFile)}`}
                    class="inline-flex items-center px-2 py-0.5 rounded-md border border-[var(--border-strong)] text-[var(--accent-700)] bg-[var(--accent-050)] hover:underline font-medium"
                  >
                    Input (.xlsx)
                  </a>
                ) : null}
                {files.outputFile && auditArtifactExists(files.outputFile) ? (
                  <a
                    href={`/admin/audit/artifacts/${encodeURIComponent(files.outputFile)}`}
                    class="inline-flex items-center px-2 py-0.5 rounded-md border border-teal-200 text-[var(--ok-600)] bg-[var(--ok-050)] hover:underline font-medium"
                  >
                    Output (.xlsx)
                  </a>
                ) : null}
                {!(files.inputFile && auditArtifactExists(files.inputFile)) &&
                !(files.outputFile && auditArtifactExists(files.outputFile)) ? (
                  <span class="text-[var(--ink-500)]">—</span>
                ) : null}
              </td>
              <td class="py-2 text-right">
                <button
                  type="button"
                  hx-get={`/admin/audit/${esc(ev.eventId)}`}
                  hx-target="#audit-detail-drawer"
                  hx-swap="innerHTML"
                  class="px-2 py-1 rounded-lg border border-[var(--border-strong)]"
                >
                  Inspect
                </button>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function AuditDetailDrawer(props: { event: AuditEventRow }) {
  const ev = props.event;
  let parsedDetail: unknown = null;
  if (ev.detailJson) {
    try {
      parsedDetail = JSON.parse(ev.detailJson);
    } catch {
      parsedDetail = ev.detailJson;
    }
  }
  const payload = JSON.stringify(
    {
      eventId: ev.eventId,
      occurredAt: ev.occurredAt,
      eventCategory: ev.eventCategory,
      eventType: ev.eventType,
      outcome: ev.outcome,
      actorUsername: ev.actorUsername,
      targetType: ev.targetType,
      targetId: ev.targetId,
      targetLabel: ev.targetLabel,
      requestId: ev.requestId,
      ipAddress: ev.ipAddress,
      detail: parsedDetail,
    },
    null,
    2
  );

  return (
    <aside
      aria-label="Audit event details"
      class="p-4 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] space-y-3"
    >
      <div class="flex items-center justify-between">
        <h2 class="text-sm font-bold text-[var(--ink-900)]">Event Detail: {esc(ev.eventType)}</h2>
        <div class="flex items-center gap-2">
          <button
            type="button"
            data-copy-target="#audit-json-pre"
            class="px-2.5 py-1 rounded-lg border border-[var(--border-strong)] text-xs font-medium"
          >
            Copy as JSON
          </button>
          <button
            type="button"
            data-dismiss-closest="aside"
            class="px-2 py-1 rounded-lg border border-[var(--border)] text-xs"
          >
            Close
          </button>
        </div>
      </div>
      <pre
        id="audit-json-pre"
        class="p-3 rounded bg-[var(--surface-sunken)] border border-[var(--border)] text-xs font-mono overflow-x-auto max-h-72"
      >
        {esc(payload)}
      </pre>
    </aside>
  );
}

export function AdminAuditView(props: {
  events: AuditEventRow[];
  filter: AuditFilter;
  artifactRetentionDays?: number;
  csrfToken?: string;
  username?: string;
}) {
  const retentionDays = props.artifactRetentionDays ?? 30;
  return AdminShell({
    title: "Audit Trail",
    activeTab: "audit",
    csrfToken: props.csrfToken,
    username: props.username,
    children: (
      <div class="space-y-4">
        <SurfacePanel title="Audit Execution Files Cleanup">
          <div class="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            <form method="post" action="/admin/audit/artifacts/delete-by-date" class="flex flex-wrap items-end gap-3">
              <input type="hidden" name="_csrf" value={props.csrfToken ?? ""} />
              <div>
                <label class="block text-[var(--ink-500)] mb-1">From Date</label>
                <input
                  type="date"
                  name="fromDate"
                  class="px-2.5 py-1.5 rounded-lg border border-[var(--border-strong)]"
                />
              </div>
              <div>
                <label class="block text-[var(--ink-500)] mb-1">To Date</label>
                <input
                  type="date"
                  name="toDate"
                  class="px-2.5 py-1.5 rounded-lg border border-[var(--border-strong)]"
                />
              </div>
              <button type="submit" class="px-3 py-1.5 rounded-lg dz-btn-danger font-medium">
                Delete Files in Date Range
              </button>
            </form>

            <form method="post" action="/admin/audit/artifacts/retention" class="flex flex-wrap items-end gap-3">
              <input type="hidden" name="_csrf" value={props.csrfToken ?? ""} />
              <div>
                <label class="block text-[var(--ink-500)] mb-1">Auto-Delete After (Days, 0 = Disabled)</label>
                <input
                  type="number"
                  name="retentionDays"
                  min="0"
                  max="3650"
                  value={String(retentionDays)}
                  class="px-2.5 py-1.5 rounded-lg border border-[var(--border-strong)] w-32"
                />
              </div>
              <button type="submit" class="px-3 py-1.5 rounded-lg dz-btn-primary font-medium">
                Save Auto-Delete Days
              </button>
            </form>
          </div>
        </SurfacePanel>

        <SurfacePanel title="Filter Audit Events">
          <form
            hx-get="/admin/audit/partial"
            hx-target="#audit-table-container"
            hx-swap="innerHTML"
            class="flex flex-wrap items-end gap-3 text-xs"
          >
            <div>
              <label class="block text-[var(--ink-500)] mb-1">Category</label>
              <select name="category" class="px-2.5 py-1.5 rounded-lg border border-[var(--border-strong)]">
                <option value="">All</option>
                {["AUTH", "ADMIN", "REPORT", "EXECUTION", "EXPORT", "TEMPLATE", "SYSTEM"].map((c) => (
                  <option value={c} selected={props.filter.category === c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label class="block text-[var(--ink-500)] mb-1">Outcome</label>
              <select name="outcome" class="px-2.5 py-1.5 rounded-lg border border-[var(--border-strong)]">
                <option value="">All</option>
                {["SUCCESS", "FAILURE", "ERROR"].map((o) => (
                  <option value={o} selected={props.filter.outcome === o}>
                    {o}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label class="block text-[var(--ink-500)] mb-1">Actor Username</label>
              <input
                type="text"
                name="actor"
                value={props.filter.actor ?? ""}
                placeholder="jdoe"
                class="px-2.5 py-1.5 rounded-lg border border-[var(--border-strong)] w-44"
              />
            </div>
            <button
              type="submit"
              class="px-3 py-1.5 rounded-lg dz-btn-primary font-medium"
            >
              Filter
            </button>
          </form>
        </SurfacePanel>

        <div id="audit-detail-drawer"></div>

        <SurfacePanel title="Audit Events">
          <div id="audit-table-container">{AuditTablePartial({ events: props.events })}</div>
        </SurfacePanel>
      </div>
    ),
  });
}

export function AdminExecutionsView(props: {
  executions: AdminExecutionRow[];
  stats: ExecutionLatencyStats;
  csrfToken?: string;
  username?: string;
}) {
  return AdminShell({
    title: "All Executions",
    activeTab: "executions",
    csrfToken: props.csrfToken,
    username: props.username,
    children: (
      <div class="space-y-4">
        <div class="grid grid-cols-2 md:grid-cols-5 gap-3">
          <SurfacePanel>
            <div class="text-xs text-[var(--ink-500)]">7d Total Runs</div>
            <div class="text-xl font-bold font-mono">{String(props.stats.totalRuns)}</div>
          </SurfacePanel>
          <SurfacePanel>
            <div class="text-xs text-[var(--ink-500)]">Succeeded</div>
            <div class="text-xl font-bold font-mono text-[var(--ok-600)]">{String(props.stats.successCount)}</div>
          </SurfacePanel>
          <SurfacePanel>
            <div class="text-xs text-[var(--ink-500)]">Errors / Timeouts</div>
            <div class="text-xl font-bold font-mono text-[var(--err-600)]">{String(props.stats.errorCount)}</div>
          </SurfacePanel>
          <SurfacePanel>
            <div class="text-xs text-[var(--ink-500)]">p50 Latency</div>
            <div class="text-xl font-bold font-mono">
              {props.stats.p50Ms == null ? "—" : `${String(props.stats.p50Ms)} ms`}
            </div>
          </SurfacePanel>
          <SurfacePanel>
            <div class="text-xs text-[var(--ink-500)]">p95 Latency</div>
            <div class="text-xl font-bold font-mono">
              {props.stats.p95Ms == null ? "—" : `${String(props.stats.p95Ms)} ms`}
            </div>
          </SurfacePanel>
        </div>

        <SurfacePanel title="Recent Executions (All Users)">
          {props.executions.length === 0 ? (
            <EmptyState title="No executions recorded" description="Report runs will appear here." />
          ) : (
            <table class="w-full text-xs text-left border-collapse">
              <thead>
                <tr class="border-b border-[var(--border)] text-[var(--ink-500)] uppercase">
                  <th class="py-2 pr-3">Time</th>
                  <th class="py-2 pr-3">User</th>
                  <th class="py-2 pr-3">Report</th>
                  <th class="py-2 pr-3">Version</th>
                  <th class="py-2 pr-3">Status</th>
                  <th class="py-2 pr-3 text-right">Rows</th>
                  <th class="py-2 text-right">Elapsed</th>
                </tr>
              </thead>
              <tbody>
                {props.executions.map((ex) => (
                  <tr class="border-b border-[var(--border)]">
                    <td class="py-2 pr-3 font-mono text-[var(--ink-500)]">
                      {esc(formatDateTime(ex.createdAt))}
                    </td>
                    <td class="py-2 pr-3">{esc(ex.executedByUsername)}</td>
                    <td class="py-2 pr-3">
                      <span class="font-medium">{esc(ex.reportName)}</span>{" "}
                      <span class="font-mono text-[var(--ink-500)]">({esc(ex.reportCode)})</span>
                    </td>
                    <td class="py-2 pr-3 font-mono">v{String(ex.versionNumber)}</td>
                    <td class="py-2 pr-3">
                      <Badge tone={ex.status === "SUCCESS" ? "ok" : ex.status === "RUNNING" ? "neutral" : "err"}>
                        {esc(ex.status)}
                      </Badge>
                    </td>
                    <td class="py-2 pr-3 text-right font-mono">
                      {ex.rowCount == null ? "—" : String(ex.rowCount)}
                    </td>
                    <td class="py-2 text-right font-mono">
                      {ex.elapsedMs == null ? "—" : `${String(ex.elapsedMs)} ms`}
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

export function AdminSettingsView(props: {
  settings: AppSettingItem[];
  csrfToken?: string;
  username?: string;
}) {
  return AdminShell({
    title: "Application Settings",
    activeTab: "settings",
    csrfToken: props.csrfToken,
    username: props.username,
    children: (
      <SurfacePanel title="Runtime Settings (Live DB Overrides)">
        <table class="w-full text-xs text-left border-collapse">
          <thead>
            <tr class="border-b border-[var(--border)] text-[var(--ink-500)] uppercase">
              <th class="py-2 pr-3">Key</th>
              <th class="py-2 pr-3">Type</th>
              <th class="py-2 pr-3">Description</th>
              <th class="py-2 pr-3">Value</th>
              <th class="py-2 text-right">Save</th>
            </tr>
          </thead>
          <tbody>
            {props.settings.map((s) => (
              <tr class="border-b border-[var(--border)]">
                <td class="py-2 pr-3 font-mono font-semibold">{esc(s.key)}</td>
                <td class="py-2 pr-3 font-mono">{esc(s.datatype)}</td>
                <td class="py-2 pr-3 text-[var(--ink-500)]">{esc(s.description)}</td>
                <td class="py-2 pr-3" colspan={2}>
                  <form method="post" action="/admin/settings" class="flex items-center justify-end gap-2">
                    <input type="hidden" name="_csrf" value={props.csrfToken ?? ""} />
                    <input type="hidden" name="key" value={s.key} />
                    <input
                      type="text"
                      name="value"
                      value={s.value}
                      disabled={s.isEnvOnly}
                      class="px-2 py-1 rounded-lg border border-[var(--border-strong)] font-mono w-48"
                    />
                    <button
                      type="submit"
                      disabled={s.isEnvOnly}
                      class="px-2.5 py-1 rounded-lg dz-btn-primary font-medium disabled:opacity-50"
                    >
                      Save
                    </button>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </SurfacePanel>
    ),
  });
}

export function AdminSystemView(props: {
  status: SystemStatusSnapshot;
  maintenanceMode?: boolean;
  csrfToken?: string;
  username?: string;
}) {
  const s = props.status;
  const maint = Boolean(props.maintenanceMode);
  return AdminShell({
    title: "System Status",
    activeTab: "system",
    csrfToken: props.csrfToken,
    username: props.username,
    children: (
      <div class="space-y-4 text-xs">
        <SurfacePanel title="Maintenance Mode">
          <div class="flex flex-wrap items-center justify-between gap-4">
            <div class="space-y-1">
              <div class="flex items-center gap-2">
                <span class="font-semibold text-[var(--ink-800)]">Current State:</span>
                <Badge tone={maint ? "warn" : "ok"}>{maint ? "MAINTENANCE ACTIVE" : "NORMAL (ONLINE)"}</Badge>
              </div>
              <p class="text-[var(--ink-500)]">
                When Maintenance Mode is enabled, all active non-admin users are logged out immediately and only administrators can sign in.
              </p>
            </div>
            <form method="post" action="/admin/system/maintenance">
              <input type="hidden" name="_csrf" value={props.csrfToken ?? ""} />
              <input type="hidden" name="enabled" value={maint ? "false" : "true"} />
              <button
                type="submit"
                class={
                  maint
                    ? "px-3.5 py-2 rounded-lg bg-[var(--ok-600)] text-white font-semibold"
                    : "px-3.5 py-2 rounded-lg bg-[var(--warn-600)] text-white font-semibold"
                }
              >
                {maint ? "Disable Maintenance Mode (Go Live)" : "Enable Maintenance Mode"}
              </button>
            </form>
          </div>
        </SurfacePanel>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
        <SurfacePanel title="Oracle Thin-Mode Pool">
          <div class="space-y-1.5">
            <div>
              Connectivity:{" "}
              <Badge tone={s.oracleOk ? "ok" : "err"}>{s.oracleOk ? "ONLINE" : "DOWN"}</Badge>{" "}
              {s.oracleLatencyMs != null ? `(${String(s.oracleLatencyMs)} ms)` : ""}
            </div>
            <div>Open Connections: {s.pool ? String(s.pool.open) : "—"}</div>
            <div>In Use: {s.pool ? String(s.pool.inUse) : "—"}</div>
            <div>Available: {s.pool ? String(s.pool.available) : "—"}</div>
          </div>
        </SurfacePanel>

        <SurfacePanel title="Active Directory & Process">
          <div class="space-y-1.5">
            <div>
              AD Configured: <Badge tone={s.ad.urlConfigured ? "ok" : "warn"}>{s.ad.urlConfigured ? "YES" : "NO"}</Badge>
            </div>
            <div class="font-mono">Base DN: {esc(s.ad.baseDn || "—")}</div>
            <div>TLS Reject Unauthorized: {s.ad.tlsRejectUnauthorized ? "true" : "false"} · Plaintext LDAP Allowed: {s.ad.ldapAllowPlaintext ? "true" : "false"}</div>
            <div>Process RSS: {String(s.memoryRssMb)} MB · Uptime: {String(s.uptimeSec)}s</div>
          </div>
        </SurfacePanel>

        <SurfacePanel title="Applied Schema Migrations">
          {s.migrations.length === 0 ? (
            <p class="text-[var(--ink-500)]">No migration table rows found.</p>
          ) : (
            <ul class="space-y-1 font-mono">
              {s.migrations.map((m) => (
                <li>
                  {esc(m.version)} — {esc(formatDateTime(m.appliedAt))}
                </li>
              ))}
            </ul>
          )}
        </SurfacePanel>
      </div>
      </div>
    ),
  });
}
