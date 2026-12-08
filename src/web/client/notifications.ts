type ToastType = "success" | "warn" | "error" | "info";

interface ToastOptions {
  type?: ToastType;
  title: string;
  message?: string;
  durationMs?: number;
}

const ICONS: Record<ToastType, { bg: string; fg: string; border: string; bar: string; path: string }> = {
  success: {
    bg: "bg-teal-50",
    fg: "text-teal-600",
    border: "border-teal-200",
    bar: "bg-teal-500",
    path: "M20 6L9 17l-5-5",
  },
  warn: {
    bg: "bg-amber-50",
    fg: "text-amber-600",
    border: "border-amber-200",
    bar: "bg-amber-500",
    path: "M12 9v4m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z",
  },
  error: {
    bg: "bg-red-50",
    fg: "text-red-600",
    border: "border-red-200",
    bar: "bg-red-500",
    path: "M18 6L6 18M6 6l12 12",
  },
  info: {
    bg: "bg-sky-50",
    fg: "text-sky-600",
    border: "border-sky-200",
    bar: "bg-sky-500",
    path: "M12 16v-4m0-4h.01M22 12a10 10 0 11-20 0 10 10 0 0120 0z",
  },
};

function createSvgIcon(pathD: string, cls: string): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2.2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("class", cls);
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", pathD);
  svg.appendChild(path);
  return svg;
}

function showToast(opts: ToastOptions): void {
  const container = document.getElementById("dz-toast-container");
  if (!container || !opts.title) return;

  const type: ToastType = opts.type && ICONS[opts.type] ? opts.type : "info";
  const theme = ICONS[type];
  const duration = opts.durationMs ?? 4500;

  const card = document.createElement("div");
  card.setAttribute("role", type === "error" ? "alert" : "status");
  card.className =
    "dz-notify-card pointer-events-auto relative overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-lg";

  const row = document.createElement("div");
  row.className = "flex items-start gap-3 p-3.5 pr-9";

  const iconWrap = document.createElement("div");
  iconWrap.className = `w-8 h-8 rounded-lg border ${theme.bg} ${theme.fg} ${theme.border} flex items-center justify-center shrink-0 mt-0.5`;
  iconWrap.appendChild(createSvgIcon(theme.path, "w-4 h-4"));

  const textWrap = document.createElement("div");
  textWrap.className = "min-w-0 flex-1";

  const titleEl = document.createElement("div");
  titleEl.className = "text-xs font-semibold text-[var(--ink-900)] leading-snug";
  titleEl.textContent = opts.title;
  textWrap.appendChild(titleEl);

  if (opts.message) {
    const msgEl = document.createElement("div");
    msgEl.className = "text-xs text-[var(--ink-500)] mt-0.5 leading-relaxed";
    msgEl.textContent = opts.message;
    textWrap.appendChild(msgEl);
  }

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "Dismiss notification");
  closeBtn.className =
    "absolute top-2.5 right-2.5 w-6 h-6 rounded-md text-[var(--ink-500)] hover:text-[var(--ink-900)] hover:bg-[var(--surface-sunken)] flex items-center justify-center";
  closeBtn.appendChild(createSvgIcon("M18 6L6 18M6 6l12 12", "w-3.5 h-3.5"));

  const progress = document.createElement("div");
  progress.className = `h-0.5 ${theme.bar} dz-notify-progress`;
  progress.style.animationDuration = `${duration}ms`;

  let timer: number | undefined;
  const dismiss = () => {
    if (timer) window.clearTimeout(timer);
    card.classList.add("dz-notify-out");
    window.setTimeout(() => card.remove(), 200);
  };

  closeBtn.addEventListener("click", dismiss);

  let remaining = duration;
  let startedAt = Date.now();
  const startTimer = () => {
    startedAt = Date.now();
    timer = window.setTimeout(dismiss, remaining);
    progress.style.animationPlayState = "running";
  };
  const pauseTimer = () => {
    if (timer) window.clearTimeout(timer);
    remaining = Math.max(400, remaining - (Date.now() - startedAt));
    progress.style.animationPlayState = "paused";
  };

  card.addEventListener("mouseenter", pauseTimer);
  card.addEventListener("mouseleave", startTimer);

  row.append(iconWrap, textWrap);
  card.append(row, closeBtn, progress);
  container.appendChild(card);
  startTimer();
}

