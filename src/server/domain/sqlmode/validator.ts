import { isBlockedObjectName, isBlockedSchema, isRegistrableObject } from "../datasources/allowlist.js";

export interface SqlValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  declaredBinds: string[];
}

export interface SqlValidationOptions {
  approvedSources?: ReadonlySet<string>;
  approvedUnqualifiedNames?: ReadonlySet<string>;
  appSchema?: string;
}

const FILTER_TOKENS = ["/* DATAX_FILTERS */", "/* DATAZEN_FILTERS */"];

const FORBIDDEN_KEYWORDS = new Set([
  "INSERT",
  "UPDATE",
  "DELETE",
  "MERGE",
  "DROP",
  "ALTER",
  "TRUNCATE",
  "CREATE",
  "GRANT",
  "REVOKE",
  "EXECUTE",
  "CALL",
  "BEGIN",
  "DECLARE",
  "COMMIT",
  "ROLLBACK",
  "LOCK",
  "SAVEPOINT",
  "EXPLAIN",
  "PURGE",
  "FLASHBACK",
  "MODEL",
]);

const FORBIDDEN_PACKAGES = new Set([
  "UTL_HTTP",
  "UTL_FILE",
  "UTL_TCP",
  "UTL_SMTP",
  "UTL_INADDR",
  "UTL_URL",
  "UTL_RAW",
  "DBMS_XMLGEN",
  "DBMS_SQL",
  "DBMS_LOB",
  "DBMS_SESSION",
  "DBMS_METADATA",
  "DBMS_CRYPTO",
  "DBMS_OBFUSCATION_TOOLKIT",
  "DBMS_XPLAN",
  "DBMS_XMLDOM",
  "DBMS_ASSERT",
  "DBMS_APPLICATION_INFO",
  "HTTPURITYPE",
  "XDBURITYPE",
  "URIFACTORY",
  "OWA_UTIL",
  "DBMS_LDAP",
  "DBMS_PIPE",
  "DBMS_LOCK",
  "DBMS_RANDOM",
  "DBMS_JAVA",
  "DBMS_XMLQUERY",
  "DBMS_XMLSTORE",
  "DBMS_XSLPROCESSOR",
  "DBMS_EXPORT_EXTENSION",
  "DBMS_SCHEDULER",
  "DBMS_UTILITY",
  "XMLTYPE",
  "XMLTABLE",
  "XMLQUERY",
  "XMLPARSE",
  "XMLTRANSFORM",
  "XMLCAST",
  "EXISTSNODE",
  "XMLSEQUENCE",
  "EXTRACTVALUE",
  "URITYPE",
  "DBURITYPE",
  "SYS_CONTEXT",
  "USERENV",
  "BFILENAME",
  "CTXSYS",
]);

const EXPLICIT_DICT_VIEWS = new Set([
  "USER_TABLES",
  "USER_TAB_COLUMNS",
  "USER_OBJECTS",
  "USER_VIEWS",
  "USER_USERS",
  "USER_SYS_PRIVS",
  "USER_ROLE_PRIVS",
  "USER_TAB_PRIVS",
  "USER_SOURCE",
  "USER_PROCEDURES",
  "USER_TRIGGERS",
  "USER_CONSTRAINTS",
  "USER_INDEXES",
  "USER_SYNONYMS",
  "USER_DB_LINKS",
  "SESSION_PRIVS",
  "SESSION_ROLES",
  "ROLE_SYS_PRIVS",
  "NLS_DATABASE_PARAMETERS",
  "PRODUCT_COMPONENT_VERSION",
  "GLOBAL_NAME",
  "DICT",
  "DICTIONARY",
]);

