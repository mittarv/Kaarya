import * as XLSX from "xlsx";
import type { EntityReferenceData } from "./bulk-onboard.types.js";

export const BULK_ONBOARD_HEADERS = [
  "Employee ID",
  "First Name",
  "Last Name",
  "Work Email",
  "Department",
  "Job Title",
  "Business Unit",
  "Date of Joining",
  "Employment Type",
  "Level",
  "Reporting Manager",
  "Shift",
  "Work Location",
  "Work Type",
  "Cost Center",
  "Revenue Center",
  "Phone",
  "Date of Birth",
  "Gender",
  "Employment Status",
  "Last Working Day",
] as const;

export const buildSampleRow = (ref: EntityReferenceData): Record<string, string> => {
  const dept = ref.departments[0];
  const matchingDesignation = ref.designations.find(
    (d) => !dept || !d.departmentId || d.departmentId === dept.id,
  );
  const empType = ref.employeeTypes[0];
  const grade = ref.salaryGrades[0];
  const shift = ref.shiftTypes[0];
  const manager = ref.existingEmployees.find((e) => e.isEligibleManager);
  const costCenter = ref.costCenters[0];
  const revCenter = ref.revenueCenters[0];

  return {
    "Employee ID": "EMP-0001",
    "First Name": "Jane",
    "Last Name": "Doe",
    "Work Email": "jane.doe@example.com",
    Department: dept ? dept.name : "Engineering",
    "Job Title": matchingDesignation ? matchingDesignation.name : "Software Engineer",
    "Business Unit": ref.businessUnits[0]?.name ?? "Corporate",
    "Date of Joining": "2026-01-15",
    "Employment Type": empType ? empType.name : "Full Time",
    Level: grade ? grade.grade : "",
    "Reporting Manager": manager?.employeeNumber || manager?.email || "",
    Shift: shift ? shift.name : "",
    "Work Location": "Bengaluru Office",
    "Work Type": "Onsite",
    "Cost Center": costCenter ? costCenter.code : "",
    "Revenue Center": revCenter ? revCenter.code : "",
    Phone: "+91 9876543210",
    "Date of Birth": "1995-05-20",
    Gender: "Female",
    "Employment Status": "Active",
    "Last Working Day": "",
  };
};

export const generateXlsxTemplate = (ref: EntityReferenceData): Buffer => {
  const wb = XLSX.utils.book_new();

  // Sheet 1: Employees
  const sampleRow = buildSampleRow(ref);
  const wsData = [
    [...BULK_ONBOARD_HEADERS],
    BULK_ONBOARD_HEADERS.map((header) => sampleRow[header] || ""),
  ];
  const wsEmployees = XLSX.utils.aoa_to_sheet(wsData);
  XLSX.utils.book_append_sheet(wb, wsEmployees, "Employees");

  // Sheet 2: Allowed Values (Entity Reference)
  const refRows: Array<[string, string, string, string]> = [
    ["CATEGORY", "IDENTIFIER / CODE", "NAME / DETAILS", "NOTES"],
    ["---", "---", "---", "---"],
  ];

  // Departments
  for (const d of ref.departments) {
    refRows.push(["Department", d.code || d.name, d.name, "Active department"]);
  }
  // Job Titles
  for (const des of ref.designations) {
    const parentDept = ref.departments.find((d) => d.id === des.departmentId);
    refRows.push([
      "Job Title",
      des.name,
      des.name,
      parentDept ? `Belongs to: ${parentDept.name}` : "Any department",
    ]);
  }
  // Business Units
  for (const unit of ref.businessUnits) {
    refRows.push(["Business Unit", unit.name, unit.name, "Active business unit"]);
  }
  refRows.push([
    "Business Unit",
    "Any other name",
    "Custom business unit",
    "Saved as a custom business unit for that employee.",
  ]);
  // Employment Types
  for (const t of ref.employeeTypes) {
    refRows.push(["Employment Type", t.name, t.name, t.isDefault ? "Default type" : ""]);
  }
  // Grades / Levels
  for (const g of ref.salaryGrades) {
    refRows.push(["Level", g.grade, g.name || g.grade, "Job grade / level"]);
  }
  // Shifts
  for (const s of ref.shiftTypes) {
    const timing = s.startTime && s.endTime ? `${s.startTime} - ${s.endTime}` : "";
    refRows.push(["Shift", s.code || s.name, s.name, timing]);
  }
  // Cost Centers
  for (const c of ref.costCenters) {
    refRows.push(["Cost Center", c.code, c.name, "Active cost center"]);
  }
  // Revenue Centers
  for (const r of ref.revenueCenters) {
    refRows.push(["Revenue Center", r.code, r.name, "Active revenue center"]);
  }
  // Work Types
  refRows.push(["Work Type", "Onsite", "Onsite", "Allowed value"]);
  refRows.push(["Work Type", "Offsite", "Offsite", "Allowed value"]);
  // Employment Status
  refRows.push(["Employment Status", "Active", "Active", "Current employee (default)"]);
  refRows.push([
    "Employment Status",
    "Exited",
    "Exited",
    "Historical offboarded employee. Requires 'Last Working Day'.",
  ]);

  const wsRef = XLSX.utils.aoa_to_sheet(refRows);
  XLSX.utils.book_append_sheet(wb, wsRef, "Allowed Values");

  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
};

export const generateCsvTemplate = (ref: EntityReferenceData): string => {
  const sampleRow = buildSampleRow(ref);
  const wsData = [
    [...BULK_ONBOARD_HEADERS],
    BULK_ONBOARD_HEADERS.map((header) => sampleRow[header] || ""),
  ];
  const ws = XLSX.utils.aoa_to_sheet(wsData);
  return XLSX.utils.sheet_to_csv(ws);
};
