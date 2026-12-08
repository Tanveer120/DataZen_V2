export const USER_ATTRIBUTES = [
  "objectGUID",
  "objectSid",
  "distinguishedName",
  "sAMAccountName",
  "userPrincipalName",
  "displayName",
  "mail",
  "department",
  "title",
  "userAccountControl",
  "msDS-User-Account-Control-Computed",
  "pwdLastSet",
  "accountExpires",
  "lockoutTime",
  "whenChanged",
] as const;

export const UAC_ACCOUNTDISABLE = 0x0002;
export const UAC_LOCKOUT = 0x0010;
export const UAC_PASSWORD_EXPIRED = 0x800000;

export interface AdAccountFlags {
  disabled: boolean;
  locked: boolean;
  passwordExpired: boolean;
}

export function parseAccountControl(
  uacRaw: string | number | undefined,
  computedUacRaw: string | number | undefined
): AdAccountFlags {
  const uac = Number(uacRaw ?? 0) || 0;
  const computed = Number(computedUacRaw ?? 0) || 0;
  return {
    disabled: (uac & UAC_ACCOUNTDISABLE) !== 0,
    locked: (computed & UAC_LOCKOUT) !== 0 || (uac & UAC_LOCKOUT) !== 0,
    passwordExpired: (computed & UAC_PASSWORD_EXPIRED) !== 0 || (uac & UAC_PASSWORD_EXPIRED) !== 0,
  };
}