const CLAUSE_STOP_WORDS = new Set([
  "WHERE",
  "JOIN",
  "INNER",
  "LEFT",
  "RIGHT",
  "FULL",
  "CROSS",
  "NATURAL",
  "OUTER",
  "ON",
  "USING",
  "GROUP",
  "HAVING",
  "ORDER",
  "UNION",
  "INTERSECT",
  "MINUS",
  "CONNECT",
  "START",
  "MODEL",
  "PIVOT",
  "UNPIVOT",
  "FETCH",
  "OFFSET",
  "FOR",
  "SET",
  "WHEN",
  "THEN",
  "ELSE",
  "END",
]);

type TokenKind =
  | "WORD"
  | "NUMBER"
  | "STRING"
  | "QIDENT"
  | "BIND"
  | "LINE_COMMENT"
  | "BLOCK_COMMENT"
  | "FILTER_TOKEN"
  | "SYMBOL";

interface Token {
  kind: TokenKind;
  value: string;
  upper: string;
}

function getClosingDelimiter(openCh: string): string {
  switch (openCh) {
    case "[":
      return "]";
    case "{":
      return "}";
    case "(":
      return ")";
    case "<":
      return ">";
    default:
      return openCh;
  }
}

export function tokenizeOracleSql(sql: string): {
  tokens: Token[];
  errors: string[];
  hasTrailingLineComment: boolean;
} {
  const tokens: Token[] = [];
  const errors: string[] = [];
  let i = 0;

  while (i < sql.length) {
    const ch = sql[i]!;
    const next = sql[i + 1];

    // Whitespace
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Line comment --
    if (ch === "-" && next === "-") {
      const start = i;
      while (i < sql.length && sql[i] !== "\n") i++;
      tokens.push({
        kind: "LINE_COMMENT",
        value: sql.slice(start, i),
        upper: "",
      });
      continue;
    }

    // Block comment /* ... */
    if (ch === "/" && next === "*") {
      const start = i;
      const end = sql.indexOf("*/", i + 2);
      if (end === -1) {
        errors.push("Unclosed block comment (/* ... */).");
        tokens.push({ kind: "BLOCK_COMMENT", value: sql.slice(start), upper: "" });
        i = sql.length;
        continue;
      }
      const raw = sql.slice(start, end + 2);
      tokens.push({
        kind: FILTER_TOKENS.includes(raw) ? "FILTER_TOKEN" : "BLOCK_COMMENT",
        value: raw,
        upper: raw,
      });
      i = end + 2;
      continue;
    }

    // Oracle alternative quoting: q'...', Q'...', nq'...', NQ'...'
    if (
      ((ch === "q" || ch === "Q") && next === "'") ||
      ((ch === "n" || ch === "N") && (next === "q" || next === "Q") && sql[i + 2] === "'")
    ) {
      const prefixLen = ch === "n" || ch === "N" ? 3 : 2;
      if (i + prefixLen >= sql.length) {
        errors.push("Unclosed Oracle q-quoted string literal.");
        break;
      }
      const openDelim = sql[i + prefixLen]!;
      const closeDelim = getClosingDelimiter(openDelim);
      let j = i + prefixLen + 1;
      let closed = false;
      while (j < sql.length - 1) {
        if (sql[j] === closeDelim && sql[j + 1] === "'") {
          j += 2;
          closed = true;
          break;
        }
        j++;
      }
      if (!closed) {
        errors.push("Unclosed Oracle q-quoted string literal.");
        i = sql.length;
      } else {
        tokens.push({ kind: "STRING", value: sql.slice(i, j), upper: "''" });
        i = j;
      }
      continue;
    }

    // Standard single-quoted string literal (including n'...' / N'...')
    if (ch === "'" || ((ch === "n" || ch === "N") && next === "'")) {
      const start = i;
      i += ch === "'" ? 1 : 2;
      let closed = false;
      while (i < sql.length) {
        if (sql[i] === "'" && sql[i + 1] === "'") {
          i += 2;
        } else if (sql[i] === "'") {
          i++;
          closed = true;
          break;
        } else {
          i++;
        }
      }
      if (!closed) {
        errors.push("Unclosed single-quoted string literal.");
      }
      tokens.push({ kind: "STRING", value: sql.slice(start, i), upper: "''" });
      continue;
    }

    // Double-quoted identifier "..."
    if (ch === '"') {
      const start = i;
      i++;
      let inner = "";
      let closed = false;
      while (i < sql.length) {
        if (sql[i] === '"' && sql[i + 1] === '"') {
          inner += '"';
          i += 2;
        } else if (sql[i] === '"') {
          i++;
          closed = true;
          break;
        } else {
          inner += sql[i];
          i++;
        }
      }
      if (!closed) {
        errors.push("Unclosed double-quoted identifier.");
      }
      tokens.push({
        kind: "QIDENT",
        value: sql.slice(start, i),
        upper: inner.toUpperCase(),
      });
      continue;
    }

    // Bind variable :IDENT
    if (ch === ":") {
      if (next && /[A-Za-z_]/.test(next)) {
        const start = i + 1;
        let end = start;
        while (end < sql.length && /[A-Za-z0-9_]/.test(sql[end]!)) end++;
        const name = sql.slice(start, end);
        tokens.push({ kind: "BIND", value: `:${name}`, upper: name.toUpperCase() });
        i = end;
        continue;
      }
      errors.push("Invalid bind syntax ':'.");
      tokens.push({ kind: "SYMBOL", value: ":", upper: ":" });
      i++;
      continue;
    }

    // Word / identifier
    if (/[A-Za-z_]/.test(ch)) {
      const start = i;
      i++;
      while (i < sql.length && /[A-Za-z0-9_$#]/.test(sql[i]!)) i++;
      const val = sql.slice(start, i);
      tokens.push({ kind: "WORD", value: val, upper: val.toUpperCase() });
      continue;
    }

    // Number
    if (/[0-9]/.test(ch)) {
      const start = i;
      while (i < sql.length && /[0-9.]/.test(sql[i]!)) i++;
      tokens.push({ kind: "NUMBER", value: sql.slice(start, i), upper: sql.slice(start, i) });
      continue;
    }

    tokens.push({ kind: "SYMBOL", value: ch, upper: ch });
    i++;
  }

  const last = tokens[tokens.length - 1];
  const hasTrailingLineComment = last?.kind === "LINE_COMMENT" && !/\r?\n$/.test(sql);

  return { tokens, errors, hasTrailingLineComment };
}

/**
 * Strip string literals and SQL comments for structural scanning using the Oracle lexer.
 */
export function stripStringsAndComments(sql: string): string {
  const { tokens } = tokenizeOracleSql(sql);
  return tokens
    .map((t) => {
      if (t.kind === "LINE_COMMENT" || t.kind === "BLOCK_COMMENT") return " ";
      if (t.kind === "STRING") return " '' ";
      return t.value;
    })
    .join(" ");
}

function structuralTokens(tokens: Token[]): Token[] {
  return tokens.filter((t) => t.kind !== "LINE_COMMENT" && t.kind !== "BLOCK_COMMENT");
}

function hasTopLevelKeywordSequence(tokens: Token[], first: string, second?: string): boolean {
  let depth = 0;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t.kind === "SYMBOL" && t.value === "(") depth++;
    else if (t.kind === "SYMBOL" && t.value === ")" && depth > 0) depth--;
    else if (depth === 0 && t.kind === "WORD" && t.upper === first) {
      if (!second) return true;
      const next = tokens[i + 1];
      if (next?.kind === "WORD" && next.upper === second) return true;
    }
  }
  return false;
}

