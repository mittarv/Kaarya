import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import {
  generateAttendanceCsvTemplate,
  generateAttendanceXlsxTemplate,
} from "./attendance-upload.template.js";
import type {
  AttendanceEntityReferenceData,
  DailySummaryRow,
  RawPunchRow,
} from "./attendance-upload.types.js";
import { pairPunchesIntoSegments } from "./attendance-upload.importer.js";
import {
  isOvernightShift,
  parseAttendanceDate,
  parseAttendanceTime,
  resolvePunchWorkDate,
  validateAttendanceUpload,
} from "./attendance-upload.validator.js";

const mockRef: AttendanceEntityReferenceData = {
  organizationId: "org-test-1",
  organizationName: "Kaarya Test Org",
  timeZone: "Asia/Kolkata",
  defaultShift: {
    id: "shift-general",
    name: "General Shift",
    startTime: "09:00",
    endTime: "18:00",
  },
  shifts: [
    {
      id: "shift-general",
      name: "General Shift",
      startTime: "09:00",
      endTime: "18:00",
    },
    {
      id: "shift-night",
      name: "Night Shift",
      startTime: "21:00",
      endTime: "06:00",
    },
  ],
  employees: [
    {
      id: "mem-1",
      employeeNumber: "EMP-0001",
      name: "John Doe",
      email: "john.doe@example.com",
      joinedOn: "2025-01-01",
      lastWorkingDay: null,
      employmentStatus: "active",
      shiftTypeId: "shift-general",
    },
    {
      id: "mem-2",
      employeeNumber: "EMP-0002",
      name: "Jane Smith",
      email: "jane.smith@example.com",
      joinedOn: "2024-06-01",
      lastWorkingDay: "2025-06-30",
      employmentStatus: "exited",
      shiftTypeId: "shift-night",
    },
  ],
  lockedPeriods: [
    {
      id: "lock-oct",
      name: "October 2025 Payroll",
      startDate: "2025-10-01",
      endDate: "2025-10-31",
    },
  ],
  existingRecords: [
    {
      id: "att-rec-1",
      membershipId: "mem-1",
      workDate: "2025-05-10",
      status: "present",
      statusSource: "app",
      checkIn: "2025-05-10T03:35:00.000Z",
      checkOut: "2025-05-10T12:45:00.000Z",
    },
  ],
};

