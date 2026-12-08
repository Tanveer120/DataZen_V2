import { AppShell } from "../layouts/AppShell.js";
import { SurfacePanel, EmptyState, ErrorState, Badge } from "../components/Primitives.js";
import { esc } from "../html.js";
import type { UserReportDefinition } from "../../../server/services/runnerService.js";
import type { FilterGroup } from "../../../server/domain/filters/filterTree.js";
import { OPERATOR_CATALOGUE, type OperatorCode } from "../../../server/domain/operators/catalogue.js";
import type { CompatibilityIssue, CompatibilityStatus } from "../../../server/domain/versioning/compatibility.js";
import { renderSvgChartHtml, type ChartViewMode } from "../../../server/domain/charts/svgChart.js";
import { formatCellValue } from "../../../server/domain/dates/dateFormat.js";
import type { VisualizationType } from "../../../server/domain/reports/reportCapabilities.js";

export function FilterRowPartial(props: {
  reportId: string;
  index: number;
  fieldKey: string;
  operator: OperatorCode;
  value?: string;
  value2?: string;
  filterFields: UserReportDefinition["filterFields"];
}) {
  const activeField =
    props.filterFields.find((f) => f.fieldKey === props.fieldKey) ?? props.filterFields[0];
  if (!activeField) return null;

  const ops = activeField.operators.length > 0 ? activeField.operators : (["EQ"] as OperatorCode[]);
  const selectedOp = ops.includes(props.operator) ? props.operator : ops[0]!;
  const opDef = OPERATOR_CATALOGUE[selectedOp];

  return (
    <div id={`filter-row-${props.index}`} class="flex flex-wrap items-center gap-2 p-2 rounded-lg border border-[var(--border)] bg-[var(--surface)]">
      <select
        name={`filters[${props.index}][fieldKey]`}
        hx-get={`/reports/${esc(props.reportId)}/partials/filter-row?index=${props.index}`}
        hx-trigger="change delay:150ms"
        hx-sync="closest form:replace"
        hx-target={`#filter-row-${props.index}`}
        hx-swap="outerHTML"
        class="px-2 py-1 rounded-lg border border-[var(--border-strong)] text-xs"
      >
        {props.filterFields.map((f) => (
          <option value={esc(f.fieldKey)} selected={f.fieldKey === activeField.fieldKey}>
            {esc(f.displayLabel)}
          </option>
        ))}
      </select>

      <select
        name={`filters[${props.index}][operator]`}
        hx-get={`/reports/${esc(props.reportId)}/partials/filter-row?index=${props.index}`}
        hx-include={`#filter-row-${props.index}`}
        hx-trigger="change"
        hx-target={`#filter-row-${props.index}`}
        hx-swap="outerHTML"
        class="px-2 py-1 rounded-lg border border-[var(--border-strong)] text-xs"
      >
        {ops.map((op) => (
          <option value={op} selected={op === selectedOp}>
            {esc(OPERATOR_CATALOGUE[op]?.label ?? op)}
          </option>
        ))}
      </select>

      {selectedOp === "IN" || selectedOp === "NOT_IN" || selectedOp === "LARGE_LIST" ? (
        <textarea
          id={`filter-val-${props.index}`}
          hx-preserve="true"
          name={`filters[${props.index}][value]`}
          rows="2"
          placeholder="Comma or newline separated values"
          class="px-2 py-1 rounded-lg border border-[var(--border-strong)] text-xs w-64"
        >
          {esc(props.value ?? "")}
        </textarea>
      ) : opDef.arity !== "NONE" ? (
        <input
          id={`filter-val-${props.index}`}
          hx-preserve="true"
          type={activeField.dataxDataType === "NUMBER" ? "number" : activeField.dataxDataType === "DATE" ? "date" : "text"}
          name={`filters[${props.index}][value]`}
          value={props.value ?? ""}
          placeholder="Value"
          class="px-2 py-1 rounded-lg border border-[var(--border-strong)] text-xs w-44"
        />
      ) : null}

      {opDef.arity === "TWO" ? (
        <input
          id={`filter-val2-${props.index}`}
          hx-preserve="true"
          type={activeField.dataxDataType === "NUMBER" ? "number" : activeField.dataxDataType === "DATE" ? "date" : "text"}
          name={`filters[${props.index}][value2]`}
          value={props.value2 ?? ""}
          placeholder="And"
          class="px-2 py-1 rounded-lg border border-[var(--border-strong)] text-xs w-44"
        />
      ) : null}

      <button
        type="button"
        hx-post={`/reports/${esc(props.reportId)}/partials/filter-tree?action=remove&index=${props.index}`}
        hx-include="closest form"
        hx-target="#filter-tree-fieldset"
        hx-swap="outerHTML"
        aria-label={`Remove condition ${props.index + 1}`}
        class="text-xs text-[var(--err-600)] px-2 py-1 hover:underline"
      >
        Remove
      </button>
    </div>
  );
}

