import { startOfDayInTimeZone, todayInTimeZone } from "../../lib/date-only.js";
import { minutesFromMidnight } from "./attendance-day-engine.js";
import type {
  AttendanceEmployeeRef,
  AttendanceEntityReferenceData,
  AttendanceImportFormat,
  AttendanceRowMessage,
  AttendanceShiftRef,
  DailySummaryRow,
  RawPunchRow,
  ValidatedAttendanceRow,
  ValidatedDailySummaryRow,
  ValidatedPunchRow,
} from "./attendance-upload.types.js";

const ISO_DATE_REGEX = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/;
const DMY_DATE_REGEX = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/;

/**
 * Parses dates into standard YYYY-MM-DD format.
 * Supports ISO (YYYY-MM-DD, YYYY/MM/DD), DD-MM-YYYY, DD/MM/YYYY, DD.MM.YYYY, and Excel serial numbers.
 */
export const parseAttendanceDate = (raw: unknown): { dateIso: string | null; valid: boolean } => {
  if (raw === null || raw === undefined || raw === "") {
    return { dateIso: null, valid: false };
  }

  if (typeof raw === "number") {
    // Excel serial date: 1 = 1900-01-01
    if (raw > 0 && raw < 100000) {
      const utcDays = Math.floor(raw - 25569);
      const utcMs = utcDays * 86400 * 1000;
      const date = new Date(utcMs);
      if (!Number.isNaN(date.getTime())) {
        return { dateIso: date.toISOString().slice(0, 10), valid: true };
      }
    }
    return { dateIso: null, valid: false };
  }

  if (raw instanceof Date) {
    if (!Number.isNaN(raw.getTime())) {
      const y = raw.getFullYear();
      const m = String(raw.getMonth() + 1).padStart(2, "0");
      const d = String(raw.getDate()).padStart(2, "0");
      return { dateIso: `${y}-${m}-${d}`, valid: true };
    }
    return { dateIso: null, valid: false };
  }

  const str = String(raw).trim();
  if (!str) return { dateIso: null, valid: false };

  // Format: YYYY-MM-DD, YYYY/MM/DD, YYYY.MM.DD
  const isoMatch = ISO_DATE_REGEX.exec(str);
  if (isoMatch) {
    const y = parseInt(isoMatch[1]!, 10);
    const m = parseInt(isoMatch[2]!, 10);
    const d = parseInt(isoMatch[3]!, 10);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (
      !Number.isNaN(dt.getTime()) &&
      dt.getUTCFullYear() === y &&
      dt.getUTCMonth() === m - 1 &&
      dt.getUTCDate() === d
    ) {
      const iso = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      return { dateIso: iso, valid: true };
    }
    return { dateIso: null, valid: false };
  }

  // Format: DD-MM-YYYY, DD/MM/YYYY, DD.MM.YYYY
  const dmyMatch = DMY_DATE_REGEX.exec(str);
  if (dmyMatch) {
    const d = parseInt(dmyMatch[1]!, 10);
    const m = parseInt(dmyMatch[2]!, 10);
    const y = parseInt(dmyMatch[3]!, 10);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (
      !Number.isNaN(dt.getTime()) &&
      dt.getUTCFullYear() === y &&
      dt.getUTCMonth() === m - 1 &&
      dt.getUTCDate() === d
    ) {
      const iso = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      return { dateIso: iso, valid: true };
    }
    return { dateIso: null, valid: false };
  }

  return { dateIso: null, valid: false };
};

/**
 * Parses times in 24-hr format (HH:mm or HH:mm:ss) or Excel fraction.
 * Returns normalized "HH:mm" or "HH:mm:ss".
 */
