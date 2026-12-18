import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { generateCsvTemplate, generateXlsxTemplate } from "./bulk-onboard.template.js";
import type { BulkOnboardRowRaw, EntityReferenceData } from "./bulk-onboard.types.js";
import { parseDateString, validateBulkOnboardRows } from "./bulk-onboard.validator.js";
import { topologicalSortRows } from "./bulk-onboard.importer.js";

const mockRef: EntityReferenceData = {
  organizationId: "org-1",
  organizationName: "Test Org",
  departments: [
    { id: "dept-1", name: "Engineering", code: "ENG", isActive: true },
    { id: "dept-2", name: "Marketing", code: "MKT", isActive: true },
  ],
  designations: [
    { id: "des-1", name: "Software Engineer", departmentId: "dept-1", isActive: true },
    { id: "des-2", name: "Product Manager", departmentId: "dept-1", isActive: true },
    { id: "des-3", name: "Marketing Specialist", departmentId: "dept-2", isActive: true },
  ],
  businessUnits: [{ id: "bu-1", name: "Retail Banking" }],
  salaryGrades: [
    { id: "grade-1", grade: "L1", name: "Junior Level" },
    { id: "grade-2", grade: "L2", name: "Mid Level" },
  ],
  employeeTypes: [
    { id: "type-1", name: "Full Time", isDefault: true },
    { id: "type-2", name: "Contractor" },
  ],
  shiftTypes: [
    { id: "shift-1", name: "Morning Shift", code: "MS", startTime: "09:00", endTime: "18:00" },
  ],
  costCenters: [{ id: "cc-1", name: "Core Engineering", code: "CC-ENG", status: "active" }],
  revenueCenters: [{ id: "rc-1", name: "Enterprise Sales", code: "RC-ENT", status: "active" }],
  existingEmployees: [
    {
      id: "mem-1",
      employeeNumber: "EMP-0010",
      email: "existing.manager@example.com",
      isEligibleManager: true,
    },
    {
      id: "mem-2",
      employeeNumber: "EMP-0020",
      email: "ineligible@example.com",
      isEligibleManager: false,
    },
  ],
};

describe("Bulk Onboard Template Generation", () => {
  it("generates a valid CSV template containing standard headers and sample row", () => {
    const csv = generateCsvTemplate(mockRef);
    expect(csv).toContain("Employee ID,First Name,Last Name,Work Email,Department,Job Title");
    expect(csv).toContain("EMP-0001,Jane,Doe,jane.doe@example.com,Engineering,Software Engineer");
  });

  it("generates a valid XLSX template containing Employees and Allowed Values sheets", () => {
    const buffer = generateXlsxTemplate(mockRef);
    expect(buffer).toBeInstanceOf(Buffer);

    const wb = XLSX.read(buffer, { type: "buffer" });
    expect(wb.SheetNames).toContain("Employees");
    expect(wb.SheetNames).toContain("Allowed Values");

    const empSheet = XLSX.utils.sheet_to_json(wb.Sheets["Employees"]);
    expect(empSheet.length).toBeGreaterThan(0);

    const allowedValuesSheet = XLSX.utils.sheet_to_json<string[]>(wb.Sheets["Allowed Values"], {
      header: 1,
    });
    const content = JSON.stringify(allowedValuesSheet);
    expect(content).toContain("Engineering");
    expect(content).toContain("Software Engineer");
    expect(content).toContain("CC-ENG");
    expect(content).toContain("Retail Banking");
  });
});

