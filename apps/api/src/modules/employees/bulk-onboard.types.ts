export type BulkOnboardRowRaw = {
  "Employee ID"?: string | number | null;
  "First Name"?: string | null;
  "Last Name"?: string | null;
  "Work Email"?: string | null;
  Department?: string | null;
  "Job Title"?: string | null;
  "Business Unit"?: string | number | null;
  "Date of Joining"?: string | number | Date | null;
  "Employment Type"?: string | null;
  Level?: string | null;
  "Reporting Manager"?: string | number | null;
  Shift?: string | null;
  "Work Location"?: string | null;
  "Work Type"?: string | null;
  "Cost Center"?: string | number | null;
  "Revenue Center"?: string | number | null;
  Phone?: string | number | null;
  "Date of Birth"?: string | number | Date | null;
  Gender?: string | null;
  "Employment Status"?: string | null;
  "Last Working Day"?: string | number | Date | null;
  [key: string]: unknown;
};

export type RowMessage = {
  type: "error" | "warning";
  field?: string;
  message: string;
};

export type ValidatedRow = {
  rowNumber: number;
  raw: Record<string, string>;
  status: "valid" | "warning" | "error";
  messages: RowMessage[];
  // Parsed / resolved fields for import
  employeeNumber?: string;
  firstName?: string;
  lastName?: string;
  workEmail?: string;
  departmentId?: string;
  designationId?: string;
  businessUnitId?: string | null;
  businessUnitCustom?: string | null;
  joinedOn?: string; // YYYY-MM-DD
  employmentType?: string | null;
  salaryGradeId?: string | null;
  shiftTypeId?: string | null;
  workLocation?: string | null;
  workType?: "onsite" | "offsite" | null;
  costCenterId?: string | null;
  revenueCenterId?: string | null;
  phone?: string | null;
  dateOfBirth?: string | null; // YYYY-MM-DD
  gender?: string | null;
  employmentStatus?: "active" | "exited";
  lastWorkingDay?: string | null; // YYYY-MM-DD
  // Manager linkage
  reportsToMembershipId?: string | null;
  dependsOnRowNumber?: number | null;
};

export type ValidationSummary = {
  batchId?: string;
  fileName: string;
  totalRows: number;
  validRows: number;
  warningRows: number;
  errorRows: number;
  rows: ValidatedRow[];
};

export type EntityReferenceData = {
  organizationId: string;
  organizationName: string;
  departments: Array<{ id: string; name: string; code?: string | null; isActive?: boolean }>;
  designations: Array<{
    id: string;
    name: string;
    departmentId?: string | null;
    isActive?: boolean;
  }>;
  businessUnits: Array<{ id: string; name: string }>;
  salaryGrades: Array<{ id: string; grade: string; name?: string | null }>;
  employeeTypes: Array<{ id: string; name: string; isDefault?: boolean }>;
  shiftTypes: Array<{
    id: string;
    name: string;
    code?: string | null;
    startTime?: string | null;
    endTime?: string | null;
  }>;
  costCenters: Array<{ id: string; name: string; code: string; status: string }>;
  revenueCenters: Array<{ id: string; name: string; code: string; status: string }>;
  existingEmployees: Array<{
    id: string;
    employeeNumber: string | null;
    email: string;
    isEligibleManager: boolean;
  }>;
  /** Employee IDs people had before theirs changed. */
  earlierEmployeeNumbers?: string[];
};
