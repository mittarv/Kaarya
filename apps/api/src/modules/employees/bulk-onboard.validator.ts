import { normalizeLabel, normalizeNameKey } from "../../lib/names.js";
import type {
  BulkOnboardRowRaw,
  EntityReferenceData,
  RowMessage,
  ValidatedRow,
  ValidationSummary,
} from "./bulk-onboard.types.js";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const parseDateString = (
  raw: string | number | Date | null | undefined,
): { dateIso: string | null; valid: boolean } => {
  if (raw === null || raw === undefined || raw === "") {
    return { dateIso: null, valid: true };
  }

  if (raw instanceof Date) {
    if (isNaN(raw.getTime())) return { dateIso: null, valid: false };
    const iso = raw.toISOString().split("T")[0];
    return { dateIso: iso, valid: true };
  }

  if (typeof raw === "number") {
    // Excel date serial number (e.g. 45000)
    // Excel base date: 1899-12-30
    const excelEpoch = new Date(Date.UTC(1899, 11, 30));
    const jsDate = new Date(excelEpoch.getTime() + raw * 86400000);
    if (isNaN(jsDate.getTime())) return { dateIso: null, valid: false };
    const iso = jsDate.toISOString().split("T")[0];
    return { dateIso: iso, valid: true };
  }

  const str = String(raw).trim();
  if (!str) return { dateIso: null, valid: true };

  // Format: YYYY-MM-DD
  const isoMatch = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(str);
  if (isoMatch) {
    const y = parseInt(isoMatch[1], 10);
    const m = parseInt(isoMatch[2], 10) - 1;
    const d = parseInt(isoMatch[3], 10);
    const dt = new Date(Date.UTC(y, m, d));
    if (dt.getUTCFullYear() === y && dt.getUTCMonth() === m && dt.getUTCDate() === d) {
      return {
        dateIso: `${isoMatch[1]}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
        valid: true,
      };
    }
  }

  // Format: DD-MM-YYYY or DD/MM/YYYY
  const dmyMatch = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(str);
  if (dmyMatch) {
    const d = parseInt(dmyMatch[1], 10);
    const m = parseInt(dmyMatch[2], 10) - 1;
    const y = parseInt(dmyMatch[3], 10);
    const dt = new Date(Date.UTC(y, m, d));
    if (dt.getUTCFullYear() === y && dt.getUTCMonth() === m && dt.getUTCDate() === d) {
      return {
        dateIso: `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
        valid: true,
      };
    }
  }

  return { dateIso: null, valid: false };
};

const strVal = (val: unknown): string => {
  if (val === null || val === undefined) return "";
  return String(val).trim();
};

