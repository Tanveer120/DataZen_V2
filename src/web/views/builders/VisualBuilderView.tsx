import { AppShell } from "../layouts/AppShell.js";
import { ErrorState, SurfacePanel } from "../components/Primitives.js";
import { esc } from "../html.js";
import type { VisualDraftDetails } from "../../../server/services/visualReportService.js";
import type { VisualDefinition } from "../../../server/domain/visual/schema.js";

export function VisualSqlPreviewPartial(props: {
  sql?: string;
  bindCount?: number;
  error?: string;
}) {
  if (props.error) {
    return ErrorState({ message: props.error });
  }
  const sqlText = props.sql ?? "";
  return (
    <div class="space-y-2">
      <div class="text-xs text-[var(--ink-500)]">
        Read-only bind-only Oracle SQL preview ({String(props.bindCount ?? 0)} admin binds)
      </div>
      <div
        data-sql-editor="true"
        data-readonly="true"
        data-initial-sql={esc(sqlText)}
      ></div>
    </div>
  );
}

export function VisualBuilderView(props: {
  draft: VisualDraftDetails;
  saved?: boolean;
  initialStep?: number;
  csrfToken?: string;
  username?: string;
}) {
  const d = props.draft;
  const firstSource = d.dataSources[0];
  const initialStep = props.initialStep ?? 1;

  const initialDef: VisualDefinition = d.visualDefinition ?? {
    baseTable: {
      sourceId: firstSource?.sourceId ?? "",
      oracleOwner: firstSource?.oracleOwner ?? "",
      oracleName: firstSource?.oracleName ?? "",
      alias: "T0",
    },
    joins: [],
    columns: [],
    filterFields: [],
    baseFilters: [],
    parameters: [],
    defaultSorts: [],
    distinct: false,
  };

  const bootstrapJson = JSON.stringify({
    step: initialStep,
    dataSources: d.dataSources,
    def: initialDef,
  });

  const steps = ["Source", "Columns", "Filters", "Parameters", "Sorting", "Review"];

  return AppShell({
    title: "Visual Report Builder",
    csrfToken: props.csrfToken,
    username: props.username,
    children: (
      <div class="space-y-4">
        <script src="/js/sql-editor.js" defer></script>
        <script src="/js/visual-builder.js" defer></script>

        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 class="text-xl font-bold text-[var(--ink-900)]">
              Visual Builder (v{String(d.versionNumber)})
            </h1>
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
            class="p-3 rounded-md border border-[var(--ok-600)] bg-[var(--surface-sunken)] text-xs text-[var(--ok-600)] flex items-center justify-between"
          >
            <span class="font-medium">Visual draft saved successfully.</span>
            <a href={`/admin/reports/${esc(d.reportId)}`} class="underline font-semibold">
              Go to Report Admin to Publish
            </a>
          </div>
        ) : null}

        <script id="visual-builder-bootstrap" type="application/json">
          {bootstrapJson.replace(/</g, "\\u003c")}
        </script>

        <form
          id="visual-builder-form"
          method="post"
          action={`/reports/${esc(d.reportId)}/versions/${esc(d.versionId)}/visual/save`}
          class="space-y-4"
        >
          <input type="hidden" name="_csrf" value={props.csrfToken ?? ""} />
          <input type="hidden" name="visualDefinitionJson" value={esc(JSON.stringify(initialDef))} />

          <nav id="vb-step-nav" aria-label="Visual builder steps" class="flex flex-wrap gap-2">
            {steps.map((label, idx) => (
              <button
                type="button"
                data-step={String(idx + 1)}
                class={
                  idx === 0
                    ? "px-3 py-1.5 rounded-lg dz-btn-primary text-xs font-semibold"
                    : "px-3 py-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] text-xs"
                }
              >
                {String(idx + 1)}. {label}
              </button>
            ))}
          </nav>

          {/* Step 1: Source & Joins */}
          <div id="vb-step-1">
            <SurfacePanel title="Step 1 — Data Source & Equi-Joins (T0..T3)">
              <div class="space-y-4 text-xs">
                <div>
                  <label for="vb-base-source" class="block font-semibold mb-1">
                    Base Table (T0)
                  </label>
                  <select
                    id="vb-base-source"
                    class="px-3 py-1.5 rounded-lg border border-[var(--border-strong)] w-full max-w-md"
                  >
                    {d.dataSources.map((ds) => (
                      <option
                        value={esc(ds.sourceId)}
                        selected={ds.sourceId === initialDef.baseTable.sourceId}
                      >
                        {esc(ds.displayName)} ({esc(ds.oracleOwner)}.{esc(ds.oracleName)})
                      </option>
                    ))}
                  </select>
                </div>

                <div class="space-y-2">
                  <div class="flex items-center justify-between">
                    <span class="font-semibold">Joins (up to 3 INNER / LEFT equi-joins)</span>
                    <button
                      id="vb-add-join"
                      type="button"
                      class="px-2.5 py-1 rounded-lg border border-[var(--border-strong)] disabled:opacity-50"
                    >
                      + Add Join
                    </button>
                  </div>
                  <div id="vb-joins-list" class="space-y-2"></div>
                </div>
              </div>
            </SurfacePanel>
          </div>

          {/* Step 2: Columns */}
          <div id="vb-step-2" class="hidden">
            <SurfacePanel title="Step 2 — Output Columns & Aggregations">
              <div class="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                <div class="space-y-2">
                  <div class="font-semibold">Available Columns</div>
                  <div id="vb-available-columns" class="space-y-2"></div>
                </div>
                <div class="space-y-2">
                  <div class="font-semibold">Selected Output Columns</div>
                  <div id="vb-selected-columns" class="space-y-2"></div>
                </div>
              </div>
            </SurfacePanel>
          </div>

          {/* Step 3: Filters */}
          <div id="vb-step-3" class="hidden">
            <SurfacePanel title="Step 3 — Base Filters (Bind-Only) & User Filter Fields">
              <div class="space-y-4 text-xs">
                <div class="space-y-2">
                  <div class="flex items-center justify-between">
                    <span class="font-semibold">Admin Base Filters (Always Enforced via Binds)</span>
                    <button
                      id="vb-add-base-filter"
                      type="button"
                      class="px-2.5 py-1 rounded-lg border border-[var(--border-strong)]"
                    >
                      + Base Filter
                    </button>
                  </div>
                  <div id="vb-base-filters-list" class="space-y-2"></div>
                </div>

                <div class="space-y-2 border-t border-[var(--border)] pt-3">
                  <div class="font-semibold">User-Filterable Fields (from Selected Columns)</div>
                  <div id="vb-filter-field-buttons" class="flex flex-wrap gap-1.5"></div>
                  <div id="vb-filter-fields-list" class="space-y-2"></div>
                </div>
              </div>
            </SurfacePanel>
          </div>

          {/* Step 4: Parameters */}
          <div id="vb-step-4" class="hidden">
            <SurfacePanel title="Step 4 — Column-Connected Parameters">
              <div class="space-y-3 text-xs">
                <p class="text-[var(--ink-500)]">
                  Connect parameters directly to a column (single-value, multi-value IN list, or range). End users will see simple labeled inputs.
                </p>
                <button
                  id="vb-add-param"
                  type="button"
                  class="px-2.5 py-1 rounded-lg border border-[var(--border-strong)]"
                >
                  + Add Parameter
                </button>
                <div id="vb-params-list" class="space-y-2"></div>
              </div>
            </SurfacePanel>
          </div>

          {/* Step 5: Sorting */}
          <div id="vb-step-5" class="hidden">
            <SurfacePanel title="Step 5 — Sorting & Distinct">
              <div class="space-y-3 text-xs">
                <label class="flex items-center gap-2">
                  <input id="vb-distinct" type="checkbox" />
                  <span>SELECT DISTINCT (applies when no aggregations are used)</span>
                </label>
                <div>
                  <button
                    id="vb-add-sort"
                    type="button"
                    class="px-2.5 py-1 rounded-lg border border-[var(--border-strong)]"
                  >
                    + Add Default Sort
                  </button>
                </div>
                <div id="vb-sorts-list" class="space-y-2"></div>
              </div>
            </SurfacePanel>
          </div>

          {/* Step 6: Review */}
          <div id="vb-step-6" class="hidden space-y-4">
            <SurfacePanel title="Step 6 — SQL Preview & 100-Row Test">
              <div class="space-y-3">
                <div class="flex flex-wrap gap-2">
                  <button
                    type="button"
                    hx-post={`/reports/${esc(d.reportId)}/versions/${esc(d.versionId)}/visual/preview`}
                    hx-include="#visual-builder-form"
                    hx-target="#visual-sql-preview"
                    class="px-3 py-1.5 rounded-lg border border-[var(--border-strong)] text-xs font-medium"
                  >
                    Generate SQL Preview
                  </button>
                  <button
                    type="button"
                    hx-post={`/reports/${esc(d.reportId)}/versions/${esc(d.versionId)}/visual/test`}
                    hx-include="#visual-builder-form"
                    hx-target="#visual-test-panel"
                    class="px-3 py-1.5 rounded-lg border border-[var(--border-strong)] text-xs font-medium"
                  >
                    Test (100 rows)
                  </button>
                  <button
                    type="submit"
                    class="px-4 py-1.5 rounded-lg dz-btn-primary text-xs font-semibold"
                  >
                    Save Visual Draft
                  </button>
                </div>

                <div id="visual-sql-preview">
                  {VisualSqlPreviewPartial({ sql: d.sqlText })}
                </div>
              </div>
            </SurfacePanel>

            <SurfacePanel title="Test Preview Results">
              <div id="visual-test-panel">
                <p class="text-xs text-[var(--ink-500)]">Click Test (100 rows) to run the generated query.</p>
              </div>
            </SurfacePanel>
          </div>
        </form>
      </div>
    ),
  });
}