(window as unknown as { dzNotify?: typeof showToast }).dzNotify = showToast;

document.addEventListener("DOMContentLoaded", () => {
  const container = document.getElementById("dz-toast-container");
  const initialRaw = container?.getAttribute("data-initial-toast");
  if (initialRaw) {
    try {
      const parsed = JSON.parse(initialRaw) as ToastOptions;
      if (parsed?.title) showToast(parsed);
    } catch {
      // Ignore malformed initial toast payload
    }
  }
});

document.body?.addEventListener("dzNotify", (ev: Event) => {
  const detail = (ev as CustomEvent<ToastOptions>).detail;
  if (detail?.title) showToast(detail);
});

document.addEventListener("keydown", (e: KeyboardEvent) => {
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
    const runnerForm = document.getElementById("runner-form") as HTMLFormElement | null;
    if (runnerForm) {
      e.preventDefault();
      runnerForm.requestSubmit();
    }
  }
});

document.addEventListener("click", (e: MouseEvent) => {
  const target = e.target as HTMLElement | null;
  if (!target) return;

  const dismissBtn = target.closest<HTMLElement>("[data-dismiss-closest]");
  if (dismissBtn) {
    const selector = dismissBtn.getAttribute("data-dismiss-closest");
    if (selector) dismissBtn.closest(selector)?.remove();
    return;
  }

  const openDialogBtn = target.closest<HTMLElement>("[data-open-dialog]");
  if (openDialogBtn) {
    const id = openDialogBtn.getAttribute("data-open-dialog");
    const dlg = id ? (document.getElementById(id) as HTMLDialogElement | null) : null;
    dlg?.showModal?.();
    return;
  }

  const closeDialogBtn = target.closest<HTMLElement>("button[data-close-dialog]");
  if (closeDialogBtn) {
    const id = closeDialogBtn.getAttribute("data-close-dialog");
    const dlg = id ? (document.getElementById(id) as HTMLDialogElement | null) : null;
    dlg?.close?.();
    return;
  }

  const copyBtn = target.closest<HTMLElement>("[data-copy-target]");
  if (copyBtn) {
    const selector = copyBtn.getAttribute("data-copy-target");
    const el = selector ? document.querySelector(selector) : null;
    const text = el?.textContent ?? "";
    if (text && navigator.clipboard) {
      void navigator.clipboard.writeText(text).then(() => {
        showToast({ type: "success", title: "Copied to Clipboard" });
      });
    }
  }
});

document.addEventListener("submit", (e: SubmitEvent) => {
  const form = e.target as HTMLElement | null;
  const dialogId = form?.getAttribute("data-close-dialog");
  if (dialogId) {
    const dlg = document.getElementById(dialogId) as HTMLDialogElement | null;
    dlg?.close?.();
  }
});

// Immediately log out non-admin users if Maintenance Mode is enabled while their tab is open
if (document.getElementById("dz-toast-container")) {
  const checkAuthStatus = async () => {
    if (document.hidden) return;
    try {
      const res = await fetch("/api/v1/auth/status", { credentials: "same-origin", cache: "no-store" });
      if (res.status === 401) {
        const body = (await res.json().catch(() => null)) as { error?: { code?: string }; code?: string } | null;
        const code = body?.error?.code ?? body?.code;
        if (code === "MAINTENANCE_MODE") {
          window.location.href = "/login?reason=maintenance";
        }
      }
    } catch {
      // Ignore transient network errors
    }
  };
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) void checkAuthStatus();
  });
  window.setInterval(() => void checkAuthStatus(), 15_000);
}
