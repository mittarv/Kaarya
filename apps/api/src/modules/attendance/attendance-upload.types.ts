export type AttendanceImportFormat = "raw_punch" | "daily_summary";
export type AttendanceConflictMode = "skip" | "merge" | "replace";

export type RawPunchRow = {
  "Employee ID"?: string | number | null;
  "Punch Date"?: string | number | Date | null;
  "Punch Time"?: string | number | Date | null;
  Direction?: string | null;
  "Device / Source"?: string | null;
  [key: string]: unknown;
};

export type DailySummaryRow = {
  "Employee ID"?: string | number | null;
  "Work Date"?: string | number | Date | null;
  "Check In"?: string | number | Date | null;
  "Check Out"?: string | number | Date | null;
  Remarks?: string | null;
  [key: string]: unknown;
};

export type AttendanceRowMessage = {
  type: "error" | "warning";
  field?: string;
  message: string;
};

export type ValidatedPunchRow = {
  rowNumber: number;
  format: "raw_punch";
  status: "valid" | "warning" | "error";
  messages: AttendanceRowMessage[];
  employeeNumber?: string;
  membershipId?: string;
  employeeName?: string;
  workDate?: string; // YYYY-MM-DD
  punchTime?: string; // HH:mm:ss
  punchedAtUtc?: string; // ISO
  direction?: "in" | "out" | "unknown";
  deviceSource?: string | null;
  raw: Record<string, string>;
};

export type ValidatedDailySummaryRow = {
  rowNumber: number;
  format: "daily_summary";
  status: "valid" | "warning" | "error";
  messages: AttendanceRowMessage[];
  employeeNumber?: string;
  membershipId?: string;
  employeeName?: string;
  workDate?: string; // YYYY-MM-DD
  checkIn?: string | null; // HH:mm
  checkOut?: string | null; // HH:mm
  checkInUtc?: string | null; // ISO
  checkOutUtc?: string | null; // ISO
  remarks?: string | null;
  raw: Record<string, string>;
};

export type ValidatedAttendanceRow = ValidatedPunchRow | ValidatedDailySummaryRow;

export type LockedPeriodInfo = {
  id: string;
  name: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
};

export type AttendanceValidationSummary = {
  batchId?: string;
  fileName: string;
  format: AttendanceImportFormat;
  totalRows: number;
  validRows: number;
  warningRows: number;
  errorRows: number;
  dateFrom: string | null;
  dateTo: string | null;
  hasLockedPeriodRows: boolean;
  lockedPeriods: LockedPeriodInfo[];
  rows: ValidatedAttendanceRow[];
};

export type AttendanceEmployeeRef = {
  id: string; // membershipId
  employeeNumber: string;
  name: string;
  email: string;
  joinedOn: string | null; // YYYY-MM-DD
  lastWorkingDay: string | null; // YYYY-MM-DD
  employmentStatus: string;
  shiftTypeId: string | null;
};

export type AttendanceShiftRef = {
  id: string;
  name: string;
  startTime: string; // HH:mm
  endTime: string; // HH:mm
};

export type AttendanceExistingRecordRef = {
  id: string;
  membershipId: string;
  workDate: string; // YYYY-MM-DD
  status: string;
  statusSource: string | null;
  checkIn: string | null;
  checkOut: string | null;
};

export type AttendanceEntityReferenceData = {
  organizationId: string;
  organizationName: string;
  timeZone: string;
  defaultShift: AttendanceShiftRef | null;
  shifts: AttendanceShiftRef[];
  employees: AttendanceEmployeeRef[];
  lockedPeriods: LockedPeriodInfo[];
  existingRecords: AttendanceExistingRecordRef[];
};

export type ImportAttendanceBatchOptions = {
  batchId: string;
  organizationId: string;
  actorUserId: string;
  actorName: string;
  conflictMode?: AttendanceConflictMode;
  reason?: string | null;
  payrollExceptionReason?: string | null;
  grantedPermissions?: string[];
};

export type ImportAttendanceBatchResult = {
  batchId: string;
  totalRows: number;
  importedRows: number;
  skippedRows: number;
  failedRows: number;
  status: "completed" | "failed";
};
