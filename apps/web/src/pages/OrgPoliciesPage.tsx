import TimeField from "@hrms/ui/time-field";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import {
  Ban,
  BriefcaseBusiness,
  CalendarClock,
  CalendarDays,
  CalendarOff,
  CircleCheck,
  ClipboardList,
  Clock3,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { api } from "../lib/api";
import { readUser } from "../lib/auth";
import { formatDmy } from "../lib/dates";
import { membershipBySlug } from "../lib/org-routes";
import { useAppSnackbar } from "../lib/app-snackbar";
import { formatShiftTime, validateShiftFormInput } from "../lib/shift-time";
import type { LeaveType, ShiftType } from "../lib/types";
import Button from "../ui/Button";
import LeaveEmailScheduleCard from "../ui/LeaveEmailScheduleCard";
import PagedTable from "../ui/PagedTable";
import ConfirmDialog from "../ui/ConfirmDialog";
import EmployeeTypeShifts from "../ui/EmployeeTypeShifts";
import FormModal from "../ui/FormModal";
import Select from "../ui/Select";
import SearchField from "../ui/SearchField";

type Tab = "leave" | "holidays" | "shifts";
type PoliciesView =
  "leaves" | "attendance" | "holidays" | "leaves-holidays" | "configuration" | "all";

type AttachedHolidayCalendar = {
  id: string;
  name: string;
  year: number;
  country: string;
  status: string;
  isDefault: boolean;
  holidays?: Array<{ id: string; name: string; date: string; holidayType: string }>;
};

type LeaveForm = {
  name: string;
  code: string;
  description: string;
  paid: boolean;
  annualAllowance: string;
  minNoticeDays: string;
  carryForward: boolean;
  maxCarryForward: string;
  negativeBalanceAllowed: boolean;
  halfDayAllowed: boolean;
  compOff: boolean;
  compOffValidityDays: string;
  resetEvery: "year" | "days";
  resetEveryDays: string;
  currentResetIntervalDays: number | null;
  hasPendingReset: boolean;
  pendingResetIntervalDays: number | null;
};

type LeaveEmployeeType = { id: string; name: string; code: string | null };
type LeaveEmployeeTypeResponse = {
  success: true;
  data: {
    types: LeaveEmployeeType[];
    overrides: Array<{ scopeId: string; days: number }>;
  };
};

type ShiftForm = {
  name: string;
  code: string;
  startTime: string;
  endTime: string;
  breakMinutes: string;
  workingDays: number[];
};

const emptyLeave = (): LeaveForm => ({
  name: "",
  code: "",
  description: "",
  paid: true,
  annualAllowance: "12",
  minNoticeDays: "0",
  carryForward: false,
  maxCarryForward: "",
  negativeBalanceAllowed: false,
  halfDayAllowed: true,
  compOff: false,
  compOffValidityDays: "90",
  resetEvery: "year",
  resetEveryDays: "30",
  currentResetIntervalDays: null,
  hasPendingReset: false,
  pendingResetIntervalDays: null,
});

const emptyShift = (): ShiftForm => ({
  name: "",
  code: "",
  startTime: "09:00",
  endTime: "18:00",
  breakMinutes: "60",
  workingDays: [1, 2, 3, 4, 5],
});

const WEEKDAYS = [
  { value: 1, label: "Mon" },
  { value: 2, label: "Tue" },
  { value: 3, label: "Wed" },
  { value: 4, label: "Thu" },
  { value: 5, label: "Fri" },
  { value: 6, label: "Sat" },
  { value: 0, label: "Sun" },
];

const TABS: Array<{ id: Tab; label: string; icon: typeof ClipboardList }> = [
  { id: "leave", label: "Leave Types", icon: ClipboardList },
  { id: "holidays", label: "Holiday Calendars", icon: CalendarDays },
  { id: "shifts", label: "Shifts", icon: BriefcaseBusiness },
];

const configuredLabel = (count: number) => `${count} configured`;

const holidayTypeMeta = (holidayType: string) => {
  const typeLower = (holidayType || "").toLowerCase();
  const isPublic = typeLower.includes("public");
  const typeLabel =
    typeLower === "mandatory"
      ? "Mandatory"
      : typeLower === "regional"
        ? "Regional"
        : isPublic
          ? "Public"
          : typeLower === "optional"
            ? "Optional"
            : "Company";
  return { isPublic, typeLabel };
};

const COUNTRY_NAMES: Record<string, string> = {
  IN: "India",
  US: "United States",
  AE: "United Arab Emirates",
  GB: "United Kingdom",
  SG: "Singapore",
  CA: "Canada",
  AU: "Australia",
  DE: "Germany",
  FR: "France",
  JP: "Japan",
};

const countryName = (code: string) => {
  const upper = (code || "").toUpperCase();
  return COUNTRY_NAMES[upper] || upper;
};

const downloadHolidayCalendar = (
  holidays: Array<{
    id: string;
    name: string;
    date: string;
    holidayType: string;
    country?: string | null;
  }>,
  year: string,
  entityName: string,
) => {
  const pageWidth = 1275;
  const pageHeight = 1650;
  const margin = 70;
  const columns = [margin, 235, 345, 760, 945, pageWidth - margin];
  const pages: HTMLCanvasElement[] = [];
  let canvas = document.createElement("canvas");
  let context = canvas.getContext("2d")!;
  let cursorY = 0;
  const primaryColor =
    typeof window !== "undefined"
      ? getComputedStyle(document.documentElement).getPropertyValue("--primary").trim()
      : "";

  const startPage = () => {
    canvas = document.createElement("canvas");
    canvas.width = pageWidth;
    canvas.height = pageHeight;
    const pageContext = canvas.getContext("2d");
    if (!pageContext) throw new Error("Could not prepare the holiday calendar PDF.");
    context = pageContext;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, pageWidth, pageHeight);
    let headingY = 72;
    const entity = entityName.trim();
    if (entity) {
      context.fillStyle = primaryColor || "#2A3878";
      context.font = "700 30px system-ui, Arial, sans-serif";
      const nameLines = wrapText(entity, pageWidth - margin * 2).slice(0, 2);
      for (const line of nameLines) {
        context.fillText(line, margin, headingY);
        headingY += 38;
      }
      headingY += 6;
    }
    context.fillStyle = "#101828";
    context.font = "700 26px system-ui, Arial, sans-serif";
    context.fillText(`Holiday Calendar${year ? ` · ${year}` : ""}`, margin, headingY);
    headingY += 34;
    context.fillStyle = "#667085";
    context.font = "18px system-ui, Arial, sans-serif";
    context.fillText(
      `${holidays.length} holiday${holidays.length === 1 ? "" : "s"}`,
      margin,
      headingY,
    );
    cursorY = headingY + 28;
    context.fillStyle = "#f3f5fa";
    context.fillRect(margin, cursorY, pageWidth - margin * 2, 54);
    context.fillStyle = "#27324b";
    context.font = "600 18px system-ui, Arial, sans-serif";
    ["Date", "Day", "Holiday name", "Type", "Country"].forEach((label, index) => {
      context.fillText(label, columns[index] + 12, cursorY + 34);
    });
    cursorY += 54;
    pages.push(canvas);
  };

  const wrapText = (value: string, width: number) => {
    const words = value.trim().split(/\s+/).filter(Boolean);
    const lines: string[] = [];
    let line = "";
    for (const word of words) {
      if (context.measureText(word).width > width) {
        if (line) lines.push(line);
        line = "";
        let segment = "";
        for (const character of word) {
          if (segment && context.measureText(segment + character).width > width) {
            lines.push(segment);
            segment = character;
          } else segment += character;
        }
        line = segment;
        continue;
      }
      const candidate = line ? `${line} ${word}` : word;
      if (line && context.measureText(candidate).width > width) {
        lines.push(line);
        line = word;
      } else line = candidate;
    }
    if (line) lines.push(line);
    return lines.length ? lines : [""];
  };

  startPage();
  context.font = "16px system-ui, Arial, sans-serif";
  if (holidays.length === 0) {
    context.fillStyle = "#475467";
    context.fillText("No holidays match the selected filters.", margin + 12, cursorY + 36);
  }
  for (const holiday of holidays) {
    const date = holidayDateParts(holiday.date);
    const { typeLabel } = holidayTypeMeta(holiday.holidayType);
    const values = [
      formatDmy(holiday.date),
      date.weekday || "—",
      formatHolidayName(holiday.name),
      typeLabel,
      holiday.country ? countryName(holiday.country) : "—",
    ];
    const wrapped = values.map((value, index) =>
      wrapText(value, columns[index + 1] - columns[index] - 24),
    );
    const rowHeight = Math.max(54, ...wrapped.map((lines) => lines.length * 24 + 24));
    if (cursorY + rowHeight > pageHeight - margin) {
      startPage();
      context.font = "16px system-ui, Arial, sans-serif";
    }
    context.strokeStyle = "#e4e7ec";
    context.beginPath();
    context.moveTo(margin, cursorY + rowHeight);
    context.lineTo(pageWidth - margin, cursorY + rowHeight);
    context.stroke();
    context.fillStyle = "#1d2939";
    values.forEach((_, index) => {
      wrapped[index].forEach((line, lineIndex) => {
        context.fillText(line, columns[index] + 12, cursorY + 31 + lineIndex * 24);
      });
    });
    cursorY += rowHeight;
  }

  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  let byteLength = 0;
  const appendText = (value: string) => {
    const bytes = encoder.encode(value);
    chunks.push(bytes);
    byteLength += bytes.length;
  };
  const appendBytes = (value: Uint8Array) => {
    chunks.push(value);
    byteLength += value.length;
  };
  const objectOffsets: number[] = [0];
  appendText("%PDF-1.4\n");
  const objectCount = 2 + pages.length * 3;
  const pageRefs = pages.map((_, index) => `${3 + index * 3} 0 R`).join(" ");
  objectOffsets[1] = byteLength;
  appendText("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  objectOffsets[2] = byteLength;
  appendText(`2 0 obj\n<< /Type /Pages /Kids [${pageRefs}] /Count ${pages.length} >>\nendobj\n`);
  pages.forEach((page, index) => {
    const pageId = 3 + index * 3;
    const imageId = pageId + 1;
    const contentId = pageId + 2;
    const base64 = page.toDataURL("image/jpeg", 0.94).split(",")[1] || "";
    const imageBytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
    const content = "q\n612 0 0 792 0 0 cm\n/Im0 Do\nQ";
    objectOffsets[pageId] = byteLength;
    appendText(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im0 ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`,
    );
    objectOffsets[imageId] = byteLength;
    appendText(
      `${imageId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${pageWidth} /Height ${pageHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${imageBytes.length} >>\nstream\n`,
    );
    appendBytes(imageBytes);
    appendText("\nendstream\nendobj\n");
    objectOffsets[contentId] = byteLength;
    appendText(
      `${contentId} 0 obj\n<< /Length ${encoder.encode(content).length} >>\nstream\n${content}\nendstream\nendobj\n`,
    );
  });
  const xrefOffset = byteLength;
  appendText(`xref\n0 ${objectCount + 1}\n0000000000 65535 f \n`);
  for (let id = 1; id <= objectCount; id += 1) {
    appendText(`${String(objectOffsets[id]).padStart(10, "0")} 00000 n \n`);
  }
  appendText(
    `trailer\n<< /Size ${objectCount + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`,
  );
  const url = URL.createObjectURL(new Blob(chunks as BlobPart[], { type: "application/pdf" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `holidays-${year || "all-years"}.pdf`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
};

const holidayDateParts = (isoDate: string) => {
  const date = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(date.getTime())) {
    return { weekday: "", day: "", month: isoDate, year: "" };
  }
  return {
    weekday: date.toLocaleDateString("en-US", { weekday: "short" }),
    day: String(date.getDate()),
    month: date.toLocaleDateString("en-US", { month: "short" }),
    year: String(date.getFullYear()),
  };
};

const formatHolidayName = (raw: string) => {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const lettersOnly = trimmed.replace(/[^a-zA-Z]/g, "");
  if (
    !lettersOnly ||
    (lettersOnly !== lettersOnly.toUpperCase() && lettersOnly !== lettersOnly.toLowerCase())
  ) {
    return trimmed;
  }
  return trimmed
    .toLowerCase()
    .replace(/(^|[\s-])([a-z])/g, (_, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`);
};

const resetPhrase = (days: number | null) =>
  days !== null && days > 0 ? `every ${days} days` : "each leave year";

const shownResetDays = (row: LeaveType) => {
  if (row.nextResetIntervalDays !== undefined && row.nextResetIntervalDays !== null) {
    return row.nextResetIntervalDays === 0 ? null : row.nextResetIntervalDays;
  }
  return row.resetIntervalDays ?? null;
};

const allowanceLabel = (row: LeaveType) =>
  row.compOff
    ? `Comp off (valid ${row.compOffValidityDays ?? 90} days)`
    : row.annualAllowance > 0
      ? `${row.annualAllowance} days · ${resetPhrase(row.resetIntervalDays ?? null)}`
      : !row.paid
        ? "0 days"
        : "—";

const carryForwardLabel = (row: LeaveType) => {
  if (!row.carryForward) return "No";
  return typeof row.maxCarryForward === "number" ? `Yes (${row.maxCarryForward})` : "Yes";
};

const noticeDaysLabel = (days: number) => `${days} ${days === 1 ? "day" : "days"}`;

export default function OrgPoliciesPage({
  permissions,
  view = "leaves",
  employeeHolidaysOnly = false,
  embedded = false,
  leaveByEmailEnabled = false,
}: {
  permissions: string[];
  view?: PoliciesView;
  employeeHolidaysOnly?: boolean;
  /** Hide page hero when nested under another screen (e.g. Leave & Attendance Overview). */
  embedded?: boolean;
  leaveByEmailEnabled?: boolean;
}) {
  const location = useLocation();
  const entityName =
    membershipBySlug(
      readUser(),
      location.pathname.split("/").filter(Boolean)[0],
    )?.organization.name?.trim() ?? "";
  const { showError, showSuccess } = useAppSnackbar();
  const canEdit =
    !employeeHolidaysOnly &&
    (permissions.includes("leave.edit") ||
      permissions.includes("policies.configure") ||
      permissions.includes("knowledge.configure"));
  const canEditShifts =
    !employeeHolidaysOnly &&
    (permissions.includes("attendance.configure") ||
      permissions.includes("policies.configure") ||
      permissions.includes("knowledge.configure"));
  const visibleTabs: typeof TABS = employeeHolidaysOnly
    ? [TABS[1]!]
    : view === "all"
      ? TABS.filter((item) => {
          if (item.id === "shifts") return canEditShifts || canEdit;
          return canEdit || canEditShifts;
        })
      : view === "attendance"
        ? [TABS[2]!]
        : view === "holidays"
          ? [TABS[1]!]
          : view === "leaves-holidays"
            ? [TABS[0]!, TABS[1]!]
            : view === "configuration"
              ? TABS.filter((item) =>
                  item.id === "shifts"
                    ? canEditShifts
                    : item.id === "leave" || item.id === "holidays"
                      ? canEdit
                      : false,
                )
              : [TABS[0]!];
  const defaultTab: Tab = employeeHolidaysOnly
    ? "holidays"
    : view === "attendance"
      ? "shifts"
      : view === "holidays"
        ? "holidays"
        : view === "all" && !canEdit && canEditShifts
          ? "shifts"
          : view === "configuration" && !canEdit && canEditShifts
            ? "shifts"
            : "leave";
  const [tab, setTab] = useState<Tab>(defaultTab);
  const [loading, setLoading] = useState(true);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [shifts, setShifts] = useState<ShiftType[]>([]);
  const [holidayCalendars, setHolidayCalendars] = useState<AttachedHolidayCalendar[]>([]);
  const [leaveModal, setLeaveModal] = useState(false);
  const [editingLeaveId, setEditingLeaveId] = useState<string | null>(null);
  const [shiftModal, setShiftModal] = useState(false);
  const [editingShiftId, setEditingShiftId] = useState<string | null>(null);
  const [leaveForm, setLeaveForm] = useState<LeaveForm>(emptyLeave);
  const [leaveEmployeeTypes, setLeaveEmployeeTypes] = useState<LeaveEmployeeType[]>([]);
  const [employeeTypeDays, setEmployeeTypeDays] = useState<Record<string, string>>({});
  const [allowancesLoading, setAllowancesLoading] = useState(false);
  const [allowancesError, setAllowancesError] = useState(false);
  const allowanceRequest = useRef(0);
  const [shiftForm, setShiftForm] = useState<ShiftForm>(emptyShift);
  const [saving, setSaving] = useState(false);
  const [pendingDeleteLeave, setPendingDeleteLeave] = useState<LeaveType | null>(null);
  const [deletingLeave, setDeletingLeave] = useState(false);
  const [pendingLeaveStatus, setPendingLeaveStatus] = useState<LeaveType | null>(null);
  const [pendingShiftStatus, setPendingShiftStatus] = useState<ShiftType | null>(null);
  const [statusBusy, setStatusBusy] = useState(false);
  const [autoApproval, setAutoApproval] = useState(true);
  const [pendingAutoApproval, setPendingAutoApproval] = useState<boolean | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);

  const [holidaySearch, setHolidaySearch] = useState("");
  const [holidayYear, setHolidayYear] = useState(() => String(new Date().getFullYear()));
  const [selectedCountry, setSelectedCountry] = useState<string>("all");

  const availableHolidayYears = useMemo(() => {
    const years = new Set<string>();
    years.add(String(new Date().getFullYear()));
    for (const cal of holidayCalendars) {
      if (cal.year) years.add(String(cal.year));
      for (const h of cal.holidays ?? []) {
        if (h.date) years.add(h.date.slice(0, 4));
      }
    }
    return Array.from(years).toSorted().toReversed();
  }, [holidayCalendars]);

  const availableCountries = useMemo(() => {
    const map = new Map<string, number>();
    for (const cal of holidayCalendars) {
      if (cal.country) {
        const c = cal.country.toUpperCase();
        map.set(c, (map.get(c) ?? 0) + 1);
      }
    }
    return Array.from(map.entries())
      .map(([code, count]) => ({ code, count }))
      .sort((a, b) => a.code.localeCompare(b.code));
  }, [holidayCalendars]);

  useEffect(() => {
    if (
      selectedCountry === "all" &&
      availableCountries.length === 1 &&
      availableCountries[0]?.code
    ) {
      setSelectedCountry(availableCountries[0].code);
    }
  }, [availableCountries, selectedCountry]);

  const filteredHolidayCalendars = useMemo(() => {
    if (selectedCountry === "all") return holidayCalendars;
    return holidayCalendars.filter(
      (cal) => cal.country?.toUpperCase() === selectedCountry.toUpperCase(),
    );
  }, [holidayCalendars, selectedCountry]);

  const flatEmployeeHolidaysAll = useMemo(() => {
    return filteredHolidayCalendars.flatMap((calendar) =>
      (calendar.holidays ?? []).map((holiday) =>
        Object.assign({}, holiday, {
          calendarName: calendar.name,
          country: calendar.country,
        }),
      ),
    );
  }, [filteredHolidayCalendars]);

  const flatEmployeeHolidays = useMemo(() => {
    return flatEmployeeHolidaysAll
      .filter((h) => {
        const matchesYear = !holidayYear || h.date.startsWith(holidayYear);
        const query = holidaySearch.trim().toLowerCase();
        const matchesQuery =
          !query ||
          h.name.toLowerCase().includes(query) ||
          (h.holidayType || "").toLowerCase().includes(query) ||
          h.calendarName.toLowerCase().includes(query) ||
          (h.country && countryName(h.country).toLowerCase().includes(query));
        return matchesYear && matchesQuery;
      })
      .toSorted((a, b) => a.date.localeCompare(b.date));
  }, [flatEmployeeHolidaysAll, holidayYear, holidaySearch]);

  const load = async () => {
    if (employeeHolidaysOnly) {
      const calendarBody = await api<{ success: true; data: AttachedHolidayCalendar[] }>(
        "/api/org/holiday-calendars?includeHolidays=true",
      ).catch(() => ({ success: true as const, data: [] as AttachedHolidayCalendar[] }));
      setHolidayCalendars(calendarBody.data);
      setLeaveTypes([]);
      setShifts([]);
      return;
    }
    const [leaveBody, shiftBody, calendarBody, settingsBody] = await Promise.all([
      api<{ success: true; data: LeaveType[] }>("/api/org/policies/leave-types"),
      api<{ success: true; data: ShiftType[] }>("/api/org/policies/shift-types"),
      api<{ success: true; data: AttachedHolidayCalendar[] }>(
        "/api/org/holiday-calendars?includeHolidays=false",
      ).catch(() => ({ success: true as const, data: [] as AttachedHolidayCalendar[] })),
      api<{ success: true; data: { autoApproval: boolean } }>("/api/org/leave/settings").catch(
        () => ({ success: true as const, data: { autoApproval: true } }),
      ),
    ]);
    setLeaveTypes(leaveBody.data);
    setShifts(shiftBody.data);
    setHolidayCalendars(calendarBody.data);
    setAutoApproval(
      settingsBody?.data !== undefined ? Boolean(settingsBody.data.autoApproval) : true,
    );
  };

  useEffect(() => {
    setLoading(true);
    void load()
      .catch((err) =>
        showError(err instanceof Error ? err.message : "Could not load leave types and shifts."),
      )
      .finally(() => setLoading(false));
  }, [showError, employeeHolidaysOnly]);

  const handleToggleAutoApproval = async (nextValue: boolean) => {
    setAutoApproval(nextValue);
    setSavingSettings(true);
    try {
      const res = await api<{ success: true; data: { autoApproval: boolean } }>(
        "/api/org/leave/settings",
        {
          method: "PUT",
          body: JSON.stringify({ autoApproval: nextValue }),
        },
      );
      setAutoApproval(res.data.autoApproval);
      showSuccess(
        res.data.autoApproval
          ? "Leave auto-approval enabled. Employee requests will be approved upon submission."
          : "Leave auto-approval disabled. Employee requests will require manager review.",
      );
    } catch (err) {
      setAutoApproval(!nextValue);
      showError(err instanceof Error ? err.message : "Could not update auto-approval setting.");
    } finally {
      setSavingSettings(false);
    }
  };

  const loadEmployeeTypeDays = async (leaveTypeId?: string) => {
    const request = ++allowanceRequest.current;
    setAllowancesLoading(true);
    setAllowancesError(false);
    try {
      const result = await api<LeaveEmployeeTypeResponse>(
        `/api/org/leave-allowances/employee-types${leaveTypeId ? `?leaveTypeId=${encodeURIComponent(leaveTypeId)}` : ""}`,
      );
      if (request !== allowanceRequest.current) return;
      setLeaveEmployeeTypes(result.data.types);
      setEmployeeTypeDays(
        Object.fromEntries(result.data.overrides.map((row) => [row.scopeId, String(row.days)])),
      );
    } catch (err) {
      if (request !== allowanceRequest.current) return;
      setAllowancesError(true);
      showError(err instanceof Error ? err.message : "Could not load employee types.");
    } finally {
      if (request === allowanceRequest.current) setAllowancesLoading(false);
    }
  };

  const openCreateLeave = () => {
    setLeaveForm(emptyLeave());
    setEditingLeaveId(null);
    setLeaveModal(true);
    void loadEmployeeTypeDays();
  };

  const saveLeaveType = async () => {
    if (allowancesLoading || allowancesError) {
      showError("Load employee types before saving this leave type.");
      return;
    }
    const selectedDays = leaveForm.compOff ? [] : Object.entries(employeeTypeDays);
    if (selectedDays.some(([, value]) => !/^\d+$/.test(value) || Number(value) > 366)) {
      showError("Enter 0 to 366 days for each selected employee type.");
      return;
    }
    if (!leaveForm.name.trim() || !leaveForm.code.trim()) {
      showError("Name and code are required.");
      return;
    }
    let resetIntervalDays: number | null = null;
    if (!leaveForm.compOff && leaveForm.resetEvery === "days") {
      const days = Number.parseInt(leaveForm.resetEveryDays, 10);
      if (!Number.isInteger(days) || days < 1 || days > 366) {
        showError("Enter how many days each cycle lasts, from 1 to 366.");
        return;
      }
      resetIntervalDays = days;
    }
    setSaving(true);
    let policySaved = false;
    try {
      const payload = {
        name: leaveForm.name.trim(),
        code: leaveForm.code.trim().toUpperCase(),
        description: leaveForm.description.trim() || null,
        paid: leaveForm.paid,
        annualAllowance: leaveForm.compOff
          ? 0
          : Number.parseInt(leaveForm.annualAllowance, 10) || 0,
        minNoticeDays: Number.parseInt(leaveForm.minNoticeDays, 10) || 0,
        carryForward: leaveForm.compOff ? false : leaveForm.carryForward,
        maxCarryForward:
          leaveForm.carryForward && !leaveForm.compOff
            ? Number.parseInt(leaveForm.maxCarryForward, 10) || null
            : null,
        compOff: leaveForm.compOff,
        compOffValidityDays: Number.parseInt(leaveForm.compOffValidityDays, 10) || 90,
        negativeBalanceAllowed: leaveForm.negativeBalanceAllowed,
        halfDayAllowed: leaveForm.halfDayAllowed,
        resetIntervalDays: leaveForm.compOff ? null : resetIntervalDays,
      };
      const body = await api<{ success: true; data: LeaveType }>(
        editingLeaveId
          ? `/api/org/policies/leave-types/${editingLeaveId}`
          : "/api/org/policies/leave-types",
        {
          method: editingLeaveId ? "PATCH" : "POST",
          body: JSON.stringify(payload),
        },
      );
      policySaved = true;
      if (!editingLeaveId) setEditingLeaveId(body.data.id);
      setLeaveTypes((rows) => {
        const next = editingLeaveId
          ? rows.map((item) => (item.id === editingLeaveId ? body.data : item))
          : [...rows, body.data];
        return next.toSorted((a, b) => a.name.localeCompare(b.name));
      });
      await api(`/api/org/leave-allowances/leave-type/${body.data.id}/employee-types`, {
        method: "PUT",
        body: JSON.stringify({
          overrides: selectedDays.map(([employeeTypeId, days]) => ({
            employeeTypeId,
            days: Number(days),
          })),
        }),
      });
      setLeaveModal(false);
      setEditingLeaveId(null);
      setLeaveForm(emptyLeave());
      showSuccess(editingLeaveId ? "Leave type updated." : "Leave type created.");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not save leave type.";
      showError(
        policySaved
          ? `Leave type saved, but employee-type days were not: ${message} Retry Save.`
          : message,
      );
    } finally {
      setSaving(false);
    }
  };

  const openEditLeave = (row: LeaveType) => {
    setEditingLeaveId(row.id);
    setLeaveForm({
      name: row.name,
      code: row.code,
      description: row.description || "",
      paid: row.paid,
      annualAllowance: String(row.annualAllowance),
      minNoticeDays: String(row.minNoticeDays ?? 0),
      carryForward: row.carryForward,
      maxCarryForward: row.maxCarryForward !== null ? String(row.maxCarryForward) : "",
      negativeBalanceAllowed: row.negativeBalanceAllowed ?? false,
      halfDayAllowed: row.halfDayAllowed ?? true,
      compOff: row.compOff ?? false,
      compOffValidityDays: String(row.compOffValidityDays ?? 90),
      resetEvery: shownResetDays(row) ? "days" : "year",
      resetEveryDays: shownResetDays(row) ? String(shownResetDays(row)) : "30",
      currentResetIntervalDays: row.resetIntervalDays ?? null,
      hasPendingReset:
        row.nextResetIntervalDays !== undefined && row.nextResetIntervalDays !== null,
      pendingResetIntervalDays: row.nextResetIntervalDays ?? null,
    });
    setLeaveModal(true);
    void loadEmployeeTypeDays(row.id);
  };

  const deleteLeaveType = async () => {
    if (!pendingDeleteLeave || deletingLeave) {
      return;
    }
    const row = pendingDeleteLeave;
    setDeletingLeave(true);
    try {
      const body = await api<{ success: true; message?: string; data?: LeaveType }>(
        `/api/org/policies/leave-types/${row.id}`,
        { method: "DELETE" },
      );
      if (body.data?.status === "inactive") {
        setLeaveTypes((rows) => rows.map((item) => (item.id === row.id ? body.data! : item)));
        showSuccess(body.message || "Leave type deactivated.");
      } else {
        setLeaveTypes((rows) => rows.filter((item) => item.id !== row.id));
        showSuccess(body.message || "Leave type deleted.");
      }
      setPendingDeleteLeave(null);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not delete leave type.");
    } finally {
      setDeletingLeave(false);
    }
  };

  const toggleLeaveStatus = async (row: LeaveType) => {
    const next = row.status === "active" ? "inactive" : "active";
    setStatusBusy(true);
    try {
      const body = await api<{ success: true; data: LeaveType }>(
        `/api/org/policies/leave-types/${row.id}`,
        { method: "PATCH", body: JSON.stringify({ status: next }) },
      );
      setLeaveTypes((rows) => rows.map((item) => (item.id === row.id ? body.data : item)));
      showSuccess(next === "inactive" ? "Leave type deactivated." : "Leave type reactivated.");
      setPendingLeaveStatus(null);
      if (editingLeaveId === row.id) {
        setLeaveModal(false);
        setEditingLeaveId(null);
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not update leave type.");
    } finally {
      setStatusBusy(false);
    }
  };

  const openCreateShift = () => {
    setShiftForm(emptyShift());
    setEditingShiftId(null);
    setShiftModal(true);
  };

  const openEditShift = (row: ShiftType) => {
    setEditingShiftId(row.id);
    setShiftForm({
      name: row.name,
      code: row.code,
      startTime: row.startTime,
      endTime: row.endTime,
      breakMinutes: String(row.breakMinutes),
      workingDays: row.workingDays,
    });
    setShiftModal(true);
  };

  const saveShift = async () => {
    if (!shiftForm.name.trim() || !shiftForm.code.trim()) {
      showError("Name and code are required.");
      return;
    }
    if (!shiftForm.workingDays.length) {
      showError("Select at least one working day.");
      return;
    }
    const shiftValidationError = validateShiftFormInput(shifts, shiftForm, editingShiftId);
    if (shiftValidationError) {
      showError(shiftValidationError);
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: shiftForm.name.trim(),
        code: shiftForm.code.trim().toUpperCase(),
        startTime: shiftForm.startTime,
        endTime: shiftForm.endTime,
        workingDays: shiftForm.workingDays,
        breakMinutes: Number.parseInt(shiftForm.breakMinutes, 10) || 0,
      };
      const body = await api<{ success: true; data: ShiftType }>(
        editingShiftId
          ? `/api/org/policies/shift-types/${editingShiftId}`
          : "/api/org/policies/shift-types",
        {
          method: editingShiftId ? "PATCH" : "POST",
          body: JSON.stringify(payload),
        },
      );
      setShifts((rows) => {
        const next = editingShiftId
          ? rows.map((item) => (item.id === editingShiftId ? body.data : item))
          : [...rows, body.data];
        return next.toSorted((a, b) => a.name.localeCompare(b.name));
      });
      setShiftModal(false);
      setEditingShiftId(null);
      setShiftForm(emptyShift());
      showSuccess(editingShiftId ? "Shift type updated." : "Shift type created.");
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not save shift.");
    } finally {
      setSaving(false);
    }
  };

  const toggleShiftStatus = async (row: ShiftType) => {
    const next = row.status === "active" ? "inactive" : "active";
    setStatusBusy(true);
    try {
      const body = await api<{ success: true; data: ShiftType }>(
        `/api/org/policies/shift-types/${row.id}`,
        { method: "PATCH", body: JSON.stringify({ status: next }) },
      );
      setShifts((rows) => rows.map((item) => (item.id === row.id ? body.data : item)));
      showSuccess(next === "inactive" ? "Shift deactivated." : "Shift reactivated.");
      setPendingShiftStatus(null);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not update shift.");
    } finally {
      setStatusBusy(false);
    }
  };

  const toggleWorkingDay = (day: number) => {
    setShiftForm((current) => ({
      ...current,
      workingDays: current.workingDays.includes(day)
        ? current.workingDays.filter((value) => value !== day)
        : [...current.workingDays, day].toSorted((a, b) => a - b),
    }));
  };

  return (
    <div
      className={`org-stack policies-page${employeeHolidaysOnly ? " hol-employee-page" : ""}${
        embedded ? " is-embedded" : ""
      }${embedded && view === "configuration" ? " is-config" : ""}`}
    >
      {employeeHolidaysOnly ? null : embedded ? null : (
        <header className="policies-hero">
          <div className="policies-hero-icon" aria-hidden>
            <CalendarClock size={20} strokeWidth={2} />
          </div>
          <div className="policies-hero-copy">
            <h1>
              {view === "all"
                ? "Policies"
                : view === "attendance"
                  ? "Shifts"
                  : view === "holidays"
                    ? "Holiday Calendars"
                    : "Leave Types"}
            </h1>
            <p className="lede">
              {view === "all"
                ? "Leave types and shift rules are Entity-level (local labor rules). Holiday calendars are Organization-level and attached from the platform."
                : view === "attendance"
                  ? "Entity-level shift rules (working hours, overtime, late marks). Configure per entity — rules differ by country."
                  : view === "holidays"
                    ? "Organization-level calendars managed in superadmin and attached to this entity."
                    : "Leave types are Entity-level. Configure paid/unpaid rules and allowances for this entity."}
            </p>
          </div>
        </header>
      )}

      {embedded && view === "configuration" ? (
        <header className="la-config-head">
          <div>
            <h2>Configuration</h2>
            <p>Manage leave types and shift definitions for your organisation.</p>
          </div>
        </header>
      ) : null}

      {embedded && view === "configuration" && leaveByEmailEnabled ? (
        <LeaveEmailScheduleCard canEdit={canEdit} />
      ) : null}

      {employeeHolidaysOnly ? null : embedded && view === "configuration" ? (
        <div className="la-config-toolbar">
          <div className="policies-tabs" role="tablist" aria-label="Configuration sections">
            {visibleTabs.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === item.id}
                  className={`policies-tab${tab === item.id ? " is-active" : ""}`}
                  onClick={() => setTab(item.id)}
                >
                  <Icon size={16} strokeWidth={2} aria-hidden />
                  {item.label}
                </button>
              );
            })}
          </div>
          {tab === "leave" && canEdit ? (
            <Button type="button" onClick={openCreateLeave}>
              <Plus size={16} strokeWidth={2.2} aria-hidden />
              Add Leave Type
            </Button>
          ) : tab === "shifts" && canEditShifts ? (
            <Button type="button" onClick={openCreateShift}>
              <Plus size={16} strokeWidth={2.2} aria-hidden />
              Add Shift Type
            </Button>
          ) : null}
        </div>
      ) : visibleTabs.length <= 1 ? null : (
        <div className="policies-tabs" role="tablist" aria-label="Policies sections">
          {visibleTabs.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                className={`policies-tab${tab === item.id ? " is-active" : ""}`}
                onClick={() => setTab(item.id)}
              >
                <Icon size={16} strokeWidth={2} aria-hidden />
                {item.label}
              </button>
            );
          })}
        </div>
      )}

      {tab === "leave" ? (
        <>
          <div className="leave-auto-approval-card">
            <div className="leave-auto-approval-content">
              <div className="leave-auto-approval-header">
                <div className="leave-auto-approval-title">
                  <CircleCheck size={18} className="leave-auto-approval-icon" aria-hidden />
                  <h3>Leave Auto-Approval</h3>
                  <span className={`policies-badge ${autoApproval ? "is-paid" : "is-unpaid"}`}>
                    {autoApproval ? "Active" : "Disabled"}
                  </span>
                </div>
                <p className="leave-auto-approval-desc">
                  When enabled, employee leave requests are approved automatically upon submission.
                  All designated approvers and managers still receive notifications as usual.
                </p>
              </div>
              {canEdit ? (
                <label className="reim-toggle-row leave-auto-approval-switch-wrap">
                  <span className="reim-switch">
                    <input
                      type="checkbox"
                      role="switch"
                      aria-checked={autoApproval}
                      checked={autoApproval}
                      disabled={savingSettings || loading}
                      onChange={(e) => setPendingAutoApproval(e.target.checked)}
                    />
                    <span className="reim-slider" />
                  </span>
                  <span className="reim-toggle-text">
                    <span className="reim-toggle-title">
                      {autoApproval ? "Auto-approval (On)" : "Auto-approval (Off)"}
                    </span>
                    <span className="reim-toggle-sub">
                      {autoApproval ? "Instant approval" : "Requires manager review"}
                    </span>
                  </span>
                </label>
              ) : null}
            </div>
          </div>

          <section className="card policies-card">
            <div className="policies-card-head">
              <div className="policies-card-title">
                <h2>Leave types</h2>
                <span>{configuredLabel(leaveTypes.length)}</span>
              </div>
              {canEdit && !(embedded && view === "configuration") ? (
                <Button type="button" onClick={openCreateLeave}>
                  <Plus size={16} strokeWidth={2.2} aria-hidden />
                  Add leave type
                </Button>
              ) : null}
            </div>
            {loading ? (
              <PoliciesSkeleton columns={canEdit ? 8 : 7} label="Loading leave types" />
            ) : leaveTypes.length ? (
              <PagedTable items={leaveTypes} itemLabel="leave types" showSinglePage>
                {(rows) => (
                  <table className="data-table policies-table">
                    <thead>
                      <tr>
                        <th>Leave type</th>
                        <th>Code</th>
                        <th>Paid / Unpaid</th>
                        <th className="is-numeric">Policy days</th>
                        <th className="is-numeric">Min. notice</th>
                        <th className="is-numeric">Carry-forward</th>
                        <th>Status</th>
                        {canEdit ? <th className="is-actions">Actions</th> : null}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row) => (
                        <tr
                          key={row.id}
                          className={row.status !== "active" ? "is-muted-row" : undefined}
                        >
                          <td className="is-strong">{row.name}</td>
                          <td className="is-muted-cell">{row.code}</td>
                          <td>
                            <span
                              className={`policies-badge${row.paid ? " is-paid" : " is-unpaid"}`}
                            >
                              {row.paid ? "Paid" : "Unpaid"}
                            </span>
                          </td>
                          <td className="is-numeric is-muted-cell">{allowanceLabel(row)}</td>
                          <td className="is-numeric is-muted-cell">
                            {row.minNoticeDays ? noticeDaysLabel(row.minNoticeDays) : "—"}
                          </td>
                          <td className="is-numeric is-muted-cell">{carryForwardLabel(row)}</td>
                          <td>
                            <StatusPill active={row.status === "active"} />
                          </td>
                          {canEdit ? (
                            <td className="is-actions">
                              <div className="policies-row-actions">
                                <button
                                  type="button"
                                  className="la-text-action"
                                  onClick={() => openEditLeave(row)}
                                >
                                  Edit
                                </button>
                                <IconAction
                                  danger
                                  label={`Delete ${row.name}`}
                                  onClick={() => setPendingDeleteLeave(row)}
                                >
                                  <Trash2 size={16} strokeWidth={2} />
                                </IconAction>
                              </div>
                            </td>
                          ) : null}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </PagedTable>
            ) : (
              <div className="policies-empty">
                <CalendarOff size={32} strokeWidth={1.6} aria-hidden />
                <div>
                  <h3>No leave types yet</h3>
                  <p>Create your first leave type to start managing time off.</p>
                </div>
                {canEdit ? (
                  <Button type="button" onClick={openCreateLeave}>
                    <Plus size={16} strokeWidth={2.2} aria-hidden />
                    Add leave type
                  </Button>
                ) : null}
              </div>
            )}
          </section>
        </>
      ) : null}

      {tab === "holidays" && employeeHolidaysOnly ? (
        <section className="hol-page" aria-label="Holidays">
          <div className="hol-title-section">
            <h1 className="hol-heading">Holidays</h1>
            <p className="hol-subheading">Public and company holidays for your entity.</p>
          </div>

          <div className="hol-table-card">
            {/* Tabs and Filters Row */}
            <div className="hol-filters-row">
              {/* Search-Input (Figma: Fixed 451px, Height: 38px, Radius: 8px, Border: 1px #E5E7EB, Gap: 8px) */}
              <SearchField
                containerClassName="hol-search-container"

                type="text"
                placeholder="Search holidays"
                value={holidaySearch}
                onChange={(e) => setHolidaySearch(e.target.value)}
                className="hol-figma-search-input"
                aria-label="Search holidays"
              />

              <div className="hol-controls-right">
                {/* Frame 427319924: Country group (Figma: Hug 205px, Height 38px, Gap 17px) */}
                <div className="hol-country-group">
                  <span className="hol-label">Country</span>
                  <Select
                    className="hol-select hol-country-select"
                    menuClassName="hol-select-menu"
                    value={
                      selectedCountry === "all" && availableCountries.length === 1
                        ? availableCountries[0]?.code || "all"
                        : selectedCountry
                    }
                    onChange={setSelectedCountry}
                    options={
                      availableCountries.length === 1
                        ? availableCountries.map(({ code }) => ({
                            value: code,
                            label: countryName(code),
                          }))
                        : [
                            { value: "all", label: "All Countries" },
                            ...availableCountries.map(({ code }) => ({
                              value: code,
                              label: countryName(code),
                            })),
                          ]
                    }
                    aria-label="Filter by country"
                  />
                </div>

                {/* Year group (Figma: Width 156px, Height 38px, Gap 10px) */}
                <div className="hol-year-group">
                  <span className="hol-label">Year</span>
                  <Select
                    className="hol-select hol-year-select"
                    menuClassName="hol-select-menu"
                    value={holidayYear}
                    onChange={setHolidayYear}
                    options={availableHolidayYears.map((y) => ({
                      value: y,
                      label: y,
                    }))}
                    leadingIcon={<CalendarDays size={14} className="hol-cal-icon" />}
                    aria-label="Filter by year"
                  />
                </div>

                {!loading && flatEmployeeHolidays.length > 0 ? (
                  <button
                    type="button"
                    className="btn-primary hol-download-btn"
                    onClick={() =>
                      downloadHolidayCalendar(flatEmployeeHolidays, holidayYear, entityName)
                    }
                  >
                    Download PDF
                  </button>
                ) : null}
              </div>
            </div>

            {/* Table */}
            {loading ? (
              <PoliciesSkeleton columns={5} label="Loading holidays" />
            ) : flatEmployeeHolidays.length ? (
              <PagedTable
                items={flatEmployeeHolidays}
                resetKey={`${holidayYear}:${holidaySearch}`}
                itemLabel="holidays"
                className="hol-table-container"
              >
                {(rows) => (
                  <table className="hol-figma-table">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Day</th>
                        <th>Holiday name</th>
                        <th>Type</th>
                        <th>Country</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row) => {
                        const { isPublic, typeLabel } = holidayTypeMeta(row.holidayType);
                        const date = holidayDateParts(row.date);
                        const displayTitle = formatHolidayName(row.name);
                        return (
                          <tr key={row.id}>
                            <td className="hol-col-date">
                              <time dateTime={row.date}>{formatDmy(row.date)}</time>
                            </td>
                            <td className="hol-col-day">{date.weekday}</td>
                            <td className="hol-col-name">{displayTitle}</td>
                            <td className="hol-col-type">
                              <span
                                className={`hol-badge ${
                                  isPublic
                                    ? "hol-badge-public"
                                    : typeLabel === "Company"
                                      ? "hol-badge-company"
                                      : "hol-badge-optional"
                                }`}
                              >
                                {typeLabel}
                              </span>
                            </td>
                            <td className="hol-col-country">
                              {row.country ? countryName(row.country) : "—"}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </PagedTable>
            ) : (
              <div className="hol-empty-state">
                <CalendarDays size={32} strokeWidth={1.6} className="hol-empty-icon" aria-hidden />
                <h3>No holidays listed</h3>
                <p>
                  {holidaySearch
                    ? "No holidays match your search."
                    : flatEmployeeHolidaysAll.length
                      ? `No holidays in ${holidayYear}.`
                      : "Your entity has not published holiday dates yet."}
                </p>
              </div>
            )}
          </div>
        </section>
      ) : tab === "holidays" ? (
        <section className="card policies-card">
          <div className="policies-card-head">
            <div className="policies-card-title">
              <h2>Holiday calendars</h2>
              <span>{configuredLabel(filteredHolidayCalendars.length)}</span>
            </div>
          </div>

          <p className="hint" style={{ marginTop: 0 }}>
            Organization-level calendars attached from superadmin.
          </p>

          {availableCountries.length > 1 ? (
            <div
              className="holiday-country-bar"
              role="tablist"
              aria-label="Filter calendars by country"
              style={{
                display: "flex",
                alignItems: "center",
                gap: "0.5rem",
                marginBottom: "1rem",
                flexWrap: "wrap",
              }}
            >
              <span className="hint" style={{ margin: 0, fontWeight: 600 }}>
                Country:
              </span>
              <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
                <button
                  type="button"
                  className={`people-tab-pill${selectedCountry === "all" ? " is-active" : ""}`}
                  onClick={() => setSelectedCountry("all")}
                >
                  All Countries ({holidayCalendars.length})
                </button>
                {availableCountries.map(({ code, count }) => (
                  <button
                    key={code}
                    type="button"
                    className={`people-tab-pill${selectedCountry === code ? " is-active" : ""}`}
                    onClick={() => setSelectedCountry(code)}
                  >
                    {countryName(code)} ({count})
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {loading ? (
            <PoliciesSkeleton columns={5} label="Loading holiday calendars" />
          ) : filteredHolidayCalendars.length ? (
            <PagedTable
              items={filteredHolidayCalendars}
              resetKey={selectedCountry}
              itemLabel="calendars"
              showSinglePage
            >
              {(rows) => (
                <table className="data-table policies-table">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Country</th>
                      <th>Year</th>
                      <th>Status</th>
                      <th>Default</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.id}>
                        <td className="is-strong">{row.name}</td>
                        <td>
                          <span className="policy-badge is-active">
                            {row.country} • {countryName(row.country)}
                          </span>
                        </td>
                        <td className="is-muted-cell">{row.year}</td>
                        <td>
                          <StatusPill active={row.status === "active"} />
                        </td>
                        <td className="is-muted-cell">{row.isDefault ? "Yes" : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </PagedTable>
          ) : (
            <div className="policies-empty">
              <CalendarDays size={32} strokeWidth={1.6} aria-hidden />
              <div>
                <h3>No holiday calendars attached</h3>
                <p>
                  {selectedCountry !== "all"
                    ? `No holiday calendars attached for ${countryName(selectedCountry)}.`
                    : "Attach calendars from superadmin → Entities → Manage."}
                </p>
              </div>
            </div>
          )}
        </section>
      ) : null}

      {tab === "shifts" && shifts.length ? (
        <EmployeeTypeShifts shifts={shifts} canEdit={canEditShifts} />
      ) : null}

      {tab === "shifts" ? (
        <section className="card policies-card">
          <div className="policies-card-head">
            <div className="policies-card-title">
              <h2>Shift types</h2>
              <span>{configuredLabel(shifts.length)}</span>
            </div>
            {canEditShifts && !(embedded && view === "configuration") ? (
              <Button type="button" onClick={openCreateShift}>
                <Plus size={16} strokeWidth={2.2} aria-hidden />
                Add shift type
              </Button>
            ) : null}
          </div>
          {loading ? (
            <PoliciesSkeleton columns={canEditShifts ? 7 : 6} label="Loading shift types" />
          ) : shifts.length ? (
            <PagedTable items={shifts} itemLabel="shift types" showSinglePage>
              {(rows) => (
                <table className="data-table policies-table">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Code</th>
                      <th>Hours</th>
                      <th>Working days</th>
                      <th className="is-numeric">Break</th>
                      <th>Status</th>
                      {canEditShifts ? <th className="is-actions">Actions</th> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr
                        key={row.id}
                        className={row.status !== "active" ? "is-muted-row" : undefined}
                      >
                        <td className="is-strong">{row.name}</td>
                        <td className="is-muted-cell">{row.code}</td>
                        <td className="is-muted-cell">
                          {formatShiftTime(row.startTime)} – {formatShiftTime(row.endTime)}
                        </td>
                        <td>{formatWorkingDays(row.workingDays)}</td>
                        <td className="is-numeric is-muted-cell">{row.breakMinutes} min</td>
                        <td>
                          <StatusPill active={row.status === "active"} />
                        </td>
                        {canEditShifts ? (
                          <td className="is-actions">
                            <div className="policies-row-actions">
                              <IconAction
                                label={`Edit ${row.name}`}
                                onClick={() => openEditShift(row)}
                              >
                                <Pencil size={16} strokeWidth={2} />
                              </IconAction>
                              <IconAction
                                label={
                                  row.status === "active"
                                    ? `Deactivate ${row.name}`
                                    : `Reactivate ${row.name}`
                                }
                                onClick={() => setPendingShiftStatus(row)}
                              >
                                {row.status === "active" ? (
                                  <Ban size={16} strokeWidth={2} />
                                ) : (
                                  <CircleCheck size={16} strokeWidth={2} />
                                )}
                              </IconAction>
                            </div>
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </PagedTable>
          ) : (
            <div className="policies-empty">
              <Clock3 size={32} strokeWidth={1.6} aria-hidden />
              <div>
                <h3>No shift types yet</h3>
                <p>Define standard working hours and break times for attendance.</p>
              </div>
              {canEditShifts ? (
                <Button type="button" onClick={openCreateShift}>
                  <Plus size={16} strokeWidth={2.2} aria-hidden />
                  Add shift type
                </Button>
              ) : null}
            </div>
          )}
        </section>
      ) : null}

      <FormModal
        className="leave-type-modal"
        portal
        open={leaveModal}
        title={editingLeaveId ? "Edit leave type" : "Add leave type"}
        description="Employees will request leave against these types."
        busy={saving || statusBusy}
        submitLabel={editingLeaveId ? "Save leave type" : "Create leave type"}
        extraActions={(() => {
          const editingLeaveRow = editingLeaveId
            ? leaveTypes.find((item) => item.id === editingLeaveId)
            : null;
          if (!editingLeaveRow) return null;
          return editingLeaveRow.status === "active" ? (
            <Button
              type="button"
              variant="ghost"
              className="is-danger"
              disabled={saving || statusBusy}
              onClick={() => setPendingLeaveStatus(editingLeaveRow)}
            >
              Deactivate
            </Button>
          ) : (
            <Button
              type="button"
              variant="ghost"
              disabled={saving || statusBusy}
              onClick={() => setPendingLeaveStatus(editingLeaveRow)}
            >
              Activate
            </Button>
          );
        })()}
        onClose={() => {
          if (!saving) {
            allowanceRequest.current += 1;
            setLeaveModal(false);
            setEditingLeaveId(null);
          }
        }}
        onSubmit={saveLeaveType}
      >
        <div className="leave-type-section">
          <div className="grid-2">
            <label>
              Name
              <input
                value={leaveForm.name}
                onChange={(event) =>
                  setLeaveForm((current) => ({
                    ...current,
                    name: event.target.value,
                    code: current.code || event.target.value.slice(0, 3).toUpperCase(),
                  }))
                }
                placeholder="Sick leave"
                required
              />
            </label>
            <label>
              Code
              <input
                value={leaveForm.code}
                onChange={(event) =>
                  setLeaveForm((current) => ({
                    ...current,
                    code: event.target.value.toUpperCase(),
                  }))
                }
                placeholder="SL"
                required
              />
            </label>
          </div>
          <label>
            Description
            <input
              value={leaveForm.description}
              onChange={(event) =>
                setLeaveForm((current) => ({ ...current, description: event.target.value }))
              }
              placeholder="Optional"
            />
          </label>
        </div>
        <div className="leave-type-section">
          <div className="grid-2">
            <label>
              Policy days each cycle
              <input
                type="number"
                min={0}
                max={366}
                value={leaveForm.compOff ? "0" : leaveForm.annualAllowance}
                disabled={leaveForm.compOff}
                onChange={(event) =>
                  setLeaveForm((current) => ({ ...current, annualAllowance: event.target.value }))
                }
                required={!leaveForm.compOff}
              />
              <span className="field-help">
                Employee balances use the days assigned under Employee Types or Job Titles. This
                policy value does not grant leave by itself.
              </span>
            </label>
            <label>
              Resets every
              <Select
                id="leave-reset-every"
                value={leaveForm.compOff ? "year" : leaveForm.resetEvery}
                disabled={leaveForm.compOff}
                onChange={(value) =>
                  setLeaveForm((current) => ({
                    ...current,
                    resetEvery: value === "days" ? "days" : "year",
                  }))
                }
                options={[
                  { value: "year", label: "Each leave year" },
                  { value: "days", label: "Every N days" },
                ]}
              />
              <span className="field-help">
                Unused days reset at the next cycle unless carry forward is on. For example, 12 days
                every 30 days grants 12 days on the joining date and again 30 days later.
              </span>
              {leaveForm.hasPendingReset && !leaveForm.compOff ? (
                <span className="field-help">
                  Currently {resetPhrase(leaveForm.currentResetIntervalDays)}. Changes to{" "}
                  {resetPhrase(
                    leaveForm.pendingResetIntervalDays === 0
                      ? null
                      : leaveForm.pendingResetIntervalDays,
                  )}{" "}
                  at the next reset.
                </span>
              ) : null}
            </label>
          </div>
          <div className="grid-2">
            {leaveForm.resetEvery === "days" && !leaveForm.compOff ? (
              <label>
                Number of days
                <input
                  type="number"
                  min={1}
                  max={366}
                  value={leaveForm.resetEveryDays}
                  onChange={(event) =>
                    setLeaveForm((current) => ({
                      ...current,
                      resetEveryDays: event.target.value,
                    }))
                  }
                  required
                />
              </label>
            ) : null}
            <label>
              Minimum notice (days in advance)
              <input
                type="number"
                min={0}
                max={366}
                value={leaveForm.minNoticeDays}
                onChange={(event) =>
                  setLeaveForm((current) => ({ ...current, minNoticeDays: event.target.value }))
                }
                placeholder="0"
              />
            </label>
          </div>
        </div>
        <div className="leave-type-section leave-type-applicability">
          <div>
            <h3>Applicable employee types</h3>
            <p className="field-help">
              Select the employee types that receive this leave and set their days per cycle. Job
              title leave days can still override these values.
            </p>
          </div>
          {leaveForm.compOff ? (
            <p className="field-help">
              Comp off is earned from approved requests; it has no assigned days.
            </p>
          ) : allowancesLoading ? (
            <p className="field-help" role="status">
              Loading employee types…
            </p>
          ) : allowancesError ? (
            <Button
              type="button"
              variant="ghost"
              onClick={() => void loadEmployeeTypeDays(editingLeaveId ?? undefined)}
            >
              Retry loading employee types
            </Button>
          ) : leaveEmployeeTypes.length === 0 ? (
            <p className="field-help">No employee types are available for this organization.</p>
          ) : (
            <div className="leave-type-employee-list">
              {leaveEmployeeTypes.map((type) => {
                const selected = Object.hasOwn(employeeTypeDays, type.id);
                return (
                  <div className="leave-type-employee-row" key={type.id}>
                    <label className="checkbox-row">
                      <input
                        type="checkbox"
                        checked={selected}
                        onChange={(event) =>
                          setEmployeeTypeDays((current) => {
                            const next = { ...current };
                            if (event.target.checked) next[type.id] = "0";
                            else delete next[type.id];
                            return next;
                          })
                        }
                      />
                      <span>{type.name}</span>
                    </label>
                    {selected ? (
                      <label className="leave-type-employee-days">
                        <span>Days</span>
                        <input
                          type="number"
                          min={0}
                          max={366}
                          step={1}
                          value={employeeTypeDays[type.id] ?? ""}
                          onChange={(event) =>
                            setEmployeeTypeDays((current) => ({
                              ...current,
                              [type.id]: event.target.value,
                            }))
                          }
                          aria-label={`${type.name} leave days`}
                          required
                        />
                      </label>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>
        <div className="leave-type-choices">
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={leaveForm.compOff}
              onChange={(event) =>
                setLeaveForm((current) => ({
                  ...current,
                  compOff: event.target.checked,
                  carryForward: event.target.checked ? false : current.carryForward,
                }))
              }
            />
            Comp off: balance comes only from approved comp-off requests
          </label>
          {leaveForm.compOff ? (
            <label className="leave-type-follow">
              <span>
                Comp off valid for (days after the day worked)
                <span className="req">*</span>
              </span>
              <input
                type="number"
                min={1}
                max={366}
                value={leaveForm.compOffValidityDays}
                onChange={(event) =>
                  setLeaveForm((current) => ({
                    ...current,
                    compOffValidityDays: event.target.value,
                  }))
                }
                required
              />
            </label>
          ) : null}
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={leaveForm.paid}
              onChange={(event) =>
                setLeaveForm((current) => ({ ...current, paid: event.target.checked }))
              }
            />
            Paid leave
          </label>
          {leaveForm.compOff ? null : (
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={leaveForm.carryForward}
                onChange={(event) =>
                  setLeaveForm((current) => ({ ...current, carryForward: event.target.checked }))
                }
              />
              Allow carry forward to the next cycle
            </label>
          )}
          {leaveForm.carryForward && !leaveForm.compOff ? (
            <label className="leave-type-follow">
              <span>Max carry forward (days)</span>
              <input
                type="number"
                min={0}
                max={366}
                value={leaveForm.maxCarryForward}
                onChange={(event) =>
                  setLeaveForm((current) => ({ ...current, maxCarryForward: event.target.value }))
                }
              />
            </label>
          ) : null}
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={leaveForm.halfDayAllowed}
              onChange={(event) =>
                setLeaveForm((current) => ({ ...current, halfDayAllowed: event.target.checked }))
              }
            />
            Allow half-day requests
          </label>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={leaveForm.negativeBalanceAllowed}
              onChange={(event) =>
                setLeaveForm((current) => ({
                  ...current,
                  negativeBalanceAllowed: event.target.checked,
                }))
              }
            />
            Allow negative balance
          </label>
        </div>
      </FormModal>

      <FormModal
        open={shiftModal}
        title={editingShiftId ? "Edit shift type" : "Add shift type"}
        description="Standard hours used for attendance rules."
        busy={saving}
        submitLabel={editingShiftId ? "Save shift" : "Create shift"}
        onClose={() => {
          if (!saving) {
            setShiftModal(false);
            setEditingShiftId(null);
          }
        }}
        onSubmit={saveShift}
      >
        <div className="grid-2">
          <label>
            Name
            <input
              value={shiftForm.name}
              onChange={(event) =>
                setShiftForm((current) => ({
                  ...current,
                  name: event.target.value,
                  code: current.code || event.target.value.slice(0, 3).toUpperCase(),
                }))
              }
              placeholder="General shift"
              required
            />
          </label>
          <label>
            Code
            <input
              value={shiftForm.code}
              onChange={(event) =>
                setShiftForm((current) => ({ ...current, code: event.target.value.toUpperCase() }))
              }
              required
            />
          </label>
        </div>
        <div className="grid-2">
          <TimeField
            label={
              <>
                Start time{" "}
                <span className="req" aria-hidden="true">
                  *
                </span>
              </>
            }
            value={shiftForm.startTime}
            onChange={(startTime) => setShiftForm((current) => ({ ...current, startTime }))}
            required
          />
          <TimeField
            label={
              <>
                End time{" "}
                <span className="req" aria-hidden="true">
                  *
                </span>
              </>
            }
            value={shiftForm.endTime}
            onChange={(endTime) => setShiftForm((current) => ({ ...current, endTime }))}
            required
          />
        </div>
        {shiftForm.endTime && shiftForm.startTime && shiftForm.endTime < shiftForm.startTime ? (
          <p className="muted">Overnight shift — end time is on the next calendar day.</p>
        ) : null}
        <label>
          Break (minutes)
          <input
            type="number"
            min={0}
            max={480}
            value={shiftForm.breakMinutes}
            onChange={(event) =>
              setShiftForm((current) => ({ ...current, breakMinutes: event.target.value }))
            }
          />
        </label>
        <div className="working-days-fieldset">
          <p className="working-days-heading">Working days</p>
          <div className="working-days-grid">
            {WEEKDAYS.map((day) => (
              <label key={day.value} className="checkbox-row">
                <input
                  type="checkbox"
                  checked={shiftForm.workingDays.includes(day.value)}
                  onChange={() => toggleWorkingDay(day.value)}
                />
                {day.label}
              </label>
            ))}
          </div>
        </div>
      </FormModal>

      <ConfirmDialog
        open={pendingAutoApproval !== null}
        title={pendingAutoApproval ? "Enable leave auto-approval?" : "Disable leave auto-approval?"}
        description={
          pendingAutoApproval
            ? "New leave requests will be automatically approved upon submission without requiring manager review."
            : "New leave requests will require manager review and approval before being granted."
        }
        confirmLabel={pendingAutoApproval ? "Turn On" : "Turn Off"}
        danger={Boolean(pendingAutoApproval)}
        busy={savingSettings}
        onClose={() => !savingSettings && setPendingAutoApproval(null)}
        onConfirm={() => {
          if (pendingAutoApproval !== null) {
            const next = pendingAutoApproval;
            setPendingAutoApproval(null);
            void handleToggleAutoApproval(next);
          }
        }}
      />
      <ConfirmDialog
        open={Boolean(pendingDeleteLeave)}
        title="Remove leave type?"
        description={
          pendingDeleteLeave
            ? `Remove “${pendingDeleteLeave.name}”? If it is already used by requests or balances, it will be deactivated instead of deleted.`
            : undefined
        }
        confirmLabel="Remove leave type"
        danger
        busy={deletingLeave}
        onClose={() => !deletingLeave && setPendingDeleteLeave(null)}
        onConfirm={() => void deleteLeaveType()}
      />
      <ConfirmDialog
        open={Boolean(pendingLeaveStatus)}
        title={
          pendingLeaveStatus?.status === "active"
            ? "Deactivate leave type?"
            : "Activate leave type?"
        }
        description={
          pendingLeaveStatus
            ? pendingLeaveStatus.status === "active"
              ? `${pendingLeaveStatus.name} will be hidden from new leave requests.`
              : `${pendingLeaveStatus.name} will be available for leave requests again.`
            : undefined
        }
        confirmLabel={pendingLeaveStatus?.status === "active" ? "Deactivate" : "Activate"}
        danger={pendingLeaveStatus?.status === "active"}
        busy={statusBusy}
        onClose={() => !statusBusy && setPendingLeaveStatus(null)}
        onConfirm={() => {
          if (pendingLeaveStatus) void toggleLeaveStatus(pendingLeaveStatus);
        }}
      />
      <ConfirmDialog
        open={Boolean(pendingShiftStatus)}
        title={pendingShiftStatus?.status === "active" ? "Deactivate shift?" : "Activate shift?"}
        description={
          pendingShiftStatus
            ? pendingShiftStatus.status === "active"
              ? `${pendingShiftStatus.name} will be hidden from new assignments.`
              : `${pendingShiftStatus.name} will be available again.`
            : undefined
        }
        confirmLabel={pendingShiftStatus?.status === "active" ? "Deactivate" : "Activate"}
        danger={pendingShiftStatus?.status === "active"}
        busy={statusBusy}
        onClose={() => !statusBusy && setPendingShiftStatus(null)}
        onConfirm={() => {
          if (pendingShiftStatus) void toggleShiftStatus(pendingShiftStatus);
        }}
      />
    </div>
  );
}

const formatWorkingDays = (days: number[]) => {
  const labels = new Map(WEEKDAYS.map((row) => [row.value, row.label]));
  return days
    .toSorted((a, b) => a - b)
    .map((day) => labels.get(day) || String(day))
    .join(", ");
};

function StatusPill({ active }: { active: boolean }) {
  return (
    <span className={`policies-status${active ? "" : " is-inactive"}`}>
      {active ? "ACTIVE" : "INACTIVE"}
    </span>
  );
}

function IconAction({
  label,
  danger = false,
  onClick,
  children,
}: {
  label: string;
  danger?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={`policies-icon-btn${danger ? " is-danger" : ""}`}
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function PoliciesSkeleton({ columns, label }: { columns: number; label: string }) {
  return (
    <div className="policies-skeleton" role="status" aria-live="polite">
      <p className="sr-only">{label}</p>
      {[0, 1, 2].map((row) => (
        <div key={row} className="policies-skeleton-row">
          {[0, 1, 2, 3].slice(0, Math.min(columns, 4)).map((col) => (
            <span
              key={col}
              className="policies-skeleton-bar"
              style={{ width: col === 0 ? "7.5rem" : col === 1 ? "2.5rem" : "4.5rem" }}
            />
          ))}
        </div>
      ))}
    </div>
  );
}
