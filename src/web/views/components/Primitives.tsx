import type { PropsWithChildren } from "@kitajs/html";
import { esc } from "../html.js";

export function Button({
  variant = "primary",
  type = "button",
  children,
}: PropsWithChildren<{ variant?: "primary" | "secondary" | "danger"; type?: "button" | "submit" }>) {
  const cls =
    variant === "danger"
      ? "dz-btn-danger"
      : variant === "secondary"
        ? "dz-btn-secondary"
        : "dz-btn-primary";
  return (
    <button type={type} class={`px-3.5 py-1.5 rounded-lg text-sm font-medium ${cls}`}>
      {children}
    </button>
  );
}

export function Badge({
  tone = "neutral",
  children,
}: PropsWithChildren<{ tone?: "neutral" | "ok" | "warn" | "err" }>) {
  const cls =
    tone === "ok"
      ? "bg-[var(--ok-050)] text-[var(--ok-600)] border border-teal-200"
      : tone === "warn"
        ? "bg-[var(--warn-050)] text-[var(--warn-600)] border border-amber-200"
        : tone === "err"
          ? "bg-[var(--err-050)] text-[var(--err-600)] border border-red-200"
          : "bg-[var(--accent-050)] text-[var(--accent-700)] border border-[var(--border)]";
  return (
    <span class={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium ${cls}`}>
      {children}
    </span>
  );
}

export function SurfacePanel({ title, children }: PropsWithChildren<{ title?: string }>) {
  return (
    <section class="dz-panel p-5">
      {title ? (
        <h2 class="text-sm font-semibold text-[var(--ink-900)] pb-3 mb-4 border-b border-[var(--border)] flex items-center gap-2">
          <span class="inline-block w-1.5 h-4 rounded-full bg-[var(--accent-500)]"></span>
          <span>{esc(title)}</span>
        </h2>
      ) : null}
      {children}
    </section>
  );
}

export function EmptyState({ title, description }: { title: string; description: string }) {
  return (
    <div class="text-center py-10 px-4 border border-dashed border-[var(--border-strong)] rounded-xl bg-[var(--accent-050)]/50">
      <p class="text-sm font-semibold text-[var(--ink-900)]">{esc(title)}</p>
      <p class="text-xs text-[var(--ink-500)] mt-1">{esc(description)}</p>
    </div>
  );
}

export function ErrorState({ message, requestId }: { message: string; requestId?: string }) {
  return (
    <div role="alert" class="p-4 rounded-xl border border-red-200 bg-[var(--err-050)] text-[var(--err-600)] text-sm">
      <p class="font-medium">{esc(message)}</p>
      {requestId ? <p class="text-xs mt-1">Reference: {esc(requestId)}</p> : null}
    </div>
  );
}