export function FilterBuilderPartial(props: {
  reportId: string;
  filterFields: UserReportDefinition["filterFields"];
  tree: FilterGroup;
}) {
  return (
    <fieldset id="filter-tree-fieldset" class="space-y-2 border border-[var(--border)] rounded-md p-3 bg-[var(--surface-sunken)]">
      <legend class="text-xs font-semibold px-1 text-[var(--ink-700)]">Filters</legend>
      <div class="flex items-center gap-2 text-xs mb-2">
        <span>Match:</span>
        <select name="filterLogic" class="px-2 py-1 rounded-lg border border-[var(--border-strong)] text-xs">
          <option value="AND" selected={props.tree.logic === "AND"}>All of the following (AND)</option>
          <option value="OR" selected={props.tree.logic === "OR"}>Any of the following (OR)</option>
        </select>
        {props.filterFields.length > 0 ? (
          <button
            type="button"
            hx-post={`/reports/${esc(props.reportId)}/partials/filter-tree?action=add`}
            hx-include="closest form"
            hx-target="#filter-tree-fieldset"
            hx-swap="outerHTML"
            class="px-2.5 py-1 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] text-xs font-medium"
          >
            + Condition
          </button>
        ) : null}
      </div>

      {props.tree.children.length === 0 ? (
        <p class="text-xs text-[var(--ink-500)]">No filters applied.</p>
      ) : (
        <div class="space-y-2">
          {props.tree.children.map((child, idx) =>
            child.type === "condition"
              ? FilterRowPartial({
                  reportId: props.reportId,
                  index: idx,
                  fieldKey: child.fieldKey,
                  operator: child.operator,
                  value: child.value == null ? "" : String(child.value),
                  value2: child.value2 == null ? "" : String(child.value2),
                  filterFields: props.filterFields,
                })
              : null
          )}
        </div>
      )}
    </fieldset>
  );
}

