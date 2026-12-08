import { AppShell } from "../layouts/AppShell.js";
import { SurfacePanel } from "../components/Primitives.js";
import { esc } from "../html.js";

export function BuilderSelectView(props: {
  csrfToken?: string;
  username?: string;
  error?: string;
}) {
  return AppShell({
    title: "Choose Report Builder",
    csrfToken: props.csrfToken,
    username: props.username,
    children: (
      <div class="max-w-4xl mx-auto space-y-6">
        <div class="flex items-center justify-between">
          <div>
            <h1 class="text-2xl font-bold text-[var(--ink-900)]">Choose Report Builder</h1>
            <p class="text-sm text-[var(--ink-500)]">
              Create a new report using the no-code Visual Builder or custom SQL Query Builder.
            </p>
          </div>
          <a href="/reports" class="text-xs text-[var(--accent-600)] hover:underline">
            Back to Reports
          </a>
        </div>

        {props.error ? (
          <div class="p-3 rounded border border-[var(--err-600)] text-xs text-[var(--err-600)]">
            {esc(props.error)}
          </div>
        ) : null}

        <form method="post" action="/reports/new" class="space-y-6">
          <input type="hidden" name="_csrf" value={props.csrfToken ?? ""} />

          <SurfacePanel title="Report Identity">
            <div class="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div>
                <label class="block font-medium text-[var(--ink-700)] mb-1">Report Name *</label>
                <input
                  type="text"
                  name="reportName"
                  required
                  placeholder="Monthly Revenue"
                  class="w-full px-3 py-1.5 rounded-lg border border-[var(--border-strong)]"
                />
              </div>
              <div>
                <label class="block font-medium text-[var(--ink-700)] mb-1">Report Code *</label>
                <input
                  type="text"
                  name="reportCode"
                  required
                  placeholder="MTH_REV_01"
                  class="w-full px-3 py-1.5 rounded-lg border border-[var(--border-strong)] font-mono"
                />
              </div>
              <div>
                <label class="block font-medium text-[var(--ink-700)] mb-1">Description</label>
                <input
                  type="text"
                  name="description"
                  placeholder="Optional summary"
                  class="w-full px-3 py-1.5 rounded-lg border border-[var(--border-strong)]"
                />
              </div>
            </div>
          </SurfacePanel>

          <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
            <button
              type="submit"
              name="reportMode"
              value="VISUAL"
              class="text-left p-6 rounded-lg border-2 border-[var(--border-strong)] bg-[var(--surface)] hover:border-[var(--accent-600)] space-y-2"
            >
              <div class="text-lg font-bold text-[var(--ink-900)]">Start Visual Builder</div>
              <p class="text-xs text-[var(--ink-500)]">
                Select DBA-approved views, configure up to 3 equi-joins, pick columns, filters, and preview bind-only SQL.
              </p>
            </button>

            <button
              type="submit"
              name="reportMode"
              value="SQL"
              class="text-left p-6 rounded-lg border-2 border-[var(--border-strong)] bg-[var(--surface)] hover:border-[var(--ok-600)] space-y-2"
            >
              <div class="text-lg font-bold text-[var(--ink-900)]">Start SQL Query Builder</div>
              <p class="text-xs text-[var(--ink-500)]">
                Write custom Oracle SQL with CodeMirror 6, auto-describe output columns, and run 100-row previews.
              </p>
            </button>
          </div>
        </form>
      </div>
    ),
  });
}
