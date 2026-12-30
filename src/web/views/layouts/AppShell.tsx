import type { PropsWithChildren } from "@kitajs/html";
import { esc } from "../html.js";
import { isMaintenanceMode } from "../../../server/services/settingsService.js";
import { getCurrentPermissions } from "../../../server/middleware/authenticate.js";
import { getPendingFlashNotification } from "../../../server/middleware/flash.js";

export interface ShellProps {
  title: string;
  csrfToken?: string;
  username?: string;
  permissions?: string[];
}

function navIcon(pathD: string) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      class="w-4 h-4 shrink-0 text-sky-500"
      aria-hidden="true"
    >
      <path d={pathD} />
    </svg>
  );
}

export function AppShell({ title, csrfToken = "", username, permissions, children }: PropsWithChildren<ShellProps>) {
  const hxHeaders = JSON.stringify({ "x-dz-csrf": csrfToken });
  const maint = isMaintenanceMode();
  const flash = getPendingFlashNotification();
  const perms = permissions ?? getCurrentPermissions();
  const isAdmin = perms.includes("admin.surface");
  const canBrowse = isAdmin || perms.includes("datasource.manage") || perms.includes("report.create");
  const navCls = (match: string) =>
    title.toLowerCase().includes(match.toLowerCase())
      ? "flex items-center gap-2.5 px-3 py-2 rounded-lg bg-[var(--accent-050)] text-[var(--accent-700)] font-semibold border border-[var(--accent-100)]"
      : "flex items-center gap-2.5 px-3 py-2 rounded-lg text-[var(--ink-700)] hover:bg-[var(--surface-sunken)] hover:text-[var(--ink-900)] font-medium border border-transparent";

  return (
    <>
      {"<!DOCTYPE html>"}
      <html lang="en">
        <head>
          <meta charset="UTF-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1.0" />
          <title>{esc(title)} — DataZen</title>
          <link rel="stylesheet" href="/css/app.css" />
          <script src="/js/htmx.min.js" defer></script>
          <script src="/js/notifications.js" defer></script>
        </head>
        <body
          class="min-h-screen antialiased bg-[var(--bg-app)] text-[var(--ink-900)]"
          hx-headers={hxHeaders}
          hx-indicator="#global-htmx-indicator"
        >
          <a href="#main-content" class="sr-only focus:not-sr-only focus:absolute focus:p-2 focus:bg-white">
            Skip to content
          </a>
          <div id="global-htmx-indicator" class="htmx-indicator fixed top-0 left-0 right-0 h-1 z-50 dz-progress-bar"></div>
          <div
            id="dz-toast-container"
            aria-live="polite"
            data-initial-toast={flash ? JSON.stringify(flash) : undefined}
            class="fixed top-4 right-4 z-50 flex flex-col gap-2.5 w-full max-w-sm pointer-events-none"
          ></div>
          <div class="flex min-h-screen">
            <aside class="w-64 shrink-0 border-r border-[var(--border)] bg-[var(--surface)] p-4 flex flex-col justify-between shadow-sm">
              <div>
                <a href="/" class="flex items-center gap-2.5 px-2 mb-6 group">
                  <span class="w-9 h-9 rounded-xl bg-gradient-to-br from-sky-600 to-sky-400 text-white font-bold text-sm flex items-center justify-center shadow-sm group-hover:scale-105 transition-transform">
                    DZ
                  </span>
                  <div>
                    <div class="font-bold text-base tracking-tight text-[var(--ink-900)] leading-none">
                      DataZen
                    </div>
                    <div class="text-[10px] font-semibold uppercase tracking-wider text-[var(--accent-600)] mt-0.5">
                      Analytics v2
                    </div>
                  </div>
                </a>
                <nav class="space-y-1 text-sm">
                  <a href="/" class={navCls(isAdmin ? "Dashboard" : "Home")}>
                    {navIcon("M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z")}
                    <span>{isAdmin ? "Dashboard" : "Home"}</span>
                  </a>
                  <a href="/reports" class={navCls("Reports")}>
                    {navIcon("M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z")}
                    <span>Reports</span>
                  </a>
                  {canBrowse ? (
                    <a href="/browse" class={navCls("Browse Data")}>
                      {navIcon("M4 7v10c0 2 3.6 3 8 3s8-1 8-3V7M4 7c0 2 3.6 3 8 3s8-1 8-3M4 7c0-2 3.6-3 8-3s8 1 8 3")}
                      <span>Browse Data</span>
                    </a>
                  ) : null}
                  <a href="/templates" class={navCls("My Templates")}>
                    {navIcon("M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z")}
                    <span>My Templates</span>
                  </a>
                  <a href="/executions" class={navCls("Execution History")}>
                    {navIcon("M12 8v4l3 3M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z")}
                    <span>Execution History</span>
                  </a>
                  {isAdmin ? (
                    <>
                      <div class="pt-4 mt-4 border-t border-[var(--border)] text-[11px] font-semibold uppercase tracking-wider text-[var(--accent-700)] px-3">
                        Administration
                      </div>
                      <a href="/admin/datasources" class={navCls("Data Sources")}>
                        {navIcon("M4 6h16M4 12h16M4 18h16")}
                        <span>Data Sources</span>
                      </a>
                      <a href="/admin/reports" class={navCls("Report Administration")}>
                        {navIcon("M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z")}
                        <span>Manage Reports</span>
                      </a>
                      <a href="/admin/users" class={navCls("Users")}>
                        {navIcon("M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 7a4 4 0 1 0 0-8 4 4 0 0 0 0 8z")}
                        <span>Users &amp; Roles</span>
                      </a>
                      <a href="/admin/audit" class={navCls("Audit")}>
                        {navIcon("M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z")}
                        <span>Audit &amp; Ops</span>
                      </a>
                    </>
                  ) : perms.includes("audit.view") ? (
                    <>
                      <div class="pt-4 mt-4 border-t border-[var(--border)] text-[11px] font-semibold uppercase tracking-wider text-[var(--accent-700)] px-3">
                        Audit
                      </div>
                      <a href="/admin/signins" class={navCls("Sign-Ins")}>
                        {navIcon("M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z")}
                        <span>Sign-In Log</span>
                      </a>
                    </>
                  ) : null}
                </nav>
              </div>
              {username ? (
                <div class="text-xs text-[var(--ink-500)] border-t border-[var(--border)] pt-3 space-y-2">
                  <div class="flex items-center gap-2 px-1">
                    <span class="w-6 h-6 rounded-full bg-sky-100 text-sky-700 font-bold text-[11px] flex items-center justify-center">
                      {esc(username.slice(0, 1).toUpperCase())}
                    </span>
                    <span class="font-semibold text-[var(--ink-900)] truncate">{esc(username)}</span>
                  </div>
                  <form method="post" action="/auth/logout">
                    <input type="hidden" name="_csrf" value={csrfToken} />
                    <button
                      type="submit"
                      class="w-full text-left px-3 py-1.5 dz-btn-secondary font-medium"
                    >
                      Sign Out
                    </button>
                  </form>
                </div>
              ) : null}
            </aside>
            <div class="flex-1 flex flex-col min-w-0">
              <header class="h-14 border-b border-[var(--border)] bg-[var(--surface)]/90 backdrop-blur px-6 flex items-center justify-between sticky top-0 z-20">
                <div class="text-sm font-semibold text-[var(--ink-800)]">{esc(title)}</div>
                <div class="flex items-center gap-2.5">
                  <div id="toast-region" aria-live="polite" class="text-sm"></div>
                  {maint ? (
                    <a
                      href="/admin/system"
                      class="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--warn-600)] bg-[var(--warn-050)] border border-amber-200 px-2.5 py-1 rounded-full hover:opacity-90"
                    >
                      <span class="w-2 h-2 rounded-full bg-amber-500 animate-pulse"></span>
                      <span>Maintenance Mode</span>
                    </a>
                  ) : null}
                  <span class="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--accent-700)] bg-[var(--accent-050)] border border-[var(--accent-100)] px-2.5 py-1 rounded-full">
                    <span class="w-2 h-2 rounded-full bg-sky-500"></span>
                    <span>Oracle Thin Mode</span>
                  </span>
                </div>
              </header>
              <main id="main-content" class="flex-1 p-6 max-w-7xl w-full mx-auto dz-animate-in">
                {children}
              </main>
            </div>
          </div>
        </body>
      </html>
    </>
  );
}
