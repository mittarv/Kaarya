import { describe, expect, it } from "vitest";
import {
  buildForm16MatchIndex,
  classifyUploadFiles,
  completedFinancialYears,
  conflictingForm16Types,
  draftSlotKey,
  employedDuringFinancialYear,
  financialYearOf,
  financialYearRange,
  form16DownloadName,
  form16TypeLabel,
  isFinancialYear,
  matchForm16FileName,
  pdfProblem,
  publishedSlotKey,
  retiredSlotKey,
  type ClassifyContext,
} from "./form16.rules.js";

const employees = [
  { membershipId: "m1", name: "Asha Rao", pan: "abcde1234f", employeeNumber: "EMP-0042" },
  { membershipId: "m2", name: "Ravi Kumar", pan: "PQRSX9876Z", employeeNumber: "EMP-004" },
  { membershipId: "m3", name: "No Pan", pan: null, employeeNumber: "26" },
  { membershipId: "m4", name: "Shared Pan", pan: "LMNOP4321Q", employeeNumber: "EMP-0100" },
];

const index = buildForm16MatchIndex(employees);

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

const ctx = (overrides: Partial<ClassifyContext> = {}): ClassifyContext => ({
  financialYear: "2025-26",
  index,
  names: new Map(employees.map((row) => [row.membershipId, row.name])),
  eligible: new Set(["m1", "m2", "m3", "m4"]),
  existing: new Set(),
  conflicting: new Set(),
  ...overrides,
});

describe("financial years", () => {
  it("accepts only consecutive year pairs", () => {
    expect(isFinancialYear("2025-26")).toBe(true);
    expect(isFinancialYear("2099-00")).toBe(true);
    expect(isFinancialYear("2025-27")).toBe(false);
    expect(isFinancialYear("2025-2026")).toBe(false);
    expect(isFinancialYear(2025)).toBe(false);
  });

  it("runs from 1 April to 31 March", () => {
    const { start, end } = financialYearRange("2025-26");
    expect(start.toISOString().slice(0, 10)).toBe("2025-04-01");
    expect(end.toISOString().slice(0, 10)).toBe("2026-03-31");
    expect(financialYearOf(new Date("2026-03-31T00:00:00Z"))).toBe("2025-26");
    expect(financialYearOf(new Date("2026-04-01T00:00:00Z"))).toBe("2026-27");
  });

  it("offers completed years only, newest first", () => {
    const years = completedFinancialYears(new Date("2026-11-09T00:00:00Z"), 3);
    expect(years).toEqual(["2025-26", "2024-25", "2023-24"]);
  });

  it("allows a year only if employment overlapped it", () => {
    expect(employedDuringFinancialYear({ joinedOn: null, lastWorkingDay: null }, "2025-26")).toBe(
      true,
    );
    expect(
      employedDuringFinancialYear({ joinedOn: day("2026-03-31"), lastWorkingDay: null }, "2025-26"),
    ).toBe(true);
    expect(
      employedDuringFinancialYear({ joinedOn: day("2026-04-01"), lastWorkingDay: null }, "2025-26"),
    ).toBe(false);
    expect(
      employedDuringFinancialYear(
        { joinedOn: day("2020-01-01"), lastWorkingDay: day("2025-03-31") },
        "2025-26",
      ),
    ).toBe(false);
    expect(
      employedDuringFinancialYear(
        { joinedOn: day("2020-01-01"), lastWorkingDay: day("2025-04-01") },
        "2025-26",
      ),
    ).toBe(true);
  });
});

describe("document layout and slots", () => {
  it("treats combined and Part A/B as mutually exclusive", () => {
    expect(conflictingForm16Types("form16_combined")).toEqual(["form16_part_a", "form16_part_b"]);
    expect(conflictingForm16Types("form16_part_a")).toEqual(["form16_combined"]);
  });

  it("gives drafts, published and retired rows distinct uniqueness scopes", () => {
    const keys = [
      draftSlotKey("m1", "2025-26", "form16_part_a"),
      publishedSlotKey("m1", "2025-26", "form16_part_a"),
      retiredSlotKey("doc-1"),
    ];
    expect(new Set(keys).size).toBe(3);
    expect(keys.every((key) => key.length <= 191)).toBe(true);
  });

  it.each([
    ["2025-26", "Form 16 – Part B", "Form16_PartB_FY2025-26_EMP0042_v2.pdf"],
    ["2026-27", "Form 130 – Part B", "Form130_PartB_FY2026-27_EMP0042_v2.pdf"],
  ])("names the %s certificate by its year", (financialYear, label, fileName) => {
    expect(form16TypeLabel("form16_part_b", financialYear)).toBe(label);
    expect(
      form16DownloadName({
        documentType: "form16_part_b",
        financialYear,
        employeeNumber: "EMP/0042",
        version: 2,
      }),
    ).toBe(fileName);
  });
});

