import { AppShell } from "../layouts/AppShell.js";
import { Badge, SurfacePanel, EmptyState } from "../components/Primitives.js";
import { esc } from "../html.js";
import type { ReportListItem } from "../../../server/repositories/reportRepo.js";

export function ReportLibraryView(props: {
  reports: ReportListItem[];
  canCreate: boolean;
  canManageAdmin?: boolean;
  search?: string;
  category?: string;
  categories?: string[];
  favoritesOnly?: boolean;
  favoriteIds?: Set<string>;
  csrfToken?: string;
  username?: string;
}) {
  const categories = props.categories ?? [];
  const favSet = props.favoriteIds ?? new Set<string>();

  return AppShell({
    title: "Reports",
    csrfToken: props.csrfToken,
    username: props.username,
    children: (
      <div class="space-y-4">
        <div class="flex items-center justify-between">
          <div>
            <h1 class="text-xl font-bold text-[var(--ink-900)]">Reports</h1>
            <p class="text-sm text-[var(--ink-500)]">
              {props.canCreate ? "Manage and build your data reports" : "Published reports available to run"}
            </p>
          </div>
          {props.canCreate ? (
            <a
              href="/reports/new"
              class="px-4 py-2 rounded-lg dz-btn-primary text-sm font-semibold"
            >
              + New Report
            </a>
          ) : null}
        </div>

        <SurfacePanel>
          <form method="get" action="/reports" class="flex flex-wrap items-center gap-3 mb-4">
            <input
              type="text"
              name="search"
              value={props.search ?? ""}
              placeholder="Search reports by name or code..."
              class="px-3 py-1.5 rounded-md border border-[var(--border-strong)] text-sm w-72"
            />
            {categories.length > 0 ? (
              <select
                name="category"
                class="px-3 py-1.5 rounded-md border border-[var(--border-strong)] text-sm"
              >
                <option value="">All Categories</option>
                {categories.map((cat) => (
                  <option value={esc(cat)} selected={props.category === cat}>
                    {esc(cat)}
                  </option>
                ))}
              </select>
            ) : null}
            <label class="flex items-center gap-1.5 text-sm text-[var(--ink-700)]">
              <input type="checkbox" name="favorites" value="1" checked={Boolean(props.favoritesOnly)} />
              <span>Favorites only</span>
            </label>
            <button
              type="submit"
              class="px-3.5 py-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--accent-050)] text-[var(--accent-700)] text-sm font-medium hover:bg-sky-100"
            >
              Filter
            </button>
          </form>

          {props.reports.length === 0 ? (
            <EmptyState
              title="No reports found"
              description={
                props.canCreate
                  ? "Create a new report using + New Report above."
                  : "No published reports match your filter."
              }
            />
          ) : (
            <table class="w-full text-sm text-left border-collapse">
              <thead>
                <tr class="border-b border-[var(--border)] text-xs uppercase text-[var(--ink-500)]">
                  <th class="py-2 pr-4">Name</th>
                  <th class="py-2 pr-4">Code</th>
                  <th class="py-2 pr-4">Category</th>
                  <th class="py-2 pr-4">Version</th>
                  <th class="py-2 pr-4">Status</th>
                  <th class="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {props.reports.map((r) => (
                  <tr class="border-b border-[var(--border)]">
                    <td class="py-2 pr-4 font-medium">
                      {favSet.has(r.reportId) ? (
                        <span class="text-[var(--warn-600)] mr-1" title="Favorite">
                          ★
                        </span>
                      ) : null}
                      {esc(r.reportName)}
                    </td>
                    <td class="py-2 pr-4 font-mono text-xs text-[var(--ink-500)]">{esc(r.reportCode)}</td>
                    <td class="py-2 pr-4 text-[var(--ink-500)]">{esc(r.categoryName ?? "—")}</td>
                    <td class="py-2 pr-4 font-mono text-xs">
                      {r.currentVersionNumber ? `v${r.currentVersionNumber}` : "—"}
                    </td>
                    <td class="py-2 pr-4">
                      <Badge tone={r.currentVersionStatus === "PUBLISHED" ? "ok" : "warn"}>
                        {esc(r.currentVersionStatus ?? "DRAFT")}
                      </Badge>
                    </td>
                    <td class="py-2.5 text-right space-x-1.5">
                      {r.currentVersionStatus === "PUBLISHED" ? (
                        <a
                          href={`/reports/${esc(r.reportId)}/run`}
                          class="px-3 py-1 rounded-lg dz-btn-primary text-xs font-semibold"
                        >
                          Run
                        </a>
                      ) : null}
                      {props.canCreate && r.canEdit ? (
                        <>
                          <a
                            href={`/reports/${esc(r.reportId)}/${r.currentReportMode === "VISUAL" ? "build-visual" : "build-sql"}`}
                            class="px-2.5 py-1 rounded-lg border border-[var(--border-strong)] hover:bg-[var(--accent-050)] text-xs font-medium"
                          >
                            Edit
                          </a>
                          {props.canManageAdmin ? (
                            <a
                              href={`/admin/reports/${esc(r.reportId)}`}
                              class="px-2.5 py-1 rounded-lg border border-[var(--border-strong)] hover:bg-[var(--accent-050)] text-xs font-medium"
                            >
                              Manage
                            </a>
                          ) : null}
                        </>
                      ) : null}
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