describe("Bulk Onboard Date Parsing", () => {
  it("parses valid ISO format YYYY-MM-DD", () => {
    const res = parseDateString("2026-05-15");
    expect(res).toEqual({ dateIso: "2026-05-15", valid: true });
  });

  it("parses valid DD-MM-YYYY and DD/MM/YYYY formats", () => {
    const res1 = parseDateString("15-05-2026");
    expect(res1).toEqual({ dateIso: "2026-05-15", valid: true });

    const res2 = parseDateString("15/05/2026");
    expect(res2).toEqual({ dateIso: "2026-05-15", valid: true });
  });

  it("parses Excel serial numbers correctly", () => {
    // 45000 is approx 2023-03-15
    const res = parseDateString(45000);
    expect(res.valid).toBe(true);
    expect(res.dateIso).toBe("2023-03-15");
  });

  it("flags invalid date strings", () => {
    const res = parseDateString("not-a-date");
    expect(res).toEqual({ dateIso: null, valid: false });
  });
});

describe("Bulk Onboard Validator Engine", () => {
  it("passes completely valid rows without errors", () => {
    const rows: BulkOnboardRowRaw[] = [
      {
        "Employee ID": "EMP-0101",
        "First Name": "Alice",
        "Last Name": "Smith",
        "Work Email": "alice@example.com",
        Department: "Engineering",
        "Job Title": "Software Engineer",
        "Business Unit": "Retail Banking",
        "Date of Joining": "2025-06-01",
        "Employment Type": "Full Time",
        Level: "L1",
        "Reporting Manager": "existing.manager@example.com",
        Shift: "Morning Shift",
        "Work Location": "Remote",
        "Work Type": "Offsite",
        "Cost Center": "CC-ENG",
        "Revenue Center": "RC-ENT",
        Phone: "+91 9999999999",
        "Date of Birth": "1992-04-10",
        Gender: "Female",
        "Employment Status": "Active",
      },
    ];

    const result = validateBulkOnboardRows(rows, mockRef);
    expect(result.totalRows).toBe(1);
    expect(result.validRows).toBe(1);
    expect(result.errorRows).toBe(0);
    expect(result.rows[0].status).toBe("valid");
    expect(result.rows[0].reportsToMembershipId).toBe("mem-1");
    expect(result.rows[0].workType).toBe("offsite");
  });

  it("normalizes workType to lowercase ('onsite' and 'offsite') and warns on invalid values", () => {
    const rows: BulkOnboardRowRaw[] = [
      {
        "Employee ID": "EMP-WT1",
        "First Name": "Onsite",
        "Work Email": "wt1@example.com",
        Department: "Engineering",
        "Job Title": "Software Engineer",
        "Business Unit": "Retail Banking",
        "Date of Joining": "2025-01-01",
        "Work Type": "Onsite",
      },
      {
        "Employee ID": "EMP-WT2",
        "First Name": "Offsite",
        "Work Email": "wt2@example.com",
        Department: "Engineering",
        "Job Title": "Software Engineer",
        "Business Unit": "Retail Banking",
        "Date of Joining": "2025-01-01",
        "Work Type": "offsite",
      },
      {
        "Employee ID": "EMP-WT3",
        "First Name": "Invalid",
        "Work Email": "wt3@example.com",
        Department: "Engineering",
        "Job Title": "Software Engineer",
        "Business Unit": "Retail Banking",
        "Date of Joining": "2025-01-01",
        "Work Type": "hybrid-custom",
      },
    ];

    const result = validateBulkOnboardRows(rows, mockRef);
    expect(result.rows[0].workType).toBe("onsite");
    expect(result.rows[1].workType).toBe("offsite");
    expect(result.rows[2].workType).toBeNull();
    expect(result.rows[2].status).toBe("warning");
    expect(
      result.rows[2].messages.some((m) => m.field === "Work Type" && m.type === "warning"),
    ).toBe(true);
  });

  it("catches missing required fields", () => {
    const rows: BulkOnboardRowRaw[] = [
      {
        "Employee ID": "",
        "First Name": "",
        "Work Email": "",
        Department: "",
        "Job Title": "",
        "Business Unit": "",
        "Date of Joining": "",
      },
    ];

    const result = validateBulkOnboardRows(rows, mockRef);
    expect(result.errorRows).toBe(1);
    const msgs = result.rows[0].messages.map((m) => m.message);
    expect(msgs).toContain("Employee ID is required.");
    expect(msgs).toContain("First Name is required.");
    expect(msgs).toContain("Work Email is required.");
    expect(msgs).toContain("Department is required.");
    expect(msgs).toContain("Job Title is required.");
    expect(msgs).toContain("Business Unit is required.");
    expect(msgs).toContain("Date of Joining is required.");
  });

  it("resolves listed business units, keeps other names as custom, and rejects missing ones", () => {
    const row = (id: string, unit?: string): BulkOnboardRowRaw => ({
      "Employee ID": id,
      "First Name": "Sample",
      "Work Email": `${id}@example.com`,
      Department: "Engineering",
      "Job Title": "Software Engineer",
      "Date of Joining": "2025-01-01",
      ...(unit === undefined ? {} : { "Business Unit": unit }),
    });

    const { rows } = validateBulkOnboardRows(
      [
        row("listed", " retail  BANKING "),
        row("custom", "Field Ops"),
        row("old-sheet"),
        row("long", "x".repeat(192)),
      ],
      mockRef,
    );

    expect(rows[0]).toMatchObject({
      status: "valid",
      businessUnitId: "bu-1",
      businessUnitCustom: null,
    });
    expect(rows[1]).toMatchObject({
      status: "warning",
      businessUnitId: null,
      businessUnitCustom: "Field Ops",
    });
    expect(rows[2].status).toBe("error");
    expect(rows[2].messages.map((m) => m.message)).toEqual(["Business Unit is required."]);
    expect(rows[3].status).toBe("error");
  });

  it("catches duplicate emails within the file and against existing employees", () => {
    const rows: BulkOnboardRowRaw[] = [
      {
        "Employee ID": "EMP-1",
        "First Name": "One",
        "Work Email": "dup@example.com",
        Department: "Engineering",
        "Job Title": "Software Engineer",
        "Business Unit": "Retail Banking",
        "Date of Joining": "2025-01-01",
      },
      {
        "Employee ID": "EMP-2",
        "First Name": "Two",
        "Work Email": "dup@example.com",
        Department: "Engineering",
        "Job Title": "Software Engineer",
        "Business Unit": "Retail Banking",
        "Date of Joining": "2025-01-01",
      },
      {
        "Employee ID": "EMP-3",
        "First Name": "Three",
        "Work Email": "existing.manager@example.com",
        Department: "Engineering",
        "Job Title": "Software Engineer",
        "Business Unit": "Retail Banking",
        "Date of Joining": "2025-01-01",
      },
    ];

    const result = validateBulkOnboardRows(rows, mockRef);
    expect(result.errorRows).toBe(3);
    expect(
      result.rows[0].messages.some((m) => m.message.includes("duplicated within the file")),
    ).toBe(true);
    expect(
      result.rows[1].messages.some((m) => m.message.includes("duplicated within the file")),
    ).toBe(true);
    expect(
      result.rows[2].messages.some((m) =>
        m.message.includes("already belongs to an employee in this entity"),
      ),
    ).toBe(true);
  });

  it("validates job title department consistency", () => {
    const rows: BulkOnboardRowRaw[] = [
      {
        "Employee ID": "EMP-100",
        "First Name": "Bob",
        "Work Email": "bob@example.com",
        Department: "Marketing", // des-1 belongs to Engineering
        "Job Title": "Software Engineer",
        "Business Unit": "Retail Banking",
        "Date of Joining": "2025-01-01",
      },
    ];

    const result = validateBulkOnboardRows(rows, mockRef);
    expect(result.errorRows).toBe(1);
    expect(
      result.rows[0].messages.some((m) =>
        m.message.includes("does not belong to Department 'Marketing'"),
      ),
    ).toBe(true);
  });

  it("handles in-file reporting manager resolution and cycle detection", () => {
    const rows: BulkOnboardRowRaw[] = [
      {
        "Employee ID": "EMP-MGR",
        "First Name": "Manager",
        "Work Email": "manager@example.com",
        Department: "Engineering",
        "Job Title": "Software Engineer",
        "Business Unit": "Retail Banking",
        "Date of Joining": "2024-01-01",
        "Reporting Manager": "EMP-DIR", // Reports to Director (cycle!)
      },
      {
        "Employee ID": "EMP-DIR",
        "First Name": "Director",
        "Work Email": "director@example.com",
        Department: "Engineering",
        "Job Title": "Software Engineer",
        "Business Unit": "Retail Banking",
        "Date of Joining": "2023-01-01",
        "Reporting Manager": "EMP-MGR", // Reports to Manager (cycle!)
      },
    ];

    const result = validateBulkOnboardRows(rows, mockRef);
    expect(result.errorRows).toBe(2);
    expect(
      result.rows[0].messages.some((m) => m.message.includes("Reporting cycle detected")),
    ).toBe(true);
    expect(
      result.rows[1].messages.some((m) => m.message.includes("Reporting cycle detected")),
    ).toBe(true);
  });

  it("enforces Last Working Day requirement for Exited employees", () => {
    const rows: BulkOnboardRowRaw[] = [
      {
        "Employee ID": "EMP-EX1",
        "First Name": "Exited",
        "Work Email": "exited@example.com",
        Department: "Engineering",
        "Job Title": "Software Engineer",
        "Business Unit": "Retail Banking",
        "Date of Joining": "2024-01-01",
        "Employment Status": "Exited",
        // Missing Last Working Day
      },
      {
        "Employee ID": "EMP-EX2",
        "First Name": "Exited Invalid",
        "Work Email": "exited2@example.com",
        Department: "Engineering",
        "Job Title": "Software Engineer",
        "Business Unit": "Retail Banking",
        "Date of Joining": "2024-06-01",
        "Employment Status": "Exited",
        "Last Working Day": "2024-01-01", // Earlier than joining
      },
      {
        "Employee ID": "EMP-EX3",
        "First Name": "Exited Valid",
        "Work Email": "exited3@example.com",
        Department: "Engineering",
        "Job Title": "Software Engineer",
        "Business Unit": "Retail Banking",
        "Date of Joining": "2024-01-01",
        "Employment Status": "Exited",
        "Last Working Day": "2024-12-31", // Valid
      },
    ];

    const result = validateBulkOnboardRows(rows, mockRef);
    expect(result.rows[0].status).toBe("error");
    expect(
      result.rows[0].messages.some((m) => m.message.includes("Last Working Day is missing")),
    ).toBe(true);

    expect(result.rows[1].status).toBe("error");
    expect(
      result.rows[1].messages.some((m) =>
        m.message.includes("Last Working Day cannot be earlier than Date of Joining"),
      ),
    ).toBe(true);

    expect(result.rows[2].status).toBe("valid");
    expect(result.rows[2].employmentStatus).toBe("exited");
    expect(result.rows[2].lastWorkingDay).toBe("2024-12-31");
  });
});

describe("Topological Sorting", () => {
  it("orders in-file managers before their direct reports", () => {
    const rows = [
      { rowNumber: 4, dependsOnRowNumber: 2 }, // Report of row 2
      { rowNumber: 2, dependsOnRowNumber: 5 }, // Report of row 5
      { rowNumber: 5, dependsOnRowNumber: null }, // Top level director
      { rowNumber: 3, dependsOnRowNumber: null }, // Independent employee
    ];

    const sorted = topologicalSortRows(rows);
    const order = sorted.map((r) => r.rowNumber);

    // Row 5 must come before Row 2, and Row 2 must come before Row 4
    expect(order.indexOf(5)).toBeLessThan(order.indexOf(2));
    expect(order.indexOf(2)).toBeLessThan(order.indexOf(4));
  });
});
