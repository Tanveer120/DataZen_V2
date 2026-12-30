import jwt from "jsonwebtoken";
import { z } from "zod";
import { getEnv } from "../config/env.js";

const accessTokenClaimsSchema = z.object({
  sub: z.string().min(1).max(128),
  sid: z.string().min(1).max(128),
  ep: z.number().int().nonnegative(),
  sam: z.string().min(1).max(256),
  name: z.string().max(256),
  perm: z.array(z.string().min(1).max(128)),
});

export type AccessTokenClaims = z.infer<typeof accessTokenClaimsSchema>;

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
    const raw = jwt.verify(token, env.SESSION_SECRET, {
      algorithms: ["HS256"],
      issuer: "datazen",
      audience: "datazen-web",
    });
    const parsed = accessTokenClaimsSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