export function extractBinds(strippedOrSql: string): string[] {
  const { tokens } = tokenizeOracleSql(strippedOrSql);
  const binds = new Set<string>();
  for (const t of tokens) {
    if (t.kind === "BIND") binds.add(t.upper);
  }
  return [...binds];
}

export interface ReferencedRelation {
  owner: string | null;
  name: string;
  resolvedToCte: boolean;
}

const FROM_BOUNDARY_WORDS = new Set([
  "WHERE",
  "GROUP",
  "HAVING",
  "ORDER",
  "UNION",
  "INTERSECT",
  "MINUS",
  "CONNECT",
  "START",
  "MODEL",
  "FETCH",
  "OFFSET",
  "FOR",
]);

function skipBalancedParens(tokens: Token[], openIdx: number): number {
  let d = 1;
  let k = openIdx + 1;
  while (k < tokens.length && d > 0) {
    if (tokens[k]?.kind === "SYMBOL" && tokens[k]?.value === "(") d++;
    else if (tokens[k]?.kind === "SYMBOL" && tokens[k]?.value === ")") d--;
    k++;
  }
  return k;
}

/**
 * Lexically-scoped relation & CTE extractor:
 * - Tracks CTE names strictly per parenthesized query block (never globally across UNION branches/subqueries).
 * - Walks full FROM table-reference lists across subqueries, TABLE/JSON_TABLE/XMLTABLE calls,
 *   Oracle modifiers (SAMPLE, PARTITION, SUBPARTITION, PIVOT, UNPIVOT, AS OF, VERSIONS BETWEEN),
 *   and comma-joined relations until a query-block clause boundary.
 */
