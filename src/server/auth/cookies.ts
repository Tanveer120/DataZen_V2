import type { Response } from "express";
import { getEnv } from "../config/env.js";

export const COOKIE_AT = "dz_at";
export const COOKIE_RT = "dz_rt";
export const COOKIE_CSRF = "dz_csrf";

/**
 * Set session cookies.
 * Note: SameSite=Lax on dz_rt is intentional so intranet deep-links from
 * Outlook/Teams preserve the refresh flow when dz_at has expired, while all
 * state-changing routes are protected by x-dz-csrf double-submit + SameSite=Lax.
 */
export function setAuthCookies(
  res: Response,
  accessToken: string,
  refreshToken: string,
  csrfToken: string
): void {
  const env = getEnv();
  const secure = env.APP_BASE_URL.startsWith("https://");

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

export function clearAuthCookies(res: Response): void {
  const secure = getEnv().APP_BASE_URL.startsWith("https://");
  res.clearCookie(COOKIE_AT, { httpOnly: true, secure, sameSite: "lax", path: "/" });
  res.clearCookie(COOKIE_RT, { httpOnly: true, secure, sameSite: "lax", path: "/auth" });
  res.clearCookie(COOKIE_CSRF, { httpOnly: false, secure, sameSite: "lax", path: "/" });
}
