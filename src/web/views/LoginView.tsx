import { AuthShell } from "./layouts/AuthShell.js";
import { esc } from "./html.js";

export interface LoginViewProps {
  error?: string;
  next?: string;
  reason?: string;
  maintenanceMode?: boolean;
  loginCsrf?: string;
}

export function LoginView({ error, next = "/", reason, maintenanceMode, loginCsrf }: LoginViewProps) {
  const safeNext = next.startsWith("/") && !next.startsWith("//") && !next.includes("\\") ? next : "/";
  const banner =
    reason === "maintenance" || maintenanceMode
      ? "DataZen is currently in Maintenance Mode. Only administrators can sign in."
      : reason === "session_expired"
        ? "Your session has expired. Please sign in again."
        : undefined;

  return AuthShell({
    title: "Sign In",
    children: (
      <div class="space-y-5">
        <div class="flex items-center gap-3">
          <span class="w-10 h-10 rounded-xl bg-gradient-to-br from-sky-600 to-sky-400 text-white font-bold text-base flex items-center justify-center shadow-sm">
            DZ
          </span>
          <div>
            <h1 class="text-xl font-bold text-[var(--ink-900)]">DataZen</h1>
            <p class="text-xs text-[var(--ink-500)]">Sign in with your domain account</p>
          </div>
        </div>

        {banner ? (
          <div role="status" class="p-3 rounded-lg border border-amber-200 bg-[var(--warn-050)] text-[var(--warn-600)] text-sm">
            {esc(banner)}
          </div>
        ) : null}

        {error ? (
          <div role="alert" class="p-3 rounded-lg border border-red-200 bg-[var(--err-050)] text-[var(--err-600)] text-sm">
            {esc(error)}
          </div>
        ) : null}

        <form method="post" action="/auth/login" class="space-y-4">
          <input type="hidden" name="next" value={safeNext} />
          {loginCsrf ? <input type="hidden" name="_csrf" value={loginCsrf} /> : null}
          <div>
            <label for="username" class="block text-xs font-semibold text-[var(--ink-700)] mb-1">
              Domain Username
            </label>
            <input
              id="username"
              name="username"
              type="text"
              required
              autocomplete="username"
              placeholder="jsmith or jsmith@corp.local"
              class="w-full px-3.5 py-2 rounded-lg border border-[var(--border-strong)] bg-[var(--accent-050)]/40 text-sm focus:bg-white"
            />
          </div>
          <div>
            <label for="password" class="block text-xs font-semibold text-[var(--ink-700)] mb-1">
              Password
            </label>
            <input
              id="password"
              name="password"
              type="password"
              required
              autocomplete="current-password"
              class="w-full px-3.5 py-2 rounded-lg border border-[var(--border-strong)] bg-[var(--accent-050)]/40 text-sm focus:bg-white"
            />
          </div>
          <button
            type="submit"
            class="w-full py-2.5 px-4 rounded-lg dz-btn-primary text-sm font-semibold"
          >
            Sign In
          </button>
        </form>
      </div>
    ),
  });
}
