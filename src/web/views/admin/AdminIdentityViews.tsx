import { AdminShell } from "../layouts/AdminShell.js";
import { Badge, SurfacePanel, EmptyState } from "../components/Primitives.js";
import { esc } from "../html.js";
import { formatDateTime } from "../../../server/domain/dates/dateFormat.js";
import type {
  RoleSummary,
  PermissionDef,
  AdGroupMappingRow,
  LoginAttemptRow,
} from "../../../server/repositories/adminIdentityRepo.js";

export function AdminRolesView(props: {
  roles: RoleSummary[];
  permissions: PermissionDef[];
  csrfToken?: string;
  username?: string;
}) {
  return AdminShell({
    title: "Roles & Permissions Matrix",
    activeTab: "roles",
    csrfToken: props.csrfToken,
    username: props.username,
    children: (
      <div class="space-y-4">
        <SurfacePanel title="Create Custom Role (e.g. OPS, SALES, FINANCE)">
          <form method="post" action="/admin/roles" class="space-y-3">
            <input type="hidden" name="_csrf" value={props.csrfToken ?? ""} />
            <div class="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <div>
                <label class="block text-[var(--ink-500)] mb-1">Role Code *</label>
                <input
                  type="text"
                  name="roleCode"
                  required
                  placeholder="OPS"
                  class="w-full px-3 py-1.5 rounded-lg border border-[var(--border-strong)] font-mono uppercase"
                />
              </div>
              <div>
                <label class="block text-[var(--ink-500)] mb-1">Role Name *</label>
                <input
                  type="text"
                  name="roleName"
                  required
                  placeholder="Operations Team"
                  class="w-full px-3 py-1.5 rounded-lg border border-[var(--border-strong)]"
                />
              </div>
              <div>
                <label class="block text-[var(--ink-500)] mb-1">Description</label>
                <input
                  type="text"
                  name="description"
                  placeholder="Can view and run OPS reports"
                  class="w-full px-3 py-1.5 rounded-lg border border-[var(--border-strong)]"
                />
              </div>
            </div>
            <div>
              <p class="text-xs font-medium text-[var(--ink-700)] mb-1.5">Permissions</p>
              <div class="grid grid-cols-2 md:grid-cols-3 gap-2 text-xs">
                {props.permissions.map((p) => {
                  const defaultChecked = p.permissionCode === "report.run" || p.permissionCode === "template.manage.own";
                  return (
                    <label class="flex items-center gap-2 p-1.5 rounded-lg border border-[var(--border)]">
                      <input
                        type="checkbox"
                        name="permissions"
                        value={esc(p.permissionCode)}
                        checked={defaultChecked}
                      />
                      <span class="font-mono">{esc(p.permissionCode)}</span>
                    </label>
                  );
                })}
              </div>
            </div>
            <button type="submit" class="px-4 py-1.5 rounded-lg dz-btn-primary text-xs font-semibold">
              + Create Role
            </button>
          </form>
        </SurfacePanel>

        {props.roles.map((role) => (
          <SurfacePanel title={`${role.roleCode} — ${role.roleName}`}>
            <form method="post" action={`/admin/roles/${esc(role.roleId)}/permissions`} class="space-y-3">
              <input type="hidden" name="_csrf" value={props.csrfToken ?? ""} />
              <input type="hidden" name="roleCode" value={esc(role.roleCode)} />
              <div class="grid grid-cols-2 md:grid-cols-3 gap-2 text-xs">
                {props.permissions.map((p) => {
                  const checked = role.permissionCodes.includes(p.permissionCode);
                  return (
                    <label class="flex items-center gap-2 p-1.5 rounded-lg border border-[var(--border)]">
                      <input
                        type="checkbox"
                        name="permissions"
                        value={esc(p.permissionCode)}
                        checked={checked}
                      />
                      <span class="font-mono">{esc(p.permissionCode)}</span>
                    </label>
                  );
                })}
              </div>
              <button type="submit" class="px-3 py-1.5 rounded-lg dz-btn-primary text-xs font-medium">
                Save {esc(role.roleCode)} Permissions
              </button>
            </form>
          </SurfacePanel>
        ))}
      </div>
    ),
  });
}

