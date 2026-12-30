import { AppShell } from "../layouts/AppShell.js";
import { Badge, EmptyState, SurfacePanel } from "../components/Primitives.js";
import { esc } from "../html.js";
import { formatDateTime } from "../../../server/domain/dates/dateFormat.js";
import type { UserExecutionHistoryRow } from "../../../server/services/templateService.js";

function statusTone(status: string): "ok" | "warn" | "err" | "neutral" {
  switch (status) {
    case "SUCCESS":
      return "ok";
    case "RUNNING":
      return "neutral";
    case "CANCELLED":
    case "TIMEOUT":
      return "warn";
    default:
      return "err";
  }
}

export function ExecutionHistoryView(props: {
  executions: UserExecutionHistoryRow[];
  csrfToken?: string;
  username?: string;
}) {
  return AppShell({
    title: "Execution History",
    csrfToken: props.csrfToken,
    username: props.username,
    children: (
      <div class="space-y-4">
        <div class="flex items-center justify-between">
          <div>
            <h1 class="text-xl font-bold text-[var(--ink-900)]">Execution History</h1>
            <p class="text-sm text-[var(--ink-500)]">Your recent report runs and exports.</p>
          </div>
          <a href="/reports" class="text-xs text-[var(--accent-600)] hover:underline">
            Browse Reports
          </a>
        </div>

        <SurfacePanel>
          {props.executions.length === 0 ? (
            <EmptyState
              title="No executions yet"
              description="Run a report to see your execution history here."
            />
          ) : (
            <table class="w-full text-sm text-left border-collapse">
              <thead>
                <tr class="border-b border-[var(--border)] text-xs uppercase text-[var(--ink-500)]">
                  <th class="py-2 pr-4">Report</th>
                  <th class="py-2 pr-4">Version</th>
                  <th class="py-2 pr-4">Status</th>
                  <th class="py-2 pr-4 text-right">Rows</th>
                  <th class="py-2 pr-4 text-right">Elapsed</th>
                  <th class="py-2 pr-4">Started</th>
                  <th class="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {props.executions.map((ex) => (
                  <tr class="border-b border-[var(--border)]">
                    <td class="py-2 pr-4">
                      <div class="font-medium">{esc(ex.reportName)}</div>
                      <div class="font-mono text-xs text-[var(--ink-500)]">{esc(ex.reportCode)}</div>
                    </td>
                    <td class="py-2 pr-4 font-mono text-xs">v{String(ex.versionNumber)}</td>
                    <td class="py-2 pr-4">
                      <Badge tone={statusTone(ex.status)}>{esc(ex.status)}</Badge>
                      {ex.errorMessage ? (
                        <div class="text-xs text-[var(--err-600)] mt-0.5">
                          {esc(/\b(?:ORA|NJS|PLS)-\d{4,5}\b|COMPILER_ASSERTION_FAILED/i.test(ex.errorMessage)
                            ? "Report execution failed."
                            : ex.errorMessage)}
                        </div>
                      ) : null}
                    </td>
                    <td class="py-2 pr-4 text-right font-mono text-xs">
                      {ex.rowCount == null ? "—" : String(ex.rowCount)}
                      {ex.isTruncated ? " (capped)" : ""}
                    </td>
                    <td class="py-2 pr-4 text-right font-mono text-xs">
                      {ex.elapsedMs == null ? "—" : `${String(ex.elapsedMs)} ms`}
                    </td>
                    <td class="py-2 pr-4 font-mono text-xs text-[var(--ink-500)]">
                      {esc(formatDateTime(ex.createdAt))}
                    </td>
                    <td class="py-2 text-right">
                      <a
                        href={`/reports/${esc(ex.reportId)}/run`}
                        class="px-2.5 py-1 rounded-lg border border-[var(--border-strong)] text-xs"
                      >
                        Open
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