describe("Attendance Upload Date & Time Parsing", () => {
  it("parses valid ISO format YYYY-MM-DD", () => {
    const res = parseAttendanceDate("2026-05-15");
    expect(res).toEqual({ dateIso: "2026-05-15", valid: true });
  });

  it("parses valid DD-MM-YYYY and DD/MM/YYYY formats", () => {
    const res1 = parseAttendanceDate("15-05-2026");
    expect(res1).toEqual({ dateIso: "2026-05-15", valid: true });

    const res2 = parseAttendanceDate("15/05/2026");
    expect(res2).toEqual({ dateIso: "2026-05-15", valid: true });

    // Ambiguous days (day <= 12) must be parsed strictly as DD-MM-YYYY, not MM-DD-YYYY
    const res3 = parseAttendanceDate("03-11-2026");
    expect(res3).toEqual({ dateIso: "2026-11-03", valid: true });

    const res4 = parseAttendanceDate("3-11-2026");
    expect(res4).toEqual({ dateIso: "2026-11-03", valid: true });

    const res5 = parseAttendanceDate("03/11/2026");
    expect(res5).toEqual({ dateIso: "2026-11-03", valid: true });

    const res6 = parseAttendanceDate("03.11.2026");
    expect(res6).toEqual({ dateIso: "2026-11-03", valid: true });

    const res7 = parseAttendanceDate("2026/11/03");
    expect(res7).toEqual({ dateIso: "2026-11-03", valid: true });
  });

  it("flags non-existent dates like February 31st as invalid", () => {
    expect(parseAttendanceDate("31-02-2026")).toEqual({ dateIso: null, valid: false });
    expect(parseAttendanceDate("2026-02-31")).toEqual({ dateIso: null, valid: false });
    expect(parseAttendanceDate("32-01-2026")).toEqual({ dateIso: null, valid: false });
  });

  it("parses CSV with 03-11-2026 using raw: true without US locale date distortion", () => {
    const csv =
      "Employee ID,Work Date,Check In,Check Out,Remarks\nRMPDV00,03-11-2026,10:05,13:15,Regular full day\n";
    const wb = XLSX.read(csv, { type: "string", raw: true });
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[wb.SheetNames[0]!]);
    expect(rows[0]!["Work Date"]).toBe("03-11-2026");
    const parsed = parseAttendanceDate(rows[0]!["Work Date"]);
    expect(parsed).toEqual({ dateIso: "2026-11-03", valid: true });
  });

  it("parses Excel serial numbers correctly", () => {
    // 45000 is approx 2023-03-15
    const res = parseAttendanceDate(45000);
    expect(res.valid).toBe(true);
    expect(res.dateIso).toBe("2023-03-15");
  });

  it("flags invalid date strings", () => {
    const res = parseAttendanceDate("invalid-date");
    expect(res).toEqual({ dateIso: null, valid: false });
  });

  it("parses 24-hr times in HH:mm and HH:mm:ss", () => {
    const t1 = parseAttendanceTime("09:30");
    expect(t1.valid).toBe(true);
    expect(t1.timeStr).toBe("09:30:00");
    expect(t1.minutes).toBe(9 * 60 + 30);

    const t2 = parseAttendanceTime("18:45:15");
    expect(t2.valid).toBe(true);
    expect(t2.timeStr).toBe("18:45:15");
    expect(t2.minutes).toBe(18 * 60 + 45);
  });

  it("parses Excel time fraction", () => {
    // 0.375 is 09:00:00
    const t = parseAttendanceTime(0.375);
    expect(t.valid).toBe(true);
    expect(t.timeStr).toBe("09:00:00");
    expect(t.minutes).toBe(540);
  });

  it("flags invalid times", () => {
    expect(parseAttendanceTime("25:00").valid).toBe(false);
    expect(parseAttendanceTime("12:60").valid).toBe(false);
    expect(parseAttendanceTime("abc").valid).toBe(false);
  });
});

describe("Overnight Shift Work Date Resolution", () => {
  const generalShift = mockRef.shifts[0]!;
  const nightShift = mockRef.shifts[1]!;

  it("recognizes overnight shifts correctly", () => {
    expect(isOvernightShift(generalShift)).toBe(false);
    expect(isOvernightShift(nightShift)).toBe(true);
  });

  it("keeps calendar date for standard day shift", () => {
    const date = resolvePunchWorkDate("2025-05-01", 9 * 60 + 5, generalShift);
    expect(date).toBe("2025-05-01");
  });

  it("assigns early morning punches to previous day on overnight shift", () => {
    // Night shift 21:00 to 06:00. End time is 06:00 + 4hr buffer = 10:00 AM threshold.
    // 05:45 AM punch (345 min) on 2025-05-02 belongs to 2025-05-01!
    const earlyMorningDate = resolvePunchWorkDate("2025-05-02", 5 * 60 + 45, nightShift);
    expect(earlyMorningDate).toBe("2025-05-01");

    // 21:15 PM punch on 2025-05-01 belongs to 2025-05-01
    const nightStartDate = resolvePunchWorkDate("2025-05-01", 21 * 60 + 15, nightShift);
    expect(nightStartDate).toBe("2025-05-01");
  });
});