export const validateBulkOnboardRows = (
  rawRows: BulkOnboardRowRaw[],
  ref: EntityReferenceData,
  fileName = "upload.xlsx",
): ValidationSummary => {
  // Pre-index entity reference data (case-insensitive)
  const deptMap = new Map<string, { id: string; name: string }>();
  for (const d of ref.departments) {
    deptMap.set(d.name.toLowerCase().trim(), { id: d.id, name: d.name });
    if (d.code) deptMap.set(d.code.toLowerCase().trim(), { id: d.id, name: d.name });
  }

  const designationMap = new Map<
    string,
    { id: string; name: string; departmentId: string | null }
  >();
  for (const des of ref.designations) {
    designationMap.set(des.name.toLowerCase().trim(), {
      id: des.id,
      name: des.name,
      departmentId: des.departmentId || null,
    });
  }

  const businessUnitMap = new Map<string, string>();
  for (const unit of ref.businessUnits) {
    businessUnitMap.set(normalizeNameKey(unit.name), unit.id);
  }

  const typeMap = new Map<string, string>();
  for (const t of ref.employeeTypes) {
    typeMap.set(t.name.toLowerCase().trim(), t.name);
  }

  const gradeMap = new Map<string, string>();
  for (const g of ref.salaryGrades) {
    gradeMap.set(g.grade.toLowerCase().trim(), g.id);
    if (g.name) gradeMap.set(g.name.toLowerCase().trim(), g.id);
  }

  const shiftMap = new Map<string, string>();
  for (const s of ref.shiftTypes) {
    shiftMap.set(s.name.toLowerCase().trim(), s.id);
    if (s.code) shiftMap.set(s.code.toLowerCase().trim(), s.id);
  }

  const costCenterMap = new Map<string, string>();
  for (const c of ref.costCenters) {
    costCenterMap.set(c.code.toLowerCase().trim(), c.id);
    costCenterMap.set(c.name.toLowerCase().trim(), c.id);
  }

  const revenueCenterMap = new Map<string, string>();
  for (const r of ref.revenueCenters) {
    revenueCenterMap.set(r.code.toLowerCase().trim(), r.id);
    revenueCenterMap.set(r.name.toLowerCase().trim(), r.id);
  }

  const existingEmailSet = new Set<string>();
  const existingEmpNumberSet = new Set<string>();
  const existingManagerMap = new Map<string, { id: string; isEligible: boolean }>();

  for (const emp of ref.existingEmployees) {
    const emailLower = emp.email.toLowerCase().trim();
    existingEmailSet.add(emailLower);
    existingManagerMap.set(emailLower, { id: emp.id, isEligible: emp.isEligibleManager });

    if (emp.employeeNumber) {
      const numLower = emp.employeeNumber.toLowerCase().trim();
      existingEmpNumberSet.add(numLower);
      existingManagerMap.set(numLower, { id: emp.id, isEligible: emp.isEligibleManager });
    }
  }

  for (const number of ref.earlierEmployeeNumbers ?? []) {
    existingEmpNumberSet.add(number.toLowerCase().trim());
  }

  // First pass: identify duplicates within the file itself
  const fileEmailCounts = new Map<string, number>();
  const fileEmpNumCounts = new Map<string, number>();

  for (const row of rawRows) {
    const email = strVal(row["Work Email"]).toLowerCase();
    const empId = strVal(row["Employee ID"]).toLowerCase();
    if (email) fileEmailCounts.set(email, (fileEmailCounts.get(email) || 0) + 1);
    if (empId) fileEmpNumCounts.set(empId, (fileEmpNumCounts.get(empId) || 0) + 1);
  }

  const validatedRows: ValidatedRow[] = [];
  const fileRowByEmail = new Map<string, number>(); // email -> rowNumber
  const fileRowByEmpId = new Map<string, number>(); // empId -> rowNumber

  const now = new Date();
  const tenYearsAgo = new Date(now.getUTCFullYear() - 10, now.getUTCMonth(), now.getUTCDate());

  // Second pass: row by row validation
  for (let i = 0; i < rawRows.length; i++) {
    const raw = rawRows[i];
    const rowNumber = i + 2; // header is row 1
    const messages: RowMessage[] = [];

    const stringifiedRaw: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw)) {
      stringifiedRaw[k] = v === null || v === undefined ? "" : String(v);
    }

    const employeeId = strVal(raw["Employee ID"]);
    const firstName = strVal(raw["First Name"]);
    const lastName = strVal(raw["Last Name"]);
    const workEmail = strVal(raw["Work Email"]).toLowerCase();
    const departmentName = strVal(raw["Department"]);
    const jobTitleName = strVal(raw["Job Title"]);
    const businessUnitName = normalizeLabel(strVal(raw["Business Unit"]));
    const rawJoinedOn = raw["Date of Joining"];
    const employmentTypeName = strVal(raw["Employment Type"]);
    const levelName = strVal(raw["Level"]);
    const shiftName = strVal(raw["Shift"]);
    const workLocation = strVal(raw["Work Location"]);
    const rawWorkType = strVal(raw["Work Type"]);
    const costCenterCode = strVal(raw["Cost Center"]);
    const revCenterCode = strVal(raw["Revenue Center"]);
    const phone = strVal(raw["Phone"]);
    const rawDob = raw["Date of Birth"];
    const gender = strVal(raw["Gender"]);
    const rawStatus = strVal(raw["Employment Status"]).toLowerCase();
    const rawLastWorkingDay = raw["Last Working Day"];

    // 1. Required fields
    if (!employeeId) {
      messages.push({ type: "error", field: "Employee ID", message: "Employee ID is required." });
    }
    if (!firstName) {
      messages.push({ type: "error", field: "First Name", message: "First Name is required." });
    }
    if (!workEmail) {
      messages.push({ type: "error", field: "Work Email", message: "Work Email is required." });
    }
    if (!departmentName) {
      messages.push({ type: "error", field: "Department", message: "Department is required." });
    }
    if (!jobTitleName) {
      messages.push({ type: "error", field: "Job Title", message: "Job Title is required." });
    }
    if (!businessUnitName) {
      messages.push({
        type: "error",
        field: "Business Unit",
        message: "Business Unit is required.",
      });
    }
    if (rawJoinedOn === null || rawJoinedOn === undefined || rawJoinedOn === "") {
      messages.push({
        type: "error",
        field: "Date of Joining",
        message: "Date of Joining is required.",
      });
    }

    // 2. Email format & uniqueness
    if (workEmail) {
      if (!EMAIL_REGEX.test(workEmail)) {
        messages.push({
          type: "error",
          field: "Work Email",
          message: "Work Email is not a valid email address.",
        });
      } else {
        if ((fileEmailCounts.get(workEmail) || 0) > 1) {
          messages.push({
            type: "error",
            field: "Work Email",
            message: `Work Email '${workEmail}' is duplicated within the file.`,
          });
        }
        if (existingEmailSet.has(workEmail)) {
          messages.push({
            type: "error",
            field: "Work Email",
            message: `Work Email '${workEmail}' already belongs to an employee in this entity.`,
          });
        }
      }
    }

    // 3. Employee ID uniqueness
    if (employeeId) {
      const lowerId = employeeId.toLowerCase();
      if ((fileEmpNumCounts.get(lowerId) || 0) > 1) {
        messages.push({
          type: "error",
          field: "Employee ID",
          message: `Employee ID '${employeeId}' is duplicated within the file.`,
        });
      }
      if (existingEmpNumberSet.has(lowerId)) {
        messages.push({
          type: "error",
          field: "Employee ID",
          message: `Employee ID '${employeeId}' was already used in this entity.`,
        });
      }
    }

    // 4. Department
    let resolvedDeptId: string | undefined;
    if (departmentName) {
      const match = deptMap.get(departmentName.toLowerCase());
      if (!match) {
        messages.push({
          type: "error",
          field: "Department",
          message: `Department '${departmentName}' does not exist or is inactive.`,
        });
      } else {
        resolvedDeptId = match.id;
      }
    }

    // 5. Job Title
    let resolvedDesignationId: string | undefined;
    if (jobTitleName) {
      const match = designationMap.get(jobTitleName.toLowerCase());
      if (!match) {
        messages.push({
          type: "error",
          field: "Job Title",
          message: `Job Title '${jobTitleName}' does not exist or is inactive.`,
        });
      } else {
        if (resolvedDeptId && match.departmentId && match.departmentId !== resolvedDeptId) {
          messages.push({
            type: "error",
            field: "Job Title",
            message: `Job Title '${jobTitleName}' does not belong to Department '${departmentName}'.`,
          });
        } else {
          resolvedDesignationId = match.id;
        }
      }
    }

    // Business Unit: a name outside the list is a custom unit, like "Other" in the onboarding form
    const resolvedBusinessUnitId = businessUnitMap.get(normalizeNameKey(businessUnitName)) ?? null;
    let businessUnitCustom: string | null = null;
    if (businessUnitName.length > 191) {
      messages.push({
        type: "error",
        field: "Business Unit",
        message: "Business Unit must be 191 characters or fewer.",
      });
    } else if (businessUnitName && !resolvedBusinessUnitId) {
      businessUnitCustom = businessUnitName;
      messages.push({
        type: "warning",
        field: "Business Unit",
        message: `Business Unit '${businessUnitName}' is not an active business unit; it will be saved as a custom one.`,
      });
    }

    // 6. Date of Joining
    let parsedJoiningDate: string | null = null;
    if (rawJoinedOn !== null && rawJoinedOn !== undefined && rawJoinedOn !== "") {
      const parsed = parseDateString(rawJoinedOn);
      if (!parsed.valid || !parsed.dateIso) {
        messages.push({
          type: "error",
          field: "Date of Joining",
          message: "Date of Joining is not a valid date.",
        });
      } else {
        parsedJoiningDate = parsed.dateIso;
        const dt = new Date(`${parsed.dateIso}T00:00:00.000Z`);
        if (dt > now) {
          messages.push({
            type: "warning",
            field: "Date of Joining",
            message: "Date of Joining is in the future.",
          });
        } else if (dt < tenYearsAgo) {
          messages.push({
            type: "warning",
            field: "Date of Joining",
            message: "Date of Joining is more than 10 years in the past.",
          });
        }
      }
    }

    // 7. Employment Type
    let resolvedEmploymentType: string | null = null;
    if (employmentTypeName) {
      const matched = typeMap.get(employmentTypeName.toLowerCase());
      if (!matched) {
        messages.push({
          type: "error",
          field: "Employment Type",
          message: `Employment Type '${employmentTypeName}' does not exist.`,
        });
      } else {
        resolvedEmploymentType = matched;
      }
    }

    // 8. Level
    let resolvedGradeId: string | null = null;
    if (levelName) {
      const matchedId = gradeMap.get(levelName.toLowerCase());
      if (!matchedId) {
        messages.push({
          type: "error",
          field: "Level",
          message: `Level '${levelName}' does not exist.`,
        });
      } else {
        resolvedGradeId = matchedId;
      }
    }

    // 9. Shift
    let resolvedShiftId: string | null = null;
    if (shiftName) {
      const matchedId = shiftMap.get(shiftName.toLowerCase());
      if (!matchedId) {
        messages.push({
          type: "error",
          field: "Shift",
          message: `Shift '${shiftName}' does not exist or is inactive.`,
        });
      } else {
        resolvedShiftId = matchedId;
      }
    }

    // 10. Work Type
    let resolvedWorkType: "onsite" | "offsite" | null = null;
    if (rawWorkType) {
      const normalized = rawWorkType.toLowerCase();
      if (normalized === "onsite") resolvedWorkType = "onsite";
      else if (normalized === "offsite") resolvedWorkType = "offsite";
      else {
        messages.push({
          type: "warning",
          field: "Work Type",
          message: `Work Type '${rawWorkType}' is invalid (allowed: Onsite, Offsite) and was ignored.`,
        });
      }
    }

    // 11. Cost Center
    let resolvedCostCenterId: string | null = null;
    if (costCenterCode) {
      const matchedId = costCenterMap.get(costCenterCode.toLowerCase());
      if (!matchedId) {
        messages.push({
          type: "error",
          field: "Cost Center",
          message: `Cost Center '${costCenterCode}' does not exist or is inactive.`,
        });
      } else {
        resolvedCostCenterId = matchedId;
      }
    }

    // 12. Revenue Center
    let resolvedRevenueCenterId: string | null = null;
    if (revCenterCode) {
      const matchedId = revenueCenterMap.get(revCenterCode.toLowerCase());
      if (!matchedId) {
        messages.push({
          type: "error",
          field: "Revenue Center",
          message: `Revenue Center '${revCenterCode}' does not exist or is inactive.`,
        });
      } else {
        resolvedRevenueCenterId = matchedId;
      }
    }

    // 13. Date of Birth
    let parsedDob: string | null = null;
    if (rawDob !== null && rawDob !== undefined && rawDob !== "") {
      const parsed = parseDateString(rawDob);
      if (!parsed.valid || !parsed.dateIso) {
        messages.push({
          type: "warning",
          field: "Date of Birth",
          message: "Date of Birth is not a valid date.",
        });
      } else {
        parsedDob = parsed.dateIso;
      }
    }

    // 14. Employment Status & Last Working Day
    let employmentStatus: "active" | "exited" = "active";
    let parsedLastWorkingDay: string | null = null;
    if (rawStatus === "exited") {
      employmentStatus = "exited";
      if (
        rawLastWorkingDay === null ||
        rawLastWorkingDay === undefined ||
        rawLastWorkingDay === ""
      ) {
        messages.push({
          type: "error",
          field: "Last Working Day",
          message: "Employment Status is Exited but Last Working Day is missing.",
        });
      } else {
        const parsed = parseDateString(rawLastWorkingDay);
        if (!parsed.valid || !parsed.dateIso) {
          messages.push({
            type: "error",
            field: "Last Working Day",
            message: "Last Working Day is not a valid date.",
          });
        } else {
          parsedLastWorkingDay = parsed.dateIso;
          if (parsedJoiningDate && parsed.dateIso < parsedJoiningDate) {
            messages.push({
              type: "error",
              field: "Last Working Day",
              message: "Last Working Day cannot be earlier than Date of Joining.",
            });
          }
        }
      }
    } else if (rawStatus && rawStatus !== "active") {
      messages.push({
        type: "warning",
        field: "Employment Status",
        message: `Unknown Employment Status '${rawStatus}'; defaulted to Active.`,
      });
    }

    // Record this row in lookups for manager resolution in same file
    if (workEmail) fileRowByEmail.set(workEmail, rowNumber);
    if (employeeId) fileRowByEmpId.set(employeeId.toLowerCase(), rowNumber);

    validatedRows.push({
      rowNumber,
      raw: stringifiedRaw,
      status: messages.some((m) => m.type === "error")
        ? "error"
        : messages.length
          ? "warning"
          : "valid",
      messages,
      employeeNumber: employeeId,
      firstName,
      lastName,
      workEmail,
      departmentId: resolvedDeptId,
      designationId: resolvedDesignationId,
      businessUnitId: resolvedBusinessUnitId,
      businessUnitCustom,
      joinedOn: parsedJoiningDate || undefined,
      employmentType: resolvedEmploymentType,
      salaryGradeId: resolvedGradeId,
      shiftTypeId: resolvedShiftId,
      workLocation: workLocation || null,
      workType: resolvedWorkType,
      costCenterId: resolvedCostCenterId,
      revenueCenterId: resolvedRevenueCenterId,
      phone: phone || null,
      dateOfBirth: parsedDob || null,
      gender: gender || null,
      employmentStatus,
      lastWorkingDay: parsedLastWorkingDay || null,
    });
  }

  // Third pass: Resolve Reporting Managers & detect cycles/cascading errors
  const rowNumberMap = new Map<number, ValidatedRow>();
  for (const r of validatedRows) {
    rowNumberMap.set(r.rowNumber, r);
  }

  for (let i = 0; i < rawRows.length; i++) {
    const raw = rawRows[i];
    const row = validatedRows[i];
    const managerIdentifier = strVal(raw["Reporting Manager"]);
    if (!managerIdentifier) continue;

    const lowerId = managerIdentifier.toLowerCase();
    const existingManager = existingManagerMap.get(lowerId);
    const targetFileRowNumber = fileRowByEmail.get(lowerId) || fileRowByEmpId.get(lowerId);

    if (existingManager) {
      if (targetFileRowNumber && targetFileRowNumber !== row.rowNumber) {
        row.messages.push({
          type: "warning",
          field: "Reporting Manager",
          message: `Reporting manager matches both existing employee and row ${targetFileRowNumber}; using existing employee.`,
        });
      }
      if (!existingManager.isEligible) {
        row.messages.push({
          type: "error",
          field: "Reporting Manager",
          message: "Reporting manager is not eligible to be a manager.",
        });
      } else {
        row.reportsToMembershipId = existingManager.id;
      }
    } else if (targetFileRowNumber) {
      if (targetFileRowNumber === row.rowNumber) {
        row.messages.push({
          type: "error",
          field: "Reporting Manager",
          message: "An employee cannot report to themselves.",
        });
      } else {
        row.dependsOnRowNumber = targetFileRowNumber;
      }
    } else {
      row.messages.push({
        type: "error",
        field: "Reporting Manager",
        message: "Reporting Manager cannot be found in the entity or in the file.",
      });
    }

    if (row.messages.some((m) => m.type === "error")) {
      row.status = "error";
    } else if (row.status !== "error" && row.messages.some((m) => m.type === "warning")) {
      row.status = "warning";
    }
  }

  // Fourth pass: Reporting Cycle Detection among file dependencies (DFS)
  const visited = new Set<number>();
  const recursionStack = new Set<number>();

  const detectCycle = (currRow: number, path: number[]): boolean => {
    visited.add(currRow);
    recursionStack.add(currRow);

    const rowObj = rowNumberMap.get(currRow);
    const dep = rowObj?.dependsOnRowNumber;
    if (dep) {
      if (recursionStack.has(dep)) {
        // Cycle found
        rowObj.messages.push({
          type: "error",
          field: "Reporting Manager",
          message: `Reporting cycle detected involving row ${dep}.`,
        });
        rowObj.status = "error";
        const depObj = rowNumberMap.get(dep);
        if (
          depObj &&
          !depObj.messages.some((m) => m.message.includes("Reporting cycle detected"))
        ) {
          depObj.messages.push({
            type: "error",
            field: "Reporting Manager",
            message: `Reporting cycle detected involving row ${currRow}.`,
          });
          depObj.status = "error";
        }
        return true;
      }
      if (!visited.has(dep)) {
        detectCycle(dep, [...path, currRow]);
      }
    }

    recursionStack.delete(currRow);
    return false;
  };

  for (const r of validatedRows) {
    if (!visited.has(r.rowNumber)) {
      detectCycle(r.rowNumber, []);
    }
  }

  // Fifth pass: Cascade errors from manager row to direct reports
  for (const r of validatedRows) {
    if (r.dependsOnRowNumber) {
      const managerRow = rowNumberMap.get(r.dependsOnRowNumber);
      if (managerRow && managerRow.status === "error") {
        r.messages.push({
          type: "error",
          field: "Reporting Manager",
          message: `Reporting manager row ${r.dependsOnRowNumber} has errors.`,
        });
        r.status = "error";
      }
    }
  }

  const validRows = validatedRows.filter((r) => r.status === "valid").length;
  const warningRows = validatedRows.filter((r) => r.status === "warning").length;
  const errorRows = validatedRows.filter((r) => r.status === "error").length;

  return {
    fileName,
    totalRows: validatedRows.length,
    validRows,
    warningRows,
    errorRows,
    rows: validatedRows,
  };
};
