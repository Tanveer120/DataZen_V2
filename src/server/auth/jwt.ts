import jwt from "jsonwebtoken";
import { getEnv } from "../config/env.js";

export interface AccessTokenClaims {
  sub: string;
  sid: string;
  ep: number;
  sam: string;
  name: string;
  perm: string[];
}

export function signAccessToken(claims: AccessTokenClaims): string {
  const env = getEnv();
  return jwt.sign(claims, env.SESSION_SECRET, {
    algorithm: "HS256",
    expiresIn: env.SESSION_ACCESS_TTL_SEC,
    issuer: "datazen",
    audience: "datazen-web",
  });
}

export function verifyAccessToken(token: string): AccessTokenClaims | null {
  try {
    const env = getEnv();
    return jwt.verify(token, env.SESSION_SECRET, {
      algorithms: ["HS256"],
      issuer: "datazen",
      audience: "datazen-web",
    }) as AccessTokenClaims;
  } catch {
    return null;
  }
}