describe("Punch Pairing and Deduplication", () => {
  it("pairs alternating punches when directions are not provided", () => {
    const punches = [
      {
        punchedAt: new Date("2025-05-01T03:30:00.000Z"),
        direction: "unknown" as const,
      },
      {
        punchedAt: new Date("2025-05-01T07:30:00.000Z"),
        direction: "unknown" as const,
      },
      {
        punchedAt: new Date("2025-05-01T08:30:00.000Z"),
        direction: "unknown" as const,
      },
      {
        punchedAt: new Date("2025-05-01T12:30:00.000Z"),
        direction: "unknown" as const,
      },
    ];

    const { segments, acceptedPunches } = pairPunchesIntoSegments(punches);
    expect(acceptedPunches.length).toBe(4);
    expect(segments.length).toBe(2);
    expect(segments[0]!.checkIn).toEqual(new Date("2025-05-01T03:30:00.000Z"));
    expect(segments[0]!.checkOut).toEqual(new Date("2025-05-01T07:30:00.000Z"));
    expect(segments[1]!.checkIn).toEqual(new Date("2025-05-01T08:30:00.000Z"));
    expect(segments[1]!.checkOut).toEqual(new Date("2025-05-01T12:30:00.000Z"));
  });

  it("handles explicit IN and OUT directions and ignores lone OUT without preceding IN", () => {
    const punches = [
      {
        punchedAt: new Date("2025-05-01T02:00:00.000Z"),
        direction: "out" as const, // Lone OUT -> ignored
      },
      {
        punchedAt: new Date("2025-05-01T03:30:00.000Z"),
        direction: "in" as const,
      },
      {
        punchedAt: new Date("2025-05-01T12:30:00.000Z"),
        direction: "out" as const,
      },
    ];

    const { segments } = pairPunchesIntoSegments(punches);
    expect(segments.length).toBe(1);
    expect(segments[0]!.checkIn).toEqual(new Date("2025-05-01T03:30:00.000Z"));
    expect(segments[0]!.checkOut).toEqual(new Date("2025-05-01T12:30:00.000Z"));
  });

  it("deduplicates punches within 2 minutes", () => {
    const punches = [
      {
        punchedAt: new Date("2025-05-01T03:30:00.000Z"),
        direction: "in" as const,
      },
      {
        punchedAt: new Date("2025-05-01T03:31:00.000Z"), // 1 min later -> duplicate!
        direction: "in" as const,
      },
      {
        punchedAt: new Date("2025-05-01T12:30:00.000Z"),
        direction: "out" as const,
      },
    ];

    const { segments, acceptedPunches } = pairPunchesIntoSegments(punches);
    expect(acceptedPunches.length).toBe(2);
    expect(segments.length).toBe(1);
  });

  it("leaves checkOut null for missing check-out", () => {
    const punches = [
      {
        punchedAt: new Date("2025-05-01T03:30:00.000Z"),
        direction: "in" as const,
      },
    ];

    const { segments } = pairPunchesIntoSegments(punches);
    expect(segments.length).toBe(1);
    expect(segments[0]!.checkOut).toBeNull();
  });
});

