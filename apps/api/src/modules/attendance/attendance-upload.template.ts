import * as XLSX from "xlsx";
import type {
  AttendanceEntityReferenceData,
  AttendanceImportFormat,
} from "./attendance-upload.types.js";

export const RAW_PUNCH_HEADERS = [
  "Employee ID",
  "Punch Date",
  "Punch Time",
  "Direction",
  "Device / Source",
] as const;

export const DAILY_SUMMARY_HEADERS = [
  "Employee ID",
  "Work Date",
  "Check In",
  "Check Out",
  "Remarks",
] as const;

export const generateAttendanceCsvTemplate = (
  format: AttendanceImportFormat,
  ref?: AttendanceEntityReferenceData,
): string => {
  const sampleEmp = ref?.employees[0];
  const empId = sampleEmp?.employeeNumber || "EMP-0001";

  if (format === "raw_punch") {
    const lines = [
      RAW_PUNCH_HEADERS.join(","),
      `${empId},2026-11-01,09:05,IN,Biometric-MainGate`,
      `${empId},2026-11-01,13:00,OUT,Biometric-Cafeteria`,
      `${empId},2026-11-01,13:45,IN,Biometric-Cafeteria`,
      `${empId},2026-11-01,18:15,OUT,Biometric-MainGate`,
    ];
    return lines.join("\n");
  }

  const sampleEmp2 = ref?.employees[1];
  const empId2 = sampleEmp2?.employeeNumber || "EMP-0002";
  const lines = [
    DAILY_SUMMARY_HEADERS.join(","),
    `${empId},2026-11-01,09:05,18:15,Regular full day`,
    `${empId2},2026-11-01,09:30,18:30,Client site visit`,
  ];
  return lines.join("\n");
};

export const generateAttendanceXlsxTemplate = (
  format: AttendanceImportFormat,
  ref: AttendanceEntityReferenceData,
): Buffer => {
  const wb = XLSX.utils.book_new();
  const sampleEmp = ref.employees[0];
  const empId = sampleEmp?.employeeNumber || "EMP-0001";
  const sampleEmp2 = ref.employees[1];
  const empId2 = sampleEmp2?.employeeNumber || "EMP-0002";

  if (format === "raw_punch") {
    const punchRows = [
      {
        "Employee ID": empId,
        "Punch Date": "2026-11-01",
        "Punch Time": "09:05",
        Direction: "IN",
        "Device / Source": "Biometric-MainGate",
      },
      {
        "Employee ID": empId,
        "Punch Date": "2026-11-01",
        "Punch Time": "13:00",
        Direction: "OUT",
        "Device / Source": "Biometric-Cafeteria",
      },
      {
        "Employee ID": empId,
        "Punch Date": "2026-11-01",
        "Punch Time": "13:45",
        Direction: "IN",
        "Device / Source": "Biometric-Cafeteria",
      },
      {
        "Employee ID": empId,
        "Punch Date": "2026-11-01",
        "Punch Time": "18:15",
        Direction: "OUT",
        "Device / Source": "Biometric-MainGate",
      },
    ];

    const wsPunches = XLSX.utils.json_to_sheet(punchRows, {
      header: [...RAW_PUNCH_HEADERS],
    });
    wsPunches["!cols"] = [
      { wch: 18 }, // Employee ID
      { wch: 16 }, // Punch Date
      { wch: 14 }, // Punch Time
      { wch: 12 }, // Direction
      { wch: 24 }, // Device / Source
    ];
    XLSX.utils.book_append_sheet(wb, wsPunches, "Punches");
  } else {
    const summaryRows = [
      {
        "Employee ID": empId,
        "Work Date": "2026-11-01",
        "Check In": "09:05",
        "Check Out": "18:15",
        Remarks: "Regular full day",
      },
      {
        "Employee ID": empId2,
        "Work Date": "2026-11-01",
        "Check In": "09:30",
        "Check Out": "18:30",
        Remarks: "Client visit",
      },
    ];

    const wsSummary = XLSX.utils.json_to_sheet(summaryRows, {
      header: [...DAILY_SUMMARY_HEADERS],
    });
    wsSummary["!cols"] = [
      { wch: 18 }, // Employee ID
      { wch: 16 }, // Work Date
      { wch: 14 }, // Check In
      { wch: 14 }, // Check Out
      { wch: 28 }, // Remarks
    ];
    XLSX.utils.book_append_sheet(wb, wsSummary, "Daily Summary");
  }

  // Sheet 2: Employees Reference
  const empSheetRows = ref.employees.map((e) => {
    const shift = ref.shifts.find((s) => s.id === e.shiftTypeId) || ref.defaultShift;
    return {
      "Employee ID": e.employeeNumber,
      Name: e.name,
      Email: e.email,
      Status: e.employmentStatus,
      Shift: shift ? `${shift.name} (${shift.startTime}-${shift.endTime})` : "Default Shift",
      "Date of Joining": e.joinedOn || "—",
      "Last Working Day": e.lastWorkingDay || "—",
    };
  });

  const wsEmployees = XLSX.utils.json_to_sheet(empSheetRows);
  wsEmployees["!cols"] = [
    { wch: 16 },
    { wch: 24 },
    { wch: 30 },
    { wch: 12 },
    { wch: 26 },
    { wch: 16 },
    { wch: 18 },
  ];
  XLSX.utils.book_append_sheet(wb, wsEmployees, "Employees");

  // Sheet 3: Format Instructions & Rules
  const instructions = [
    ["Attendance Upload Instructions & Allowed Values"],
    [""],
    ["Rule", "Specification", "Notes"],
    ["Date format", "YYYY-MM-DD or DD-MM-YYYY", "Dates cannot be in the future."],
    ["Time format", "HH:mm or HH:mm:ss (24-hour)", "e.g. 09:30 or 18:15."],
    [
      "Direction",
      "IN or OUT (optional)",
      "If left empty, system automatically pairs alternating IN/OUT starting with IN.",
    ],
    [
      "Overnight shifts",
      "Automatic recognition",
      "For shifts crossing midnight, early morning punches belong to the previous work date.",
    ],
    [
      "Duplicate punches",
      "2-minute threshold",
      "Punches within 2 minutes of the previous punch for the same person are ignored.",
    ],
    [
      "Conflict handling",
      "Skip / Merge / Replace",
      "Configurable during import confirmation on the preview screen.",
    ],
    [
      "Timezone",
      ref.timeZone || "Asia/Kolkata",
      "Times in file are interpreted in the entity's configured time zone.",
    ],
  ];
  const wsInstructions = XLSX.utils.aoa_to_sheet(instructions);
  wsInstructions["!cols"] = [{ wch: 22 }, { wch: 32 }, { wch: 50 }];
  XLSX.utils.book_append_sheet(wb, wsInstructions, "Instructions");

  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
};
