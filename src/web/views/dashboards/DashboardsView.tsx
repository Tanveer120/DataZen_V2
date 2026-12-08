import { AppShell } from "../layouts/AppShell.js";
import { Badge, EmptyState, SurfacePanel } from "../components/Primitives.js";
import { esc } from "../html.js";
import type { DashboardDetail, DashboardSummary } from "../../../server/services/dashboardService.js";
import type { ReportListItem } from "../../../server/repositories/reportRepo.js";

export function DashboardsListView(props: {
  dashboards: DashboardSummary[];
  csrfToken?: string;
  username?: string;
}) {
  return AppShell({
    title: "Dashboards",
    csrfToken: props.csrfToken,
    username: props.username,
    children: (
      <div class="space-y-4">
        <div>
          <h1 class="text-xl font-bold text-[var(--ink-900)]">Dashboards</h1>
          <p class="text-sm text-[var(--ink-500)]">
            Combine reports, KPIs, and charts into live operational views.
          </p>
        </div>

        <SurfacePanel title="Create New Dashboard">
          <form method="post" action="/dashboards" class="flex flex-wrap items-end gap-3 text-xs">
            <input type="hidden" name="_csrf" value={props.csrfToken ?? ""} />
            <div>
              <label class="block text-[var(--ink-500)] mb-1">Title *</label>
              <input
                type="text"
                name="title"
                required
                placeholder="Executive Sales Overview"
                class="px-3 py-1.5 rounded-lg border border-[var(--border-strong)] w-64"
              />
            </div>
            <div>
              <label class="block text-[var(--ink-500)] mb-1">Description</label>
              <input
                type="text"
                name="description"
                placeholder="Optional summary"
                class="px-3 py-1.5 rounded-lg border border-[var(--border-strong)] w-72"
              />
            </div>
            <button
              type="submit"
              class="px-3.5 py-1.5 rounded-lg dz-btn-primary font-semibold"
            >
              + Create Dashboard
            </button>
          </form>
        </SurfacePanel>

        <SurfacePanel title="Available Dashboards">
          {props.dashboards.length === 0 ? (
            <EmptyState title="No dashboards yet" description="Create your first dashboard above." />
          ) : (
            <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
              {props.dashboards.map((d) => (
                <a
                  href={`/dashboards/${esc(d.dashboardId)}`}
                  class="dz-card block p-4 space-y-2"
                >
                  <div class="flex items-center justify-between">
                    <span class="font-bold text-[var(--ink-900)]">{esc(d.title)}</span>
                    <Badge tone="neutral">{String(d.cardCount)} cards</Badge>
                  </div>
                  {d.description ? (
                    <p class="text-xs text-[var(--ink-500)]">{esc(d.description)}</p>
                  ) : null}
                </a>
              ))}
            </div>
          )}
        </SurfacePanel>
      </div>
    ),
  });
}

export function DashboardDetailView(props: {
  dashboard: DashboardDetail;
  reports: ReportListItem[];
  csrfToken?: string;
  username?: string;
}) {
  const d = props.dashboard;
  return AppShell({
    title: d.title,
    csrfToken: props.csrfToken,
    username: props.username,
    children: (
      <div class="space-y-4">
        <div class="flex items-center justify-between">
          <div>
            <h1 class="text-xl font-bold text-[var(--ink-900)]">{esc(d.title)}</h1>
            {d.description ? <p class="text-xs text-[var(--ink-500)]">{esc(d.description)}</p> : null}
          </div>
          <a href="/dashboards" class="text-xs text-[var(--accent-600)] hover:underline">
            All Dashboards
          </a>
        </div>

        <SurfacePanel title="Add Report Card">
          <form
            method="post"
            action={`/dashboards/${esc(d.dashboardId)}/cards`}
            class="flex flex-wrap items-end gap-3 text-xs"
          >
            <input type="hidden" name="_csrf" value={props.csrfToken ?? ""} />
            <div>
              <label class="block text-[var(--ink-500)] mb-1">Published Report *</label>
              <select
                name="reportId"
                required
                class="px-2.5 py-1.5 rounded-lg border border-[var(--border-strong)] w-60"
              >
                {props.reports.map((r) => (
                  <option value={esc(r.reportId)}>{esc(r.reportName)}</option>
                ))}
              </select>
            </div>
            <div>
              <label class="block text-[var(--ink-500)] mb-1">Card Title</label>
              <input
                type="text"
                name="title"
                placeholder="Optional custom title"
                class="px-2.5 py-1.5 rounded-lg border border-[var(--border-strong)] w-44"
              />
            </div>
            <div>
              <label class="block text-[var(--ink-500)] mb-1">Visualization</label>
              <select name="vizType" class="px-2.5 py-1.5 rounded-lg border border-[var(--border-strong)]">
                <option value="KPI">KPI Number</option>
                <option value="BAR">Bar Chart</option>
                <option value="LINE">Line Chart</option>
                <option value="PIE">Pie Chart</option>
                <option value="TABLE">Table</option>
              </select>
            </div>
            <div>
              <label class="block text-[var(--ink-500)] mb-1">Width</label>
              <select name="colSpan" class="px-2.5 py-1.5 rounded-lg border border-[var(--border-strong)]">
                <option value="1">Half Width (1 col)</option>
                <option value="2">Full Width (2 cols)</option>
              </select>
            </div>
            <button
              type="submit"
              class="px-3.5 py-1.5 rounded-lg dz-btn-primary font-semibold"
            >
              + Add Card
            </button>
          </form>
        </SurfacePanel>

        {d.cards.length === 0 ? (
          <SurfacePanel>
            <EmptyState
              title="Dashboard is empty"
              description="Add a published report card above to start visualizing data."
            />
          </SurfacePanel>
        ) : (
          <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {d.cards.map((card) => (
              <div
                id={`dash-card-${esc(card.cardId)}`}
                class={`rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4 space-y-3 ${
                  card.colSpan === 2 ? "lg:col-span-2" : ""
                }`}
              >
                <div class="flex items-center justify-between border-b border-[var(--border)] pb-2">
                  <div>
                    <h2 class="text-sm font-bold text-[var(--ink-900)]">{esc(card.title)}</h2>
                    <span class="text-xs text-[var(--ink-500)]">{esc(card.reportName)} · {esc(card.vizType)}</span>
                  </div>
                  <div class="flex items-center gap-2 text-xs">
                    <a
                      href={`/reports/${esc(card.reportId)}/run`}
                      class="text-[var(--accent-600)] hover:underline"
                    >
                      Open
                    </a>
                    <button
                      type="button"
                      hx-delete={`/dashboards/${esc(d.dashboardId)}/cards/${esc(card.cardId)}`}
                      hx-target={`#dash-card-${esc(card.cardId)}`}
                      hx-swap="outerHTML"
                      class="text-[var(--err-600)] hover:underline"
                    >
                      Remove
                    </button>
                  </div>
                </div>

                <div
                  hx-get={`/dashboards/${esc(d.dashboardId)}/cards/${esc(card.cardId)}/render`}
                  hx-trigger="load"
                  hx-swap="innerHTML"
                >
                  <p class="text-xs text-[var(--ink-500)]">Loading visualization...</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    ),
  });
}
