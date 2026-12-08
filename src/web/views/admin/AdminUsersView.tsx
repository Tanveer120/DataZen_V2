import { AdminShell } from "../layouts/AdminShell.js";
import { Badge, SurfacePanel, EmptyState } from "../components/Primitives.js";
import { esc } from "../html.js";
import type {
  AdminUserRow,
  AdminUserDetail,
  RoleSummary,
  UserOverrideRow,
} from "../../../server/repositories/adminIdentityRepo.js";

export function AdminUsersView(props: {
  users: AdminUserRow[];
  roles?: RoleSummary[];
  search?: string;
  csrfToken?: string;
  username?: string;
}) {
  const roles = props.roles ?? [];
  return AdminShell({
    title: "Users (AD Mirror)",
    activeTab: "users",
    csrfToken: props.csrfToken,
    username: props.username,
    children: (
      <div class="space-y-4">
        {roles.length > 0 && props.users.length > 0 ? (
          <SurfacePanel title="Assign Role to AD User">
            <form method="post" action="/admin/users/assign-role" class="flex flex-wrap items-end gap-3 text-xs">
              <input type="hidden" name="_csrf" value={props.csrfToken ?? ""} />
              <div>
                <label class="block text-[var(--ink-500)] mb-1">AD User</label>
                <select name="userId" class="px-3 py-1.5 rounded-lg border border-[var(--border-strong)]">
                  {props.users.map((u) => (
                    <option value={esc(u.userId)}>
                      {esc(u.displayName)} ({esc(u.samAccountName)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label class="block text-[var(--ink-500)] mb-1">Role</label>
                <select name="roleId" class="px-3 py-1.5 rounded-lg border border-[var(--border-strong)]">
                  {roles.map((r) => (
                    <option value={esc(r.roleId)}>
                      {esc(r.roleCode)} — {esc(r.roleName)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label class="block text-[var(--ink-500)] mb-1">Effect</label>
                <select name="effect" class="px-3 py-1.5 rounded-lg border border-[var(--border-strong)]">
                  <option value="GRANT">GRANT</option>
                  <option value="DENY">DENY</option>
                </select>
              </div>
              <button type="submit" class="px-3.5 py-1.5 rounded-lg dz-btn-primary font-semibold">
                Assign Role
              </button>
            </form>
          </SurfacePanel>
        ) : null}

        <SurfacePanel title="Directory-Provisioned Users">
        <form method="get" action="/admin/users" class="flex gap-2 mb-4">
          <input
            type="text"
            name="search"
            value={props.search ?? ""}
            placeholder="Search by username or display name..."
            class="px-3 py-1.5 rounded-md border border-[var(--border-strong)] text-sm w-80"
          />
          <button
            type="submit"
            class="px-3 py-1.5 rounded-lg dz-btn-primary text-sm font-medium"
          >
            Search
          </button>
        </form>

        {props.users.length === 0 ? (
          <EmptyState
            title="No users found"
            description="Users appear automatically via JIT provisioning on first AD sign-in."
          />
        ) : (
          <div class="overflow-x-auto">
            <table class="w-full text-sm text-left border-collapse">
              <thead>
                <tr class="border-b border-[var(--border)] text-xs uppercase text-[var(--ink-500)]">
                  <th class="py-2 pr-4">Username</th>
                  <th class="py-2 pr-4">Display Name</th>
                  <th class="py-2 pr-4">Department</th>
                  <th class="py-2 pr-4">Status</th>
                  <th class="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {props.users.map((u) => (
                  <tr class="border-b border-[var(--border)]">
                    <td class="py-2 pr-4 font-mono text-xs">{esc(u.samAccountName)}</td>
                    <td class="py-2 pr-4 font-medium">
                      <a href={`/admin/users/${esc(u.userId)}`} class="text-[var(--accent-600)] hover:underline">
                        {esc(u.displayName)}
                      </a>
                    </td>
                    <td class="py-2 pr-4 text-[var(--ink-500)]">{esc(u.department ?? "—")}</td>
                    <td class="py-2 pr-4">
                      {u.appEnabled ? <Badge tone="ok">Enabled</Badge> : <Badge tone="err">Disabled</Badge>}
                    </td>
                    <td class="py-2 text-right space-x-2">
                      <a
                        href={`/admin/users/${esc(u.userId)}`}
                        class="text-xs px-2 py-1 rounded-lg border border-[var(--border)] hover:bg-[var(--surface-sunken)]"
                      >
                        Manage
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SurfacePanel>
      </div>
    ),
  });
}

export function AdminUserDetailView(props: {
  user: AdminUserDetail;
  overrides: UserOverrideRow[];
  roles: RoleSummary[];
  csrfToken?: string;
  username?: string;
  flash?: string;
}) {
  const u = props.user;
  return AdminShell({
    title: `User: ${u.samAccountName}`,
    activeTab: "users",
    csrfToken: props.csrfToken,
    username: props.username,
    children: (
      <div class="space-y-4">
        {props.flash ? (
          <div role="status" class="p-3 rounded-md bg-[var(--ok-050)] text-[var(--ok-600)] text-sm">
            {esc(props.flash)}
          </div>
        ) : null}

        <SurfacePanel title="Active Directory Identity">
          <dl class="grid grid-cols-2 gap-3 text-sm">
            <div>
              <dt class="text-xs text-[var(--ink-500)]">sAMAccountName</dt>
              <dd class="font-mono">{esc(u.samAccountName)}</dd>
            </div>
            <div>
              <dt class="text-xs text-[var(--ink-500)]">ObjectGUID (Immutable Anchor)</dt>
              <dd class="font-mono text-xs">{esc(u.adObjectGuid)}</dd>
            </div>
            <div>
              <dt class="text-xs text-[var(--ink-500)]">ObjectSID</dt>
              <dd class="font-mono text-xs">{esc(u.adObjectSid)}</dd>
            </div>
            <div>
              <dt class="text-xs text-[var(--ink-500)]">Active Sessions</dt>
              <dd>{String(u.activeSessionCount)}</dd>
            </div>
          </dl>

          <div class="mt-4 flex gap-2">
            <form method="post" action={`/admin/users/${esc(u.userId)}/${u.appEnabled ? "disable" : "enable"}`}>
              <input type="hidden" name="_csrf" value={props.csrfToken ?? ""} />
              <button
                type="submit"
                class={`px-3 py-1.5 rounded text-xs font-medium text-white ${
                  u.appEnabled ? "bg-[var(--err-600)]" : "bg-[var(--ok-600)]"
                }`}
              >
                {u.appEnabled ? "Disable Access" : "Re-Enable Access"}
              </button>
            </form>
            <form method="post" action={`/admin/users/${esc(u.userId)}/revoke-sessions`}>
              <input type="hidden" name="_csrf" value={props.csrfToken ?? ""} />
              <button
                type="submit"
                class="px-3 py-1.5 rounded text-xs font-medium border border-[var(--border-strong)] hover:bg-[var(--surface-sunken)]"
              >
                Revoke All Sessions
              </button>
            </form>
          </div>
        </SurfacePanel>

        <SurfacePanel title="Role Overrides (GRANT / DENY)">
          {props.overrides.length > 0 ? (
            <table class="w-full text-sm text-left mb-4 border-collapse">
              <thead>
                <tr class="border-b border-[var(--border)] text-xs text-[var(--ink-500)]">
                  <th class="py-1.5">Role</th>
                  <th class="py-1.5">Effect</th>
                  <th class="py-1.5">Reason</th>
                  <th class="py-1.5 text-right">Remove</th>
                </tr>
              </thead>
              <tbody>
                {props.overrides.map((o) => (
                  <tr class="border-b border-[var(--border)]">
                    <td class="py-1.5 font-mono text-xs">{esc(o.roleCode)}</td>
                    <td class="py-1.5">
                      <Badge tone={o.effect === "DENY" ? "err" : "ok"}>{o.effect}</Badge>
                    </td>
                    <td class="py-1.5 text-xs text-[var(--ink-500)]">{esc(o.reason ?? "—")}</td>
                    <td class="py-1.5 text-right">
                      <form method="post" action={`/admin/users/${esc(u.userId)}/overrides/${esc(o.overrideId)}/delete`}>
                        <input type="hidden" name="_csrf" value={props.csrfToken ?? ""} />
                        <button type="submit" class="text-xs text-[var(--err-600)] hover:underline">
                          Delete
                        </button>
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p class="text-xs text-[var(--ink-500)] mb-3">No per-user overrides; roles come purely from AD group mappings.</p>
          )}

          <form method="post" action={`/admin/users/${esc(u.userId)}/overrides`} class="flex flex-wrap gap-2 items-end">
            <input type="hidden" name="_csrf" value={props.csrfToken ?? ""} />
            <div>
              <label class="block text-xs text-[var(--ink-500)] mb-1">Role</label>
              <select name="roleId" class="px-2 py-1.5 rounded-lg border border-[var(--border-strong)] text-sm">
                {props.roles.map((r) => (
                  <option value={esc(r.roleId)}>{esc(r.roleCode)}</option>
                ))}
              </select>
            </div>
            <div>
              <label class="block text-xs text-[var(--ink-500)] mb-1">Effect</label>
              <select name="effect" class="px-2 py-1.5 rounded-lg border border-[var(--border-strong)] text-sm">
                <option value="GRANT">GRANT</option>
                <option value="DENY">DENY (beats AD groups)</option>
              </select>
            </div>
            <div>
              <label class="block text-xs text-[var(--ink-500)] mb-1">Reason</label>
              <input
                type="text"
                name="reason"
                placeholder="Audit reason"
                class="px-2 py-1.5 rounded-lg border border-[var(--border-strong)] text-sm"
              />
            </div>
            <button type="submit" class="px-3 py-1.5 rounded-lg dz-btn-primary text-sm">
              Save Override
            </button>
          </form>
        </SurfacePanel>
      </div>
    ),
  });
}