describe("Attendance Validation Engine", () => {
  it("validates completely valid raw punches without errors", () => {
    const rows: RawPunchRow[] = [
      {
        "Employee ID": "EMP-0001",
        "Punch Date": "2025-05-01",
        "Punch Time": "09:05",
        Direction: "IN",
        "Device / Source": "Biometric Gate",
      },
      {
        "Employee ID": "EMP-0001",
        "Punch Date": "2025-05-01",
        "Punch Time": "18:15",
        Direction: "OUT",
        "Device / Source": "Biometric Gate",
      },
    ];

    const result = validateAttendanceUpload(rows, "raw_punch", mockRef);
    expect(result.totalRows).toBe(2);
    expect(result.validRows).toBe(2);
    expect(result.errorRows).toBe(0);
    expect(result.rows[0]!.status).toBe("valid");
    expect(result.rows[0]!.membershipId).toBe("mem-1");
  });

  it("validates completely valid daily summary without errors", () => {
    const rows: DailySummaryRow[] = [
      {
        "Employee ID": "EMP-0001",
        "Work Date": "2025-05-01",
        "Check In": "09:05",
        "Check Out": "18:15",
        Remarks: "Full day work",
      },
    ];

    const result = validateAttendanceUpload(rows, "daily_summary", mockRef);
    expect(result.totalRows).toBe(1);
    expect(result.validRows).toBe(1);
    expect(result.errorRows).toBe(0);
    expect(result.rows[0]!.status).toBe("valid");
  });

  it("catches unknown employee ID", () => {
    const rows: RawPunchRow[] = [
      {
        "Employee ID": "EMP-9999",
        "Punch Date": "2025-05-01",
        "Punch Time": "09:05",
      },
    ];

    const result = validateAttendanceUpload(rows, "raw_punch", mockRef);
    expect(result.errorRows).toBe(1);
    expect(result.rows[0]!.status).toBe("error");
    expect(
      result.rows[0]!.messages.some((m) =>
        m.message.includes("does not match any employee in this entity"),
      ),
    ).toBe(true);
  });

  it("catches dates outside employee tenure (before joining or after last working day)", () => {
    const rows: DailySummaryRow[] = [
      {
        "Employee ID": "EMP-0001", // Joined 2025-01-01
        "Work Date": "2024-12-15", // Before joining
        "Check In": "09:00",
        "Check Out": "18:00",
      },
      {
        "Employee ID": "EMP-0002", // Exited 2025-06-30
        "Work Date": "2025-07-15", // After last working day
        "Check In": "21:00",
        "Check Out": "06:00",
      },
    ];

    const result = validateAttendanceUpload(rows, "daily_summary", mockRef);
    expect(result.errorRows).toBe(2);
    expect(
      result.rows[0]!.messages.some((m) => m.message.includes("was not employed on 2024-12-15")),
    ).toBe(true);
    expect(
      result.rows[1]!.messages.some((m) => m.message.includes("had exited before 2025-07-15")),
    ).toBe(true);
  });

  it("catches locked payroll periods unless payroll exception is allowed", () => {
    const rows: DailySummaryRow[] = [
      {
        "Employee ID": "EMP-0001",
        "Work Date": "2025-10-15", // In locked period (2025-10-01 to 2025-10-31)
        "Check In": "09:00",
        "Check Out": "18:00",
      },
    ];

    const lockedResult = validateAttendanceUpload(rows, "daily_summary", mockRef);
    expect(lockedResult.errorRows).toBe(1);
    expect(lockedResult.hasLockedPeriodRows).toBe(true);
    expect(
      lockedResult.rows[0]!.messages.some((m) => m.message.includes("Payroll period locked")),
    ).toBe(true);

    const allowedResult = validateAttendanceUpload(rows, "daily_summary", mockRef, {
      allowPayrollException: true,
    });
    expect(allowedResult.errorRows).toBe(0);
    expect(allowedResult.validRows).toBe(1);
  });

  it("flags Check Out earlier than Check In on standard shift in Daily Summary", () => {
    const rows: DailySummaryRow[] = [
      {
        "Employee ID": "EMP-0001", // Standard day shift
        "Work Date": "2025-05-01",
        "Check In": "18:00",
        "Check Out": "09:00", // Earlier than Check In!
      },
    ];

    const result = validateAttendanceUpload(rows, "daily_summary", mockRef);
    expect(result.errorRows).toBe(1);
    expect(
      result.rows[0]!.messages.some((m) =>
        m.message.includes("Check Out cannot be earlier than Check In"),
      ),
    ).toBe(true);
  });
});

describe("Attendance Template Generation", () => {
  it("generates valid CSV templates for both formats", () => {
    const punchCsv = generateAttendanceCsvTemplate("raw_punch", mockRef);
    expect(punchCsv).toContain("Employee ID,Punch Date,Punch Time,Direction,Device / Source");
    expect(punchCsv).toContain("EMP-0001,2026-11-01,09:05,IN,Biometric-MainGate");

    const summaryCsv = generateAttendanceCsvTemplate("daily_summary", mockRef);
    expect(summaryCsv).toContain("Employee ID,Work Date,Check In,Check Out,Remarks");
    expect(summaryCsv).toContain("EMP-0001,2026-11-01,09:05,18:15");
  });

  it("generates valid XLSX template with Employees reference and Instructions sheets", () => {
    const buffer = generateAttendanceXlsxTemplate("raw_punch", mockRef);
    expect(buffer).toBeInstanceOf(Buffer);

    const wb = XLSX.read(buffer, { type: "buffer" });
    expect(wb.SheetNames).toContain("Punches");
    expect(wb.SheetNames).toContain("Employees");
    expect(wb.SheetNames).toContain("Instructions");

    const empSheet = XLSX.utils.sheet_to_json(wb.Sheets["Employees"]!);
    expect(empSheet.length).toBe(2);
  });
});
