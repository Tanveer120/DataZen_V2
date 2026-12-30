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
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      throw new Error("LDAP_USER_FILTER must not contain control characters");
    }
  }

  // Verify every parenthesized term is balanced and no stray operators exist at depth 0
  let depth = 0;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]!;
    if (ch === "\\" && i + 1 < trimmed.length) {
      i++;
      continue;
    }
    if (ch === "(") {
      depth++;
    } else if (ch === ")") {
      depth--;
      if (depth < 0) {
        throw new Error("LDAP_USER_FILTER has unbalanced parentheses");
      }
    } else if (depth === 0 && !/\s/.test(ch)) {
      throw new Error("LDAP_USER_FILTER contains unexpected characters outside parentheses");
    }
  }
  if (depth !== 0) {
    throw new Error("LDAP_USER_FILTER has unclosed parentheses");
  }

  return trimmed;
}
