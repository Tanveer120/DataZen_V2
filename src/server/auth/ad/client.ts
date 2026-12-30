import fs from "node:fs";
import { Client } from "ldapts";
import { getEnv } from "../../config/env.js";

let preferredUrl: string | null = null;
let preferredUntil = 0;
let cachedCaPath: string | null = null;
let cachedCaPem: Buffer | null = null;

function getTlsOptions() {
  const env = getEnv();
  if (env.AD_TLS_CA_PATH) {
    if (cachedCaPath !== env.AD_TLS_CA_PATH || !cachedCaPem) {
      try {
        if (fs.statSync(env.AD_TLS_CA_PATH).isFile()) {
          cachedCaPem = fs.readFileSync(env.AD_TLS_CA_PATH);
          cachedCaPath = env.AD_TLS_CA_PATH;
        }
      } catch {
        cachedCaPem = null;
        cachedCaPath = env.AD_TLS_CA_PATH;
      }
    }
    if (cachedCaPem) {
      return { ca: [cachedCaPem], rejectUnauthorized: true };
    }
  }
  return { rejectUnauthorized: true };
}

export function getEffectiveTlsStatus(): {
  ldapAllowPlaintext: boolean;
  rejectUnauthorized: boolean;
  customCaLoaded: boolean;
} {
  const env = getEnv();
  const opts = getTlsOptions();
  const customCaLoaded = Boolean("ca" in opts && opts.ca && opts.ca.length > 0);
  return {
    ldapAllowPlaintext: env.LDAP_ALLOW_PLAINTEXT && env.NODE_ENV !== "production",
    rejectUnauthorized: true,
    customCaLoaded,
  };
}

function isTransportOrTlsError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|EPIPE|ENOTFOUND|TimeoutError|CERT_|UNABLE_TO_VERIFY_LEAF_SIGNATURE|DEPTH_ZERO_SELF_SIGNED_CERT|ERR_TLS|LDAP_UNAVAILABLE|UnavailableError|OperationsError/i.test(
    msg
  );
}

export function getLdapUrls(): string[] {
  const env = getEnv();
  const raw = env.LDAP_URL ?? "";
  const urls = raw
    .split(",")
    .map((u) => u.trim())
    .filter(Boolean);

  for (const url of urls) {
    const isSecure = url.startsWith("ldaps://");
    const isPlaintext = url.startsWith("ldap://");
    if (!isSecure && !isPlaintext) {
      throw new Error(`LDAP_MISCONFIGURED: Unsupported LDAP URL scheme: ${url}`);
    }
    if (isPlaintext && (env.NODE_ENV === "production" || !env.LDAP_ALLOW_PLAINTEXT)) {
      throw new Error("LDAP_INSECURE_URL: Plaintext ldap:// URLs are forbidden unless LDAP_ALLOW_PLAINTEXT=true outside production");
    }
  }

  if (preferredUrl && Date.now() < preferredUntil && urls.includes(preferredUrl)) {
    return [preferredUrl, ...urls.filter((u) => u !== preferredUrl)];
  }
  return urls;
}

export async function createLdapClient(url: string): Promise<Client> {
  const env = getEnv();
  if (!url.startsWith("ldaps://") && (env.NODE_ENV === "production" || !env.LDAP_ALLOW_PLAINTEXT)) {
    throw new Error("LDAP_INSECURE_URL: Refusing plaintext LDAP connection");
  }
  return new Client({
    url,
    tlsOptions: url.startsWith("ldaps://") ? getTlsOptions() : undefined,
    connectTimeout: env.LDAP_CONNECT_TIMEOUT_MS,
    timeout: env.LDAP_OPERATION_TIMEOUT_MS,
  });
}

export async function withServiceClient<T>(fn: (client: Client, url: string) => Promise<T>): Promise<T> {
  const env = getEnv();
  const urls = getLdapUrls();
  if (urls.length === 0) {
    throw new Error("LDAP_UNAVAILABLE: No LDAP_URL configured");
  }
  if (!env.LDAP_BIND_DN?.trim() || !env.LDAP_BIND_PASSWORD) {
    throw new Error("LDAP_MISCONFIGURED: LDAP_BIND_DN and LDAP_BIND_PASSWORD must be non-empty");
  }

  let lastErr: unknown;
  for (const url of urls) {
    const client = await createLdapClient(url);
    let bound = false;
    try {
      await client.bind(env.LDAP_BIND_DN.trim(), env.LDAP_BIND_PASSWORD);
      bound = true;
      preferredUrl = url;
      preferredUntil = Date.now() + 5 * 60_000;
      return await fn(client, url);
    } catch (err) {
      lastErr = err;
      // Do NOT retry invalid service-account credentials or post-bind logic errors across all DCs
      if (bound || !isTransportOrTlsError(err)) {
        throw err;
      }
    } finally {
      await client.unbind().catch(() => {});
    }
  }
  throw lastErr;
}
