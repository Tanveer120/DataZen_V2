import type { PropsWithChildren } from "@kitajs/html";
import { esc } from "../html.js";

export function AuthShell({ title, children }: PropsWithChildren<{ title: string }>) {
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
        </head>
        <body class="min-h-screen flex items-center justify-center p-6 bg-gradient-to-br from-sky-50 via-white to-sky-100">
          <main class="w-full max-w-md bg-[var(--surface)] border border-[var(--border)] rounded-2xl overflow-hidden shadow-lg dz-animate-in">
            <div class="h-1.5 bg-gradient-to-r from-sky-600 via-sky-500 to-sky-400"></div>
            <div class="p-7">{children}</div>
          </main>
        </body>
      </html>
    </>
  );
}