export function ResultGridPartial(props: {
  reportId: string;
  columns?: Array<{ columnKey: string; displayLabel: string; dataxDataType: string }>;
  rows?: Record<string, unknown>[];
  page?: number;
  pageSize?: number;
  hasMore?: boolean;
  elapsedMs?: number;
  viewMode?: ChartViewMode;
  allowedVisualizations?: VisualizationType[];
  chartX?: string;
  chartY?: string;
  error?: string;
}) {
  if (props.error) return ErrorState({ message: props.error });
  if (!props.columns || !props.rows) {
    return (
      <EmptyState
        title="Ready to Run"
        description="Configure parameters or columns above and press Run (Ctrl+Enter)."
      />
    );
  }
  if (props.rows.length === 0) {
    return <EmptyState title="No matching rows" description="Try broadening your filters." />;
  }

  const page = props.page ?? 1;
  const allowedViz = props.allowedVisualizations ?? [];
  const requestedView: ChartViewMode = props.viewMode ?? "TABLE";
  const viewMode: ChartViewMode =
    requestedView === "TABLE" || allowedViz.includes(requestedView) ? requestedView : "TABLE";
  const allChartModes: Array<{ key: VisualizationType; label: string }> = [
    { key: "BAR", label: "Bar" },
    { key: "LINE", label: "Line" },
    { key: "PIE", label: "Pie" },
    { key: "KPI", label: "KPI" },
  ];
  const modes: Array<{ key: ChartViewMode; label: string }> = [
    { key: "TABLE", label: "Table" },
    ...allChartModes.filter((m) => allowedViz.includes(m.key)),
  ];

  return (
    <div class="space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ink-500)]">
        <span>
          Page {String(page)} · Showing {String(props.rows.length)} rows in {String(props.elapsedMs ?? 0)} ms
        </span>
        <div class="flex flex-wrap items-center gap-2">
          {modes.length > 1 ? (
            <div class="inline-flex rounded-lg border border-[var(--border-strong)] overflow-hidden">
              {modes.map((m) => (
                <button
                  type="button"
                  hx-post={`/reports/${esc(props.reportId)}/execute?page=${page}&viewMode=${m.key}`}
                  hx-include="#runner-form, #chart-axis-controls"
                  hx-target="#results-panel"
                  class={`px-2.5 py-1 text-xs ${
                    viewMode === m.key
                      ? "bg-[var(--accent-600)] text-white font-semibold"
                      : "bg-[var(--surface)] text-[var(--ink-700)] hover:bg-[var(--surface-sunken)]"
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          ) : null}

          {page > 1 ? (
            <button
              type="button"
              hx-post={`/reports/${esc(props.reportId)}/execute?page=${page - 1}&viewMode=${viewMode}`}
              hx-include="#runner-form, #chart-axis-controls"
              hx-target="#results-panel"
              class="px-2 py-1 rounded-lg border border-[var(--border-strong)]"
            >
              Previous
            </button>
          ) : null}
          {props.hasMore ? (
            <button
              type="button"
              hx-post={`/reports/${esc(props.reportId)}/execute?page=${page + 1}&viewMode=${viewMode}`}
              hx-include="#runner-form, #chart-axis-controls"
              hx-target="#results-panel"
              class="px-2 py-1 rounded-lg border border-[var(--border-strong)]"
            >
              Next
            </button>
          ) : null}
        </div>
      </div>

      <div id="chart-axis-controls" class={viewMode === "TABLE" ? "hidden" : "flex flex-wrap items-center gap-3 text-xs bg-[var(--surface-sunken)] p-2 rounded-lg border border-[var(--border)]"}>
        <label class="flex items-center gap-1.5">
          <span class="text-[var(--ink-500)]">Dimension (X):</span>
          <select name="chartX" class="px-2 py-1 rounded-lg border border-[var(--border-strong)]">
            {props.columns.map((c) => (
              <option value={esc(c.columnKey)} selected={props.chartX === c.columnKey}>
                {esc(c.displayLabel)}
              </option>
            ))}
          </select>
        </label>
        <label class="flex items-center gap-1.5">
          <span class="text-[var(--ink-500)]">Metric (Y):</span>
          <select name="chartY" class="px-2 py-1 rounded-lg border border-[var(--border-strong)]">
            {props.columns.map((c) => (
              <option value={esc(c.columnKey)} selected={props.chartY === c.columnKey}>
                {esc(c.displayLabel)}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          hx-post={`/reports/${esc(props.reportId)}/execute?page=${page}&viewMode=${viewMode}`}
          hx-include="#runner-form, #chart-axis-controls"
          hx-target="#results-panel"
          class="px-2.5 py-1 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] font-medium"
        >
          Apply Axes
        </button>
      </div>

      {viewMode !== "TABLE" ? (
        <div class="p-3 border border-[var(--border)] rounded bg-[var(--surface)]">
          {renderSvgChartHtml({
            mode: viewMode,
            columns: props.columns,
            rows: props.rows,
            xKey: props.chartX,
            yKey: props.chartY,
          })}
        </div>
      ) : (
        <div class="overflow-x-auto max-h-[60vh] border border-[var(--border)] rounded">
          <table class="w-full text-xs text-left border-collapse">
            <caption class="sr-only">Report execution results, page {String(page)}</caption>
            <thead class="bg-[var(--surface-sunken)] sticky top-0 z-10">
              <tr>
                {props.columns.map((c) => (
                  <th
                    scope="col"
                    class={`px-3 py-2 border-b border-[var(--border)] font-semibold ${
                      c.dataxDataType === "NUMBER" ? "text-right" : ""
                    }`}
                  >
                    {esc(c.displayLabel)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {props.rows.map((row) => (
                <tr class="border-b border-[var(--border)] hover:bg-[var(--surface-sunken)]">
                  {props.columns!.map((c) => (
                    <td
                      class={`px-3 py-1.5 ${
                        c.dataxDataType === "NUMBER" ? "text-right tabular-nums font-mono" : ""
                      }`}
                    >
                      {esc(formatCellValue(row[c.columnKey], c.dataxDataType))}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function FavoriteToggleButton(props: { reportId: string; isFavorited: boolean }) {
  return (
    <button
      id="favorite-toggle-btn"
      type="button"
      hx-post={`/reports/${esc(props.reportId)}/favorite`}
      hx-swap="outerHTML"
      class={`px-3 py-1 rounded border text-xs font-medium ${
        props.isFavorited
          ? "border-[var(--warn-600)] bg-[var(--surface-sunken)] text-[var(--warn-600)]"
          : "border-[var(--border-strong)] bg-[var(--surface)] text-[var(--ink-700)]"
      }`}
    >
      {props.isFavorited ? "★ Favorited" : "☆ Favorite"}
    </button>
  );
}

export function ReportRunnerView(props: {
  definition: UserReportDefinition;
  csrfToken?: string;
  username?: string;
  isFavorited?: boolean;
  initialState?: {
    templateName?: string;
    selectedColumns?: string[];
    filterTree?: FilterGroup | null;
    parameters?: Record<string, unknown>;
  };
  compatibilityNotice?: {
    status: CompatibilityStatus;
    issues: CompatibilityIssue[];
  };
}) {
  const def = props.definition;
  const initialTree: FilterGroup = props.initialState?.filterTree ?? {
    type: "group",
    logic: "AND",
    children: [],
  };
  const selectedSet = props.initialState?.selectedColumns
    ? new Set(props.initialState.selectedColumns)
    : null;
  const paramOverrides = props.initialState?.parameters ?? {};

  return AppShell({
    title: def.reportName,
    csrfToken: props.csrfToken,
    username: props.username,
    children: (
      <div class="space-y-4">
        <div class="flex items-center justify-between gap-4">
          <div>
            <h1 class="text-xl font-bold text-[var(--ink-900)]">{esc(def.reportName)}</h1>
            {def.description ? <p class="text-xs text-[var(--ink-500)]">{esc(def.description)}</p> : null}
          </div>
          <div class="flex items-center gap-3">
            {FavoriteToggleButton({ reportId: def.reportId, isFavorited: Boolean(props.isFavorited) })}
            <a href="/reports" class="text-xs text-[var(--accent-600)] hover:underline">
              Back to Library
            </a>
          </div>
        </div>

        {props.compatibilityNotice && props.compatibilityNotice.issues.length > 0 ? (
          <div
            role="status"
            class="p-3 rounded-md border border-[var(--warn-600)] bg-[var(--surface-sunken)] text-xs space-y-1"
          >
            <div class="flex items-center gap-2 font-semibold text-[var(--ink-900)]">
              <Badge tone={props.compatibilityNotice.status === "INVALID" ? "err" : "warn"}>
                {esc(props.compatibilityNotice.status)}
              </Badge>
              <span>
                {props.compatibilityNotice.status === "INVALID"
                  ? "This template has breaking changes and could not be fully loaded:"
                  : `Template "${esc(props.initialState?.templateName ?? "Saved Template")}" was auto-repaired for the current version:`}
              </span>
            </div>
            <ul class="list-disc pl-5 text-[var(--ink-700)]">
              {props.compatibilityNotice.issues.map((issue) => (
                <li>{esc(issue.message)}</li>
              ))}
            </ul>
          </div>
        ) : null}

        <form
          id="runner-form"
          hx-post={`/reports/${esc(def.reportId)}/execute`}
          hx-target="#results-panel"
          class="space-y-4"
        >
          <input type="hidden" name="_csrf" value={props.csrfToken ?? ""} />

          <SurfacePanel title="Report Configuration">
            <div class="space-y-4">
              {def.parameters.length > 0 ? (
                <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {def.parameters.map((p) => {
                    const overrideVal = paramOverrides[p.paramName];
                    const value =
                      overrideVal !== undefined && overrideVal !== null
                        ? String(overrideVal)
                        : (p.defaultValue ?? "");
                    return (
                      <div class="p-3.5 rounded-xl border border-[var(--border)] bg-[var(--surface-sunken)]/45 space-y-2">
                        <div class="flex items-center justify-between gap-2">
                          <label class="text-xs font-semibold text-[var(--ink-800)]">
                            {esc(p.displayLabel)}
                            {p.isRequired ? <span class="text-[var(--err-600)] ml-0.5">*</span> : null}
                          </label>
                          {p.isMultiValue ? (
                            <span class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[var(--accent-050)] text-[var(--accent-700)] border border-[var(--accent-100)]">
                              (multi-value)
                            </span>
                          ) : null}
                        </div>
                        {p.isMultiValue ? (
                          <div class="space-y-1">
                            <textarea
                              name={`parameters[${esc(p.paramName)}]`}
                              rows="4"
                              required={p.isRequired}
                              placeholder="Enter values separated by commas or new lines&#10;e.g. 1, 2, 3"
                              class="w-full px-3 py-2 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] text-sm font-mono leading-relaxed min-h-[96px] resize-y shadow-2xs"
                            >
                              {esc(value)}
                            </textarea>
                            <p class="text-[11px] text-[var(--ink-500)]">
                              Separate multiple values with commas or new lines.
                            </p>
                          </div>
                        ) : (
                          <input
                            type={p.dataxDataType === "NUMBER" ? "number" : p.dataxDataType === "DATE" ? "date" : "text"}
                            name={`parameters[${esc(p.paramName)}]`}
                            value={value}
                            required={p.isRequired}
                            placeholder={`Enter ${esc(p.displayLabel)}`}
                            class="w-full px-3 py-2 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] text-sm shadow-2xs"
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : null}

              <div>
                <p class="text-xs font-semibold text-[var(--ink-700)] mb-2">Output Columns</p>
                <div class="flex flex-wrap gap-2 text-xs">
                  {def.columns.map((c) => (
                    <label class="flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-[var(--border)] bg-[var(--accent-050)]/60 hover:border-[var(--accent-400)] cursor-pointer">
                      <input
                        type="checkbox"
                        name="selectedColumns"
                        value={esc(c.columnKey)}
                        checked={selectedSet ? selectedSet.has(c.columnKey) : c.isDefaultOutput}
                      />
                      <span class="font-medium text-[var(--ink-800)]">{esc(c.displayLabel)}</span>
                    </label>
                  ))}
                </div>
              </div>

              {def.filterFields.length > 0
                ? FilterBuilderPartial({
                    reportId: def.reportId,
                    filterFields: def.filterFields,
                    tree: initialTree,
                  })
                : null}

              <div class="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="submit"
                  class="px-4 py-2 rounded-lg dz-btn-primary text-sm font-semibold"
                >
                  Run Report
                </button>
                {(def.allowedExports ?? ["xlsx"]).includes("xlsx") ? (
                  <button
                    type="button"
                    hx-post={`/reports/${esc(def.reportId)}/export?format=xlsx`}
                    hx-include="#runner-form"
                    class="px-3 py-2 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] text-xs font-medium hover:bg-[var(--accent-050)]"
                  >
                    Export XLSX
                  </button>
                ) : null}
                {(def.allowedExports ?? ["xlsx"]).includes("csv") ? (
                  <button
                    type="button"
                    hx-post={`/reports/${esc(def.reportId)}/export?format=csv`}
                    hx-include="#runner-form"
                    class="px-3 py-2 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] text-xs font-medium hover:bg-[var(--accent-050)]"
                  >
                    Export CSV
                  </button>
                ) : null}
                {(def.allowedExports ?? ["xlsx"]).includes("json") ? (
                  <button
                    type="button"
                    hx-post={`/reports/${esc(def.reportId)}/export?format=json`}
                    hx-include="#runner-form"
                    class="px-3 py-2 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] text-xs font-medium hover:bg-[var(--accent-050)]"
                  >
                    Export JSON
                  </button>
                ) : null}
                <button
                  type="button"
                  data-open-dialog="save-template-dialog"
                  class="px-3 py-2 rounded-lg border border-[var(--border-strong)] bg-[var(--accent-050)] text-[var(--accent-700)] text-xs font-semibold hover:bg-sky-100"
                >
                  Save Template
                </button>
                <span class="text-xs text-[var(--ink-500)] ml-auto">Shortcut: Ctrl + Enter</span>
              </div>
            </div>
          </SurfacePanel>
        </form>

        <dialog
          id="save-template-dialog"
          class="rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] p-5 shadow-xl max-w-md w-full m-auto"
        >
          <form
            hx-post={`/reports/${esc(def.reportId)}/templates`}
            hx-include="#runner-form"
            hx-target="#toast-region"
            hx-swap="innerHTML"
            data-close-dialog="save-template-dialog"
            class="space-y-4"
          >
            <div class="flex items-center justify-between">
              <h2 class="text-base font-bold text-[var(--ink-900)]">Save Report Template</h2>
              <button
                type="button"
                data-close-dialog="save-template-dialog"
                class="text-xs px-2 py-1 rounded-lg border border-[var(--border)]"
              >
                Cancel
              </button>
            </div>
            <div>
              <label for="tpl-name" class="block text-xs font-medium text-[var(--ink-700)] mb-1">
                Template Name *
              </label>
              <input
                id="tpl-name"
                type="text"
                name="templateName"
                required
                placeholder="e.g., Monthly Active Customers"
                class="w-full px-3 py-1.5 rounded-lg border border-[var(--border-strong)] text-sm"
              />
            </div>
            <div>
              <label for="tpl-desc" class="block text-xs font-medium text-[var(--ink-700)] mb-1">
                Description
              </label>
              <input
                id="tpl-desc"
                type="text"
                name="description"
                placeholder="Optional notes"
                class="w-full px-3 py-1.5 rounded-lg border border-[var(--border-strong)] text-sm"
              />
            </div>
            <div class="flex justify-end gap-2">
              <button
                type="submit"
                class="px-4 py-1.5 rounded-lg dz-btn-primary text-sm font-medium"
              >
                Save
              </button>
            </div>
          </form>
        </dialog>

        <SurfacePanel title="Results">
          <div id="results-panel">{ResultGridPartial({ reportId: def.reportId })}</div>
        </SurfacePanel>
      </div>
    ),
  });
}
