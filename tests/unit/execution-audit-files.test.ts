import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import {
  buildAuditArtifactNames,
  cleanupExpiredAuditArtifacts,
  deleteAuditArtifactsByDateRange,
  getAuditArtifactsDir,
  writeExecutionInputFile,
  writeExecutionOutputFile,
} from "../../src/server/services/executionAuditFiles.js";
import { AuditTablePartial } from "../../src/web/views/admin/AdminOpsViews.js";

describe("Execution Audit Input/Output XLSX Files", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dz-audit-test-"));
  const prevLogDir = process.env.LOG_DIR;

  beforeAll(() => {
    process.env.LOG_DIR = tmpDir;
  });

  afterAll(() => {
    process.env.LOG_DIR = prevLogDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("builds Report_User_Timestamp_Input.xlsx and Output.xlsx names in IST", () => {
    const d = new Date("2026-12-08T17:45:05.000Z"); // 23:15:05 IST
    const names = buildAuditArtifactNames("CUSTOMER_ACCOUNT", "user_dev", d);
    expect(names.inputFile).toMatch(/^CUSTOMER_ACCOUNT_user_dev_08-12-2026_23-15-05_[0-9a-f]{8}_Input\.xlsx$/);
    expect(names.outputFile).toMatch(/^CUSTOMER_ACCOUNT_user_dev_08-12-2026_23-15-05_[0-9a-f]{8}_Output\.xlsx$/);
  });

  it("writes valid Input and Output Excel workbooks", async () => {
    const names = buildAuditArtifactNames("CUST", "user_dev", new Date("2026-12-08T17:45:05.000Z"));
    const inPath = await writeExecutionInputFile({
      filename: names.inputFile,
      reportCode: "CUST",
      reportName: "Customer Account",
      username: "user_dev",
      executedAt: names.timestamp,
      selectedColumns: ["CUSTOMER_ID", "CUSTOMER_NAME"],
      parameters: { P_CUSTOMER_ID: "1\n2" },
    });
    const outPath = await writeExecutionOutputFile({
      filename: names.outputFile,
      columns: [
        { columnKey: "CUSTOMER_ID", displayLabel: "Customer ID", dataxDataType: "NUMBER" },
        { columnKey: "CUSTOMER_NAME", displayLabel: "Customer Name", dataxDataType: "TEXT" },
      ],
      rows: [
        { CUSTOMER_ID: 1, CUSTOMER_NAME: "Aarav Sharma" },
        { CUSTOMER_ID: 2, CUSTOMER_NAME: "Vivaan Patel" },
      ],
    });

    const inWb = new ExcelJS.Workbook();
    await inWb.xlsx.readFile(inPath);
    expect(inWb.getWorksheet("Summary")?.getCell("B2").value).toBe("CUST");
    expect(inWb.getWorksheet("Parameters")?.getCell("A2").value).toBe("P_CUSTOMER_ID");
    expect(inWb.getWorksheet("Parameters")?.getCell("B2").value).toBe("1");
    expect(inWb.getWorksheet("Parameters")?.getCell("B3").value).toBe("2");

    const outWb = new ExcelJS.Workbook();
    await outWb.xlsx.readFile(outPath);
    expect(outWb.getWorksheet("Output")?.getCell("A2").value).toBe(1);
    expect(outWb.getWorksheet("Output")?.getCell("B2").value).toBe("Aarav Sharma");
  });

  it("renders Input and Output links only when files exist, and hides them after date-range or retention deletion", () => {
    const dir = getAuditArtifactsDir();
    const inFile = "CUST_user_dev_08-12-2026_23-15-05_Input.xlsx";
    const outFile = "CUST_user_dev_08-12-2026_23-15-05_Output.xlsx";
    const oldFile = "CUST_user_dev_01-11-2026_10-00-00_Input.xlsx";
    fs.writeFileSync(path.join(dir, inFile), "dummy");
    fs.writeFileSync(path.join(dir, outFile), "dummy");
    fs.writeFileSync(path.join(dir, oldFile), "dummy");

    const eventRow = {
      eventId: "ev-1",
      occurredAt: "08-12-2026 23:15:05",
      eventCategory: "EXECUTION" as const,
      eventType: "REPORT_EXECUTED",
      outcome: "SUCCESS" as const,
      actorUserId: "u-1",
      actorUsername: "user_dev",
      targetType: "REPORT",
      targetId: "r-1",
      targetLabel: "CUST",
      detailJson: JSON.stringify({ inputFile: inFile, outputFile: outFile }),
      requestId: "req-1",
      ipAddress: "127.0.0.1",
    };

    const htmlBefore = String(AuditTablePartial({ events: [eventRow] }));
    expect(htmlBefore).toContain(`/admin/audit/artifacts/${inFile}`);
    expect(htmlBefore).toContain(`/admin/audit/artifacts/${outFile}`);
    expect(htmlBefore).toContain("Input (.xlsx)");
    expect(htmlBefore).toContain("Output (.xlsx)");

    // Auto-delete files older than 7 days (as of 09-12-2026) -> removes 01-11-2026 file only
    const expiredCount = cleanupExpiredAuditArtifacts(7, new Date("2026-12-09T00:00:00Z").getTime());
    expect(expiredCount).toBe(1);
    expect(fs.existsSync(path.join(dir, oldFile))).toBe(false);
    expect(fs.existsSync(path.join(dir, inFile))).toBe(true);

    // Manual date-range delete for 2026-12-08 -> removes both inFile/outFile plus test 2's collision-free pair (4 total)
    const manualRes = deleteAuditArtifactsByDateRange({ fromDate: "2026-12-08", toDate: "2026-12-08" });
    expect(manualRes.deletedCount).toBeGreaterThanOrEqual(2);

    const htmlAfter = String(AuditTablePartial({ events: [eventRow] }));
    expect(htmlAfter).not.toContain("Input (.xlsx)");
    expect(htmlAfter).not.toContain("Output (.xlsx)");
    expect(htmlAfter).not.toContain("/admin/audit/artifacts/");
  });
});
