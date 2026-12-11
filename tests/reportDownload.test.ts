import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeSelectedColumns,
  selectColumnsForTable,
  selectMatchingColumns,
  type ExportColumnDef,
  type PdfSection,
  type SheetSpec,
} from "../src/utils/reportDownload.js";

const SAMPLE_COLUMNS: ExportColumnDef[] = [
  { id: "party", label: "Party", required: true },
  { id: "phone", label: "Phone" },
  { id: "due", label: "Due" },
  { id: "age0_15", label: "0-15d" },
  { id: "ageGT30", label: ">30d" },
  { id: "lastBill", label: "Last bill", defaultSelected: false },
];

describe("reportDownload column selection helpers", () => {
  it("defaults to all columns except defaultSelected: false when selection is empty", () => {
    assert.deepEqual(normalizeSelectedColumns(SAMPLE_COLUMNS), [
      "party",
      "phone",
      "due",
      "age0_15",
      "ageGT30",
    ]);
    assert.deepEqual(normalizeSelectedColumns(SAMPLE_COLUMNS, []), [
      "party",
      "phone",
      "due",
      "age0_15",
      "ageGT30",
    ]);
  });

  it("always retains required columns even when omitted from selectedIds", () => {
    assert.deepEqual(normalizeSelectedColumns(SAMPLE_COLUMNS, ["due", "ageGT30"]), [
      "party",
      "due",
      "ageGT30",
    ]);
  });

  it("projects header, rows, total, and remaps rightAlign indexes cleanly", () => {
    const section: PdfSection = {
      header: ["Party", "Phone", "Due (Rs.)", "0-15d (Rs.)", ">30d (Rs.)", "Last bill"],
      rows: [
        ["Pruseth, Laida", "9876543210", "2,160.00", "960.00", "0.00", "6 Dec 2026"],
      ],
      total: ["Total", "", "2,160.00", "960.00", "0.00", ""],
      rightAlign: [2, 3, 4],
    };

    const projected = selectColumnsForTable(
      section,
      ["party", "phone", "due", "age0_15", "ageGT30", "lastBill"],
      ["party", "due", "ageGT30", "lastBill"],
    );

    assert.deepEqual(projected.header, ["Party", "Due (Rs.)", ">30d (Rs.)", "Last bill"]);
    assert.deepEqual(projected.rows, [["Pruseth, Laida", "2,160.00", "0.00", "6 Dec 2026"]]);
    assert.deepEqual(projected.total, ["Total", "2,160.00", "0.00", ""]);
    assert.deepEqual(projected.rightAlign, [1, 2]);
  });

  it("maps columns dynamically across matching SheetSpec and PdfSection headers", () => {
    const sheet: SheetSpec = {
      name: "Receivables",
      header: ["Party", "Beat", "Phone", "Total due (Rs.)"],
      rows: [["Asha Store", "Laida", "9999999999", 1500]],
      total: ["Total", "", "", 1500],
    };

    const projected = selectMatchingColumns(
      sheet,
      (h) => {
        if (h === "Party") return "party";
        if (h === "Beat") return "beat";
        if (h === "Phone") return "phone";
        return "due";
      },
      ["party", "due"],
    );

    assert.deepEqual(projected.header, ["Party", "Total due (Rs.)"]);
    assert.deepEqual(projected.rows, [["Asha Store", 1500]]);
    assert.deepEqual(projected.total, ["Total", 1500]);
  });
});