export function extractReferencedRelations(tokens: Token[]): {
  relations: ReferencedRelation[];
  cteNames: Set<string>;
} {
  const relations: ReferencedRelation[] = [];
  const allCteNames = new Set<string>();
  const scopeStack: Set<string>[] = [new Set<string>()];
  const parenIsFuncFrom: boolean[] = [];

  const isInScope = (name: string): boolean => {
    for (let s = scopeStack.length - 1; s >= 0; s--) {
      if (scopeStack[s]!.has(name)) return true;
    }
    return false;
  };

  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i]!;

    if (t.kind === "SYMBOL" && t.value === "(") {
      const prev = tokens[i - 1];
      const isFunc = prev?.kind === "WORD" && (prev.upper === "EXTRACT" || prev.upper === "TRIM" || prev.upper === "SUBSTRING");
      parenIsFuncFrom.push(Boolean(isFunc));
      scopeStack.push(new Set<string>());
      i++;
      continue;
    }
    if (t.kind === "SYMBOL" && t.value === ")") {
      parenIsFuncFrom.pop();
      if (scopeStack.length > 1) scopeStack.pop();
      i++;
      continue;
    }

    // Detect WITH clause strictly inside the current lexical scope
    if (t.kind === "WORD" && t.upper === "WITH") {
      const currentScope = scopeStack[scopeStack.length - 1]!;
      let k = i + 1;
      while (k < tokens.length) {
        const nameTok = tokens[k];
        if (!nameTok || (nameTok.kind !== "WORD" && nameTok.kind !== "QIDENT")) break;
        const cteName = nameTok.upper;
        k++;
        if (tokens[k]?.kind === "SYMBOL" && tokens[k]?.value === "(") {
          k = skipBalancedParens(tokens, k);
        }
        if (tokens[k]?.kind !== "WORD" || tokens[k]?.upper !== "AS") break;
        k++;
        if (tokens[k]?.kind !== "SYMBOL" || tokens[k]?.value !== "(") break;
        const bodyClose = skipBalancedParens(tokens, k);
        // Recursively inspect the CTE body using only CTEs visible BEFORE this CTE (self allowed for recursion)
        const subResult = extractReferencedRelations(tokens.slice(k + 1, bodyClose - 1));
        for (const sr of subResult.relations) {
          if (!sr.resolvedToCte && !sr.owner && isInScope(sr.name)) {
            relations.push({ ...sr, resolvedToCte: true });
          } else {
            relations.push(sr);
          }
        }
        currentScope.add(cteName);
        allCteNames.add(cteName);
        k = bodyClose;
        if (tokens[k]?.kind === "SYMBOL" && tokens[k]?.value === ",") {
          k++;
          continue;
        }
        break;
      }
      i = k;
      continue;
    }

    const isFrom = t.kind === "WORD" && t.upper === "FROM" && !parenIsFuncFrom[parenIsFuncFrom.length - 1];
    const isJoin = t.kind === "WORD" && t.upper === "JOIN";
    if (!isFrom && !isJoin) {
      i++;
      continue;
    }

    let k = i + 1;
    while (k < tokens.length) {
      const cur = tokens[k];
      if (!cur) break;
      if (cur.kind === "SYMBOL" && cur.value === ")") break;
      if (cur.kind === "WORD" && FROM_BOUNDARY_WORDS.has(cur.upper)) break;

      // Subquery or parenthesized join group: inspect recursively
      if (cur.kind === "SYMBOL" && cur.value === "(") {
        const endParen = skipBalancedParens(tokens, k);
        const sub = extractReferencedRelations(tokens.slice(k + 1, endParen - 1));
        for (const sr of sub.relations) {
          if (!sr.resolvedToCte && !sr.owner && isInScope(sr.name)) {
            relations.push({ ...sr, resolvedToCte: true });
          } else {
            relations.push(sr);
          }
        }
        k = endParen;
      } else if (
        cur.kind === "WORD" &&
        (cur.upper === "TABLE" || cur.upper === "JSON_TABLE" || cur.upper === "XMLTABLE") &&
        tokens[k + 1]?.kind === "SYMBOL" &&
        tokens[k + 1]?.value === "("
      ) {
        const endParen = skipBalancedParens(tokens, k + 1);
        const sub = extractReferencedRelations(tokens.slice(k + 2, endParen - 1));
        relations.push(...sub.relations);
        k = endParen;
      } else if (cur.kind === "WORD" || cur.kind === "QIDENT") {
        if (CLAUSE_STOP_WORDS.has(cur.upper)) break;
        let owner: string | null = null;
        let name = cur.upper;
        if (tokens[k + 1]?.kind === "SYMBOL" && tokens[k + 1]?.value === ".") {
          const rhs = tokens[k + 2];
          if (rhs && (rhs.kind === "WORD" || rhs.kind === "QIDENT")) {
            owner = cur.upper;
            name = rhs.upper;
            k += 3;
          } else {
            k++;
          }
        } else {
          k++;
        }
        relations.push({ owner, name, resolvedToCte: !owner && isInScope(name) });
      } else {
        break;
      }

      // Skip Oracle table modifiers (SAMPLE(...), PARTITION(...), SUBPARTITION(...), PIVOT(...), UNPIVOT(...), AS OF ..., VERSIONS ...) and optional alias
      while (k < tokens.length) {
        const m = tokens[k];
        if (!m) break;
        if (m.kind === "SYMBOL" && (m.value === "," || m.value === ")")) break;
        if (m.kind === "WORD" && FROM_BOUNDARY_WORDS.has(m.upper)) break;
        if (m.kind === "WORD" && (m.upper === "JOIN" || m.upper === "INNER" || m.upper === "LEFT" || m.upper === "RIGHT" || m.upper === "FULL" || m.upper === "CROSS" || m.upper === "NATURAL" || m.upper === "OUTER" || m.upper === "ON" || m.upper === "USING")) {
          break;
        }
        if (m.kind === "WORD" && (m.upper === "SAMPLE" || m.upper === "PARTITION" || m.upper === "SUBPARTITION" || m.upper === "PIVOT" || m.upper === "UNPIVOT")) {
          k++;
          if (tokens[k]?.kind === "WORD" && tokens[k]?.upper === "BLOCK") k++;
          if (tokens[k]?.kind === "SYMBOL" && tokens[k]?.value === "(") {
            k = skipBalancedParens(tokens, k);
          }
          continue;
        }
        if (m.kind === "WORD" && m.upper === "AS" && tokens[k + 1]?.kind === "WORD" && tokens[k + 1]?.upper === "OF") {
          k += 3;
          if (tokens[k]?.kind === "SYMBOL" && tokens[k]?.value === "(") {
            k = skipBalancedParens(tokens, k);
          }
          continue;
        }
        if (m.kind === "WORD" && m.upper === "VERSIONS" && tokens[k + 1]?.kind === "WORD" && tokens[k + 1]?.upper === "BETWEEN") {
          k += 2;
          while (k < tokens.length) {
            const v = tokens[k];
            if (!v || (v.kind === "SYMBOL" && (v.value === "," || v.value === ")"))) break;
            if (v.kind === "WORD" && FROM_BOUNDARY_WORDS.has(v.upper)) break;
            k++;
          }
          continue;
        }
        if (m.kind === "WORD" && m.upper === "AS") {
          k += 2;
          continue;
        }
        if (m.kind === "WORD" || m.kind === "QIDENT") {
          if (CLAUSE_STOP_WORDS.has(m.upper)) break;
          k++;
          continue;
        }
        break;
      }

      if (isFrom && tokens[k]?.kind === "SYMBOL" && tokens[k]?.value === ",") {
        k++;
        continue;
      }
      break;
    }

    i = isFrom ? k : i + 1;
  }

  return { relations, cteNames: allCteNames };
}

