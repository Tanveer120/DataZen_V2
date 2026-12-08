import type { PropsWithChildren } from "@kitajs/html";
import { AppShell } from "./AppShell.js";
import { esc } from "../html.js";

export interface AdminShellProps {
  title: string;
  activeTab:
    | "users"
    | "roles"
    | "directory"
    | "signins"
    | "datasources"
    | "reports"
    | "audit"
    | "executions"
    | "settings"
    | "system";
  csrfToken?: string;
  username?: string;
}

export function AdminShell({ title, activeTab, csrfToken, username, children }: PropsWithChildren<AdminShellProps>) {
  const tabs: Array<{ key: AdminShellProps["activeTab"]; label: string; href: string }> = [
    { key: "users", label: "Users", href: "/admin/users" },
    { key: "roles", label: "Roles", href: "/admin/roles" },
    { key: "directory", label: "AD Groups", href: "/admin/directory" },
    { key: "datasources", label: "Data Sources", href: "/admin/datasources" },
    { key: "reports", label: "Reports", href: "/admin/reports" },
    { key: "signins", label: "Sign-Ins", href: "/admin/signins" },
    { key: "audit", label: "Audit", href: "/admin/audit" },
    { key: "executions", label: "Executions", href: "/admin/executions" },
    { key: "settings", label: "Settings", href: "/admin/settings" },
    { key: "system", label: "System", href: "/admin/system" },
  ];

  return AppShell({
    title: `Admin: ${title}`,
    csrfToken,
    username,
    children: (
      <div class="space-y-5">
        <div class="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-3.5">
          <h1 class="text-xl font-bold tracking-tight text-[var(--ink-900)]">{esc(title)}</h1>
          <nav class="flex flex-wrap gap-1 text-xs bg-[var(--surface-sunken)] p-1 rounded-xl border border-[var(--border)]">
            {tabs.map((t) => (
              <a
                href={t.href}
                class={`px-3 py-1.5 rounded-lg font-medium ${
                  t.key === activeTab
                    ? "dz-btn-primary font-semibold"
                    : "text-[var(--ink-700)] hover:bg-[var(--surface)] hover:text-[var(--ink-900)]"
                }`}
              >
                {t.label}
              </a>
            ))}
          </nav>
        </div>
        {children}
      </div>
    ),
  });
}