export function AdminDirectoryView(props: {
  mappings: AdGroupMappingRow[];
  roles: RoleSummary[];
  csrfToken?: string;
  username?: string;
}) {
  return AdminShell({
    title: "Active Directory Group Mappings",
    activeTab: "directory",
    csrfToken: props.csrfToken,
    username: props.username,
    children: (
      <div class="space-y-4">
        <SurfacePanel title="Add AD Group → Role Mapping">
          <form method="post" action="/admin/directory/mappings" class="flex flex-wrap gap-3 items-end">
            <input type="hidden" name="_csrf" value={props.csrfToken ?? ""} />
            <div>
              <label class="block text-xs text-[var(--ink-500)] mb-1">AD Group SID</label>
              <input
                type="text"
                name="adGroupSid"
                required
                placeholder="S-1-5-21-..."
                class="px-3 py-1.5 rounded-lg border border-[var(--border-strong)] text-sm font-mono w-64"
              />
            </div>
            <div>
              <label class="block text-xs text-[var(--ink-500)] mb-1">Friendly Group Name</label>
              <input
                type="text"
                name="adGroupName"
                required
                placeholder="DataZen Report Admins"
                class="px-3 py-1.5 rounded-lg border border-[var(--border-strong)] text-sm w-56"
              />
            </div>
            <div>
              <label class="block text-xs text-[var(--ink-500)] mb-1">DataZen Role</label>
              <select name="roleId" class="px-3 py-1.5 rounded-lg border border-[var(--border-strong)] text-sm">
                {props.roles.map((r) => (
                  <option value={esc(r.roleId)}>{esc(r.roleCode)}</option>
                ))}
              </select>
            </div>
            <button type="submit" class="px-3 py-1.5 rounded-lg dz-btn-primary text-sm font-medium">
              Add Mapping
            </button>
          </form>
        </SurfacePanel>

        <SurfacePanel title="Configured Mappings (Nested AD Groups Inherit Roles)">
          {props.mappings.length === 0 ? (
            <EmptyState title="No AD group mappings" description="Add an AD group SID mapping above." />
          ) : (
            <table class="w-full text-sm text-left border-collapse">
              <thead>
                <tr class="border-b border-[var(--border)] text-xs text-[var(--ink-500)]">
                  <th class="py-2">Group Name</th>
                  <th class="py-2">Group SID</th>
                  <th class="py-2">Role</th>
                  <th class="py-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {props.mappings.map((m) => (
                  <tr class="border-b border-[var(--border)]">
                    <td class="py-2 font-medium">{esc(m.adGroupName)}</td>
                    <td class="py-2 font-mono text-xs">{esc(m.adGroupSid)}</td>
                    <td class="py-2 font-mono text-xs">{esc(m.roleCode)}</td>
                    <td class="py-2">
                      <Badge tone={m.isActive ? "ok" : "neutral"}>{m.isActive ? "Active" : "Inactive"}</Badge>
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

export function AdminSignInsView(props: {
  attempts: LoginAttemptRow[];
  csrfToken?: string;
  username?: string;
}) {
  return AdminShell({
    title: "Sign-In Activity & Lockout Feed",
    activeTab: "signins",
    csrfToken: props.csrfToken,
    username: props.username,
    children: (
      <SurfacePanel title="Recent Authentication Attempts">
        {props.attempts.length === 0 ? (
          <EmptyState title="No sign-in attempts recorded" description="Authentication attempts will appear here." />
        ) : (
          <table class="w-full text-sm text-left border-collapse">
            <thead>
              <tr class="border-b border-[var(--border)] text-xs text-[var(--ink-500)]">
                <th class="py-2">Time</th>
                <th class="py-2">Username</th>
                <th class="py-2">Outcome</th>
                <th class="py-2">AD Sub-Code</th>
                <th class="py-2">IP Address</th>
              </tr>
            </thead>
            <tbody>
              {props.attempts.map((a) => (
                <tr class="border-b border-[var(--border)]">
                  <td class="py-2 text-xs font-mono">{esc(formatDateTime(a.occurredAt))}</td>
                  <td class="py-2 font-mono text-xs">{esc(a.samAccountName)}</td>
                  <td class="py-2">
                    <Badge tone={a.outcome === "SUCCESS" ? "ok" : "warn"}>{esc(a.outcome)}</Badge>
                  </td>
                  <td class="py-2 font-mono text-xs">{esc(a.adSubCode ?? "—")}</td>
                  <td class="py-2 font-mono text-xs">{esc(a.ipAddress)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </SurfacePanel>
    ),
  });
}