export const parseAttendanceTime = (
  raw: unknown,
): { timeStr: string | null; valid: boolean; minutes: number } => {
  if (raw === null || raw === undefined || raw === "") {
    return { timeStr: null, valid: false, minutes: 0 };
  }

  // Excel stores time as fractional day (e.g. 0.5 = 12:00:00, 0.375 = 09:00:00)
  if (typeof raw === "number" && raw >= 0 && raw < 1) {
    const totalSecs = Math.round(raw * 86400);
    const h = Math.floor(totalSecs / 3600);
    const m = Math.floor((totalSecs % 3600) / 60);
    const s = totalSecs % 60;
    const timeStr = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    return { timeStr, valid: true, minutes: h * 60 + m };
  }

  if (raw instanceof Date) {
    if (!Number.isNaN(raw.getTime())) {
      const h = raw.getUTCHours();
      const m = raw.getUTCMinutes();
      const s = raw.getUTCSeconds();
      const timeStr = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
      return { timeStr, valid: true, minutes: h * 60 + m };
    }
    return { timeStr: null, valid: false, minutes: 0 };
  }

  const str = String(raw).trim();
  const timeMatch = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(str);
  if (!timeMatch) {
    return { timeStr: null, valid: false, minutes: 0 };
  }

  const h = Number(timeMatch[1]);
  const m = Number(timeMatch[2]);
  const s = timeMatch[3] !== undefined ? Number(timeMatch[3]) : 0;

  if (h < 0 || h > 23 || m < 0 || m > 59 || s < 0 || s > 59) {
    return { timeStr: null, valid: false, minutes: 0 };
  }

  const timeStr = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return { timeStr, valid: true, minutes: h * 60 + m };
};

/**
 * Converts local date and time in an entity timezone to UTC Date instant.
 */
export const localDateTimeToUtc = (
  dateStr: string,
  timeStr: string,
  timeZone = "Asia/Kolkata",
): Date => {
  const [h, m, s] = timeStr.split(":").map((v) => Number.parseInt(v, 10) || 0);
  const midnightUtc = startOfDayInTimeZone(dateStr, timeZone);
  return new Date(midnightUtc.getTime() + (h! * 3600 + m! * 60 + (s || 0)) * 1000);
};