export function validateAdminSql(
  sql: string,
  sqlMode: "WRAP" | "PLACEHOLDER",
  opts?: SqlValidationOptions
): SqlValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const trimmed = sql.trim();

  if (!trimmed) {
    return { valid: false, errors: ["SQL text cannot be empty."], warnings: [], declaredBinds: [] };
  }

  if (trimmed.endsWith(";")) {
    errors.push("Remove the trailing semicolon (;) from the SQL statement.");
  }

  const lexed = tokenizeOracleSql(sql);
  errors.push(...lexed.errors);

  if (lexed.hasTrailingLineComment) {
    errors.push("SQL query cannot end with a '--' line comment.");
  }

  // Reject Oracle optimizer hints (/*+ ... */ and --+ ...)
  for (const tok of lexed.tokens) {
    if (
      (tok.kind === "BLOCK_COMMENT" && tok.value.startsWith("/*+")) ||
      (tok.kind === "LINE_COMMENT" && tok.value.startsWith("--+"))
    ) {
      errors.push("Oracle optimizer hints (/*+ ... */ / --+) are not permitted.");
      break;
    }
  }

  const sTokens = structuralTokens(lexed.tokens);

  // Must start with SELECT or WITH
  const firstTok = sTokens[0];
  if (!firstTok || firstTok.kind !== "WORD" || (firstTok.upper !== "SELECT" && firstTok.upper !== "WITH")) {
    errors.push("Query must begin with SELECT or WITH.");
  }

  // Semicolons & DB links & parenthesis balance
  let parenDepth = 0;
  let dippedNegative = false;
  let hasSemicolon = false;
  let hasDbLink = false;
  for (const tok of sTokens) {
    if (tok.kind === "SYMBOL") {
      if (tok.value === "(") parenDepth++;
      else if (tok.value === ")") {
        parenDepth--;
        if (parenDepth < 0) dippedNegative = true;
      } else if (tok.value === ";") hasSemicolon = true;
      else if (tok.value === "@") hasDbLink = true;
    }
  }
  if (hasSemicolon) {
    errors.push("Only a single SQL statement is allowed (no embedded semicolons).");
  }
  if (dippedNegative || parenDepth !== 0) {
    errors.push("Unbalanced parentheses detected in SQL statement.");
  }
  if (hasDbLink) {
    errors.push("Database links (@) are not permitted.");
  }

  // Check tokens against forbidden keywords, packages, system schemas, and dictionary identifiers
  for (let i = 0; i < sTokens.length; i++) {
    const tok = sTokens[i]!;
    if (tok.kind === "WORD" || tok.kind === "QIDENT") {
      if (FORBIDDEN_KEYWORDS.has(tok.upper)) {
        errors.push(`Forbidden SQL keyword detected: ${tok.upper}`);
        break;
      }
      if (FORBIDDEN_PACKAGES.has(tok.upper)) {
        errors.push(`Forbidden Oracle package or function detected: ${tok.upper}`);
        break;
      }
      if (
        EXPLICIT_DICT_VIEWS.has(tok.upper) ||
        /^(DBA_|V\$|GV\$|V_\$|GV_\$|CDB_|X\$|WRI\$_|KU\$_|BIN\$)/.test(tok.upper)
      ) {
        errors.push(`System or dictionary object reference is not permitted: ${tok.upper}`);
        break;
      }
      if (sTokens[i + 1]?.kind === "SYMBOL" && sTokens[i + 1]?.value === "." && isBlockedSchema(tok.upper)) {
        const rhs = sTokens[i + 2];
        if (!(tok.upper === "SYS" && rhs?.upper === "DUAL")) {
          errors.push(`Access to system schema "${tok.upper}" is not permitted.`);
          break;
        }
      }
    }
  }

  // SELECT ... FOR UPDATE check
  for (let i = 0; i < sTokens.length - 1; i++) {
    if (sTokens[i]?.kind === "WORD" && sTokens[i]?.upper === "FOR" && sTokens[i + 1]?.kind === "WORD" && sTokens[i + 1]?.upper === "UPDATE") {
      errors.push("SELECT ... FOR UPDATE is not permitted.");
      break;
    }
  }

  if (hasTopLevelKeywordSequence(sTokens, "ORDER", "BY")) {
    warnings.push("Top-level ORDER BY detected; sorting is controlled by the report's Sort configuration.");
  }

  // Referenced FROM / JOIN relations validation & allowlist check
  const { relations } = extractReferencedRelations(sTokens);
  for (const rel of relations) {
    if (!rel.owner && (rel.name === "DUAL" || rel.resolvedToCte)) continue;
    if (rel.owner === "SYS" && rel.name === "DUAL") continue;

    if (isBlockedObjectName(rel.name)) {
      errors.push(`Internal or dictionary object "${rel.owner ? `${rel.owner}.${rel.name}` : rel.name}" is not permitted.`);
      continue;
    }
    if (rel.owner) {
      const regCheck = isRegistrableObject(rel.owner, rel.name, opts?.appSchema);
      if (!regCheck.ok) {
        errors.push(regCheck.reason);
        continue;
      }
    }

    if (opts?.approvedSources) {
      const key = rel.owner ? `${rel.owner}.${rel.name}` : rel.name;
      const isApproved = rel.owner
        ? opts.approvedSources.has(key)
        : Boolean(opts.approvedUnqualifiedNames?.has(rel.name) || opts.approvedSources.has(rel.name));
      if (!isApproved) {
        errors.push(`Table or view "${key}" is not an active approved DataZen data source.`);
      }
    }
  }

  // Filter placeholder token checks
  const tokenCount = sTokens.filter((t) => t.kind === "FILTER_TOKEN").length;
  if (sqlMode === "PLACEHOLDER") {
    if (tokenCount === 0) {
      errors.push("PLACEHOLDER mode requires /* DATAX_FILTERS */ or /* DATAZEN_FILTERS */ in your SQL.");
    } else if (tokenCount > 1) {
      errors.push("Filter placeholder token may appear at most once.");
    }
  } else if (tokenCount > 0) {
    warnings.push("Filter placeholder token is ignored in WRAP mode.");
  }

  const declaredBinds = [...new Set(sTokens.filter((t) => t.kind === "BIND").map((t) => t.upper))];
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
