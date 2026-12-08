export interface SqlValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  declaredBinds: string[];
}

const FORBIDDEN_KEYWORDS =
  /\b(INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|TRUNCATE|CREATE|GRANT|REVOKE|EXECUTE|CALL|BEGIN|DECLARE|COMMIT|ROLLBACK)\b/i;

const FORBIDDEN_PACKAGES =
  /\b(UTL_HTTP|UTL_FILE|UTL_TCP|UTL_SMTP|UTL_INADDR|DBMS_XMLGEN|DBMS_SQL|DBMS_LOB|HTTPURITYPE)\b/i;

const FILTER_TOKENS = ["/* DATAX_FILTERS */", "/* DATAZEN_FILTERS */"];

/**
 * Strip single-quoted string literals and SQL comments for structural scanning.
 */
export function stripStringsAndComments(sql: string): string {
  let out = "";
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i]!;
    const next = sql[i + 1];
    // Line comment --
    if (ch === "-" && next === "-") {
      while (i < sql.length && sql[i] !== "\n") i++;
      out += " ";
      continue;
    }
    // Block comment /* ... */ (keep filter tokens intact)
    if (ch === "/" && next === "*") {
      const end = sql.indexOf("*/", i + 2);
      const block = end === -1 ? sql.slice(i) : sql.slice(i, end + 2);
      out += FILTER_TOKENS.includes(block) ? block : " ";
      i = end === -1 ? sql.length : end + 2;
      continue;
    }
    // Single-quoted string literal
    if (ch === "'") {
      i++;
      while (i < sql.length) {
        if (sql[i] === "'" && sql[i + 1] === "'") {
          i += 2;
        } else if (sql[i] === "'") {
          i++;
          break;
        } else {
          i++;
        }
      }
      out += " '' ";
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function hasTopLevelKeyword(stripped: string, keywordRegex: RegExp): boolean {
  let depth = 0;
  let i = 0;
  while (i < stripped.length) {
    const ch = stripped[i]!;
    if (ch === "(") depth++;
    else if (ch === ")" && depth > 0) depth--;
    else if (depth === 0) {
      const slice = stripped.slice(i);
      const m = slice.match(keywordRegex);
      if (m && m.index === 0) return true;
    }
    i++;
  }
  return false;
}

export function extractBinds(stripped: string): string[] {
  const binds = new Set<string>();
  const matches = stripped.matchAll(/:([a-zA-Z_][a-zA-Z0-9_]*)/g);
  for (const m of matches) {
    binds.add(m[1]!.toUpperCase());
  }
  return [...binds];
}

export function validateAdminSql(sql: string, sqlMode: "WRAP" | "PLACEHOLDER"): SqlValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const trimmed = sql.trim();

  if (!trimmed) {
    return { valid: false, errors: ["SQL text cannot be empty."], warnings: [], declaredBinds: [] };
  }

  if (trimmed.endsWith(";")) {
    errors.push("Remove the trailing semicolon (;) from the SQL statement.");
  }

  const stripped = stripStringsAndComments(trimmed);

  if (!/^(SELECT|WITH)\b/i.test(stripped.trimStart())) {
    errors.push("Query must begin with SELECT or WITH.");
  }

  if (stripped.includes(";")) {
    errors.push("Only a single SQL statement is allowed (no embedded semicolons).");
  }

  const forbiddenMatch = stripped.match(FORBIDDEN_KEYWORDS);
  if (forbiddenMatch) {
    errors.push(`Forbidden SQL keyword detected: ${forbiddenMatch[1]!.toUpperCase()}`);
  }

  const pkgMatch = stripped.match(FORBIDDEN_PACKAGES);
  if (pkgMatch) {
    errors.push(`Forbidden Oracle package detected: ${pkgMatch[1]!.toUpperCase()}`);
  }

  if (/\bFOR\s+UPDATE\b/i.test(stripped)) {
    errors.push("SELECT ... FOR UPDATE is not permitted.");
  }

  if (hasTopLevelKeyword(stripped, /^ORDER\s+BY\b/i)) {
    warnings.push("Top-level ORDER BY detected; sorting is controlled by the report's Sort configuration.");
  }

  // Filter placeholder token checks
  let tokenCount = 0;
  for (const tok of FILTER_TOKENS) {
    let idx = stripped.indexOf(tok);
    while (idx !== -1) {
      tokenCount++;
      idx = stripped.indexOf(tok, idx + tok.length);
    }
  }

  if (sqlMode === "PLACEHOLDER") {
    if (tokenCount === 0) {
      errors.push("PLACEHOLDER mode requires /* DATAX_FILTERS */ or /* DATAZEN_FILTERS */ in your SQL.");
    } else if (tokenCount > 1) {
      errors.push("Filter placeholder token may appear at most once.");
    }
  } else if (tokenCount > 0) {
    warnings.push("Filter placeholder token is ignored in WRAP mode.");
  }

  const declaredBinds = extractBinds(stripped);
  for (const b of declaredBinds) {
    if (b.startsWith("DX_") || b.startsWith("DZ_")) {
      errors.push(`Bind prefix :${b} is reserved for internal compiler use.`);
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    declaredBinds,
  };
}
