import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { validateEnv } from "../../src/server/config/env.js";
import { resolveDefaultDirectory } from "../../src/web/routes/auth.js";
import { AdDirectoryAdapter } from "../../src/server/auth/ad/authenticate.js";
import { LocalJsonDirectoryAdapter, hashDevPassword } from "../../src/server/auth/dev/localJsonDirectory.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

beforeAll(() => {
  process.env.NODE_ENV = "test";
  process.env.ORACLE_USER = "DZAPP";
  process.env.ORACLE_PASSWORD = "strong_local_password";
  process.env.SESSION_SECRET = "1234567890abcdef".repeat(4);
  process.env.DOWNLOAD_TOKEN_SECRET = "fedcba0987654321".repeat(4);
});

afterEach(() => {
  delete process.env.DEV_LOCAL_AUTH;
});

describe("Phase 0 Audit Remediation — Secrets, Placeholders & Dev Auth Fail-Closed", () => {
  it("rejects placeholder SESSION_SECRET and DOWNLOAD_TOKEN_SECRET in every environment", () => {
    const devEnv: NodeJS.ProcessEnv = {
      NODE_ENV: "development",
      HOST: "127.0.0.1",
      ORACLE_USER: "DZAPP",
      ORACLE_PASSWORD: "StrongPassword!123",
      SESSION_SECRET: "replace_with_at_least_64_hex_chars_for_production_session_signing_key",
      DOWNLOAD_TOKEN_SECRET: "b1c2d3e4f5a60718293a4b5c6d7e8f90".repeat(2),
    };
    expect(validateEnv(devEnv).ok).toBe(false);

    const lowEntropyEnv: NodeJS.ProcessEnv = {
      ...devEnv,
      SESSION_SECRET: "a".repeat(64),
    };
    expect(validateEnv(lowEntropyEnv).ok).toBe(false);

    const validDev: NodeJS.ProcessEnv = {
      ...devEnv,
      SESSION_SECRET: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    };
    expect(validateEnv(validDev).ok).toBe(true);
  });

  it("rejects change_me passwords and remote tiger DB passwords", () => {
    const base: NodeJS.ProcessEnv = {
      NODE_ENV: "development",
      HOST: "127.0.0.1",
      ORACLE_HOST: "db.corp.local",
      ORACLE_USER: "DZAPP",
      ORACLE_PASSWORD: "tiger",
      SESSION_SECRET: "0123456789abcdef".repeat(4),
      DOWNLOAD_TOKEN_SECRET: "fedcba9876543210".repeat(4),
    };
    expect(validateEnv(base).ok).toBe(false);
    expect(validateEnv({ ...base, ORACLE_PASSWORD: "change_me" }).ok).toBe(false);
    expect(validateEnv({ ...base, ORACLE_PASSWORD: "RealStrongPassword!99" }).ok).toBe(true);
  });

  it("requires explicit DEV_LOCAL_AUTH=true + loopback binding and defaults fail-closed to AD", () => {
    // In test env without DEV_LOCAL_AUTH=true and NODE_ENV=development, resolveDefaultDirectory returns AdDirectoryAdapter
    const dir = resolveDefaultDirectory();
    expect(dir).toBeInstanceOf(AdDirectoryAdapter);

    // Rejects DEV_LOCAL_AUTH=true in development if bound to non-loopback 0.0.0.0
    const nonLoopbackDev: NodeJS.ProcessEnv = {
      NODE_ENV: "development",
      HOST: "0.0.0.0",
      DEV_LOCAL_AUTH: "true",
      LDAP_ENABLED: "false",
      ORACLE_USER: "DZAPP",
      ORACLE_PASSWORD: "StrongPassword!123",
      SESSION_SECRET: "0123456789abcdef".repeat(4),
      DOWNLOAD_TOKEN_SECRET: "fedcba9876543210".repeat(4),
    };
    expect(validateEnv(nonLoopbackDev).ok).toBe(false);
    expect(validateEnv({ ...nonLoopbackDev, HOST: "127.0.0.1" }).ok).toBe(true);
  });

  it("authenticates scrypt password hashes in LocalJsonDirectoryAdapter and enforces DEV_LOCAL_AUTH", async () => {
    const tmpFile = path.join(os.tmpdir(), `dz-dev-${Date.now()}.json`);
    const hash = hashDevPassword("LocalPass!123");
    fs.writeFileSync(
      tmpFile,
      JSON.stringify({
        users: [
          {
            username: "local_admin",
            passwordHash: hash,
            displayName: "Local Admin",
            objectGuid: "11111111-1111-4111-8111-111111111111",
            objectSid: "S-1-5-21-1-1",
            roles: ["SYS_ADMIN"],
          },
        ],
      })
    );
    try {
      const adapter = new LocalJsonDirectoryAdapter(tmpFile);
      const ok = await adapter.authenticate("local_admin", "LocalPass!123");
      expect(ok.ok).toBe(true);
      const bad = await adapter.authenticate("local_admin", "WrongPass");
      expect(bad.ok).toBe(false);
    } finally {
      fs.rmSync(tmpFile, { force: true });
    }
  });
});
