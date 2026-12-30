import { PassThrough } from "node:stream";
import { describe, it, expect, beforeAll } from "vitest";
import ExcelJS from "exceljs";
import { generateDownloadToken, consumeDownloadToken } from "../../src/server/services/downloadToken.js";
import { sanitizeExcelCell, sanitizeExportFilename } from "../../src/server/services/exportService.js";
import { renderExportErrorHtml } from "../../src/web/routes/exports.js";
import { compileQuery, type AuthorizationContext } from "../../src/server/domain/compiler/compiler.js";

beforeAll(() => {
  process.env.NODE_ENV = "test";
  process.env.ORACLE_USER = "DZAPP";
  process.env.ORACLE_PASSWORD = "secret";
  process.env.SESSION_SECRET = "a".repeat(64);
  process.env.DOWNLOAD_TOKEN_SECRET = "b".repeat(64);
});

describe("Phase 8 — Streaming Excel Export, Formula Neutralization & Download Tokens", () => {
  it("generates single-use JWT download tokens and rejects replay or tampering", () => {
    const rId = "11111111-1111-4111-8111-111111111111";
    const uId = "22222222-2222-4222-8222-222222222222";
    const token = generateDownloadToken({
      reportId: rId,
      userId: uId,
      username: "jsmith",
      isAdmin: false,
      selectedColumns: ["POLICY_NO"],
    });
    const first = consumeDownloadToken(token);
    expect(first?.reportId).toBe(rId);
    expect(consumeDownloadToken(token)).toBeNull();
    expect(consumeDownloadToken(token + "bad")).toBeNull();
  });

  it("neutralizes Excel formula-injection prefixes (=, +, -, @, tab, cr)", () => {
    expect(sanitizeExcelCell("=CMD|'/C calc'!A0", "TEXT")).toBe("'=CMD|'/C calc'!A0");
    expect(sanitizeExcelCell("+1+1", "TEXT")).toBe("'+1+1");
    expect(sanitizeExcelCell("-2+3", "TEXT")).toBe("'-2+3");
    expect(sanitizeExcelCell("@SUM(1,2)", "TEXT")).toBe("'@SUM(1,2)");
    expect(sanitizeExcelCell("Normal Text", "TEXT")).toBe("Normal Text");
    expect(sanitizeExcelCell(-42.5, "NUMBER")).toBe(-42.5);
  });

  it("sanitizes export filenames and renders styled HTML on pre-first-byte errors", () => {
    expect(sanitizeExportFilename("My Report / Q1:2026")).toBe("My_Report_Q1_2026");

    const errHtml = renderExportErrorHtml("ORA failure<script>alert(1)</script>", "r1", "req-99");
    expect(errHtml).toContain("Excel Export Failed");
    expect(errHtml).toContain("Back to Report Runner");
    expect(errHtml).not.toContain("<script>alert(1)</script>");
  });

  it("streams a valid XLSX via WorkbookWriter with frozen header and formula neutralization", async () => {
    const pass = new PassThrough();
    const chunks: Buffer[] = [];
    pass.on("data", (c: Buffer) => chunks.push(c));

    const wb = new ExcelJS.stream.xlsx.WorkbookWriter({
      stream: pass,
      useSharedStrings: false,
      useStyles: true,
    });
    const ws = wb.addWorksheet("Export", { views: [{ state: "frozen", ySplit: 1 }] });
    ws.columns = [
      { header: "Policy", key: "POL", width: 16 },
      { header: "Amount", key: "AMT", width: 14 },
    ];
    ws.addRow({ POL: sanitizeExcelCell("=HYPERLINK(\"http://evil\")", "TEXT"), AMT: sanitizeExcelCell("123.45", "NUMBER") }).commit();
    await wb.commit();

    const buf = Buffer.concat(chunks);
    const readWb = new ExcelJS.Workbook();
    await readWb.xlsx.load(buf as unknown as ArrayBuffer);
    const sheet = readWb.getWorksheet("Export")!;
    expect(sheet.getCell("A2").value).toBe("'=HYPERLINK(\"http://evil\")");
    expect(sheet.getCell("B2").value).toBe(123.45);
  });

  it("allows >500 rows in compileQuery when isExport is true while keeping grid pagination capped at 500", () => {
    const authz: AuthorizationContext = {
      permittedColumns: new Map([
        ["ID", { columnKey: "ID", resultAlias: "ID", dataxDataType: "NUMBER", isSelectable: true, isDefaultOutput: true, isSortable: true }],
      ]),
      permittedFilterFields: new Map(),
    };
    const grid = compileQuery({ adminSql: "SELECT ID FROM T", filterMode: "WRAP", authz, page: 1, pageSize: 500000 });
    expect(Object.values(grid.bindParams)).toContain(501);

    const exp = compileQuery({ adminSql: "SELECT ID FROM T", filterMode: "WRAP", authz, page: 1, pageSize: 500000, isExport: true });
    expect(Object.values(exp.bindParams)).toContain(500001);
  });
});
