import crypto from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import type { NextFunction, Request, Response } from "express";
import { getEnv } from "../config/env.js";
import { derivePurposeKey } from "../auth/cookies.js";

export type NotificationType = "success" | "warn" | "error" | "info";

export interface NotificationPayload {
  type: NotificationType;
  title: string;
  message?: string;
}

const COOKIE_FLASH = "dz_flash";
const MAX_FLASH_RAW_LEN = 2048;
const flashStorage = new AsyncLocalStorage<NotificationPayload | null>();

function isCookieSecure(): boolean {
  const env = getEnv();
  return env.NODE_ENV === "production" || env.APP_BASE_URL.startsWith("https://");
}

function signFlashPayload(encoded: string): string {
  return crypto.createHmac("sha256", derivePurposeKey("flash-cookie")).update(encoded).digest("base64url");
}

function verifyFlashToken(raw: string): NotificationPayload | null {
  if (raw.length === 0 || raw.length > MAX_FLASH_RAW_LEN) return null;
  const dotIdx = raw.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === raw.length - 1) return null;
  const encoded = raw.slice(0, dotIdx);
  const sig = raw.slice(dotIdx + 1);
  const expected = signFlashPayload(encoded);
  const bufA = Buffer.from(sig, "utf8");
  const bufB = Buffer.from(expected, "utf8");
  if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) return null;
  const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as Partial<NotificationPayload>;
  if (!parsed || typeof parsed.title !== "string" || !parsed.title.trim()) return null;
  const type: NotificationType =
    parsed.type === "warn" || parsed.type === "error" || parsed.type === "info" ? parsed.type : "success";
  return {
    type,
    title: parsed.title.slice(0, 128),
    message: typeof parsed.message === "string" ? parsed.message.slice(0, 512) : undefined,
  };
}

export function setFlashNotification(res: Response, payload: NotificationPayload): void {
  const normalized: NotificationPayload = {
    type: payload.type,
    title: payload.title.slice(0, 128),
    ...(payload.message ? { message: payload.message.slice(0, 512) } : {}),
  };
  const encoded = Buffer.from(JSON.stringify(normalized), "utf8").toString("base64url");
  const token = `${encoded}.${signFlashPayload(encoded)}`;
  res.cookie(COOKIE_FLASH, token, {
    httpOnly: true,
    secure: isCookieSecure(),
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

function isHtmlNavigationGet(req: Request): boolean {
  if (req.method !== "GET") return false;
  if (
    req.path.startsWith("/api/") ||
    req.path.startsWith("/css/") ||
    req.path.startsWith("/js/") ||
    req.path.startsWith("/fonts/")
  ) {
    return false;
  }
  const accept = req.headers.accept ?? "";
  return accept.includes("text/html");
}

export function flashMiddleware(req: Request, res: Response, next: NextFunction): void {
  let pending: NotificationPayload | null = null;
  const raw = req.cookies?.[COOKIE_FLASH];
  if (isHtmlNavigationGet(req) && typeof raw === "string" && raw.length > 0) {
    try {
      pending = verifyFlashToken(raw);
    } catch {
      pending = null;
    }
    res.clearCookie(COOKIE_FLASH, { httpOnly: true, secure: isCookieSecure(), sameSite: "lax", path: "/" });
  }
  flashStorage.run(pending, () => next());
}
