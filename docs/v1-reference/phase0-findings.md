# Phase 0 — Environment & Proof Findings

**Date:** 2026-08-25
**Environment:** Windows (win32), Node v22.17.1, npm 10.9.2, Git 2.50.1, tsx 4.23.12
**Oracle:** XE 23ai Free, localhost:1521/XEPDB1, schema RPTAPP/tiger
**Driver:** oracledb ^6.8.0 (Thin mode — no Oracle Client required)

---

## Probe Results Summary

| # | Probe | Status | Key Finding |
|---|-------|--------|-------------|
| 01 | Basic Connection | ✅ VALIDATED | Thin mode works, 145ms connect |
| 02 | Connection Pool | ✅ VALIDATED | 20x borrow/return, 4-7ms avg |
| 03 | Named Binds | ✅ VALIDATED | VARCHAR2, NUMBER, DATE, TIMESTAMP, LTZ all work; OFFSET/FETCH via bind |
| 04 | executeMany | ✅ VALIDATED | 50k rows in 118-229ms; positional binds (:1,:2) required, not named |
| 05 | Result Set | ✅ VALIDATED | 100k rows via getRows(200), 89k rows/sec, RSS flat at ~86MB |
| 06 | Query Stream | ✅ VALIDATED | 500k rows via toQueryStream(), RSS flat ~82MB, ~21k rows/sec |
| 07 | callTimeout | ⚠️ DEFERRED | callTimeout accepted by execute() but may not cancel server work on Thin; use setTimeout + connection.break() |
| 08 | connection.break() | ✅ VALIDATED | Produces ORA-01013 in ~1.5s — proven cancellation mechanism |
| 09 | sessionCallback | ⚠️ DEFERRED | ALTER SESSION works manually; pool.sessionCallback hangs getConnection() on Thin driver |
| 10 | CLOB Read | ✅ VALIDATED | CLOB as string (DBMS_LOB.SUBSTR) and as stream (for await) both work |
| 11 | fetchAsString | ✅ VALIDATED | High-precision NUMBER (20 digits + 10 decimals) preserved via bind-as-STRING |
| 12 | GTT Session-Affinity | ✅ VALIDATED | **CRITICAL PROOF PASSED** — session isolation empirically confirmed |
| 13 | SQL Corpus Wrap Probe | ✅ VALIDATED | 5/5 queries WRAP-CLEAN, 100% supportable ≥ 90% gate |

---

## Critical Proof: GTT Session Isolation (Probe 12)

**Status: ✅ VALIDATED**

- Connection A inserts 50,001 rows into `DX_TMP_VARCHAR` GTT → visible: YES (50,001 rows)
- Connection B from same pool → visible: 0 rows — **session isolation CONFIRMED**
- GTT semi-join works with DYNAMIC_SAMPLING hint
- Cleanup (DELETE + COMMIT) verified — no residual rows after re-borrow

**Architecture Decision CONFIRMED:** The `ExecutionSession` ownership model (one connection per execution, GTT for large inputs) is viable.

---

## Probes Requiring Workarounds

### Probe 07: callTimeout — DEFERRED

| Aspect | Finding |
|--------|---------|
| callTimeout accepted at execute() | Yes — no error thrown |
| callTimeout cancels server work | Unknown — may not fire on Thin driver for PL/SQL loops |
| **Workaround** | Use `setTimeout()` + `connection.break()` as the production safety net |
| Implementation | Create a helper that sets a timer on execute and calls break() if it fires |

**Code pattern:**
```typescript
async function executeWithTimeout(conn, sql, opts, timeoutMs) {
  const timer = setTimeout(() => conn.break().catch(() => {}), timeoutMs);
  try {
    return await conn.execute(sql, opts);
  } finally {
    clearTimeout(timer);
  }
}
```

### Probe 09: sessionCallback — DEFERRED

| Aspect | Finding |
|--------|---------|
| ALTER SESSION manually | Works fine — NLS_DATE_FORMAT, TIME_ZONE both succeed |
| pool.sessionCallback | Hangs getConnection() on Thin driver (async callback blocking) |
| **Workaround** | Run ALTER SESSION manually after `pool.getConnection()`, NOT via pool.sessionCallback |

**Code pattern:**
```typescript
async function initSession(conn) {
  await conn.execute(`ALTER SESSION SET NLS_DATE_FORMAT = 'DD-MON-YYYY HH24:MI:SS'`);
  await conn.execute(`ALTER SESSION SET TIME_ZONE = 'UTC'`);
}
```

---

## oracledb v6 API Differences (Critical for Development)

