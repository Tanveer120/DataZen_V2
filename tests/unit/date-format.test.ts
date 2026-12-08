import { describe, expect, it } from "vitest";
import { formatCellValue, formatDateTime } from "../../src/server/domain/dates/dateFormat.js";

describe("Global Date Formatting (DD-MM-YYYY HH:MM:SS IST)", () => {
  it("formats Date instances and UTC ISO strings as DD-MM-YYYY HH:MM:SS in IST (UTC+05:30)", () => {
    expect(formatDateTime(new Date("2026-12-05T15:18:03.164Z"))).toBe("05-12-2026 20:48:03");
    expect(formatDateTime("2026-12-05T15:18:03.164Z")).toBe("05-12-2026 20:48:03");
    expect(formatDateTime("05-12-2026 09:04:07")).toBe("05-12-2026 09:04:07");
    expect(formatDateTime(null)).toBe("");
    expect(formatDateTime(undefined)).toBe("");
    expect(formatDateTime("")).toBe("");
  });

  it("formats DATE-typed cells and Date objects via formatCellValue in IST", () => {
    const d = new Date("2026-01-15T16:00:59.000Z");
    expect(formatCellValue(d, "DATE")).toBe("15-01-2026 21:30:59");
    expect(formatCellValue(d)).toBe("15-01-2026 21:30:59");
    expect(formatCellValue("hello", "TEXT")).toBe("hello");
    expect(formatCellValue(42, "NUMBER")).toBe("42");
    expect(formatCellValue(null)).toBe("");
  });
});
