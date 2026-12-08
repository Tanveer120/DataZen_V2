/**
 * RFC 4515 LDAP search filter escaping.
 * Rejects NUL bytes or oversized inputs before escaping.
 */
export function escapeFilter(input: string): string {
  if (input.length === 0 || input.length > 256 || input.includes("\0")) {
    throw new Error("Invalid LDAP filter input");
  }
  return input.replace(/[\\*()\0/]/g, (ch) => {
    switch (ch) {
      case "\\":
        return "\\5c";
      case "*":
        return "\\2a";
      case "(":
        return "\\28";
      case ")":
        return "\\29";
      case "\0":
        return "\\00";
      case "/":
        return "\\2f";
      default:
        return ch;
    }
  });
}

export function validateStaticUserFilter(filter: string): string {
  const trimmed = filter.trim();
  if (!trimmed.startsWith("(") || !trimmed.endsWith(")")) {
    throw new Error("LDAP_USER_FILTER must be wrapped in parentheses");
  }
  return trimmed;
}
