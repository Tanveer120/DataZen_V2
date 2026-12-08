import { AppShell } from "./layouts/AppShell.js";
import { Badge, SurfacePanel } from "./components/Primitives.js";
import { esc } from "./html.js";

export interface DashboardStatus {
  oracleOk: boolean;
  oracleLatencyMs: number | null;
  poolInUse: number;
  poolOpen: number;
  rssMb: number;
  uptimeSec: number;
}

function cardIcon(pathD: string, white = false) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      class={`w-5 h-5 ${white ? "text-white" : "text-[var(--accent-600)]"}`}
      aria-hidden="true"
    >
      <path d={pathD} />
    </svg>
  );
}

export function DashboardView(props: {
  csrfToken?: string;
  username?: string;
  permissions: string[];
  status?: DashboardStatus;
}) {
  const perms = new Set(props.permissions);
  const isAdmin = perms.has("role.manage") || perms.has("admin.surface");
  const canCreate = perms.has("report.create");
  const canManageDS = perms.has("datasource.manage");

  return AppShell({
    title: isAdmin ? "Dashboard" : "Home",
    csrfToken: props.csrfToken,
    username: props.username,
    permissions: props.permissions,
    children: (
      <div class="space-y-6">
        <div class="rounded-2xl p-6 bg-gradient-to-r from-sky-600 via-sky-500 to-sky-400 text-white shadow-md flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 class="text-2xl font-bold tracking-tight">{isAdmin ? "Dashboard" : "Home"}</h1>
            <p class="text-sm text-sky-50 mt-0.5">
              Welcome back, {esc(props.username ?? "User")}
            </p>
          </div>
          <div class="flex items-center gap-2">
            <a
              href="/reports"
              class="px-3.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-semibold border border-white/25"
            >
              Explore Reports
            </a>
            {canCreate ? (
              <a
                href="/reports/new"
                class="px-3.5 py-1.5 rounded-lg bg-white text-sky-700 hover:bg-sky-50 text-xs font-bold shadow-sm"
              >
                + New Report
              </a>
            ) : null}
          </div>
        </div>

        <div class="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
          {isAdmin ? (
            <a href="/dashboards" class="dz-card block p-5 text-center space-y-1.5">
              <div class="w-10 h-10 mx-auto rounded-xl bg-[var(--accent-050)] flex items-center justify-center border border-[var(--border)]">
                {cardIcon("M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z")}
              </div>
              <div class="text-base font-bold text-[var(--ink-900)]">Dashboards</div>
              <div class="text-xs text-[var(--ink-500)]">KPIs, charts &amp; pinned cards</div>
            </a>
          ) : null}

          {canCreate || canManageDS ? (
            <a href="/browse" class="dz-card block p-5 text-center space-y-1.5">
              <div class="w-10 h-10 mx-auto rounded-xl bg-[var(--accent-050)] flex items-center justify-center border border-[var(--border)]">
                {cardIcon("M4 7v10c0 2 3.6 3 8 3s8-1 8-3V7M4 7c0 2 3.6 3 8 3s8-1 8-3M4 7c0-2 3.6-3 8-3s8 1 8 3")}
              </div>
              <div class="text-base font-bold text-[var(--ink-900)]">Browse Data</div>
              <div class="text-xs text-[var(--ink-500)]">Explore tables &amp; schemas</div>
            </a>
          ) : null}

          <a href="/reports" class="dz-card block p-5 text-center space-y-1.5">
            <div class="w-10 h-10 mx-auto rounded-xl bg-[var(--accent-050)] flex items-center justify-center border border-[var(--border)]">
              {cardIcon("M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h5")}
            </div>
            <div class="text-base font-bold text-[var(--ink-900)]">Reports</div>
            <div class="text-xs text-[var(--ink-500)]">Run &amp; explore reports</div>
          </a>

          <a href="/templates" class="dz-card block p-5 text-center space-y-1.5">
            <div class="w-10 h-10 mx-auto rounded-xl bg-[var(--accent-050)] flex items-center justify-center border border-[var(--border)]">
              {cardIcon("M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z")}
            </div>
            <div class="text-base font-bold text-[var(--ink-900)]">My Templates</div>
            <div class="text-xs text-[var(--ink-500)]">Saved configurations</div>
          </a>

          <a href="/executions" class="dz-card block p-5 text-center space-y-1.5">
            <div class="w-10 h-10 mx-auto rounded-xl bg-[var(--accent-050)] flex items-center justify-center border border-[var(--border)]">
              {cardIcon("M12 8v4l3 3M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z")}
            </div>
            <div class="text-base font-bold text-[var(--ink-900)]">Execution History</div>
            <div class="text-xs text-[var(--ink-500)]">Recent runs &amp; status</div>
          </a>

          {canCreate ? (
            <a href="/reports/new" class="dz-card block p-5 text-center space-y-1.5 border-[var(--accent-400)]">
              <div class="w-10 h-10 mx-auto rounded-xl bg-gradient-to-br from-sky-600 to-sky-400 flex items-center justify-center shadow-sm">
                {cardIcon("M12 5v14M5 12h14", true)}
              </div>
              <div class="text-base font-bold text-[var(--accent-700)]">+ New Report</div>
              <div class="text-xs text-[var(--ink-500)]">Visual or SQL Builder</div>
            </a>
          ) : null}

          {canManageDS ? (
            <a href="/admin/datasources" class="dz-card block p-5 text-center space-y-1.5">
              <div class="w-10 h-10 mx-auto rounded-xl bg-[var(--accent-050)] flex items-center justify-center border border-[var(--border)]">
                {cardIcon("M4 6h16M4 12h16M4 18h16")}
              </div>
              <div class="text-base font-bold text-[var(--ink-900)]">Data Sources</div>
              <div class="text-xs text-[var(--ink-500)]">DBA-approved views</div>
            </a>
          ) : null}

          {isAdmin ? (
            <a href="/admin/reports" class="dz-card block p-5 text-center space-y-1.5">
              <div class="w-10 h-10 mx-auto rounded-xl bg-[var(--accent-050)] flex items-center justify-center border border-[var(--border)]">
                {cardIcon("M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z")}
              </div>
              <div class="text-base font-bold text-[var(--ink-900)]">Admin Console</div>
              <div class="text-xs text-[var(--ink-500)]">Users, Audit &amp; System</div>
            </a>
          ) : null}
        </div>

        {isAdmin && props.status ? (
          <SurfacePanel title="System Status">
            <div class="grid grid-cols-2 md:grid-cols-4 gap-4 text-xs">
              <div class="p-3 rounded-lg bg-[var(--accent-050)]/60 border border-[var(--border)]">
                <div class="text-[var(--ink-500)]">Oracle Database</div>
                <div class="mt-1.5 flex items-center gap-2">
                  <Badge tone={props.status.oracleOk ? "ok" : "err"}>
                    {props.status.oracleOk ? "ONLINE" : "DOWN"}
                  </Badge>
                  {props.status.oracleLatencyMs != null ? (
                    <span class="font-mono font-semibold text-[var(--ink-700)]">
                      {String(props.status.oracleLatencyMs)} ms
                    </span>
                  ) : null}
                </div>
              </div>
              <div class="p-3 rounded-lg bg-[var(--accent-050)]/60 border border-[var(--border)]">
                <div class="text-[var(--ink-500)]">Connection Pool</div>
                <div class="mt-1.5 font-mono font-semibold text-sm text-[var(--ink-900)]">
                  {String(props.status.poolInUse)} / {String(props.status.poolOpen)} in use
                </div>
              </div>
              <div class="p-3 rounded-lg bg-[var(--accent-050)]/60 border border-[var(--border)]">
                <div class="text-[var(--ink-500)]">Server Memory (RSS)</div>
                <div class="mt-1.5 font-mono font-semibold text-sm text-[var(--ink-900)]">
                  {String(props.status.rssMb)} MB
                </div>
              </div>
              <div class="p-3 rounded-lg bg-[var(--accent-050)]/60 border border-[var(--border)]">
                <div class="text-[var(--ink-500)]">Uptime</div>
                <div class="mt-1.5 font-mono font-semibold text-sm text-[var(--ink-900)]">
                  {String(props.status.uptimeSec)} s
                </div>
              </div>
            </div>
          </SurfacePanel>
        ) : null}
      </div>
    ),
  });
}