export const getPreviousDay = (isoDate: string): string => {
  const d = new Date(`${isoDate}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
};

export const isOvernightShift = (shift: AttendanceShiftRef | null): boolean => {
  if (!shift) return false;
  return minutesFromMidnight(shift.endTime) < minutesFromMidnight(shift.startTime);
};

/**
 * Resolves whether a punch belongs to the previous day under overnight shift rules.
 * Section 7: For overnight shifts, punches after midnight and before shift end time + 4 hours buffer
 * belong to the previous work date.
 */
export const resolvePunchWorkDate = (
  calendarDate: string,
  punchMinutes: number,
  shift: AttendanceShiftRef | null,
): string => {
  if (!isOvernightShift(shift) || !shift) {
    return calendarDate;
  }
  const endMinutes = minutesFromMidnight(shift.endTime);
  const bufferMinutes = 4 * 60; // 4 hours
  const threshold = endMinutes + bufferMinutes;

  if (punchMinutes <= threshold) {
    return getPreviousDay(calendarDate);
  }
  return calendarDate;
};

export type ValidateAttendanceOptions = {
  allowPayrollException?: boolean;
};

export const validateAttendanceUpload = (
  rawRows: Array<RawPunchRow | DailySummaryRow>,
  format: AttendanceImportFormat,
  ref: AttendanceEntityReferenceData,
  options?: ValidateAttendanceOptions,
): {
  totalRows: number;
  validRows: number;
  warningRows: number;
  errorRows: number;
  dateFrom: string | null;
  dateTo: string | null;
  hasLockedPeriodRows: boolean;
  rows: ValidatedAttendanceRow[];
} => {
  const employeeMap = new Map<string, AttendanceEmployeeRef>();
  for (const emp of ref.employees) {
    if (emp.employeeNumber) {
      employeeMap.set(emp.employeeNumber.trim().toLowerCase(), emp);
    }
  }

  const shiftMap = new Map<string, AttendanceShiftRef>();
  for (const s of ref.shifts) {
    shiftMap.set(s.id, s);
  }

  const todayStr = todayInTimeZone(ref.timeZone || "Asia/Kolkata");
  const validatedRows: ValidatedAttendanceRow[] = [];

  let validRows = 0;
  let warningRows = 0;
  let errorRows = 0;
  let minDate: string | null = null;
  let maxDate: string | null = null;
  let hasLockedPeriodRows = false;

  // Track punches per employee for duplicate punch check (within 2 minutes)
  const employeePunches = new Map<
    string,
    Array<{ rowIdx: number; utcTime: number; minutes: number }>
  >();

  // Process rows
  for (let i = 0; i < rawRows.length; i++) {
    const raw = rawRows[i]!;
    const rowNumber = i + 2; // header is row 1
    const rawObj: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw)) {
      rawObj[k] = v === null || v === undefined ? "" : String(v);
    }

    const messages: AttendanceRowMessage[] = [];
    let isError = false;

    const rawEmpId = raw["Employee ID"];
    const empIdStr = rawEmpId ? String(rawEmpId).trim() : "";

    if (!empIdStr) {
      messages.push({
        type: "error",
        field: "Employee ID",
        message: "Employee ID is required.",
      });
      isError = true;
    }

    const matchedEmp = empIdStr ? employeeMap.get(empIdStr.toLowerCase()) : null;
    if (empIdStr && !matchedEmp) {
      messages.push({
        type: "error",
        field: "Employee ID",
        message: `Employee ID '${empIdStr}' does not match any employee in this entity.`,
      });
      isError = true;
    }

    const empShift = matchedEmp?.shiftTypeId
      ? shiftMap.get(matchedEmp.shiftTypeId) || ref.defaultShift
      : ref.defaultShift;

    if (format === "raw_punch") {
      const punchRow = raw as RawPunchRow;
      const rawDate = punchRow["Punch Date"];
      const rawTime = punchRow["Punch Time"];
      const rawDirection = punchRow.Direction ? String(punchRow.Direction).trim() : "";
      const deviceSource = punchRow["Device / Source"]
        ? String(punchRow["Device / Source"]).trim()
        : null;

      // 1. Date Validation
      const { dateIso: punchDateIso, valid: dateValid } = parseAttendanceDate(rawDate);
      if (!dateValid || !punchDateIso) {
        messages.push({
          type: "error",
          field: "Punch Date",
          message: "Punch Date is missing or invalid (use YYYY-MM-DD or DD-MM-YYYY).",
        });
        isError = true;
      }

      // 2. Time Validation
      const {
        timeStr: punchTimeStr,
        valid: timeValid,
        minutes: punchMins,
      } = parseAttendanceTime(rawTime);
      if (!timeValid || !punchTimeStr) {
        messages.push({
          type: "error",
          field: "Punch Time",
          message: "Punch Time is missing or invalid (use 24-hr HH:mm or HH:mm:ss).",
        });
        isError = true;
      }

      let workDate: string | undefined = undefined;
      let punchedAtUtcIso: string | undefined = undefined;

      if (punchDateIso && punchTimeStr) {
        // Overnight shift punch date resolution
        workDate = resolvePunchWorkDate(punchDateIso, punchMins, empShift);

        // Future date check
        if (workDate > todayStr) {
          messages.push({
            type: "error",
            field: "Punch Date",
            message: `Work date '${workDate}' is in the future.`,
          });
          isError = true;
        }

        // Employment tenure check
        if (matchedEmp) {
          if (matchedEmp.joinedOn && workDate < matchedEmp.joinedOn) {
            messages.push({
              type: "error",
              field: "Punch Date",
              message: `Employee was not employed on ${workDate} (joined on ${matchedEmp.joinedOn}).`,
            });
            isError = true;
          }
          if (matchedEmp.lastWorkingDay && workDate > matchedEmp.lastWorkingDay) {
            messages.push({
              type: "error",
              field: "Punch Date",
              message: `Employee had exited before ${workDate} (last working day ${matchedEmp.lastWorkingDay}).`,
            });
            isError = true;
          }
        }

        // Locked payroll period check
        const lockedMatch = ref.lockedPeriods.find(
          (lp) => lp.startDate <= workDate! && lp.endDate >= workDate!,
        );
        if (lockedMatch) {
          hasLockedPeriodRows = true;
          if (!options?.allowPayrollException) {
            messages.push({
              type: "error",
              field: "Punch Date",
              message: `Payroll period locked (${lockedMatch.name}: ${lockedMatch.startDate} to ${lockedMatch.endDate}).`,
            });
            isError = true;
          }
        }

        // Calculate UTC timestamp
        const utcDate = localDateTimeToUtc(punchDateIso, punchTimeStr, ref.timeZone);
        punchedAtUtcIso = utcDate.toISOString();

        // Track for min/max date
        if (!minDate || workDate < minDate) minDate = workDate;
        if (!maxDate || workDate > maxDate) maxDate = workDate;

        // Collect punch for intra-batch duplicate check
        if (matchedEmp) {
          const key = `${matchedEmp.id}:${workDate}`;
          const existingList = employeePunches.get(key) || [];
          existingList.push({
            rowIdx: validatedRows.length,
            utcTime: utcDate.getTime(),
            minutes: punchMins,
          });
          employeePunches.set(key, existingList);
        }
      }

      // 3. Direction
      let direction: "in" | "out" | "unknown" = "unknown";
      if (rawDirection) {
        const normDir = rawDirection.toUpperCase();
        if (normDir === "IN") direction = "in";
        else if (normDir === "OUT") direction = "out";
        else {
          messages.push({
            type: "warning",
            field: "Direction",
            message: `Direction '${rawDirection}' was unrecognized; direction will be inferred automatically.`,
          });
        }
      }

      const status = isError ? "error" : messages.length > 0 ? "warning" : "valid";
      if (status === "error") errorRows++;
      else if (status === "warning") warningRows++;
      else validRows++;

      validatedRows.push({
        rowNumber,
        format: "raw_punch",
        status,
        messages,
        employeeNumber: matchedEmp?.employeeNumber || empIdStr,
        membershipId: matchedEmp?.id,
        employeeName: matchedEmp?.name,
        workDate,
        punchTime: punchTimeStr || undefined,
        punchedAtUtc: punchedAtUtcIso,
        direction,
        deviceSource,
        raw: rawObj,
      } as ValidatedPunchRow);
    } else {
      // Format B: Daily Summary
      const summaryRow = raw as DailySummaryRow;
      const rawDate = summaryRow["Work Date"];
      const rawCheckIn = summaryRow["Check In"];
      const rawCheckOut = summaryRow["Check Out"];
      const remarks = summaryRow.Remarks ? String(summaryRow.Remarks).trim() : null;

      // 1. Date Validation
      const { dateIso: workDateIso, valid: dateValid } = parseAttendanceDate(rawDate);
      if (!dateValid || !workDateIso) {
        messages.push({
          type: "error",
          field: "Work Date",
          message: "Work Date is missing or invalid (use YYYY-MM-DD or DD-MM-YYYY).",
        });
        isError = true;
      }

      // 2. Check In & Check Out Validation
      const hasIn =
        rawCheckIn !== null && rawCheckIn !== undefined && String(rawCheckIn).trim() !== "";
      const hasOut =
        rawCheckOut !== null && rawCheckOut !== undefined && String(rawCheckOut).trim() !== "";

      if (!hasIn && !hasOut) {
        messages.push({
          type: "warning",
          field: "Check In",
          message: "Row has neither Check In nor Check Out and will be ignored.",
        });
      }

      let checkInStr: string | null = null;
      let checkOutStr: string | null = null;
      let checkInUtcIso: string | null = null;
      let checkOutUtcIso: string | null = null;
      let checkInMins = 0;
      let checkOutMins = 0;

      if (hasIn) {
        const { timeStr, valid, minutes } = parseAttendanceTime(rawCheckIn);
        if (!valid || !timeStr) {
          messages.push({
            type: "error",
            field: "Check In",
            message: "Check In time is invalid (use 24-hr HH:mm).",
          });
          isError = true;
        } else {
          checkInStr = timeStr.slice(0, 5);
          checkInMins = minutes;
        }
      }

      if (hasOut) {
        const { timeStr, valid, minutes } = parseAttendanceTime(rawCheckOut);
        if (!valid || !timeStr) {
          messages.push({
            type: "error",
            field: "Check Out",
            message: "Check Out time is invalid (use 24-hr HH:mm).",
          });
          isError = true;
        } else {
          checkOutStr = timeStr.slice(0, 5);
          checkOutMins = minutes;
        }
      }

      if (workDateIso) {
        // Future date check
        if (workDateIso > todayStr) {
          messages.push({
            type: "error",
            field: "Work Date",
            message: `Work date '${workDateIso}' is in the future.`,
          });
          isError = true;
        }

        // Employment tenure check
        if (matchedEmp) {
          if (matchedEmp.joinedOn && workDateIso < matchedEmp.joinedOn) {
            messages.push({
              type: "error",
              field: "Work Date",
              message: `Employee was not employed on ${workDateIso} (joined on ${matchedEmp.joinedOn}).`,
            });
            isError = true;
          }
          if (matchedEmp.lastWorkingDay && workDateIso > matchedEmp.lastWorkingDay) {
            messages.push({
              type: "error",
              field: "Work Date",
              message: `Employee had exited before ${workDateIso} (last working day ${matchedEmp.lastWorkingDay}).`,
            });
            isError = true;
          }
        }

        // Locked payroll period check
        const lockedMatch = ref.lockedPeriods.find(
          (lp) => lp.startDate <= workDateIso && lp.endDate >= workDateIso,
        );
        if (lockedMatch) {
          hasLockedPeriodRows = true;
          if (!options?.allowPayrollException) {
            messages.push({
              type: "error",
              field: "Work Date",
              message: `Payroll period locked (${lockedMatch.name}: ${lockedMatch.startDate} to ${lockedMatch.endDate}).`,
            });
            isError = true;
          }
        }

        // Non-overnight shift: Check Out earlier than Check In check
        const overnight = isOvernightShift(empShift);
        if (checkInStr && checkOutStr && !overnight && checkOutMins < checkInMins) {
          messages.push({
            type: "error",
            field: "Check Out",
            message: "Check Out cannot be earlier than Check In on a standard shift.",
          });
          isError = true;
        }

        // Calculate UTC timestamps
        if (checkInStr) {
          checkInUtcIso = localDateTimeToUtc(workDateIso, checkInStr, ref.timeZone).toISOString();
        }
        if (checkOutStr) {
          const outDateIso =
            overnight && checkOutMins < checkInMins
              ? (() => {
                  const next = new Date(`${workDateIso}T00:00:00.000Z`);
                  next.setUTCDate(next.getUTCDate() + 1);
                  return next.toISOString().slice(0, 10);
                })()
              : workDateIso;
          checkOutUtcIso = localDateTimeToUtc(outDateIso, checkOutStr, ref.timeZone).toISOString();
        }

        // Worked duration check: warning if > 16 hours
        if (checkInUtcIso && checkOutUtcIso) {
          const workedMs = new Date(checkOutUtcIso).getTime() - new Date(checkInUtcIso).getTime();
          if (workedMs > 16 * 3600 * 1000) {
            messages.push({
              type: "warning",
              field: "Check Out",
              message: "Total worked time on this day exceeds 16 hours.",
            });
          }
        }

        // Check if day already has attendance in DB
        if (matchedEmp) {
          const existing = ref.existingRecords.find(
            (r) => r.membershipId === matchedEmp.id && r.workDate === workDateIso,
          );
          if (existing) {
            messages.push({
              type: "warning",
              field: "Work Date",
              message: `Day already has attendance (${existing.status}, source: ${existing.statusSource || "engine"}).`,
            });
          }
        }

        if (!minDate || workDateIso < minDate) minDate = workDateIso;
        if (!maxDate || workDateIso > maxDate) maxDate = workDateIso;
      }

      const status = isError ? "error" : messages.length > 0 ? "warning" : "valid";
      if (status === "error") errorRows++;
      else if (status === "warning") warningRows++;
      else validRows++;

      validatedRows.push({
        rowNumber,
        format: "daily_summary",
        status,
        messages,
        employeeNumber: matchedEmp?.employeeNumber || empIdStr,
        membershipId: matchedEmp?.id,
        employeeName: matchedEmp?.name,
        workDate: workDateIso || undefined,
        checkIn: checkInStr,
        checkOut: checkOutStr,
        checkInUtc: checkInUtcIso,
        checkOutUtc: checkOutUtcIso,
        remarks,
        raw: rawObj,
      } as ValidatedDailySummaryRow);
    }
  }

  // Raw Punch Log: Check duplicate punches (within 2 minutes of preceding punch)
  if (format === "raw_punch") {
    const TWO_MINUTES_MS = 2 * 60 * 1000;
    for (const punches of employeePunches.values()) {
      punches.sort((a, b) => a.utcTime - b.utcTime);
      for (let j = 1; j < punches.length; j++) {
        const prev = punches[j - 1]!;
        const curr = punches[j]!;
        if (curr.utcTime - prev.utcTime <= TWO_MINUTES_MS) {
          const targetRow = validatedRows[curr.rowIdx]!;
          targetRow.messages.push({
            type: "warning",
            field: "Punch Time",
            message: "Duplicate punch within 2 minutes of previous punch; will be ignored.",
          });
          if (targetRow.status === "valid") {
            targetRow.status = "warning";
            validRows--;
            warningRows++;
          }
        }
      }
    }
  }

  return {
    totalRows: rawRows.length,
    validRows,
    warningRows,
    errorRows,
    dateFrom: minDate,
    dateTo: maxDate,
    hasLockedPeriodRows,
    rows: validatedRows,
  };
};