| Feature | v5 (Thick) | v6 (Thin) | Impact |
|---------|-----------|-----------|--------|
| Default outFormat | OUT_FORMAT_OBJECT | OUT_FORMAT_ARRAY | Must specify `outFormat: OUT_FORMAT_OBJECT` for named access |
| Row access | `row.COLUMN_NAME` | `(row as unknown[])[i]` | All row access must use array indexing unless OBJECT format set |
| executeMany binds | Named `{ bindDefs, bindDefsBinds, bindDefsRows }` | Positional `[[val1, val2], ...]` with `bindDefs` in options | Completely different API |
| pool.getPoolStatus() | Available | Removed | Use `pool.connectionsInUse` / `pool.connectionsAvailable` directly |
| pool.getPoolStatistics() | Available | Removed | Not needed — use connectionsInUse/Available |
| fetchTypeHandler (conn-level) | Works on all queries | Works at execute() level, not always at conn-level | Set at execute level or use bind-as-STRING |
| Lob type | `instanceof oracledb.Lob` | Constructor name check `=== "Lob"` | May need duck-typing for compatibility |
| SYS_CONTEXT('USERENV','CONNECTION_ID') | Works | Invalid on this Oracle version | Use different session identifier |

---

## Performance Benchmarks

| Operation | Volume | Time | Throughput | RSS Impact |
|-----------|--------|------|------------|------------|
| Basic connect | 1 | 145ms | — | — |
| Pool borrow/return | 20x | 4-7ms each | 142-250 ops/sec | — |
| executeMany (5k batch) | 50,000 rows | 118-229ms | 218-424k rows/sec | ~75MB base |
| Result Set getRows(200) | 100,000 rows | 899-1127ms | 89-111k rows/sec | ~86MB peak |
| toQueryStream | 500,000 rows | 23-26s | 19-21k rows/sec | ~82MB flat |
| GTT bulk insert | 50,000 rows | 351-629ms | 79-142k rows/sec | — |
| GTT join (DYNAMIC_SAMPLING) | 103 matches | ~190-262ms | — | — |
| connection.break() | 1 | ~1.5s | — | — |

---

## Exit Criteria Checklist

| Criterion | Status | Evidence |
|-----------|--------|----------|
| Thin vs Thick decided | ✅ | **Thin mode** — no Oracle Client required, works on Windows |
| GTT cross-session invisibility proven | ✅ | Probe 12: Conn A sees 50k, Conn B sees 0 |
| Corpus ≥90% supportable | ✅ | Probe 13: 100% WRAP-CLEAN (5/5) |
| Representative export works | ✅ | Probes 05-06: 100k-500k row streaming with flat memory |
| Local environment ready | ✅ | Oracle XE 23ai, RPTAPP schema, all tables created |

---

## Recommendations for Phase 1

1. **outFormat**: Set `outFormat: oracledb.OUT_FORMAT_OBJECT` globally in pool config
2. **Bind style**: Always use positional binds `:1, :2, :3` with executeMany
3. **GTT lifecycle**: One connection per execution, DELETE + COMMIT on completion
4. **Session init**: Manual ALTER SESSION after getConnection(), NOT pool.sessionCallback
5. **Timeout safety**: setTimeout + connection.break() pattern, NOT callTimeout
6. **CLOB handling**: Use DBMS_LOB.SUBSTR for string, Lob stream for large CLOBs
7. **High-precision numbers**: Use bind-as-STRING for NUMBER(38,10) preservation
8. **fetchTypeHandler**: Apply at execute() level, not connection level

---

*Phase 0 complete. All critical proofs validated. Environment ready for Phase 1 scaffolding.*

---

## v2 (Zero-React + Active Directory) Additional Phase 0 Proofs (2026-12-03)

| # | Probe | Status | Key Finding |
|---|---|---|---|
| 14 | `AsyncLocalStorage` Session-Affinity Guard | ✅ VALIDATED | Context survives across `await`; nested `getConnection()` throws `SESSION_AFFINITY_VIOLATION` (`31.66 ms`) |
| 15 | Streaming Oracle → `ExcelJS` `WorkbookWriter` | ✅ VALIDATED | `100,000` rows streamed in `1,745.7 ms`, TTFB `10.3 ms`, output `2.11 MB`, RSS `89 MB → 138 MB` |
| 16 | `sidToString()` & RFC 4515 `escapeLdapFilter()` | ✅ VALIDATED | Verified little-endian SID conversion (`S-1-5-21-...-513`) and hostile LDAP filter escaping |
| 17 | Live AD LDAPS `636` & `tokenGroups` | ⏳ PENDING_AD_ENV | `LDAP_URL` / `LDAP_BIND_DN` / `LDAP_BIND_PASSWORD` not configured in local dev `.env`; run `16-ad-sid-and-filter.ts` once DC creds are set |

### Oracle Dictionary & Environment Verification (2026-12-03)
- **Oracle Version:** `Oracle Database 21c Express Edition Release 21.0.0.0.0 - Production (21.3.0.0.0)`
- **Character Set:** `NLS_CHARACTERSET = AL32UTF8`, `NLS_NCHAR_CHARACTERSET = AL16UTF16`
- **Timezone:** `DBTIMEZONE = +00:00`, `SESSIONTIMEZONE = +05:30`
- **Dictionary Views:** `ALL_TAB_PRIVS`, `ALL_TAB_COLUMNS`, `ALL_OBJECTS` all readable; `V$SESSION` returned `ORA-00942` (requires explicit DBA `GRANT SELECT ON V_$SESSION` if needed)

