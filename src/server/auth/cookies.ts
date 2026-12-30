import crypto from "node:crypto";
import type { Response } from "express";
import { getEnv } from "../config/env.js";

export const COOKIE_AT = "dz_at";
export const COOKIE_RT = "dz_rt";
export const COOKIE_CSRF = "dz_csrf";
export const COOKIE_LOGIN_CSRF = "dz_login_csrf";

function isCookieSecure(): boolean {
  const env = getEnv();
  return env.NODE_ENV === "production" || env.APP_BASE_URL.startsWith("https://");
}

function safeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

function deriveSubkey(purpose: string): Buffer {
  return crypto.createHmac("sha256", getEnv().SESSION_SECRET).update(`dz-key:${purpose}`).digest();
}

export function derivePurposeKey(purpose: string): Buffer {
  return deriveSubkey(purpose);
}

export function createSessionCsrfToken(sessionId: string): string {
  const nonce = crypto.randomBytes(16).toString("base64url");
  const sig = crypto.createHmac("sha256", deriveSubkey("session-csrf")).update(`${sessionId}:${nonce}`).digest("base64url");
  return `${nonce}.${sig}`;
}

export function verifySessionCsrfToken(sessionId: string, token: string): boolean {
  const dotIdx = token.indexOf(".");
  if (dotIdx <= 0 || dotIdx === token.length - 1) return false;
  const nonce = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  const expected = crypto
    .createHmac("sha256", deriveSubkey("session-csrf"))
    .update(`${sessionId}:${nonce}`)
    .digest("base64url");
  return safeEqualHex(sig, expected);
}

export function createPreLoginCsrfToken(): string {
  const nonce = crypto.randomBytes(16).toString("base64url");
  const ts = Math.floor(Date.now() / 1000).toString(36);
  const sig = crypto.createHmac("sha256", deriveSubkey("login-csrf")).update(`login:${nonce}:${ts}`).digest("base64url");
  return `${nonce}.${ts}.${sig}`;
}

export function verifyPreLoginCsrfToken(token: string): boolean {
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [nonce, ts, sig] = parts as [string, string, string];
  if (!nonce || !ts || !sig) return false;
  const issuedSec = Number.parseInt(ts, 36);
  if (!Number.isFinite(issuedSec) || Math.abs(Math.floor(Date.now() / 1000) - issuedSec) > 3600) {
    return false;
  }
  const expected = crypto
    .createHmac("sha256", deriveSubkey("login-csrf"))
    .update(`login:${nonce}:${ts}`)
    .digest("base64url");
  return safeEqualHex(sig, expected);
}

/**
 * Set session cookies.
 * Secure is enabled whenever NODE_ENV=production or APP_BASE_URL is HTTPS.
 */
export function setAuthCookies(
  res: Response,
  accessToken: string,
  refreshToken: string,
  csrfToken: string
): void {
  const env = getEnv();
  const secure = isCookieSecure();

  res.cookie(COOKIE_AT, accessToken, {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/",
    maxAge: env.SESSION_ACCESS_TTL_SEC * 1000,
  });

  res.cookie(COOKIE_RT, refreshToken, {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/auth",
    maxAge: env.SESSION_ABSOLUTE_TTL_SEC * 1000,
  });

  res.cookie(COOKIE_CSRF, csrfToken, {
    httpOnly: false,
    secure,
    sameSite: "lax",
    path: "/",
    maxAge: env.SESSION_ABSOLUTE_TTL_SEC * 1000,
  });
}

export function setPreLoginCsrfCookie(res: Response, token: string): void {
  const secure = isCookieSecure();
  res.cookie(COOKIE_LOGIN_CSRF, token, {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/auth/login",
    maxAge: 3600 * 1000,
  });
}

export function clearPreLoginCsrfCookie(res: Response): void {
  const secure = isCookieSecure();
  res.clearCookie(COOKIE_LOGIN_CSRF, { httpOnly: true, secure, sameSite: "lax", path: "/auth/login" });
}

export function clearAuthCookies(res: Response): void {
  const secure = isCookieSecure();
  res.clearCookie(COOKIE_AT, { httpOnly: true, secure, sameSite: "lax", path: "/" });
  res.clearCookie(COOKIE_RT, { httpOnly: true, secure, sameSite: "lax", path: "/auth" });
  res.clearCookie(COOKIE_CSRF, { httpOnly: false, secure, sameSite: "lax", path: "/" });
  clearPreLoginCsrfCookie(res);
}