describe("pdf checks", () => {
  const pdf = Buffer.from("%PDF-1.7\n...");

  it("accepts PDFs, including ones with bytes before the header", () => {
    expect(pdfProblem("a.pdf", pdf, pdf.length)).toBeNull();
    const prefixed = Buffer.concat([Buffer.from("\n\n"), pdf]);
    expect(pdfProblem("a.PDF", prefixed, prefixed.length)).toBeNull();
  });

  it("rejects other types, empty files, oversize files and fake PDFs", () => {
    expect(pdfProblem("a.docx", pdf, pdf.length)).toMatch(/Not a PDF/);
    expect(pdfProblem("a.pdf", Buffer.alloc(0), 0)).toMatch(/empty/);
    expect(pdfProblem("a.pdf", null, 6 * 1024 * 1024)).toMatch(/5 MB/);
    expect(pdfProblem("a.pdf", Buffer.from("hello"), 5)).toMatch(/not a valid PDF/);
  });
});

describe("file name matching", () => {
  it("matches by PAN regardless of case in the profile", () => {
    expect(matchForm16FileName("ABCDE1234F_2025-26.pdf", index)).toEqual({
      result: "matched",
      membershipId: "m1",
      matchedBy: "pan",
    });
  });

  it("matches by whole Employee ID, not a prefix of a longer one", () => {
    expect(matchForm16FileName("EMP-0042_Form16.pdf", index)).toMatchObject({
      result: "matched",
      membershipId: "m1",
      matchedBy: "employee_id",
    });
    expect(matchForm16FileName("EMP-004_Form16.pdf", index)).toMatchObject({
      result: "matched",
      membershipId: "m2",
    });
  });

  it("does not read the year or 'Form 130' as a numeric Employee ID", () => {
    expect(matchForm16FileName("Form16_FY_2025-26.pdf", index)).toEqual({ result: "unmatched" });
    expect(matchForm16FileName("26_Form16.pdf", index)).toMatchObject({
      result: "matched",
      membershipId: "m3",
    });
  });

  it.each(["Form130_FY_2025-26.pdf", "Form 130 2025-26.pdf", "Form_16_FY_2025-26.pdf"])(
    "does not read the form number in %s as an Employee ID",
    (fileName) => {
      const numbered = buildForm16MatchIndex([
        { membershipId: "m130", name: "A", pan: null, employeeNumber: "130" },
        { membershipId: "m16", name: "B", pan: null, employeeNumber: "16" },
      ]);
      expect(matchForm16FileName(fileName, numbered)).toEqual({ result: "unmatched" });
    },
  );

  it("is ambiguous when the name points at two people", () => {
    const result = matchForm16FileName("ABCDE1234F_EMP-004.pdf", index);
    expect(result.result).toBe("ambiguous");
  });

  it("agrees when PAN and Employee ID name the same person", () => {
    expect(matchForm16FileName("ABCDE1234F_EMP-0042.pdf", index)).toMatchObject({
      result: "matched",
      membershipId: "m1",
      matchedBy: "pan",
    });
  });

  it("treats a PAN held by two profiles as ambiguous", () => {
    const dupIndex = buildForm16MatchIndex([
      ...employees,
      { membershipId: "m5", name: "Dup", pan: "LMNOP4321Q", employeeNumber: null },
    ]);
    expect(matchForm16FileName("LMNOP4321Q.pdf", dupIndex)).toMatchObject({
      result: "ambiguous",
    });
  });
});

describe("classifying a bulk upload", () => {
  it("flags invalid, unmatched, ambiguous and duplicate files in order", () => {
    const files = [
      { fileName: "ABCDE1234F_2025-26.pdf", problem: null },
      { fileName: "notes.txt", problem: "Not a PDF file." },
      { fileName: "random.pdf", problem: null },
      { fileName: "EMP-0042_copy.pdf", problem: null },
      { fileName: "PQRSX9876Z.pdf", problem: null },
    ];
    const results = classifyUploadFiles(files, ctx());
    expect(results.map((row) => row.result)).toEqual([
      "matched",
      "invalid",
      "unmatched",
      "ambiguous",
      "matched",
    ]);
    expect(results[3].message).toMatch(/already matches Asha Rao/);
  });

  it("marks existing documents and the other layout as 'exists'", () => {
    const results = classifyUploadFiles(
      [
        { fileName: "ABCDE1234F.pdf", problem: null },
        { fileName: "PQRSX9876Z.pdf", problem: null },
      ],
      ctx({ existing: new Set(["m1"]), conflicting: new Set(["m2"]) }),
    );
    expect(results[0]).toMatchObject({ result: "exists", membershipId: "m1" });
    expect(results[0].message).toMatch(/replaced only if you confirm/);
    expect(results[1]).toMatchObject({ result: "exists", membershipId: "m2" });
    expect(results[1].message).toMatch(/other layout/);
  });

  it("refuses employees who were not employed in the year", () => {
    const [result] = classifyUploadFiles(
      [{ fileName: "ABCDE1234F.pdf", problem: null }],
      ctx({ eligible: new Set(["m2"]) }),
    );
    expect(result).toMatchObject({ result: "unmatched", membershipId: null });
    expect(result.message).toMatch(/not employed during FY 2025-26/);
  });
});
