import { beforeAll, describe, expect, it } from "vitest";
import http from "node:http";
import express from "express";
import cookieParser from "cookie-parser";
import { flashMiddleware, setFlashNotification, getPendingFlashNotification } from "../../src/server/middleware/flash.js";
import { AppShell } from "../../src/web/views/layouts/AppShell.js";

beforeAll(() => {
  process.env.NODE_ENV = "test";
  process.env.ORACLE_USER = "DZAPP";
  process.env.ORACLE_PASSWORD = "secret";
  process.env.SESSION_SECRET = "0123456789abcdef".repeat(4);
  process.env.DOWNLOAD_TOKEN_SECRET = "fedcba9876543210".repeat(4);
});

describe("Custom Toast Notifications", () => {
  it("sets dz_flash cookie on redirect, reads it once on next GET, and renders data-initial-toast in AppShell", async () => {
    const app = express();
    app.use(cookieParser());
    app.use(flashMiddleware);
    app.post("/save", (_req, res) => {
      setFlashNotification(res, { type: "success", title: "Saved", message: "All changes applied." });
      res.redirect(303, "/done");
    });
    app.get("/done", (_req, res) => {
      const flash = getPendingFlashNotification();
      expect(flash).toEqual({ type: "success", title: "Saved", message: "All changes applied." });
      res.type("html").send(String(AppShell({ title: "Done", username: "admin", permissions: ["admin.surface"] })));
    });

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}`;

    try {
      const postRes = await fetch(`${base}/save`, { method: "POST", redirect: "manual" });
      expect(postRes.status).toBe(303);
      const setCookie = postRes.headers.get("set-cookie") ?? "";
      expect(setCookie).toContain("dz_flash=");
      const cookiePair = setCookie.split(";")[0]!;

      const getRes = await fetch(`${base}/done`, { headers: { Cookie: cookiePair, Accept: "text/html" } });
      expect(getRes.status).toBe(200);
      const html = await getRes.text();
      expect(html).toContain('id="dz-toast-container"');
      expect(html).toContain("/js/notifications.js");
      expect(html).toContain("data-initial-toast=");
      expect(html).toContain("All changes applied.");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
