import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CalendarDays, Download, Info, LogIn, Upload, UserCheck, UserX } from "lucide-react";
import { api } from "../lib/api";
import { attendanceWorkedMinutes } from "../lib/attendance-time";
import { fetchValidHistoryPage, pageForHistoryContext } from "../lib/attendance-history-page";
import {
  attendanceCardValue,
  attendanceHistoryQueryContextKey,
  attendanceStatusCounts,
  attendanceSummaryPage,
} from "../lib/attendance-status-cards";
import { attendanceExportContextIsCurrent, attendanceExportParams } from "../lib/attendance-export";
import { useAppSnackbar } from "../lib/app-snackbar";
import { MAX_TABLE_PAGE_SIZE } from "../lib/table-page";
import { localTodayIso } from "../lib/leave";
import TrackerFilterDrawer, { TrackerFilterField } from "../ui/TrackerFilterDrawer";
import Select from "../ui/Select";
import type {
  AttendanceRecord,
  AttendanceRegularization,
  Department,
  ShiftType,
} from "../lib/types";
import { getToken } from "../lib/api";
import { readRequestOrganizationId } from "../lib/org-routes";
import {
  attendanceStatusLabel,
  describeAttendance,
  formatWorkDate,
  REGULARIZATION_STATUSES,
  REGULARIZATION_WINDOW_DAYS,
} from "../lib/regularization";
import Button from "../ui/Button";
import CsvExportDialog from "../ui/CsvExportDialog";
import FormModal from "../ui/FormModal";
import GuideModal from "../ui/GuideModal";
import LoadingMark from "../ui/LoadingMark";
import UploadAttendanceModal from "../ui/UploadAttendanceModal";
import BiometricAttendancePanel from "../ui/BiometricAttendancePanel";
import TablePagination from "../ui/TablePagination";
import { biometricModuleEnabled, type ModuleLike } from "../lib/module-access";
import SearchField from "../ui/SearchField";
import CompactTableDetails from "../ui/CompactTableDetails";

type Tab = "team" | "regularizations" | "biometric";

type Pagination = {
  page: number;
  perPage: number;
  total: number;
  totalPages: number;
};

const ATTENDANCE_STATUSES = [
  "present",
  "late",
  "on_leave",
  "weekly_off",
  "holiday",
  "half_day",
] as const;

const ATTENDANCE_PERIODS = [
  { id: "all", label: "All", days: null },
  { id: "today", label: "Today", days: 0 },
  { id: "7", label: "Last 7 days", days: 6 },
  { id: "30", label: "Last 30 days", days: 29 },
] as const;

type AttendancePeriod = (typeof ATTENDANCE_PERIODS)[number]["id"];

/** Shift a YYYY-MM-DD by whole local calendar days. Inclusive ranges use days - 1. */
function shiftLocalIso(iso: string, days: number) {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(year || 1970, (month || 1) - 1, day || 1);
  date.setDate(date.getDate() + days);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function rangeForPeriod(period: AttendancePeriod, today = localTodayIso()) {
  if (period === "all") return { from: "", to: "" };
  const days = ATTENDANCE_PERIODS.find((item) => item.id === period)?.days ?? 0;
  return { from: shiftLocalIso(today, -days), to: today };
}

function formatClock(value: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date
    .toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })
    .replace(" ", "\u00a0");
}

function formatHours(row: AttendanceRecord) {
  const mins = attendanceWorkedMinutes(row);
  if (mins === null) return "—";
  const hours = Math.floor(mins / 60);
  const minutes = mins % 60;
  return `${hours}h ${String(minutes).padStart(2, "0")}m`;
}

