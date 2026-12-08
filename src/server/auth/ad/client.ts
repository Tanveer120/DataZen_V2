import fs from "node:fs";
import { Client } from "ldapts";
import { getEnv } from "../../config/env.js";

let preferredUrl: string | null = null;
let preferredUntil = 0;

function getTlsOptions() {
  const env = getEnv();
  if (env.AD_TLS_CA_PATH && fs.existsSync(env.AD_TLS_CA_PATH)) {
    return { ca: [fs.readFileSync(env.AD_TLS_CA_PATH)], rejectUnauthorized: true };
  }
  return { rejectUnauthorized: true };
}

export function getLdapUrls(): string[] {
  const raw = getEnv().LDAP_URL ?? "";
  const urls = raw
    .split(",")
    .map((u) => u.trim())
    .filter(Boolean);
  if (preferredUrl && Date.now() < preferredUntil && urls.includes(preferredUrl)) {
    return [preferredUrl, ...urls.filter((u) => u !== preferredUrl)];
  }
  return urls;
}

export async function createLdapClient(url: string): Promise<Client> {
  const env = getEnv();
  return new Client({
    url,
    tlsOptions: url.startsWith("ldaps://") ? getTlsOptions() : undefined,
    connectTimeout: env.LDAP_CONNECT_TIMEOUT_MS,
    timeout: env.LDAP_OPERATION_TIMEOUT_MS,
  });
}

export async function withServiceClient<T>(fn: (client: Client) => Promise<T>): Promise<T> {
  const env = getEnv();
  const urls = getLdapUrls();
  if (urls.length === 0) {
    throw new Error("LDAP_UNAVAILABLE: No LDAP_URL configured");
  }
  let lastErr: unknown;
  for (const url of urls) {
    const client = await createLdapClient(url);
    try {
      await client.bind(env.LDAP_BIND_DN ?? "", env.LDAP_BIND_PASSWORD ?? "");
      preferredUrl = url;
      preferredUntil = Date.now() + 5 * 60_000;
      return await fn(client);
    } catch (err) {
      lastErr = err;
    } finally {
      await client.unbind().catch(() => {});
    }
  }
  throw lastErr;
}
