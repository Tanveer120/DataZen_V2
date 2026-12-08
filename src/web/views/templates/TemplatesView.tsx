import { AppShell } from "../layouts/AppShell.js";
import { Badge, EmptyState, SurfacePanel } from "../components/Primitives.js";
import { esc } from "../html.js";
import { formatDateTime } from "../../../server/domain/dates/dateFormat.js";
import type { SavedTemplateSummary } from "../../../server/services/templateService.js";
import type { CompatibilityIssue, CompatibilityStatus } from "../../../server/domain/versioning/compatibility.js";

function compatibilityTone(status: CompatibilityStatus): "ok" | "warn" | "err" | "neutral" {
  switch (status) {
    case "VALID":
      return "ok";
    case "MIGRATED":
      return "neutral";
    case "NEEDS_REVIEW":
      return "warn";
    case "INVALID":
      return "err";
  }
}

export function TemplateReconcileDialog(props: {
  templateId: string;
  templateName: string;
  reportId: string;
  diagnostics: CompatibilityIssue[];
}) {
  return (
    <dialog
      id="template-reconcile-dialog"
      open
      class="rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] p-5 shadow-xl max-w-lg w-full m-auto"
    >
      <div class="space-y-4">
        <div class="flex items-start justify-between gap-4">
          <div>
            <h2 class="text-base font-bold text-[var(--ink-900)]">
              Template Needs Reconciliation: {esc(props.templateName)}
            </h2>
            <p class="text-xs text-[var(--ink-500)]">
              The underlying report changed in a way that cannot be auto-repaired.
            </p>
          </div>
          <button
            type="button"
            onclick="this.closest('dialog').remove()"
            class="text-xs px-2 py-1 rounded-lg border border-[var(--border)] hover:bg-[var(--surface-sunken)]"
          >
            Close
          </button>
        </div>

        <ul class="space-y-2 text-xs">
          {props.diagnostics.map((issue) => (
            <li
              class={`p-2 rounded border ${
                issue.autoRepaired
                  ? "border-[var(--warn-600)] bg-[var(--surface-sunken)]"
                  : "border-[var(--err-600)] bg-[var(--surface-sunken)]"
              }`}
            >
              <span class="font-semibold">{esc(issue.kind)}</span>: {esc(issue.message)}
            </li>
          ))}
        </ul>

        <div class="flex items-center justify-end gap-2 pt-2 border-t border-[var(--border)]">
          <a
            href={`/reports/${esc(props.reportId)}/run`}
            class="px-3 py-1.5 rounded-lg dz-btn-primary text-xs font-medium"
          >
            Open Fresh Report
          </a>
          <button
            type="button"
            hx-delete={`/templates/${esc(props.templateId)}`}
            hx-target={`#tpl-row-${esc(props.templateId)}`}
            hx-swap="outerHTML"
            onclick="this.closest('dialog').remove()"
            class="px-3 py-1.5 rounded border border-[var(--err-600)] text-[var(--err-600)] text-xs font-medium"
          >
            Delete Template
          </button>
        </div>
      </div>
    </dialog>
  );
}

export function TemplatesView(props: {
  templates: SavedTemplateSummary[];
  csrfToken?: string;
  username?: string;
}) {
  return AppShell({
    title: "My Templates",
    csrfToken: props.csrfToken,
    username: props.username,
    children: (
      <div class="space-y-4">
        <div class="flex items-center justify-between">
          <div>
            <h1 class="text-xl font-bold text-[var(--ink-900)]">My Saved Templates</h1>
            <p class="text-sm text-[var(--ink-500)]">
              Saved runner configurations automatically checked against published report versions.
            </p>
          </div>
          <a href="/reports" class="text-xs text-[var(--accent-600)] hover:underline">
            Browse Reports
          </a>
        </div>

        <div id="reconcile-modal-host"></div>

        <SurfacePanel>
          {props.templates.length === 0 ? (
            <EmptyState
              title="No saved templates yet"
              description="Open any report and click Save Template to store your columns, filters, and parameters."
            />
          ) : (
            <table class="w-full text-sm text-left border-collapse">
              <thead>
                <tr class="border-b border-[var(--border)] text-xs uppercase text-[var(--ink-500)]">
                  <th class="py-2 pr-4">Template</th>
                  <th class="py-2 pr-4">Report</th>
                  <th class="py-2 pr-4">Compatibility</th>
                  <th class="py-2 pr-4">Updated</th>
                  <th class="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {props.templates.map((t) => (
                  <tr id={`tpl-row-${esc(t.templateId)}`} class="border-b border-[var(--border)]">
                    <td class="py-2 pr-4">
                      <div class="font-medium text-[var(--ink-900)]">{esc(t.templateName)}</div>
                      {t.description ? (
                        <div class="text-xs text-[var(--ink-500)]">{esc(t.description)}</div>
                      ) : null}
                    </td>
                    <td class="py-2 pr-4">
                      <div>{esc(t.reportName)}</div>
                      <div class="font-mono text-xs text-[var(--ink-500)]">{esc(t.reportCode)}</div>
                    </td>
                    <td class="py-2 pr-4">
                      <Badge tone={compatibilityTone(t.compatibilityStatus)}>
                        {esc(t.compatibilityStatus)}
                      </Badge>
                    </td>
                    <td class="py-2 pr-4 text-xs text-[var(--ink-500)] font-mono">
                      {esc(formatDateTime(t.updatedAt))}
                    </td>
                    <td class="py-2 text-right space-x-2">
                      {t.compatibilityStatus === "INVALID" ? (
                        <button
                          type="button"
                          hx-get={`/templates/${esc(t.templateId)}/reconcile`}
                          hx-target="#reconcile-modal-host"
                          hx-swap="innerHTML"
                          class="px-2.5 py-1 rounded bg-[var(--err-600)] text-white text-xs font-medium"
                        >
                          Diagnose
                        </button>
                      ) : (
                        <a
                          href={`/reports/${esc(t.reportId)}/run?templateId=${esc(t.templateId)}`}
                          class="px-2.5 py-1 rounded-lg bg-[var(--ok-600)] text-white hover:opacity-90 text-xs font-medium"
                        >
                          {t.compatibilityStatus === "NEEDS_REVIEW" ? "Auto-Repair & Open" : "Open"}
                        </a>
                      )}
                      <button
                        type="button"
                        hx-delete={`/templates/${esc(t.templateId)}`}
                        hx-target={`#tpl-row-${esc(t.templateId)}`}
                        hx-swap="outerHTML"
                        class="px-2.5 py-1 rounded-lg border border-[var(--border-strong)] text-xs text-[var(--err-600)]"
                      >
                        Delete
                      </button>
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
