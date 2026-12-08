import { AppShell } from "../layouts/AppShell.js";
import { Badge, SurfacePanel, ErrorState } from "../components/Primitives.js";
import { esc } from "../html.js";
import { formatCellValue } from "../../../server/domain/dates/dateFormat.js";
import type { SqlDraftDetails } from "../../../server/services/sqlReportService.js";
import type { DescribeResult } from "../../../server/services/describeService.js";

export function DescribeDiffPartial(props: { result?: DescribeResult; error?: string }) {
  if (props.error) {
    return ErrorState({ message: props.error });
  }
  if (!props.result) {
    return <p class="text-xs text-[var(--ink-500)]">Click Describe to discover output columns and binds.</p>;
  }
  const r = props.result;
  return (
    <div class="space-y-3">
      <div class="flex items-center gap-2 text-xs">
        <Badge tone={r.classification === "WRAP-CLEAN" ? "ok" : "warn"}>{r.classification}</Badge>
        <span class="text-[var(--ink-500)]">Binds: {esc(r.declaredBinds.join(", ") || "None")}</span>
      </div>
      {r.warnings.length > 0 ? (
        <ul class="text-xs text-[var(--warn-600)] bg-[var(--warn-050)] p-2 rounded space-y-1">
          {r.warnings.map((w) => (
            <li>{esc(w)}</li>
          ))}
        </ul>
      ) : null}
      <table class="w-full text-xs text-left border-collapse">
        <thead>
          <tr class="border-b border-[var(--border)] text-[var(--ink-500)]">
            <th class="py-1.5">Column</th>
            <th class="py-1.5">Oracle Type</th>
            <th class="py-1.5">DataZen Type</th>
            <th class="py-1.5">Diff</th>
          </tr>
        </thead>
        <tbody>
          {r.columns.map((c) => (
            <tr class="border-b border-[var(--border)]">
              <td class="py-1.5 font-mono">{esc(c.columnName)}</td>
              <td class="py-1.5 font-mono text-[var(--ink-500)]">{esc(c.oracleDataType)}</td>
              <td class="py-1.5">{esc(c.dataxDataType)}</td>
              <td class="py-1.5">
                <Badge tone={c.diffStatus === "NEW" ? "ok" : c.diffStatus === "REMOVED" ? "err" : "neutral"}>
                  {c.diffStatus}
                </Badge>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function TestGridPartial(props: {
  columns?: string[];
  rows?: Record<string, unknown>[];
  elapsedMs?: number;
  error?: string;
}) {
  if (props.error) return ErrorState({ message: props.error });
  if (!props.columns || !props.rows) {
    return <p class="text-xs text-[var(--ink-500)]">Click Test (100 rows) to preview execution results.</p>;
  }
  return (
    <div class="space-y-2">
      <div class="text-xs text-[var(--ink-500)]">
        Returned {String(props.rows.length)} rows in {String(props.elapsedMs ?? 0)} ms
      </div>
      <div class="overflow-x-auto max-h-80 border border-[var(--border)] rounded">
        <table class="w-full text-xs text-left border-collapse">
          <thead class="bg-[var(--surface-sunken)] sticky top-0">
            <tr>
              {props.columns.map((col) => (
                <th class="px-2 py-1.5 border-b border-[var(--border)] font-mono">{esc(col)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {props.rows.map((row) => (
              <tr class="border-b border-[var(--border)]">
                {props.columns!.map((col) => (
                  <td class="px-2 py-1 font-mono">{esc(formatCellValue(row[col]))}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function SqlBuilderView(props: {
  draft: SqlDraftDetails;
  saved?: boolean;
  csrfToken?: string;
  username?: string;
}) {
  const d = props.draft;
  return AppShell({
    title: "SQL Report Builder",
    csrfToken: props.csrfToken,
    username: props.username,
    children: (
      <div class="space-y-4">
        <script src="/js/sql-editor.js" defer></script>

        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 class="text-xl font-bold text-[var(--ink-900)]">SQL Builder (v{String(d.versionNumber)})</h1>
            <p class="text-xs text-[var(--ink-500)]">Status: {esc(d.status)}</p>
          </div>
          <a
            href={`/admin/reports/${esc(d.reportId)}`}
            class="px-3 py-1.5 rounded-lg border border-[var(--border-strong)] text-xs font-medium text-[var(--ink-700)] hover:bg-[var(--surface-sunken)]"
          >
            Back to Report Admin
          </a>
        </div>

        {props.saved ? (
          <div
            role="status"
            class="p-3 rounded-lg border border-[var(--ok-600)] bg-[var(--ok-050)] text-xs text-[var(--ok-600)] flex items-center justify-between"
          >
            <span class="font-medium">SQL draft saved successfully.</span>
            <a href={`/admin/reports/${esc(d.reportId)}`} class="underline font-semibold">
              Go to Report Admin to Publish
            </a>
          </div>
        ) : null}

        {/* #sql-editor lives OUTSIDE HTMX-swapped panels so CodeMirror keeps cursor & undo history */}
        <form id="sql-builder-form" class="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <input type="hidden" name="_csrf" value={props.csrfToken ?? ""} />

          <SurfacePanel title="Oracle SQL Query">
            <div class="space-y-3">
              <div class="flex items-center gap-3 text-sm">
                <label class="font-medium text-xs text-[var(--ink-700)]">Filter Mode</label>
                <select name="sqlMode" class="px-2 py-1 rounded-lg border border-[var(--border-strong)] text-xs">
                  <option value="WRAP" selected={d.sqlMode === "WRAP"}>WRAP (Outer WHERE)</option>
                  <option value="PLACEHOLDER" selected={d.sqlMode === "PLACEHOLDER"}>PLACEHOLDER (/* DATAX_FILTERS */)</option>
                </select>
              </div>

              <textarea id="sql-text-input" name="sqlText" class="hidden">{esc(d.sqlText)}</textarea>
              <div id="sql-editor" data-sql-editor="true" data-target-input="#sql-text-input"></div>

              <div class="flex flex-wrap gap-2">
                <button
                  type="button"
                  hx-post={`/reports/${esc(d.reportId)}/versions/${esc(d.versionId)}/describe`}
                  hx-include="#sql-builder-form"
                  hx-target="#describe-results-panel"
                  class="px-3 py-1.5 rounded-lg border border-[var(--border-strong)] text-xs font-medium hover:bg-[var(--accent-050)]"
                >
                  Describe Columns
                </button>
                <button
                  type="button"
                  hx-post={`/reports/${esc(d.reportId)}/versions/${esc(d.versionId)}/test`}
                  hx-include="#sql-builder-form"
                  hx-target="#test-results-panel"
                  class="px-3 py-1.5 rounded-lg border border-[var(--border-strong)] text-xs font-medium hover:bg-[var(--accent-050)]"
                >
                  Test (100 Rows)
                </button>
                <button
                  type="submit"
                  formmethod="post"
                  formaction={`/reports/${esc(d.reportId)}/versions/${esc(d.versionId)}/sql/save`}
                  class="px-3.5 py-1.5 rounded-lg dz-btn-primary text-xs font-semibold"
                >
                  Save Draft
                </button>
              </div>

              <div class="border-t border-[var(--border)] pt-3 space-y-2">
                <div class="flex items-center justify-between">
                  <span class="text-xs font-semibold text-[var(--ink-700)]">Parameters (:BIND_NAME)</span>
                  <button
                    id="sql-add-param"
                    type="button"
                    class="px-2.5 py-1 rounded-lg border border-[var(--border-strong)] bg-[var(--accent-050)] text-[var(--accent-700)] text-xs font-medium"
                  >
                    + Add Parameter
                  </button>
                </div>
                <div id="sql-params-list" class="space-y-2">
                  {(d.parameters ?? []).map((p, idx) => (
                    <div
                      data-param-row="true"
                      class="flex flex-wrap items-center gap-2 p-2 rounded-lg border border-[var(--border)] bg-[var(--accent-050)]/40 text-xs"
                    >
                      <input
                        type="text"
                        name={`parameters[${idx}][paramName]`}
                        value={esc(p.paramName)}
                        placeholder="PARAM_NAME"
                        class="px-2 py-1 rounded-lg border border-[var(--border-strong)] font-mono w-28"
                      />
                      <input
                        type="text"
                        name={`parameters[${idx}][displayLabel]`}
                        value={esc(p.displayLabel)}
                        placeholder="Display Label"
                        class="px-2 py-1 rounded-lg border border-[var(--border-strong)] w-32"
                      />
                      <select
                        name={`parameters[${idx}][dataxDataType]`}
                        class="px-2 py-1 rounded-lg border border-[var(--border-strong)]"
                      >
                        <option value="TEXT" selected={p.dataxDataType === "TEXT"}>TEXT</option>
                        <option value="NUMBER" selected={p.dataxDataType === "NUMBER"}>NUMBER</option>
                        <option value="DATE" selected={p.dataxDataType === "DATE"}>DATE</option>
                      </select>
                      <label class="flex items-center gap-1">
                        <input type="checkbox" name={`parameters[${idx}][isRequired]`} checked={p.isRequired} /> Required
                      </label>
                      <label class="flex items-center gap-1 font-medium text-[var(--accent-700)]">
                        <input type="checkbox" name={`parameters[${idx}][isMultiValue]`} checked={p.isMultiValue} /> Multi-Value
                      </label>
                      <input
                        type="text"
                        name={`parameters[${idx}][defaultValue]`}
                        value={esc(p.defaultValue ?? "")}
                        placeholder="Default"
                        class="px-2 py-1 rounded-lg border border-[var(--border-strong)] w-24"
                      />
                      <button type="button" class="sql-remove-param text-[var(--err-600)] ml-auto">
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </SurfacePanel>

          <div class="space-y-4">
            <div id="sql-tab-nav" class="flex gap-2 border-b border-[var(--border)] pb-2 text-xs">
              <button type="button" data-tab="describe" class="px-3 py-1 rounded-lg dz-btn-primary text-xs font-semibold">
                Describe &amp; Diff
              </button>
              <button type="button" data-tab="test" class="px-3 py-1 rounded-lg border border-[var(--border)] text-xs">
                Test Preview
              </button>
            </div>

            <div id="sql-tab-describe">
              <SurfacePanel title="Describe Output">
                <div id="describe-results-panel">{DescribeDiffPartial({})}</div>
              </SurfacePanel>
            </div>

            <div id="sql-tab-test" class="hidden">
              <SurfacePanel title="Test Execution (Max 100 Rows)">
                <div id="test-results-panel">{TestGridPartial({})}</div>
              </SurfacePanel>
            </div>
          </div>
        </form>
      </div>
    ),
  });
}
