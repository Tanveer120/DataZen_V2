import { AsyncLocalStorage } from "node:async_hooks";
import type { NextFunction, Request, Response } from "express";
import { getEnv } from "../config/env.js";

export type NotificationType = "success" | "warn" | "error" | "info";

export interface NotificationPayload {
  type: NotificationType;
  title: string;
  message?: string;
}

const COOKIE_FLASH = "dz_flash";
const flashStorage = new AsyncLocalStorage<NotificationPayload | null>();

export function setFlashNotification(res: Response, payload: NotificationPayload): void {
  const secure = getEnv().APP_BASE_URL.startsWith("https://");
  res.cookie(COOKIE_FLASH, JSON.stringify(payload), {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/",
    maxAge: 30_000,
  });
}

export function sendHxNotification(res: Response, payload: NotificationPayload): void {
  res.setHeader("HX-Trigger", JSON.stringify({ dzNotify: payload }));
}

export function getPendingFlashNotification(): NotificationPayload | null {
  return flashStorage.getStore() ?? null;
}

export function flashMiddleware(req: Request, res: Response, next: NextFunction): void {
  let pending: NotificationPayload | null = null;
  const raw = req.cookies?.[COOKIE_FLASH];
  if (req.method === "GET" && typeof raw === "string" && raw.length > 0) {
    try {
      const parsed = JSON.parse(raw) as Partial<NotificationPayload>;
      if (parsed && typeof parsed.title === "string" && parsed.title.trim()) {
        const type: NotificationType =
          parsed.type === "warn" || parsed.type === "error" || parsed.type === "info" ? parsed.type : "success";
        pending = {
          type,
          title: parsed.title,
          message: typeof parsed.message === "string" ? parsed.message : undefined,
        };
      }
    } catch {
      pending = null;
    }
    const secure = getEnv().APP_BASE_URL.startsWith("https://");
    res.clearCookie(COOKIE_FLASH, { httpOnly: true, secure, sameSite: "lax", path: "/" });
  }
  flashStorage.run(pending, () => next());
}
