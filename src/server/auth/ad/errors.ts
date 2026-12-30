export interface AdBindFailure {
  subCode: string | null;
  httpStatus: number;
  errorCode: string;
  message: string;
}

const SUB_CODE_MAP: Record<string, Omit<AdBindFailure, "subCode">> = {
  "525": {
    httpStatus: 401,
    errorCode: "AUTH_INVALID_CREDENTIALS",
    message: "Incorrect username or password.",
  },
  "52e": {
    httpStatus: 401,
    errorCode: "AUTH_INVALID_CREDENTIALS",
    message: "Incorrect username or password.",
  },
  "530": {
    httpStatus: 403,
    errorCode: "AUTH_DIRECTORY_RESTRICTED",
    message: "Your account is not permitted to sign in at this time.",
  },
  "531": {
    httpStatus: 403,
    errorCode: "AUTH_DIRECTORY_RESTRICTED",
    message: "Your account is not permitted to sign in at this time.",
  },
  "532": {
    httpStatus: 403,
    errorCode: "AUTH_PASSWORD_EXPIRED",
    message: "Your domain password has expired. Change it on a domain-joined computer or via the IT portal, then try again.",
  },
  "533": {
    httpStatus: 403,
    errorCode: "AUTH_ACCOUNT_DISABLED",
    message: "Your domain account is disabled. Contact IT.",
  },
  "701": {
    httpStatus: 403,
    errorCode: "AUTH_ACCOUNT_EXPIRED",
    message: "Your domain account has expired. Contact IT.",
  },
  "773": {
    httpStatus: 403,
    errorCode: "AUTH_PASSWORD_CHANGE_REQUIRED",
    message: "You must change your domain password before signing in. DataZen cannot do this; use a domain-joined computer.",
  },
  "775": {
    httpStatus: 423,
    errorCode: "AUTH_ACCOUNT_LOCKED",
    message: "Your domain account is locked. Contact IT or wait for the lockout period to expire.",
  },
};

export function parseAdBindError(err: unknown): AdBindFailure {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  const codeMatch = msg.match(/\bdata\s+([0-9a-fA-F]{3})\b/);
  const subCode = codeMatch?.[1]?.toLowerCase() ?? null;

  if (subCode && SUB_CODE_MAP[subCode]) {
    return { subCode, ...SUB_CODE_MAP[subCode]! };
  }

  if (
    /ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|EPIPE|ENOTFOUND|EISDIR|TimeoutError|CERT_|UNABLE_TO_VERIFY_LEAF_SIGNATURE|DEPTH_ZERO_SELF_SIGNED_CERT|ERR_TLS|LDAP_UNAVAILABLE|LDAP_MISCONFIGURED|LDAP_INSECURE_URL|UnavailableError|OperationsError/i.test(
      msg
    )
  ) {
    return {
      subCode: null,
      httpStatus: 503,
      errorCode: "LDAP_UNAVAILABLE",
      message: "Sign-in is temporarily unavailable. Try again shortly.",
    };
  }

  return {
    subCode,
    httpStatus: 401,
    errorCode: "AUTH_INVALID_CREDENTIALS",
    message: "Incorrect username or password.",
  };
}