function statusLabel(status: string) {
  if (status === "present") return "Present";
  if (status === "late") return "Late";
  if (status === "half_day") return "Half day";
  if (status === "on_leave") return "Leave";
  if (status === "weekly_off") return "Weekly off";
  if (status === "holiday") return "Holiday";
  const formatted = status.replace(/_/g, " ");
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

/** Hide internal upload marker — do not label attendance as "import(ed)" in the UI. */
function displayAttendanceSource(source: string | null | undefined, fallback = "App") {
  if (!source || source === "import" || source === "engine") return fallback;
  return source;
}

/** Punch origin shown in the clock-in dialog. "web" is the in-app check-in. */
function clockSourceLabel(source: string | null | undefined) {
  const shown = displayAttendanceSource(source);
  if (shown.toLowerCase() === "web") return "App";
  return shown.charAt(0).toUpperCase() + shown.slice(1);
}

/** Prefer the punch sources. The day status source is only a fallback when no punches exist. */
function dayClockSourceLabel(
  record:
    | {
        statusSource?: string | null;
        segments?: Array<{ source?: string | null }> | null;
      }
    | null
    | undefined,
) {
  const labels = [
    ...new Set((record?.segments ?? []).map((segment) => clockSourceLabel(segment.source))),
  ];
  if (labels.length === 1) return labels[0] ?? "App";
  if (labels.length > 1) return "Mixed";
  return clockSourceLabel(record?.statusSource);
}

function periodForRange(from: string, to: string): AttendancePeriod | null {
  if (!from && !to) return "all";
  if (!from || !to) return null;
  const match = ATTENDANCE_PERIODS.find((item) => {
    const range = rangeForPeriod(item.id);
    return range.from === from && range.to === to;
  });
  return match?.id ?? null;
}

export default function OrgAttendancePage({
  permissions,
  initialTab,
  onOpenLeave,
  hideSectionTabs = false,
  modules,
  selectedMembershipId,
  selectedMonth,
  selectedDate,
  selectedDateVersion,
  organizationContextKey = "",
  refreshSignal = 0,
  enabled = true,
}: {
  permissions: string[];
  isEmployed?: boolean;
  initialTab?: Tab;
  onOpenLeave?: () => void;
  /** @deprecated Personal attendance lives under My Space; kept for call-site compat. */
  opsOnly?: boolean;
  hideSectionTabs?: boolean;
  modules?: ReadonlyArray<ModuleLike>;
  selectedMembershipId?: string;
  selectedMonth?: { year: number; month: number };
  selectedDate?: string;
  selectedDateVersion?: number;
  organizationContextKey?: string;
  refreshSignal?: number;
  enabled?: boolean;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const [csvOpen, setCsvOpen] = useState(false);
  const [csvBusy, setCsvBusy] = useState(false);
  const [csvSnapshot, setCsvSnapshot] = useState<{
    contextKey: string;
    membershipId?: string;
  } | null>(null);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const canView = permissions.includes("attendance.view");
  const canApprove = permissions.includes("attendance.approve");
  const canExport = permissions.includes("attendance.export");
  const canUpload =
    permissions.includes("attendance.upload") || permissions.includes("attendance.correct");
  const canBiometric =
    permissions.includes("attendance.biometric_manage") || permissions.includes("attendance.view");
  const showBiometric = canBiometric && (modules ? biometricModuleEnabled(modules) : true);

  const defaultTab: Tab = initialTab || "team";
  const [tab, setTab] = useState<Tab>(defaultTab);
  const [loading, setLoading] = useState(true);
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [summaryRows, setSummaryRows] = useState<AttendanceRecord[]>([]);
  const [summaryRowsKey, setSummaryRowsKey] = useState("");
  const [filteredHistoryTotal, setFilteredHistoryTotal] = useState<{
    key: string;
    total: number;
  } | null>(null);
  const [pendingRegs, setPendingRegs] = useState<AttendanceRegularization[]>([]);
  const teamRequestSeq = useRef(0);
  const teamRequestRef = useRef<{ key: string; promise: Promise<unknown> } | null>(null);
  const [pagination, setPagination] = useState<Pagination>({
    page: 1,
    perPage: MAX_TABLE_PAGE_SIZE,
    total: 0,
    totalPages: 1,
  });
  const paginationRef = useRef(pagination);
  paginationRef.current = pagination;
  const [departments, setDepartments] = useState<Department[]>([]);
  const [shifts, setShifts] = useState<ShiftType[]>([]);
  const selectedMonthRange = useMemo(
    () =>
      selectedMonth
        ? {
            from: `${selectedMonth.year}-${String(selectedMonth.month + 1).padStart(2, "0")}-01`,
            to: `${selectedMonth.year}-${String(selectedMonth.month + 1).padStart(2, "0")}-${String(new Date(selectedMonth.year, selectedMonth.month + 1, 0).getDate()).padStart(2, "0")}`,
          }
        : null,
    [selectedMonth?.year, selectedMonth?.month],
  );
  const synchronizedRange = useMemo(
    () =>
      selectedMembershipId && selectedMonthRange
        ? selectedMonthRange
        : !selectedMembershipId && selectedDateVersion && selectedDate
          ? { from: selectedDate, to: selectedDate }
          : null,
    [selectedMembershipId, selectedMonthRange, selectedDateVersion, selectedDate],
  );
  const synchronizedRangeKey = synchronizedRange
    ? `${selectedMembershipId ? `employee:${selectedMembershipId}` : `date:${selectedDateVersion}`}|${synchronizedRange.from}|${synchronizedRange.to}`
    : "none";
  const initialRange = synchronizedRange ? synchronizedRange : rangeForPeriod("today");
  const [period, setPeriod] = useState<AttendancePeriod | null>(() =>
    selectedMembershipId || (selectedDateVersion && selectedDate) ? null : "today",
  );
  const [dateRange, setDateRange] = useState(() => initialRange);
  const [filters, setFilters] = useState(() => ({
    ...initialRange,
    status: "",
    departmentId: "",
    shiftTypeId: "",
  }));
  const [appliedRangeKey, setAppliedRangeKey] = useState(synchronizedRangeKey);
  const [recordQuery, setRecordQuery] = useState("");

  const [decision, setDecision] = useState<{
    reg: AttendanceRegularization;
    action: "approve" | "reject";
  } | null>(null);
  const [decisionNote, setDecisionNote] = useState("");
  const [decidingId, setDecidingId] = useState<string | null>(null);
  const [guide, setGuide] = useState<"regularizations" | null>(null);

  const [regModal, setRegModal] = useState(false);
  const [regForm, setRegForm] = useState({
    attendanceRecordId: "",
    proposedCheckIn: "",
    proposedCheckOut: "",
    proposedStatus: "",
    reason: "",
  });
  const [regSaving, setRegSaving] = useState(false);
  const [selectedRecord, setSelectedRecord] = useState<AttendanceRecord | null>(null);

  const overlayContextKey = `${organizationContextKey}|${permissions.join(",")}|${(modules ?? []).map((module) => `${module.id}:${module.enabled !== false}`).join(",")}`;
  const attendanceExportContextKey = `${overlayContextKey}|${enabled}|${selectedMembershipId ?? "all"}|${filters.from}|${filters.to}|${filters.status}|${filters.departmentId}|${filters.shiftTypeId}|${recordQuery}`;
  const attendanceExportContextRef = useRef(attendanceExportContextKey);
  attendanceExportContextRef.current = attendanceExportContextKey;
  const previousOverlayContext = useRef(overlayContextKey);
  useEffect(() => {
    if (enabled && previousOverlayContext.current === overlayContextKey) return;
    previousOverlayContext.current = overlayContextKey;
    setCsvOpen(false);
    setUploadModalOpen(false);
    setDecision(null);
    setDecisionNote("");
    setGuide(null);
    setRegModal(false);
    setSelectedRecord(null);
  }, [enabled, overlayContextKey]);

  useEffect(() => {
    if (csvSnapshot && csvSnapshot.contextKey !== attendanceExportContextKey) {
      setCsvOpen(false);
      setCsvSnapshot(null);
    }
  }, [attendanceExportContextKey, csvSnapshot]);

  const loadMeta = useCallback(async () => {
    const [deptBody, shiftBody] = await Promise.all([
      api<{ success: true; data: Department[] }>("/api/org/departments"),
      api<{ success: true; data: ShiftType[] }>("/api/org/policies/shift-types"),
    ]);
    setDepartments(deptBody.data);
    setShifts(shiftBody.data.filter((row) => row.status === "active"));
  }, []);

  const loadedOnceRef = useRef(false);
  const filtersRef = useRef(filters);
  filtersRef.current = filters;
  const teamContextKey = `${organizationContextKey}|${permissions.join(",")}|${(modules ?? [])
    .map((module) => `${module.id}:${module.enabled !== false}`)
    .join(",")}`;
  const filterKey = `${filters.from}|${filters.to}|${filters.status}|${filters.departmentId}|${filters.shiftTypeId}`;
  const historyDataContextKey = [
    teamContextKey,
    selectedMembershipId ?? "all",
    selectedDateVersion ?? 0,
    selectedMonthRange?.from ?? "",
    selectedMonthRange?.to ?? "",
    filterKey,
  ].join("|");
  const currentHistoryParams = new URLSearchParams({
    page: String(pagination.page),
    perPage: String(pagination.perPage),
  });
  if (selectedMembershipId) currentHistoryParams.set("membershipId", selectedMembershipId);
  if (filters.from) currentHistoryParams.set("from", filters.from);
  if (filters.to) currentHistoryParams.set("to", filters.to);
  if (filters.status) currentHistoryParams.set("status", filters.status);
  if (filters.departmentId) currentHistoryParams.set("departmentId", filters.departmentId);
  if (filters.shiftTypeId) currentHistoryParams.set("shiftTypeId", filters.shiftTypeId);
  const currentFilteredQueryKey = attendanceHistoryQueryContextKey(
    teamContextKey,
    selectedDateVersion ?? 0,
    refreshSignal,
    currentHistoryParams,
  );
  const lastHistoryDataContextRef = useRef<string | null>(null);
  const summaryPage = attendanceSummaryPage(
    lastHistoryDataContextRef.current !== historyDataContextKey,
    pagination.page,
  );
  const currentSummaryParams = new URLSearchParams(currentHistoryParams);
  currentSummaryParams.delete("status");
  const currentSummaryBaseKey = attendanceHistoryQueryContextKey(
    teamContextKey,
    selectedDateVersion ?? 0,
    refreshSignal,
    currentSummaryParams,
  );
  const currentSummaryQueryKey = `${currentSummaryBaseKey}|page:${summaryPage}`;
  const currentSummaryQueryString = currentSummaryParams.toString();
  const hasStatusFilter = Boolean(filters.status);

  const loadTeam = useCallback(
    async (page = 1, force = false) => {
      const current = filtersRef.current;
      const params = new URLSearchParams({
        page: String(page),
        perPage: String(MAX_TABLE_PAGE_SIZE),
      });
      if (selectedMembershipId) params.set("membershipId", selectedMembershipId);
      if (current.from) params.set("from", current.from);
      if (current.to) params.set("to", current.to);
      if (current.status) params.set("status", current.status);
      if (current.departmentId) params.set("departmentId", current.departmentId);
      if (current.shiftTypeId) params.set("shiftTypeId", current.shiftTypeId);
      const requestKey = `${teamContextKey}|${selectedDateVersion ?? 0}|${refreshSignal}|${params}`;
      const inFlight = teamRequestRef.current;
      if (!force && inFlight?.key === requestKey) return inFlight.promise;
      const seq = ++teamRequestSeq.current;
      const fetchPage = (requestedPage: number) => {
        const pageParams = new URLSearchParams(params);
        pageParams.set("page", String(requestedPage));
        return api<{
          success: true;
          data: AttendanceRecord[];
          pagination: Pagination;
        }>(`/api/org/attendance?${pageParams}`);
      };
      const promise = (async () => {
        const body = await fetchValidHistoryPage(fetchPage, page);
        if (seq !== teamRequestSeq.current) return;
        setRecords(body.data);
        paginationRef.current = body.pagination;
        setPagination(body.pagination);
        const queryKey = attendanceHistoryQueryContextKey(
          teamContextKey,
          selectedDateVersion ?? 0,
          refreshSignal,
          params,
        );
        if (current.status)
          setFilteredHistoryTotal({ key: queryKey, total: body.pagination.total });
        else {
          setSummaryRows(body.data);
          setSummaryRowsKey(`${queryKey}|page:${body.pagination.page}`);
        }
      })();
      teamRequestRef.current = { key: requestKey, promise };
      try {
        await promise;
      } finally {
        if (teamRequestRef.current?.promise === promise) teamRequestRef.current = null;
      }
    },
    [selectedMembershipId, selectedDateVersion, refreshSignal, teamContextKey],
  );

  const loadPending = useCallback(async () => {
    if (!canApprove) {
      setPendingRegs([]);
      return;
    }
    const body = await api<{ success: true; data: AttendanceRegularization[] }>(
      "/api/org/attendance/pending-approvals",
    );
    setPendingRegs(body.data);
  }, [canApprove]);

  const pageForCurrentContext = () =>
    lastHistoryDataContextRef.current === historyDataContextKey ? paginationRef.current.page : 1;
  const load = useCallback(async () => {
    await Promise.all([
      canView ? loadTeam(pageForCurrentContext(), true) : Promise.resolve(),
      loadPending(),
    ]);
  }, [canView, loadTeam, loadPending, historyDataContextKey]);

  const summaryRequestSeq = useRef(0);
  const summaryRequestCache = useRef(
    new Map<string, Promise<{ success: true; data: AttendanceRecord[]; pagination: Pagination }>>(),
  );
  useEffect(() => {
    if (!enabled || !canView || !hasStatusFilter || summaryRowsKey === currentSummaryQueryKey)
      return;
    const seq = ++summaryRequestSeq.current;
    let request = summaryRequestCache.current.get(currentSummaryQueryKey);
    if (!request) {
      request = fetchValidHistoryPage((requestedPage) => {
        const params = new URLSearchParams(currentSummaryQueryString);
        params.set("page", String(requestedPage));
        return api<{ success: true; data: AttendanceRecord[]; pagination: Pagination }>(
          `/api/org/attendance?${params}`,
        );
      }, summaryPage);
      summaryRequestCache.current.set(currentSummaryQueryKey, request);
      void request.then(
        () => summaryRequestCache.current.delete(currentSummaryQueryKey),
        () => summaryRequestCache.current.delete(currentSummaryQueryKey),
      );
    }
    void request
      .then((body) => {
        if (seq !== summaryRequestSeq.current) return;
        setSummaryRows(body.data);
        setSummaryRowsKey(`${currentSummaryBaseKey}|page:${body.pagination.page}`);
      })
      .catch((err: unknown) => {
        if (seq === summaryRequestSeq.current)
          showError(
            err instanceof Error ? err.message : "Could not refresh attendance summary counts.",
          );
      });
    return () => {
      if (seq === summaryRequestSeq.current) summaryRequestSeq.current += 1;
    };
  }, [
    enabled,
    canView,
    hasStatusFilter,
    currentSummaryQueryKey,
    currentSummaryBaseKey,
    summaryRowsKey,
    currentSummaryQueryString,
    summaryPage,
    showError,
  ]);
  useEffect(() => {
    if (!synchronizedRange) {
      setAppliedRangeKey(synchronizedRangeKey);
      return;
    }
    if (
      filtersRef.current.from === synchronizedRange.from &&
      filtersRef.current.to === synchronizedRange.to
    ) {
      setAppliedRangeKey(synchronizedRangeKey);
      return;
    }
    setPeriod(null);
    setDateRange(synchronizedRange);
    setFilters((current) => {
      const next = { ...current, ...synchronizedRange };
      filtersRef.current = next;
      return next;
    });
    setAppliedRangeKey(synchronizedRangeKey);
  }, [synchronizedRangeKey, synchronizedRange]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void Promise.all([loadMeta(), loadPending()]).catch((err) => {
      if (!cancelled) {
        showError(err instanceof Error ? err.message : "Could not load attendance options.");
      }
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, loadMeta, loadPending, showError]);

  useEffect(() => {
    if (!enabled) {
      teamRequestSeq.current += 1;
      setLoading(false);
      return;
    }
    if (appliedRangeKey !== synchronizedRangeKey) {
      teamRequestSeq.current += 1;
      setLoading(true);
      return;
    }
    if (!canView) {
      teamRequestSeq.current += 1;
      setRecords([]);
      setLoading(false);
      return;
    }
    const contextChanged = lastHistoryDataContextRef.current !== historyDataContextKey;
    lastHistoryDataContextRef.current = historyDataContextKey;
    const page = pageForHistoryContext(contextChanged, paginationRef.current.page);
    let cancelled = false;
    setLoading(true);
    void loadTeam(page)
      .catch((err) => {
        if (!cancelled) {
          showError(err instanceof Error ? err.message : "Could not load attendance.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    filterKey,
    canView,
    loadTeam,
    showError,
    selectedDateVersion,
    selectedMembershipId,
    selectedMonthRange?.from,
    selectedMonthRange?.to,
    appliedRangeKey,
    synchronizedRangeKey,
    refreshSignal,
    historyDataContextKey,
    enabled,
  ]);

  const openDecision = (reg: AttendanceRegularization, action: "approve" | "reject") => {
    setDecisionNote("");
    setDecision({ reg, action });
  };

  const decideReg = async () => {
    if (!decision) return;
    const note = decisionNote.trim();
    if (decision.action === "reject" && !note) {
      showError("Add a reason so the employee knows why it was rejected.");
      return;
    }
    setDecidingId(decision.reg.id);
    try {
      await api(`/api/org/attendance/regularizations/${decision.reg.id}/decide`, {
        method: "POST",
        body: JSON.stringify({ decision: decision.action, decisionNote: note || null }),
      });
      await load();
      setDecision(null);
      const who = decision.reg.membership?.name ?? "the employee";
      showSuccess(
        decision.action === "approve"
          ? `Correction approved. Attendance updated for ${who}.`
          : `Correction rejected. ${who} can see your reason.`,
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not decide regularization.");
    } finally {
      setDecidingId(null);
    }
  };

  const submitRegularization = async () => {
    if (!regForm.attendanceRecordId || !regForm.reason.trim()) {
      showError("Record and reason are required.");
      return;
    }
    setRegSaving(true);
    try {
      await api("/api/org/attendance/regularizations", {
        method: "POST",
        body: JSON.stringify({
          attendanceRecordId: regForm.attendanceRecordId,
          proposedCheckIn: regForm.proposedCheckIn
            ? new Date(regForm.proposedCheckIn).toISOString()
            : null,
          proposedCheckOut: regForm.proposedCheckOut
            ? new Date(regForm.proposedCheckOut).toISOString()
            : null,
          proposedStatus: regForm.proposedStatus || null,
          reason: regForm.reason.trim(),
        }),
      });
      setRegModal(false);
      showSuccess("Regularization submitted.");
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not submit regularization.");
    } finally {
      setRegSaving(false);
    }
  };

  const exportCsv = async (fileName: string) => {
    const snapshot = csvSnapshot;
    if (
      !snapshot ||
      !attendanceExportContextIsCurrent(
        snapshot.contextKey,
        attendanceExportContextRef.current,
        enabled,
      )
    )
      return;
    setCsvBusy(true);
    const params = attendanceExportParams(filters, snapshot.membershipId);
    const headers = new Headers();
    const token = getToken();
    if (token) headers.set("Authorization", `Bearer ${token}`);
    const organizationId = readRequestOrganizationId();
    if (organizationId) headers.set("x-organization-id", organizationId);
    try {
      const response = await fetch(`/api/org/attendance/export?${params}`, { headers });
      if (!response.ok) throw new Error("Export failed.");
      const blob = await response.blob();
      if (
        !attendanceExportContextIsCurrent(
          snapshot.contextKey,
          attendanceExportContextRef.current,
          enabled,
        )
      )
        return;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = fileName;
      anchor.click();
      URL.revokeObjectURL(url);
      setCsvOpen(false);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Export failed.");
    } finally {
      setCsvBusy(false);
    }
  };

  const visibleRecords = useMemo(() => {
    const query = recordQuery.trim().toLowerCase();
    if (!query) return records;
    return records.filter((row) => {
      const name = row.membership?.name ?? "";
      const number = row.membership?.employeeNumber ?? "";
      return `${name} ${number}`.toLowerCase().includes(query);
    });
  }, [recordQuery, records]);

  const attendanceDetails: { label: string; render: (row: AttendanceRecord) => ReactNode }[] = [
    { label: "Employee ID", render: (row) => row.membership?.employeeNumber ?? "—" },
    ...(filters.from && filters.from === filters.to
      ? []
      : [
          {
            label: "Date",
            render: (row: AttendanceRecord) => (
              <span className="att-work-date">{formatWorkDate(row.workDate)}</span>
            ),
          },
        ]),
    {
      label: "Check In",
      render: (row) => <span className="att-clock">{formatClock(row.checkIn)}</span>,
    },
    {
      label: "Check Out",
      render: (row) => <span className="att-clock">{formatClock(row.checkOut)}</span>,
    },
    {
      label: "Clock-ins",
      render: (row) => {
        const segments = row.segments?.length ?? 0;
        if (segments < 2 && !row.checkIn) return <span className="muted">—</span>;
        return (
          <button
            type="button"
            className="text-btn"
            style={segments > 1 ? { fontWeight: 600 } : undefined}
            onClick={() => setSelectedRecord(row)}
          >
            {segments > 1 ? `${segments} clock-ins (View)` : "1 clock-in (View)"}
          </button>
        );
      },
    },
    { label: "Total Hours", render: formatHours },
  ];
  const summaryCounts = useMemo(() => {
    if (summaryRowsKey !== currentSummaryQueryKey) return null;
    const query = recordQuery.trim().toLowerCase();
    const rows = query
      ? summaryRows.filter((row) =>
          `${row.membership?.name ?? ""} ${row.membership?.employeeNumber ?? ""}`
            .toLowerCase()
            .includes(query),
        )
      : summaryRows;
    return attendanceStatusCounts(rows);
  }, [summaryRows, summaryRowsKey, currentSummaryQueryKey, recordQuery]);

  const attendanceStats = [
    {
      key: "present" as const,
      label: "Present",
      tone: "green",
      icon: UserCheck,
    },
    {
      key: "half_day" as const,
      label: "Half Day",
      tone: "red",
      icon: UserX,
    },
    {
      key: "on_leave" as const,
      label: "On Leave",
      tone: "blue",
      icon: CalendarDays,
    },
    {
      key: "not_checked_in" as const,
      label: "Not Checked In",
      tone: "violet",
      icon: LogIn,
    },
  ];

  const visibleTabs = useMemo(() => {
    const tabs: Array<{ id: Tab; label: string }> = [];
    if (canView) tabs.push({ id: "team", label: "Team attendance" });
    if (showBiometric) tabs.push({ id: "biometric", label: "Biometric (eSSL)" });
    return tabs;
  }, [canView, showBiometric]);

  // Only the first load replaces the page; later reloads keep the filter drawer and table mounted.
  if (!loading) loadedOnceRef.current = true;
  if (loading && !loadedOnceRef.current) {
    return <LoadingMark label="Loading attendance" />;
  }

  return (
    <div className="org-stack org-stack-compact">
      {onOpenLeave ? (
        <header className="la-page-head">
          <div className="la-page-head-actions">
            <div className="la-segment" role="tablist" aria-label="Attendance or Leave">
              <button type="button" className="la-segment-btn is-active" role="tab" aria-selected>
                Attendance
              </button>
              <button
                type="button"
                className="la-segment-btn"
                role="tab"
                onClick={() => onOpenLeave()}
              >
                Leave
              </button>
            </div>
          </div>
        </header>
      ) : null}

      {!hideSectionTabs && visibleTabs.length > 1 ? (
        <div className="la-subnav" role="tablist" aria-label="Attendance sections">
          {visibleTabs.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              className={`la-subnav-btn${tab === item.id ? " is-active" : ""}`}
              onClick={() => setTab(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : null}

      {tab === "team" && !canView ? (
        <p className="muted">You do not have access to team attendance.</p>
      ) : null}

      {tab === "team" && canView ? (
        <>
          <div className="la-stat-grid la-stat-grid-4">
            {attendanceStats.map((stat) => {
              const Icon = stat.icon;
              const filtersByStatus = stat.key !== "not_checked_in";
              const selected = filtersByStatus && filters.status === stat.key;
              const value = attendanceCardValue(
                selected,
                stat.key,
                summaryCounts,
                filteredHistoryTotal
                  ? { queryKey: filteredHistoryTotal.key, total: filteredHistoryTotal.total }
                  : null,
                currentFilteredQueryKey,
              );
              const body = (
                <>
                  <span className="la-stat-icon" aria-hidden>
                    <Icon size={18} />
                  </span>
                  <span>
                    <strong>{value ?? "—"}</strong>
                    <span>{stat.label}</span>
                  </span>
                </>
              );
              if (!filtersByStatus) {
                return (
                  <article key={stat.key} className={`la-stat is-${stat.tone}`}>
                    {body}
                  </article>
                );
              }
              return (
                <button
                  key={stat.key}
                  type="button"
                  className={`la-stat is-${stat.tone}${selected ? " is-selected" : ""}`}
                  aria-pressed={selected}
                  onClick={() =>
                    setFilters((current) => ({
                      ...current,
                      status: current.status === stat.key ? "" : stat.key,
                    }))
                  }
                >
                  {body}
                </button>
              );
            })}
          </div>
          <section className="la-panel">
            <div className="la-panel-toolbar">
              <h2>Attendance History</h2>
              <div className="lt-toolbar-actions att-history-actions">
                <div className="att-period" role="group" aria-label="Attendance period">
                  {ATTENDANCE_PERIODS.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={`att-period-btn${period === item.id ? " is-active" : ""}`}
                      aria-pressed={period === item.id}
                      onClick={() => {
                        const range = rangeForPeriod(item.id);
                        setPeriod(item.id);
                        setDateRange(range);
                        setFilters((current) => ({ ...current, ...range }));
                      }}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                {canUpload ? (
                  <Button type="button" variant="ghost" onClick={() => setUploadModalOpen(true)}>
                    <Upload size={15} aria-hidden /> Upload Attendance
                  </Button>
                ) : null}
                {canExport && enabled ? (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      setCsvSnapshot({
                        contextKey: attendanceExportContextKey,
                        membershipId: selectedMembershipId,
                      });
                      setCsvOpen(true);
                    }}
                    disabled={!visibleRecords.length}
                  >
                    <Download size={15} aria-hidden /> Export CSV
                  </Button>
                ) : null}
              </div>
            </div>
            <div className="la-filterbar tracker-filter-toolbar att-history-filters">
              <SearchField
                containerClassName="la-search"

                value={recordQuery}
                placeholder="Search employees..."
                onChange={(event) => setRecordQuery(event.target.value)}

                aria-label="Search employees"
              />
              <TrackerFilterDrawer
                activeCount={
                  (period === null ? 1 : 0) +
                  (filters.status ? 1 : 0) +
                  (filters.departmentId ? 1 : 0) +
                  (filters.shiftTypeId ? 1 : 0)
                }
                onReset={() => {
                  const range = rangeForPeriod("today");
                  setPeriod("today");
                  setDateRange(range);
                  setFilters({ ...range, status: "", departmentId: "", shiftTypeId: "" });
                }}
              >
                <TrackerFilterField label="Date range" wide>
                  <div className="tracker-filter-dates">
                    <label className="la-field att-range-field">
                      <span>From</span>
                      <input
                        type="date"
                        aria-label="From"
                        value={dateRange.from}
                        onChange={(event) => {
                          const next = { ...dateRange, from: event.target.value };
                          setDateRange(next);
                          if (!next.from || !next.to || next.from <= next.to) {
                            setFilters((current) => ({ ...current, from: next.from, to: next.to }));
                            setPeriod(periodForRange(next.from, next.to));
                          }
                        }}
                      />
                    </label>
                    <label className="la-field att-range-field">
                      <span>To</span>
                      <input
                        type="date"
                        aria-label="To"
                        value={dateRange.to}
                        onChange={(event) => {
                          const next = { ...dateRange, to: event.target.value };
                          setDateRange(next);
                          if (!next.from || !next.to || next.from <= next.to) {
                            setFilters((current) => ({ ...current, from: next.from, to: next.to }));
                            setPeriod(periodForRange(next.from, next.to));
                          }
                        }}
                      />
                    </label>
                  </div>
                </TrackerFilterField>
                <TrackerFilterField label="Status">
                  <Select
                    compact
                    aria-label="Status"
                    value={filters.status}
                    onChange={(next) => setFilters((c) => ({ ...c, status: next }))}
                    options={[
                      { value: "", label: "All statuses" },
                      ...ATTENDANCE_STATUSES.map((value) => ({ value, label: statusLabel(value) })),
                    ]}
                  />
                </TrackerFilterField>
                <TrackerFilterField label="Department">
                  <Select
                    compact
                    aria-label="Department"
                    value={filters.departmentId}
                    placeholder="All departments"
                    onChange={(next) => setFilters((c) => ({ ...c, departmentId: next }))}
                    options={[
                      { value: "", label: "All departments" },
                      ...departments.map((d) => ({ value: d.id, label: d.name })),
                    ]}
                  />
                </TrackerFilterField>
                <TrackerFilterField label="Shift">
                  <Select
                    compact
                    aria-label="Shift"
                    value={filters.shiftTypeId}
                    placeholder="All shifts"
                    onChange={(next) => setFilters((c) => ({ ...c, shiftTypeId: next }))}
                    options={[
                      { value: "", label: "All shifts" },
                      ...shifts.map((s) => ({ value: s.id, label: s.name })),
                    ]}
                  />
                </TrackerFilterField>
              </TrackerFilterDrawer>
            </div>
            {visibleRecords.length ? (
              <div className="data-table-wrap att-history-table-wrap" data-paginated-table>
                <table className="data-table la-table att-history-table">
                  <thead>
                    <tr>
                      <th>Employee</th>
                      {attendanceDetails.map(({ label }) => (
                        <th key={label} className="compact-table-column">
                          {label}
                        </th>
                      ))}
                      <th className="att-history-status">Status</th>
                      <th className="compact-table-column">Shift</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRecords.map((row) => {
                      const details = attendanceDetails.map(({ label, render }) => ({
                        label,
                        value: render(row),
                      }));
                      const shift = row.shiftType?.code ?? "—";
                      return (
                        <tr key={row.id}>
                          <td>
                            <strong>{row.membership?.name ?? "—"}</strong>
                            <CompactTableDetails
                              items={[...details, { label: "Shift", value: shift }]}
                            />
                          </td>
                          {details.map(({ label, value }) => (
                            <td key={label} className="compact-table-column">
                              {value}
                            </td>
                          ))}
                          <td className="att-history-status">
                            <span className={`la-status is-${row.status}`}>
                              {statusLabel(row.status)}
                            </span>
                          </td>
                          <td className="compact-table-column">{shift}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted la-empty">
                {period === "today"
                  ? "No attendance for today."
                  : period === "7"
                    ? "No attendance in the last 7 days."
                    : period === "30"
                      ? "No attendance in the last 30 days."
                      : period === "all"
                        ? "No attendance records match these filters."
                        : "No attendance records in this range."}
              </p>
            )}
            {records.length > 0 ? (
              <TablePagination
                page={pagination.page}
                pageSize={pagination.perPage}
                totalItems={pagination.total}
                totalPages={pagination.totalPages}
                onPageChange={(next) => void loadTeam(next)}
                itemLabel="records"
              />
            ) : null}
          </section>
        </>
      ) : null}

      {tab === "regularizations" && canApprove ? (
        <section className="card card-compact">
          <div className="section-head">
            <div className="section-head-copy">
              <h2 className="att-info-title">
                Pending regularizations
                <button
                  type="button"
                  className="att-info-btn"
                  aria-label="What are regularizations?"
                  onClick={() => setGuide("regularizations")}
                >
                  <Info size={15} aria-hidden />
                </button>
              </h2>
              <p className="muted">
                Correction requests from employees for missed or wrong check-ins.
              </p>
            </div>
          </div>
          {pendingRegs.length ? (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>Date</th>
                    <th>Recorded</th>
                    <th>Requested</th>
                    <th>Reason</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {pendingRegs.map((row) => (
                    <tr key={row.id}>
                      <td className="is-strong">{row.membership?.name ?? "—"}</td>
                      <td>{formatWorkDate(row.record?.workDate)}</td>
                      <td className="muted">
                        {describeAttendance({
                          status: row.record?.status,
                          checkIn: row.record?.checkIn,
                          checkOut: row.record?.checkOut,
                        })}
                      </td>
                      <td>
                        {describeAttendance({
                          status: row.proposedStatus,
                          checkIn: row.proposedCheckIn,
                          checkOut: row.proposedCheckOut,
                        })}
                      </td>
                      <td className="muted">{row.reason}</td>
                      <td>
                        {decidingId === row.id ? (
                          <span className="muted">Saving…</span>
                        ) : (
                          <div className="row-actions">
                            <button
                              type="button"
                              className="text-btn"
                              disabled={decidingId !== null}
                              onClick={() => openDecision(row, "approve")}
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              className="text-btn is-danger-text"
                              disabled={decidingId !== null}
                              onClick={() => openDecision(row, "reject")}
                            >
                              Reject
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted">No pending regularizations in your scope.</p>
          )}
        </section>
      ) : null}

      {tab === "biometric" && showBiometric ? (
        <BiometricAttendancePanel permissions={permissions} />
      ) : null}

      <FormModal
        open={enabled && decision !== null}
        title={decision?.action === "reject" ? "Reject correction" : "Approve correction"}
        description={
          decision?.action === "reject"
            ? "The employee sees your reason next to the request."
            : "The employee's attendance for this day is updated straight away."
        }
        busy={decidingId !== null}
        submitLabel={decision?.action === "reject" ? "Reject" : "Approve"}
        onClose={() => setDecision(null)}
        onSubmit={decideReg}
      >
        {decision ? (
          <dl className="att-decision-summary">
            <div>
              <dt>Employee</dt>
              <dd>{decision.reg.membership?.name ?? "—"}</dd>
            </div>
            <div>
              <dt>Date</dt>
              <dd>{formatWorkDate(decision.reg.record?.workDate)}</dd>
            </div>
            <div>
              <dt>Recorded</dt>
              <dd>
                {describeAttendance({
                  status: decision.reg.record?.status,
                  checkIn: decision.reg.record?.checkIn,
                  checkOut: decision.reg.record?.checkOut,
                })}
              </dd>
            </div>
            <div>
              <dt>Requested</dt>
              <dd>
                {describeAttendance({
                  status: decision.reg.proposedStatus,
                  checkIn: decision.reg.proposedCheckIn,
                  checkOut: decision.reg.proposedCheckOut,
                })}
              </dd>
            </div>
            <div>
              <dt>Reason</dt>
              <dd>{decision.reg.reason}</dd>
            </div>
          </dl>
        ) : null}
        <label>
          {decision?.action === "reject" ? "Reason for rejecting" : "Note for the employee"}
          <textarea
            rows={3}
            value={decisionNote}
            placeholder={decision?.action === "reject" ? "" : "Optional"}
            onChange={(e) => setDecisionNote(e.target.value)}
            required={decision?.action === "reject"}
          />
        </label>
      </FormModal>

      {enabled && guide === "regularizations" ? (
        <GuideModal title="Regularizations" onClose={() => setGuide(null)}>
          <ol className="guide-steps">
            <li>
              <h3>What it is</h3>
              <p>
                A regularization is an employee asking to fix their attendance for a day, for
                example a missed check-in or a wrong check-out time.
              </p>
            </li>
            <li>
              <h3>Who can request</h3>
              <p>
                Employees request it from My Attendance for any working day in the last{" "}
                {REGULARIZATION_WINDOW_DAYS} days. Holidays, weekly offs and approved leave days
                cannot be corrected here.
              </p>
            </li>
            <li>
              <h3>What approving does</h3>
              <p>
                The requested times and status replace what was recorded, and the change is saved in
                the day's correction history. A day with no check-in shows as on leave until it is
                corrected.
              </p>
            </li>
            <li>
              <h3>Rejecting</h3>
              <p>
                Give a reason. The employee sees it next to their request and the day stays as
                recorded.
              </p>
            </li>
          </ol>
        </GuideModal>
      ) : null}

      <FormModal
        open={enabled && regModal}
        title="Request regularization"
        description="Propose corrected times or status for a day you already have on record."
        busy={regSaving}
        submitLabel="Submit"
        onClose={() => setRegModal(false)}
        onSubmit={submitRegularization}
      >
        <label>
          Attendance record
          <Select
            aria-label="Attendance day"
            value={regForm.attendanceRecordId}
            onChange={(nextValue) => setRegForm((c) => ({ ...c, attendanceRecordId: nextValue }))}
            required
            options={[
              { value: "", label: "Select day…" },
              ...records.map((row) => ({
                value: row.id,
                label: `${formatWorkDate(row.workDate)} · ${attendanceStatusLabel(row.status)}`,
              })),
            ]}
          />
        </label>
        <label>
          Proposed status
          <Select
            aria-label="Proposed status"
            value={regForm.proposedStatus}
            onChange={(nextValue) => setRegForm((c) => ({ ...c, proposedStatus: nextValue }))}
            options={[
              { value: "", label: "No change" },
              ...REGULARIZATION_STATUSES.map((s) => ({
                value: s,
                label: attendanceStatusLabel(s),
              })),
            ]}
          />
        </label>
        <div className="grid-2">
          <label>
            Proposed check-in
            <input
              type="datetime-local"
              value={regForm.proposedCheckIn}
              onChange={(e) => setRegForm((c) => ({ ...c, proposedCheckIn: e.target.value }))}
            />
          </label>
          <label>
            Proposed check-out
            <input
              type="datetime-local"
              value={regForm.proposedCheckOut}
              onChange={(e) => setRegForm((c) => ({ ...c, proposedCheckOut: e.target.value }))}
            />
          </label>
        </div>
        <label>
          Reason
          <input
            value={regForm.reason}
            onChange={(e) => setRegForm((c) => ({ ...c, reason: e.target.value }))}
            required
          />
        </label>
      </FormModal>

      <FormModal
        open={enabled && Boolean(selectedRecord)}
        className="att-punch-history-modal"
        title={`Clock-in Details: ${selectedRecord?.membership?.name ?? "Employee"} (${selectedRecord?.workDate ?? ""})`}
        description="Detailed check-in and check-out times for this work day."
        submitLabel="Close"
        onClose={() => setSelectedRecord(null)}
        onSubmit={() => {
          setSelectedRecord(null);
        }}
      >
        <div className="att-punch-history-content">
          <div className="att-punch-summary-grid">
            <article className="card card-compact">
              <span className="muted">Total Day Hours</span>
              <strong>{selectedRecord ? formatHours(selectedRecord) : "—"}</strong>
            </article>
            <article className="card card-compact">
              <span className="muted">Status</span>
              <strong>
                <span className={`la-status is-${selectedRecord?.status}`}>
                  {selectedRecord ? statusLabel(selectedRecord.status) : "—"}
                </span>
              </strong>
            </article>
            <article className="card card-compact">
              <span className="muted">Total Clock-ins</span>
              <strong>
                {selectedRecord?.segments?.length ?? (selectedRecord?.checkIn ? 1 : 0)}
              </strong>
            </article>
            <article className="card card-compact">
              <span className="muted">Source</span>
              <strong>{dayClockSourceLabel(selectedRecord)}</strong>
            </article>
          </div>

          <div className="data-table-wrap att-punch-history-table-wrap">
            <table className="data-table att-punch-history-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Check In</th>
                  <th>Check Out</th>
                  <th>Duration</th>
                  <th>Source</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {selectedRecord?.segments && selectedRecord.segments.length > 0 ? (
                  selectedRecord.segments.map((seg, idx) => {
                    const start = new Date(seg.checkIn).getTime();
                    const end = seg.checkOut ? new Date(seg.checkOut).getTime() : Date.now();
                    const diffMins = Math.max(0, Math.floor((end - start) / 60000));
                    const hrs = Math.floor(diffMins / 60);
                    const mins = diffMins % 60;
                    const durText = `${hrs}h ${mins}m`;
                    const isOpen = !seg.checkOut;

                    return (
                      <tr key={seg.id || idx}>
                        <td>{idx + 1}</td>
                        <td className="is-strong">{formatClock(seg.checkIn)}</td>
                        <td>{seg.checkOut ? formatClock(seg.checkOut) : "—"}</td>
                        <td>{durText}</td>
                        <td>
                          <span
                            className={`la-tag ${seg.source === "biometric" ? "is-accent" : ""}`}
                            style={{ fontSize: "0.75rem" }}
                          >
                            {clockSourceLabel(seg.source)}
                          </span>
                        </td>
                        <td>
                          <span className={`la-status ${isOpen ? "is-pending" : "is-approved"}`}>
                            {isOpen ? "Active now" : "Completed"}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td>1</td>
                    <td className="is-strong">{formatClock(selectedRecord?.checkIn ?? null)}</td>
                    <td>{formatClock(selectedRecord?.checkOut ?? null)}</td>
                    <td>{selectedRecord ? formatHours(selectedRecord) : "—"}</td>
                    <td>
                      <span className="la-tag" style={{ fontSize: "0.75rem" }}>
                        {dayClockSourceLabel(selectedRecord)}
                      </span>
                    </td>
                    <td>
                      <span
                        className={`la-status ${!selectedRecord?.checkOut ? "is-pending" : "is-approved"}`}
                      >
                        {!selectedRecord?.checkOut ? "Active now" : "Completed"}
                      </span>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </FormModal>
      <CsvExportDialog
        open={enabled && csvOpen && csvSnapshot?.contextKey === attendanceExportContextKey}
        defaultName="attendance-export.csv"
        busy={csvBusy}
        onClose={() => setCsvOpen(false)}
        onDownload={(fileName) => void exportCsv(fileName)}
      />
      <UploadAttendanceModal
        open={enabled && uploadModalOpen}
        permissions={permissions}
        organizationContextKey={organizationContextKey}
        onClose={() => setUploadModalOpen(false)}
        onSuccess={() => {
          showSuccess("Attendance data imported successfully.");
          void loadTeam(pageForCurrentContext(), true);
        }}
      />
    </div>
  );
}
