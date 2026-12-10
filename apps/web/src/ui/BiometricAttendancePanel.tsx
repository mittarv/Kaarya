import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  Cpu,
  Download,
  Edit2,
  Fingerprint,
  Plus,
  Power,
  PowerOff,
  Trash2,
  Users,
} from "lucide-react";
import { api, getToken } from "../lib/api";
import { todayInTimeZone } from "../lib/attendance-time";
import { activeMembership, readUser } from "../lib/auth";
import type { PeopleDirectory } from "../lib/types";
import { readRequestOrganizationId } from "../lib/org-routes";
import { useAppSnackbar } from "../lib/app-snackbar";
import Button from "./Button";
import ConfirmDialog from "./ConfirmDialog";
import FormModal from "./FormModal";
import LoadingMark from "./LoadingMark";
import Select from "./Select";
import PagedTable from "./PagedTable";
import TablePagination from "./TablePagination";
import SearchField from "./SearchField";
import CompactTableDetails from "./CompactTableDetails";

const MAPPING_HISTORY_DAY_SPAN = 14;

/** Shift a YYYY-MM-DD calendar key by whole days in UTC (org-day arithmetic). */
const shiftDateKey = (dateKey: string, days: number) => {
  const [year, month, day] = dateKey.split("-").map(Number);
  const utc = new Date(Date.UTC(year!, month! - 1, day!));
  utc.setUTCDate(utc.getUTCDate() + days);
  return utc.toISOString().slice(0, 10);
};

type SubTab = "devices" | "mappings" | "unmatched" | "punches" | "settings";

type BiometricSummary = {
  devicesOnline: number;
  devicesTotal: number;
  punchesToday: number;
  unmatchedIds: number;
  pendingCount: number;
  lastPunchAt: string | null;
  lastPunchDeviceUserId: string | null;
};

type Device = {
  id: string;
  serialNumber: string;
  name: string;
  location: string | null;
  timezone: string;
  status: "online" | "offline" | "disabled";
  lastSeenAt: string | null;
  lastPunchAt: string | null;
  ipAddress: string | null;
  firmwareVersion: string | null;
  pushVersion: string | null;
  totalPunches: number;
  totalMappings: number;
  createdAt: string;
};

type ServerInfo = {
  serverAddress: string;
  serverPort: number;
  protocol: string;
  httpsRequired?: boolean;
  isDomain: boolean;
  fullUrl: string;
  admsPath: string;
  notes?: string;
};

type Mapping = {
  id: string;
  deviceUserId: string;
  membershipId: string;
  employeeName: string;
  employeeNumber: string | null;
  biometricId: string | null;
  department: string | null;
  designation: string | null;
  avatarUrl: string | null;
  employmentStatus: string;
  createdAt: string;
  lastPunchAt: string | null;
};

type Unmatched = {
  deviceUserId: string;
  punchCount: number;
  firstSeen: string;
  lastSeen: string;
  lastDeviceLocalTime: string;
};

type PunchLog = {
  id: string;
  deviceUserId: string;
  deviceId: string;
  deviceName: string;
  deviceSerialNumber: string;
  punchedAt: string;
  deviceLocalTime: string;
  inOutMode: number;
  directionLabel: string;
  verifyMode: number;
  status: string;
  failureReason: string | null;
  employeeName: string | null;
  employeeNumber: string | null;
  department: string | null;
  membershipId: string | null;
  processedAt: string | null;
};

type BiometricSettingsData = {
  pairingMode: "device" | "toggle";
  duplicateWindowMinutes: number;
  offlineThresholdMinutes: number;
  autoMatchOnEmployeeNumber: boolean;
};

type EmployeeOption = {
  id: string;
  name: string;
  employeeNumber: string | null;
};

/** Background refresh once a machine is registered. No machine means no poll. */
const POLL_INTERVAL_MS = 5000;

const refreshAgeLabel = (seconds: number) => {
  if (seconds < 5) return "Data refreshed just now";
  if (seconds < 60) return `Data refreshed ${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `Data refreshed ${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  return `Data refreshed ${hours}h ago`;
};

/** Settings stay out of the console until that flow is ready to show. */
const biometricSettingsVisible = () => false;

const DEFAULT_PUNCH_DAY_SPAN = 30;

function orderedDateRange(from: string, to: string) {
  if (from && to && from > to) return { from: to, to: from };
  return { from, to };
}

function boundedPunchRange(from: string, to: string, today: string) {
  if (from && to) return orderedDateRange(from, to);
  if (from) {
    const windowEnd = shiftDateKey(from, DEFAULT_PUNCH_DAY_SPAN - 1);
    const boundedTo = from <= today && windowEnd > today ? today : windowEnd;
    return { from, to: boundedTo };
  }
  if (to) {
    return { from: shiftDateKey(to, -(DEFAULT_PUNCH_DAY_SPAN - 1)), to };
  }
  return { from: shiftDateKey(today, -(DEFAULT_PUNCH_DAY_SPAN - 1)), to: today };
}

function NoMachinePrompt({ canAdd, onAdd }: { canAdd: boolean; onAdd: () => void }) {
  return (
    <div className="la-empty-state">
      <Cpu size={40} className="muted" style={{ marginBottom: "0.5rem" }} />
      <strong className="la-empty-title">Add a biometric machine</strong>
      <p className="la-empty-message">
        Connect an eSSL or ZKTeco machine first. Punch logs, employee mappings, and unmatched
        punches show up after a machine is added.
      </p>
      {canAdd ? (
        <Button variant="primary" onClick={onAdd} style={{ marginTop: "0.5rem" }}>
          <Plus size={16} /> Add biometric machine
        </Button>
      ) : null}
    </div>
  );
}

function formatRelativeTime(dateStr: string | null | undefined): string {
  if (!dateStr) return "—";
  const date = new Date(dateStr);
  const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSec < 0) return "Just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}

function formatLocalDate(isoStr: string | null | undefined): string {
  if (!isoStr) return "—";
  try {
    const d = new Date(isoStr);
    return d.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
  } catch {
    return isoStr;
  }
}

const STAMP_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function clockWithPeriod(hours24: number, minutes: string): string {
  const period = hours24 >= 12 ? "PM" : "AM";
  const hour12 = hours24 % 12 || 12;
  return `${hour12}:${minutes} ${period}`;
}

function stampFromLocal(value: string | null | undefined): { time: string; date: string } | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(value);
  if (match) {
    const month = STAMP_MONTHS[Number(match[2]) - 1] ?? match[2];
    return {
      time: clockWithPeriod(Number(match[4]), match[5] ?? "00"),
      date: `${match[3]} ${month} ${match[1]}`,
    };
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  const day = String(parsed.getDate()).padStart(2, "0");
  const minutes = String(parsed.getMinutes()).padStart(2, "0");
  return {
    time: clockWithPeriod(parsed.getHours(), minutes),
    date: `${day} ${STAMP_MONTHS[parsed.getMonth()]} ${parsed.getFullYear()}`,
  };
}

function PunchStamp({ value }: { value: string | null }) {
  const stamp = stampFromLocal(value);
  if (!stamp) return <>—</>;
  return (
    <span className="bio-stamp">
      <strong>{stamp.time}</strong>
      <span>{stamp.date}</span>
    </span>
  );
}

type PunchSession = {
  id: string;
  membershipId: string | null;
  employeeName: string | null;
  department: string | null;
  deviceUserId: string;
  checkIn: string | null;
  checkOut: string | null;
  sortKey: string;
  ignoredReason?: string;
  ignoredAt?: string;
};

function sessionFrom(checkIn: PunchLog | null, checkOut: PunchLog | null): PunchSession {
  const source = checkIn ?? checkOut;
  return {
    id: `${checkIn?.id ?? "none"}:${checkOut?.id ?? "none"}`,
    membershipId: source?.membershipId ?? null,
    employeeName: source?.employeeName ?? null,
    department: source?.department ?? null,
    deviceUserId: source?.deviceUserId ?? "",
    checkIn: checkIn?.deviceLocalTime || checkIn?.punchedAt || null,
    checkOut: checkOut?.deviceLocalTime || checkOut?.punchedAt || null,
    sortKey: checkOut?.punchedAt || checkIn?.punchedAt || "",
  };
}

/** Pair successful punches into a check-in and check-out on the same day. */
function pairPunches(punches: PunchLog[]): PunchSession[] {
  const groups = new Map<string, PunchLog[]>();
  for (const punch of punches) {
    if (punch.status !== "processed" && punch.status !== "locked") continue;
    const day = (punch.deviceLocalTime || punch.punchedAt).slice(0, 10);
    const key = `${punch.membershipId || punch.deviceUserId}|${day}`;
    const list = groups.get(key) ?? [];
    list.push(punch);
    groups.set(key, list);
  }

  const sessions: PunchSession[] = [];
  for (const list of groups.values()) {
    list.sort((a, b) => a.punchedAt.localeCompare(b.punchedAt));
    const toggle = list.some((punch) => punch.directionLabel === "Punch");
    let openCheckIn: PunchLog | null = null;
    list.forEach((punch, index) => {
      const checkOut = toggle ? index % 2 === 1 : [1, 2, 5].includes(punch.inOutMode);
      if (checkOut && openCheckIn) {
        sessions.push(sessionFrom(openCheckIn, punch));
        openCheckIn = null;
        return;
      }
      // A checkout with no earlier punch is the start of the visible day.
      if (openCheckIn) sessions.push(sessionFrom(openCheckIn, null));
      openCheckIn = punch;
    });
    if (openCheckIn) sessions.push(sessionFrom(openCheckIn, null));
  }

  sessions.sort((a, b) => b.sortKey.localeCompare(a.sortKey));
  return sessions;
}

const PUNCH_LOG_STATUSES = "processed,locked,ignored";
const PUNCH_FETCH_PAGE = 200;

async function fetchAllPunches(base: URLSearchParams): Promise<PunchLog[]> {
  const punches: PunchLog[] = [];
  let offset = 0;
  let total = Number.POSITIVE_INFINITY;
  while (offset < total) {
    const params = new URLSearchParams(base);
    params.set("status", PUNCH_LOG_STATUSES);
    params.set("limit", String(PUNCH_FETCH_PAGE));
    params.set("offset", String(offset));
    const res = await api<{
      success: true;
      data: { punches: PunchLog[]; total: number };
    }>(`/api/org/attendance/biometric/punches?${params.toString()}`);
    punches.push(...res.data.punches);
    total = res.data.total;
    if (res.data.punches.length === 0) break;
    offset += res.data.punches.length;
  }
  return punches;
}

export default function BiometricAttendancePanel({ permissions }: { permissions: string[] }) {
  const { showSuccess, showError } = useAppSnackbar();
  const canManage = permissions.includes("attendance.biometric_manage");

  // Navigation
  const [activeTab, setActiveTab] = useState<SubTab>("punches");
  const [initialLoading, setInitialLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState<Date>(new Date());
  const [secondsAgo, setSecondsAgo] = useState(0);
  const [isPolling, setIsPolling] = useState(true);

  // Core Datasets
  const [serverInfo, setServerInfo] = useState<ServerInfo | null>(null);
  const [summary, setSummary] = useState<BiometricSummary | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [mappings, setMappings] = useState<Mapping[]>([]);
  const [unmatched, setUnmatched] = useState<Unmatched[]>([]);
  const [punches, setPunches] = useState<PunchLog[]>([]);
  const [settings, setSettings] = useState<BiometricSettingsData>({
    pairingMode: "toggle",
    duplicateWindowMinutes: 2,
    offlineThresholdMinutes: 5,
    autoMatchOnEmployeeNumber: true,
  });
  const [employeesList, setEmployeesList] = useState<EmployeeOption[]>([]);
  const [employeesLoadError, setEmployeesLoadError] = useState<string | null>(null);

  const [setupGuide, setSetupGuide] = useState<"add" | "learn" | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  // Search & Filter States
  const [mappingQuery, setMappingQuery] = useState("");
  const [unmatchedQuery, setUnmatchedQuery] = useState("");
  const [mappingHistory, setMappingHistory] = useState<PunchLog[]>([]);
  const mappingHistoryReqRef = useRef(0);
  const punchReqRef = useRef(0);
  const orgTimeZone = activeMembership(readUser())?.organization.timezone;

  const todayStr = useMemo(() => todayInTimeZone(orgTimeZone), [orgTimeZone]);
  const [punchFilters, setPunchFilters] = useState<{
    from: string;
    to: string;
    deviceId: string;
    q: string;
    limit: number;
    page: number;
  }>({
    from: "",
    to: "",
    deviceId: "",
    q: "",
    limit: 10,
    page: 1,
  });

  // Modal States
  const [addDeviceOpen, setAddDeviceOpen] = useState(false);
  const [deviceForm, setDeviceForm] = useState({
    serialNumber: "",
    name: "",
    location: "",
    timezone: "Asia/Kolkata",
  });
  const [savingDevice, setSavingDevice] = useState(false);

  const [editDeviceOpen, setEditDeviceOpen] = useState(false);
  const [editingDevice, setEditingDevice] = useState<{
    id: string;
    name: string;
    location: string;
    timezone: string;
  } | null>(null);
  const [updatingDevice, setUpdatingDevice] = useState(false);

  const [deviceToDelete, setDeviceToDelete] = useState<Device | null>(null);
  const [deletingDevice, setDeletingDevice] = useState(false);

  // Manual Mapping Modal
  const [addMappingOpen, setAddMappingOpen] = useState(false);
  const [manualMappingForm, setManualMappingForm] = useState({
    deviceUserId: "",
    membershipId: "",
  });
  const [savingMapping, setSavingMapping] = useState(false);
  const [mappingToDelete, setMappingToDelete] = useState<Mapping | null>(null);
  const [deletingMapping, setDeletingMapping] = useState(false);

  // Assign Unmatched Single & Bulk
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [assignTargetUserId, setAssignTargetUserId] = useState("");
  const [assignMembershipId, setAssignMembershipId] = useState("");
  const [assigningSingle, setAssigningSingle] = useState(false);

  const [selectedUnmatchedIds, setSelectedUnmatchedIds] = useState<Set<string>>(new Set());
  const [bulkAssignOpen, setBulkAssignOpen] = useState(false);
  const [bulkMembershipId, setBulkMembershipId] = useState("");
  const [bulkAssigning, setBulkAssigning] = useState(false);

  // Export state
  const [exportingCsv, setExportingCsv] = useState(false);

  const copyToClipboard = (text: string, field: string) => {
    navigator.clipboard.writeText(text);
    setCopiedField(field);
    setTimeout(() => setCopiedField(null), 2000);
  };

  const openAddMachine = () => setSetupGuide("add");

  // 1. Data Fetchers
  const loadSummary = useCallback(async () => {
    try {
      const res = await api<{ success: true; data: BiometricSummary }>(
        "/api/org/attendance/biometric/summary",
      );
      setSummary(res.data);
    } catch {
      // keep previous
    }
  }, []);

  const loadDevices = useCallback(async () => {
    try {
      const res = await api<{ success: true; data: Device[] }>(
        "/api/org/attendance/biometric/devices",
      );
      setDevices(res.data);
    } catch {
      // keep previous
    }
  }, []);

  const loadMappings = useCallback(async () => {
    try {
      const res = await api<{ success: true; data: Mapping[] }>(
        "/api/org/attendance/biometric/mappings",
      );
      setMappings(res.data);
    } catch {
      // keep previous
    }
  }, []);

  const loadMappingHistory = useCallback(async () => {
    const reqId = ++mappingHistoryReqRef.current;
    try {
      const toDay = todayInTimeZone(orgTimeZone);
      const fromDay = shiftDateKey(toDay, -(MAPPING_HISTORY_DAY_SPAN - 1));
      const params = new URLSearchParams({ from: fromDay, to: toDay });
      const rows = await fetchAllPunches(params);
      if (reqId !== mappingHistoryReqRef.current) return;
      setMappingHistory(rows);
    } catch {
      if (reqId !== mappingHistoryReqRef.current) return;
    }
  }, [orgTimeZone]);

  const loadUnmatched = useCallback(async () => {
    try {
      const res = await api<{ success: true; data: Unmatched[] }>(
        "/api/org/attendance/biometric/unmatched",
      );
      setUnmatched(res.data);
    } catch {
      // keep previous
    }
  }, []);

  const loadPunches = useCallback(async () => {
    const reqId = ++punchReqRef.current;
    try {
      const range = boundedPunchRange(punchFilters.from, punchFilters.to, todayStr);
      const params = new URLSearchParams({ from: range.from, to: range.to });
      if (punchFilters.deviceId) params.set("deviceId", punchFilters.deviceId);
      if (punchFilters.q.trim()) params.set("q", punchFilters.q.trim());
      const rows = await fetchAllPunches(params);
      if (reqId !== punchReqRef.current) return;
      setPunches(rows);
    } catch {
      if (reqId !== punchReqRef.current) return;
    }
  }, [punchFilters.deviceId, punchFilters.from, punchFilters.to, punchFilters.q, todayStr]);

  const loadSettingsAndInfo = useCallback(async () => {
    try {
      const [infoRes, setRes] = await Promise.all([
        api<{ success: true; data: ServerInfo }>("/api/org/attendance/biometric/server-info"),
        api<{ success: true; data: BiometricSettingsData }>(
          "/api/org/attendance/biometric/settings",
        ),
      ]);
      setServerInfo(infoRes.data);
      setSettings(setRes.data);
    } catch {
      // keep previous
    }
  }, []);

  const loadEmployees = useCallback(async () => {
    try {
      // Directory returns PeopleDirectory { members }, not a flat array.
      // Cap pages the same way leave/attendance pickers do so large orgs still fill the select.
      // Load onboarded + offboarding so active employees with an open exit case stay assignable.
      const MAX_DIRECTORY_PAGES = 20;
      const pageUrl = (roster: "onboarded" | "offboarding", page: number) =>
        `/api/org/employees?roster=${roster}&employmentStatus=active&perPage=100&page=${page}&sortBy=name&sortOrder=asc`;

      const loadRoster = async (roster: "onboarded" | "offboarding") => {
        const first = await api<{ success: true; data: PeopleDirectory }>(pageUrl(roster, 1));
        const totalPages = Math.min(first.data.pagination?.totalPages ?? 1, MAX_DIRECTORY_PAGES);
        const rest =
          totalPages > 1
            ? await Promise.all(
                Array.from({ length: totalPages - 1 }, (_, index) =>
                  api<{ success: true; data: PeopleDirectory }>(pageUrl(roster, index + 2)),
                ),
              )
            : [];
        return [first, ...rest].flatMap((body) => body.data.members);
      };

      const [onboarded, offboarding] = await Promise.all([
        loadRoster("onboarded"),
        loadRoster("offboarding"),
      ]);

      const byMembershipId = new Map<string, EmployeeOption>();
      for (const m of [...onboarded, ...offboarding]) {
        const membershipId = m.membershipId || m.id;
        if (!membershipId || byMembershipId.has(membershipId)) continue;
        const name =
          [m.firstName, m.lastName].filter(Boolean).join(" ").trim() || m.email || "Employee";
        byMembershipId.set(membershipId, {
          id: membershipId,
          name,
          employeeNumber: m.employeeNumber,
        });
      }

      setEmployeesList(
        Array.from(byMembershipId.values()).sort((a, b) => a.name.localeCompare(b.name)),
      );
      setEmployeesLoadError(null);
    } catch (err) {
      setEmployeesList([]);
      const message =
        err instanceof Error ? err.message : "Could not load employees for assignment.";
      setEmployeesLoadError(message);
      showError(message);
    }
  }, [showError]);

  // Poll handler for active tab and summary.
  // Mappings (+ last-punch aggregation) and mapping punch history are loaded on tab
  // enter / manual refresh / debounced search only — not on the 5s poll — so search
  // keystrokes cannot race history responses and the last-punch groupBy stays off the hot path.
  const pollActiveData = useCallback(async () => {
    await loadSummary();
    if (activeTab === "devices") await loadDevices();
    else if (activeTab === "unmatched") await loadUnmatched();
    else if (activeTab === "punches") await loadPunches();
    setLastUpdated(new Date());
    setSecondsAgo(0);
  }, [activeTab, loadDevices, loadPunches, loadSummary, loadUnmatched]);

  useEffect(() => {
    if (activeTab !== "mappings") return;
    void loadMappingHistory();
  }, [activeTab, loadMappingHistory]);

  // Initial load (runs once on mount so filter changes never reload the whole page).
  const didInitRef = useRef(false);
  const initLoadersRef = useRef({
    loadSummary,
    loadDevices,
    loadMappings,
    loadUnmatched,
    loadPunches,
    loadSettingsAndInfo,
    loadEmployees,
  });
  initLoadersRef.current = {
    loadSummary,
    loadDevices,
    loadMappings,
    loadUnmatched,
    loadPunches,
    loadSettingsAndInfo,
    loadEmployees,
  };

  useEffect(() => {
    if (didInitRef.current) return;
    didInitRef.current = true;
    const init = async () => {
      setInitialLoading(true);
      const loaders = initLoadersRef.current;
      await Promise.all([
        loaders.loadSummary(),
        loaders.loadDevices(),
        loaders.loadMappings(),
        loaders.loadUnmatched(),
        loaders.loadPunches(),
        loaders.loadSettingsAndInfo(),
        loaders.loadEmployees(),
      ]);
      setInitialLoading(false);
      setLastUpdated(new Date());
    };
    void init();
  }, []);

  // Refresh only punch logs when filters change, without resetting the page.
  const punchFiltersInitializedRef = useRef(false);
  useEffect(() => {
    if (!punchFiltersInitializedRef.current) {
      punchFiltersInitializedRef.current = true;
      return;
    }
    const timer = window.setTimeout(() => {
      void loadPunches();
    }, 250);
    return () => window.clearTimeout(timer);
  }, [loadPunches]);

  // Poll only after a machine exists. An empty entity has nothing new to fetch.
  const pollRef = useRef(pollActiveData);
  pollRef.current = pollActiveData;
  const machinesRegisteredNow = (summary?.devicesTotal ?? devices.length) > 0;

  useEffect(() => {
    if (!machinesRegisteredNow) {
      setIsPolling(false);
      return;
    }

    const tick = () => {
      if (document.visibilityState === "visible") {
        setIsPolling(true);
        void pollRef.current();
      } else {
        setIsPolling(false);
      }
    };

    const intervalTimer = window.setInterval(tick, POLL_INTERVAL_MS);
    document.addEventListener("visibilitychange", tick);

    return () => {
      window.clearInterval(intervalTimer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [machinesRegisteredNow]);

  useEffect(() => {
    if (!machinesRegisteredNow) return;
    const timer = window.setInterval(() => {
      setSecondsAgo(Math.floor((Date.now() - lastUpdated.getTime()) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [lastUpdated, machinesRegisteredNow]);

  // Tab switch immediately loads data for that tab (including mappings, which the 5s poll skips).
  useEffect(() => {
    void pollActiveData();
    if (activeTab === "mappings") {
      void loadMappings();
    }
  }, [activeTab, loadMappings, pollActiveData]);

  // Device Actions
  const handleAddDevice = async () => {
    if (!deviceForm.serialNumber.trim() || !deviceForm.name.trim()) {
      showError("Serial number and machine name are required.");
      return;
    }
    setSavingDevice(true);
    try {
      await api("/api/org/attendance/biometric/devices", {
        method: "POST",
        body: JSON.stringify(deviceForm),
      });
      showSuccess("Biometric machine added.");
      setAddDeviceOpen(false);
      setDeviceForm({ serialNumber: "", name: "", location: "", timezone: "Asia/Kolkata" });
      await Promise.all([loadDevices(), loadSummary()]);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to add machine");
    } finally {
      setSavingDevice(false);
    }
  };

  const handleEditDevice = async () => {
    if (!editingDevice || !editingDevice.name.trim()) {
      showError("Device name is required.");
      return;
    }
    setUpdatingDevice(true);
    try {
      await api(`/api/org/attendance/biometric/devices/${editingDevice.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: editingDevice.name,
          location: editingDevice.location || null,
          timezone: editingDevice.timezone,
        }),
      });
      showSuccess("Machine details updated.");
      setEditDeviceOpen(false);
      setEditingDevice(null);
      await loadDevices();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to update machine");
    } finally {
      setUpdatingDevice(false);
    }
  };

  const handleToggleDeviceStatus = async (device: Device) => {
    const nextStatus = device.status === "disabled" ? "offline" : "disabled";
    try {
      await api(`/api/org/attendance/biometric/devices/${device.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: nextStatus }),
      });
      showSuccess(
        nextStatus === "disabled" ? `${device.name} disabled.` : `${device.name} enabled.`,
      );
      await Promise.all([loadDevices(), loadSummary()]);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to toggle machine status");
    }
  };

  const handleDeleteDevice = async () => {
    if (!deviceToDelete) return;
    setDeletingDevice(true);
    try {
      await api(`/api/org/attendance/biometric/devices/${deviceToDelete.id}`, { method: "DELETE" });
      showSuccess(`Removed machine ${deviceToDelete.name}.`);
      setDeviceToDelete(null);
      await Promise.all([loadDevices(), loadSummary()]);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to delete device");
    } finally {
      setDeletingDevice(false);
    }
  };

  // Mapping Actions
  const handleAutoMatch = async () => {
    try {
      const res = await api<{ success: true; message: string; data: { matchedCount: number } }>(
        "/api/org/attendance/biometric/mappings/auto-match",
        { method: "POST" },
      );
      showSuccess(res.message);
      await Promise.all([loadMappings(), loadUnmatched(), loadSummary(), loadPunches()]);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Auto-match failed");
    }
  };

  const handleCreateManualMapping = async () => {
    if (!manualMappingForm.deviceUserId.trim() || !manualMappingForm.membershipId) {
      showError("Machine User ID and Employee are required.");
      return;
    }
    setSavingMapping(true);
    try {
      await api("/api/org/attendance/biometric/mappings", {
        method: "POST",
        body: JSON.stringify(manualMappingForm),
      });
      showSuccess("Employee mapping created and past punches queued!");
      setAddMappingOpen(false);
      setManualMappingForm({ deviceUserId: "", membershipId: "" });
      await Promise.all([loadMappings(), loadUnmatched(), loadSummary(), loadPunches()]);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to create mapping");
    } finally {
      setSavingMapping(false);
    }
  };

  const handleDeleteMapping = async () => {
    if (!mappingToDelete) return;
    setDeletingMapping(true);
    try {
      await api(`/api/org/attendance/biometric/mappings/${mappingToDelete.id}`, {
        method: "DELETE",
      });
      showSuccess("Mapping removed.");
      setMappingToDelete(null);
      await Promise.all([loadMappings(), loadSummary()]);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to remove mapping");
    } finally {
      setDeletingMapping(false);
    }
  };

  // Unmatched Assign Actions
  const handleAssignSingle = async () => {
    if (!assignTargetUserId || !assignMembershipId) {
      showError("Please select an employee to map.");
      return;
    }
    setAssigningSingle(true);
    try {
      await api("/api/org/attendance/biometric/unmatched/map", {
        method: "POST",
        body: JSON.stringify({
          deviceUserId: assignTargetUserId,
          membershipId: assignMembershipId,
        }),
      });
      showSuccess(
        `Mapped Machine ID ${assignTargetUserId}. Name will sync to the biometric machine on its next poll.`,
      );
      setAssignModalOpen(false);
      setAssignTargetUserId("");
      setAssignMembershipId("");
      await Promise.all([loadUnmatched(), loadMappings(), loadSummary(), loadPunches()]);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to map employee");
    } finally {
      setAssigningSingle(false);
    }
  };

  const handleBulkAssign = async () => {
    if (!selectedUnmatchedIds.size || !bulkMembershipId) {
      showError("Select an employee for the selected machine user IDs.");
      return;
    }
    setBulkAssigning(true);
    try {
      const items = Array.from(selectedUnmatchedIds).map((id) => ({
        deviceUserId: id,
        membershipId: bulkMembershipId,
      }));
      await api("/api/org/attendance/biometric/unmatched/map-bulk", {
        method: "POST",
        body: JSON.stringify({ items }),
      });
      showSuccess(
        `Mapped ${selectedUnmatchedIds.size} machine user ID(s). Names will sync to biometric machines on their next poll.`,
      );
      setBulkAssignOpen(false);
      setSelectedUnmatchedIds(new Set());
      setBulkMembershipId("");
      await Promise.all([loadUnmatched(), loadMappings(), loadSummary(), loadPunches()]);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Bulk mapping failed");
    } finally {
      setBulkAssigning(false);
    }
  };

  const toggleSelectUnmatched = (id: string) => {
    setSelectedUnmatchedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllUnmatched = () => {
    if (selectedUnmatchedIds.size === unmatched.length) {
      setSelectedUnmatchedIds(new Set());
    } else {
      setSelectedUnmatchedIds(new Set(unmatched.map((u) => u.deviceUserId)));
    }
  };

  // Punches CSV Export
  const handleExportCsv = async () => {
    setExportingCsv(true);
    try {
      const range = boundedPunchRange(punchFilters.from, punchFilters.to, todayStr);
      const params = new URLSearchParams({
        status: PUNCH_LOG_STATUSES,
        from: range.from,
        to: range.to,
      });
      if (punchFilters.deviceId) params.set("deviceId", punchFilters.deviceId);
      if (punchFilters.q.trim()) params.set("q", punchFilters.q.trim());

      const headers = new Headers();
      headers.set("Accept", "text/csv");
      const token = getToken();
      if (token) headers.set("Authorization", `Bearer ${token}`);
      const orgId = readRequestOrganizationId();
      if (orgId) headers.set("x-organization-id", orgId);

      const res = await fetch(`/api/org/attendance/biometric/punches/export?${params.toString()}`, {
        headers,
      });

      if (!res.ok) {
        throw new Error(`Export failed with HTTP ${res.status}`);
      }

      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `biometric-punches-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      showSuccess("Biometric punches CSV exported successfully.");
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to export punches CSV");
    } finally {
      setExportingCsv(false);
    }
  };

  // Settings Save
  const [savingSettings, setSavingSettings] = useState(false);
  const handleSaveSettings = async () => {
    setSavingSettings(true);
    try {
      await api("/api/org/attendance/biometric/settings", {
        method: "PATCH",
        body: JSON.stringify(settings),
      });
      showSuccess("Biometric attendance settings saved.");
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to save settings");
    } finally {
      setSavingSettings(false);
    }
  };

  // Filtered views
  const filteredMappings = useMemo(() => {
    const q = mappingQuery.trim().toLowerCase();
    if (!q) return mappings;
    return mappings.filter((m) => {
      const name = m.employeeName.toLowerCase();
      const num = (m.employeeNumber || "").toLowerCase();
      const uid = m.deviceUserId.toLowerCase();
      const dept = (m.department || "").toLowerCase();
      const desig = (m.designation || "").toLowerCase();
      return (
        name.includes(q) ||
        num.includes(q) ||
        uid.includes(q) ||
        dept.includes(q) ||
        desig.includes(q)
      );
    });
  }, [mappingQuery, mappings]);

  const filteredUnmatched = useMemo(() => {
    const q = unmatchedQuery.trim().toLowerCase();
    if (!q) return unmatched;
    return unmatched.filter((u) => u.deviceUserId.toLowerCase().includes(q));
  }, [unmatchedQuery, unmatched]);

  const punchLog = useMemo(() => {
    const ignored = punches
      .filter((punch) => punch.status === "ignored")
      .map((punch) => ({
        ...sessionFrom(punch, null),
        checkIn: null,
        ignoredAt: punch.deviceLocalTime || punch.punchedAt,
        ignoredReason: punch.failureReason || "This punch was ignored.",
      }));
    return [...pairPunches(punches), ...ignored].toSorted((a, b) =>
      b.sortKey.localeCompare(a.sortKey),
    );
  }, [punches]);
  const hasIgnoredPunches = punchLog.some((row) => row.ignoredReason);
  const visiblePunchSessions = useMemo(() => {
    const start = (punchFilters.page - 1) * punchFilters.limit;
    return punchLog.slice(start, start + punchFilters.limit);
  }, [punchFilters.limit, punchFilters.page, punchLog]);
  const latestSessionByMember = useMemo(() => {
    const grouped = new Map<string, PunchSession[]>();
    for (const session of pairPunches(mappingHistory)) {
      const key = session.membershipId || session.deviceUserId;
      const list = grouped.get(key) ?? [];
      list.push(session);
      grouped.set(key, list);
    }
    const map = new Map<string, PunchSession>();
    for (const [key, sessions] of grouped) {
      const completed = sessions.find((session) => session.checkIn && session.checkOut);
      const chosen = completed ?? sessions[0];
      if (chosen) map.set(key, chosen);
    }
    return map;
  }, [mappingHistory]);

  if (initialLoading) {
    return <LoadingMark label="Loading biometric attendance operations..." />;
  }

  const isDeviceLive = (d: Device) => {
    if (d.status === "disabled") return false;
    if (!d.lastSeenAt) return false;
    const thresholdMs = (settings.offlineThresholdMinutes || 5) * 60 * 1000;
    return Date.now() - new Date(d.lastSeenAt).getTime() < thresholdMs;
  };
  const machineDetails: { label: string; render: (device: Device) => ReactNode }[] = [
    {
      label: "Serial Number",
      render: (device) => (
        <code style={{ fontSize: "0.85rem", fontWeight: 600 }}>{device.serialNumber}</code>
      ),
    },
    { label: "Location", render: (device) => device.location || "—" },
    {
      label: "Status",
      render: (device) => {
        const online = isDeviceLive(device);
        const disabled = device.status === "disabled";
        return (
          <span
            className={`la-status ${disabled ? "is-muted" : online ? "is-approved" : "is-rejected"}`}
          >
            {disabled ? "Disabled" : online ? "Online" : "Offline"}
          </span>
        );
      },
    },
    {
      label: "IP Address",
      render: (device) => <span style={{ fontSize: "0.85rem" }}>{device.ipAddress || "—"}</span>,
    },
    {
      label: "Last Heartbeat",
      render: (device) => (
        <span title={device.lastSeenAt ? new Date(device.lastSeenAt).toLocaleString() : undefined}>
          {formatRelativeTime(device.lastSeenAt)}
        </span>
      ),
    },
    {
      label: "Last Punch",
      render: (device) => (
        <span
          title={device.lastPunchAt ? new Date(device.lastPunchAt).toLocaleString() : undefined}
        >
          {formatRelativeTime(device.lastPunchAt)}
        </span>
      ),
    },
    { label: "Total Punches", render: (device) => <strong>{device.totalPunches}</strong> },
  ];
  const machinesRegistered = summary?.devicesTotal ?? devices.length;
  const machineOnline = (summary?.devicesOnline ?? 0) > 0;
  const machineLabel =
    machinesRegistered === 0
      ? "No machine connected"
      : machineOnline
        ? "Machine online"
        : "No machine online";
  const refreshLabel = !isPolling ? "Refresh paused" : refreshAgeLabel(secondsAgo);
  const noMachine = devices.length === 0;

  return (
    <div
      className="biometric-ops-console"
      style={{ display: "flex", flexDirection: "column", gap: "1rem" }}
    >
      {/* 1. Operational Summary KPI Row */}
      <div className="bio-stat-grid">
        <article
          className="la-stat is-blue"
          onClick={() => {
            setPunchFilters((prev) => ({
              ...prev,
              from: todayStr,
              to: todayStr,
              page: 1,
            }));
            setActiveTab("punches");
          }}
          title="Click to view today's punches"
        >
          <span className="la-stat-icon" aria-hidden>
            <Fingerprint size={18} />
          </span>
          <span>
            <strong>{summary?.punchesToday ?? 0}</strong>
            <span>Punches Today</span>
          </span>
        </article>

        <article
          className={`la-stat ${summary && summary.unmatchedIds > 0 ? "is-red" : "is-green"}`}
          onClick={() => setActiveTab("unmatched")}
          title="Click to resolve unmatched punches"
        >
          <span className="la-stat-icon" aria-hidden>
            <AlertTriangle size={18} />
          </span>
          <span>
            <strong>{summary?.unmatchedIds ?? 0}</strong>
            <span>Unmatched Machine IDs</span>
          </span>
        </article>

        <article
          className={`la-stat ${machineOnline ? "is-green" : "is-amber"}`}
          onClick={() => setActiveTab("devices")}
          title="Click to view machine registry"
        >
          <span className="la-stat-icon" aria-hidden>
            <Cpu size={18} />
          </span>
          <span>
            <strong>
              {summary?.devicesOnline ?? 0} / {summary?.devicesTotal ?? 0}
            </strong>
            <span>Machines Online</span>
          </span>
        </article>

        <article
          className="la-stat is-teal"
          onClick={() => setActiveTab("punches")}
          title="Click to inspect the latest punch"
        >
          <span className="la-stat-icon" aria-hidden>
            <Clock size={18} />
          </span>
          <span>
            <strong>{summary?.lastPunchAt ? formatRelativeTime(summary.lastPunchAt) : "—"}</strong>
            <span>
              {summary?.lastPunchDeviceUserId
                ? `Last Punch (${summary.lastPunchDeviceUserId})`
                : "Last Punch"}
            </span>
          </span>
        </article>
      </div>

      {/* 2. Top Live-Indicator & Collapsible ADMS Setup Bar */}
      <div className="bio-sync-bar">
        <div className="bio-sync-status">
          <span className={`bio-sync-dot ${machineOnline ? "is-live" : "is-idle"}`} aria-hidden />
          <span>{machineLabel}</span>
          {machinesRegistered > 0 ? <span className="bio-sync-refresh">{refreshLabel}</span> : null}
        </div>
      </div>

      {/* 3. Sub-Tabs Navigation */}
      <div className="bio-tab-row">
        <div className="la-segment" role="tablist">
          <button
            type="button"
            className={`la-segment-btn ${activeTab === "punches" ? "is-active" : ""}`}
            onClick={() => setActiveTab("punches")}
          >
            Punch Logs
          </button>
          <button
            type="button"
            className={`la-segment-btn ${activeTab === "mappings" ? "is-active" : ""}`}
            onClick={() => setActiveTab("mappings")}
          >
            Employee Mappings ({mappings.length})
          </button>
          <button
            type="button"
            className={`la-segment-btn ${activeTab === "unmatched" ? "is-active" : ""}`}
            onClick={() => setActiveTab("unmatched")}
          >
            <span>Unmatched Punches</span>
            {unmatched.length > 0 && <span className="bio-count-pill">{unmatched.length}</span>}
          </button>
          <button
            type="button"
            className={`la-segment-btn ${activeTab === "devices" ? "is-active" : ""}`}
            onClick={() => setActiveTab("devices")}
          >
            Machines ({devices.length})
          </button>
          {/* Settings tab hidden for now.
          <button
            type="button"
            className={`la-segment-btn ${activeTab === "settings" ? "is-active" : ""}`}
            onClick={() => setActiveTab("settings")}
          >
            Settings
          </button>
          */}
        </div>

        {(canManage || activeTab === "punches") && (
          <div className="bio-tab-actions">
            {canManage && activeTab === "devices" && (
              <Button variant="primary" onClick={openAddMachine}>
                <Plus size={16} /> Add biometric machine
              </Button>
            )}
            {canManage && activeTab === "mappings" && !noMachine && (
              <Button variant="primary" onClick={() => setAddMappingOpen(true)}>
                <Plus size={16} /> Add Mapping
              </Button>
            )}
            {canManage &&
              activeTab === "unmatched" &&
              !noMachine &&
              selectedUnmatchedIds.size > 0 && (
                <Button variant="primary" onClick={() => setBulkAssignOpen(true)}>
                  <Users size={16} /> Assign Selected ({selectedUnmatchedIds.size})
                </Button>
              )}
            {activeTab === "punches" && !noMachine && (
              <Button
                variant="primary"
                onClick={handleExportCsv}
                disabled={exportingCsv || punchLog.length === 0}
                title="Download the punches for the current filters"
              >
                <Download size={16} aria-hidden />
                {exportingCsv ? "Exporting…" : "Export CSV"}
              </Button>
            )}
          </div>
        )}
      </div>

      {/* 4. Tab Content: Machines */}
      {activeTab === "devices" && (
        <div className="la-panel bio-panel">
          {noMachine ? (
            <NoMachinePrompt canAdd={canManage} onAdd={openAddMachine} />
          ) : (
            <PagedTable
              items={devices}
              resetKey={devices.length}
              itemLabel="machines"
              className="data-table-wrap bio-device-table-wrap"
            >
              {(pageRows) => (
                <table className="data-table la-table bio-device-table">
                  <thead>
                    <tr>
                      <th>Device Name</th>
                      {machineDetails.map(({ label }) => (
                        <th key={label} className="compact-table-column">
                          {label}
                        </th>
                      ))}
                      {canManage && <th className="bio-device-actions-col">Actions</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {pageRows.map((d) => {
                      const details = machineDetails.map(({ label, render }) => ({
                        label,
                        value: render(d),
                      }));
                      const disabled = d.status === "disabled";
                      return (
                        <tr key={d.id}>
                          <td>
                            <strong>{d.name}</strong>
                            {d.timezone && (
                              <div className="muted" style={{ fontSize: "0.75rem" }}>
                                {d.timezone}
                              </div>
                            )}
                            <CompactTableDetails items={details} />
                          </td>
                          {details.map(({ label, value }) => (
                            <td key={label} className="compact-table-column">
                              {value}
                            </td>
                          ))}
                          {canManage && (
                            <td className="bio-device-actions-col">
                              <div className="bio-row-actions">
                                <button
                                  type="button"
                                  className="bio-icon-btn"
                                  onClick={() => {
                                    setEditingDevice({
                                      id: d.id,
                                      name: d.name,
                                      location: d.location || "",
                                      timezone: d.timezone || "Asia/Kolkata",
                                    });
                                    setEditDeviceOpen(true);
                                  }}
                                  title="Edit machine details"
                                >
                                  <Edit2 size={14} />
                                </button>
                                <button
                                  type="button"
                                  className="bio-icon-btn"
                                  onClick={() => void handleToggleDeviceStatus(d)}
                                  title={disabled ? "Enable machine" : "Disable machine"}
                                >
                                  {disabled ? (
                                    <Power size={14} color="#16a34a" />
                                  ) : (
                                    <PowerOff size={14} color="#dc2626" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  className="bio-icon-btn"
                                  onClick={() => setDeviceToDelete(d)}
                                  title="Delete machine"
                                >
                                  <Trash2 size={14} color="#dc2626" />
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </PagedTable>
          )}
        </div>
      )}

      {/* 5. Tab Content: Employee Mappings */}
      {activeTab === "mappings" && (
        <div className="la-panel bio-panel">
          {noMachine ? (
            <NoMachinePrompt canAdd={canManage} onAdd={openAddMachine} />
          ) : (
            <>
              <div
                className="la-filterbar"
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "0.75rem",
                }}
              >
                <SearchField
                  containerClassName="la-search-wrap"
                  containerStyle={{ flex: "1 1 320px", maxWidth: "480px" }}
                  type="search"
                  className="input input-sm"
                  placeholder="Search by employee name or machine user ID"
                  value={mappingQuery}
                  onChange={(e) => setMappingQuery(e.target.value)}

                  aria-label="Search by employee name or machine user ID"
                />
                <div style={{ fontSize: "0.85rem", color: "var(--muted, #64748b)" }}>
                  Showing {filteredMappings.length} of {mappings.length} mapping(s)
                </div>
              </div>

              {filteredMappings.length === 0 ? (
                <div className="la-empty-state">
                  <Users size={36} className="muted" style={{ marginBottom: "0.5rem" }} />
                  <strong className="la-empty-title">No employee mappings found</strong>
                  <p className="la-empty-message">
                    {mappingQuery
                      ? "No mappings match your search query."
                      : "Map biometric machine user IDs to employee profiles to automatically connect punch events."}
                  </p>
                  {canManage && !mappingQuery && (
                    <div style={{ display: "flex", gap: "0.5rem", marginTop: "0.5rem" }}>
                      <Button variant="ghost" onClick={handleAutoMatch}>
                        <Users size={16} /> Auto-Match Employees
                      </Button>
                      <Button variant="primary" onClick={() => setAddMappingOpen(true)}>
                        <Plus size={16} /> Add Mapping
                      </Button>
                    </div>
                  )}
                </div>
              ) : (
                <PagedTable
                  items={filteredMappings}
                  resetKey={mappingQuery}
                  itemLabel="mappings"
                  className="data-table-wrap"
                >
                  {(pageRows) => (
                    <table className="data-table la-table bio-map-table">
                      <thead>
                        <tr>
                          <th>Employee name</th>
                          <th>Machine user ID</th>
                          <th>Department</th>
                          <th>Check-in</th>
                          <th>Check-out</th>
                          <th>Linked on</th>
                          {canManage ? <th style={{ textAlign: "right" }}>Actions</th> : null}
                        </tr>
                      </thead>
                      <tbody>
                        {pageRows.map((m) => {
                          const session =
                            latestSessionByMember.get(m.membershipId) ||
                            latestSessionByMember.get(m.deviceUserId);
                          return (
                            <tr key={m.id}>
                              <td>
                                <strong>{m.employeeName}</strong>
                              </td>
                              <td>
                                <code style={{ fontSize: "0.85rem", fontWeight: 600 }}>
                                  {m.deviceUserId}
                                </code>
                              </td>
                              <td>{m.department || "—"}</td>
                              <td>
                                <PunchStamp value={session?.checkIn ?? null} />
                              </td>
                              <td>
                                <PunchStamp value={session?.checkOut ?? null} />
                              </td>
                              <td>
                                <PunchStamp value={m.createdAt} />
                              </td>
                              {canManage ? (
                                <td style={{ textAlign: "right" }}>
                                  <div className="bio-row-actions">
                                    <button
                                      type="button"
                                      className="bio-icon-btn"
                                      onClick={() => setMappingToDelete(m)}
                                      title="Remove mapping"
                                    >
                                      <Trash2 size={14} color="#dc2626" />
                                    </button>
                                  </div>
                                </td>
                              ) : null}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </PagedTable>
              )}
            </>
          )}
        </div>
      )}
      {/* 6. Tab Content: Unmatched Punches */}
      {activeTab === "unmatched" && (
        <div className="la-panel bio-panel">
          {noMachine ? (
            <NoMachinePrompt canAdd={canManage} onAdd={openAddMachine} />
          ) : (
            <>
              <div
                className="la-filterbar"
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "0.75rem",
                }}
              >
                <SearchField
                  containerClassName="la-search-wrap"
                  containerStyle={{ flex: "1 1 300px", maxWidth: "400px" }}
                  type="search"
                  className="input input-sm"
                  placeholder="Search by machine user ID..."
                  value={unmatchedQuery}
                  onChange={(e) => setUnmatchedQuery(e.target.value)}

                  aria-label="Search by machine user ID"
                />

                {canManage && unmatched.length > 0 && (
                  <div style={{ display: "flex", gap: "0.5rem" }}>
                    <Button variant="ghost" onClick={handleAutoMatch}>
                      <Users size={16} /> Auto-Match All
                    </Button>
                  </div>
                )}
              </div>

              {filteredUnmatched.length === 0 ? (
                <div className="la-empty-state">
                  <Check size={40} style={{ color: "#22c55e", marginBottom: "0.5rem" }} />
                  <strong className="la-empty-title">All caught up!</strong>
                  <p className="la-empty-message">
                    {unmatchedQuery
                      ? "No unmatched punches match your search query."
                      : "There are no unmatched biometric punches waiting for employee resolution."}
                  </p>
                </div>
              ) : (
                <PagedTable
                  items={filteredUnmatched}
                  resetKey={unmatchedQuery}
                  itemLabel="unmatched punches"
                  className="data-table-wrap"
                >
                  {(pageRows) => (
                    <table className="data-table la-table">
                      <thead>
                        <tr>
                          {canManage && (
                            <th style={{ width: "38px", textAlign: "center" }}>
                              <input
                                type="checkbox"
                                checked={
                                  unmatched.length > 0 &&
                                  selectedUnmatchedIds.size === unmatched.length
                                }
                                onChange={toggleSelectAllUnmatched}
                                aria-label="Select all unmatched machine IDs"
                              />
                            </th>
                          )}
                          <th>Machine User ID</th>
                          <th>Punches Captured</th>
                          <th>First Activity</th>
                          <th>Last Activity</th>
                          <th>Device Time (Last)</th>
                          {canManage && <th style={{ textAlign: "right" }}>Resolution</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {pageRows.map((u) => {
                          const isSelected = selectedUnmatchedIds.has(u.deviceUserId);
                          return (
                            <tr
                              key={u.deviceUserId}
                              style={{
                                background: isSelected ? "rgba(37, 99, 235, 0.05)" : undefined,
                              }}
                            >
                              {canManage && (
                                <td style={{ textAlign: "center" }}>
                                  <input
                                    type="checkbox"
                                    checked={isSelected}
                                    onChange={() => toggleSelectUnmatched(u.deviceUserId)}
                                    aria-label={`Select ${u.deviceUserId}`}
                                  />
                                </td>
                              )}
                              <td>
                                <code
                                  style={{ fontSize: "0.9rem", fontWeight: 600, color: "#ef4444" }}
                                >
                                  {u.deviceUserId}
                                </code>
                              </td>
                              <td>
                                <strong>{u.punchCount}</strong>
                              </td>
                              <td>{formatLocalDate(u.firstSeen)}</td>
                              <td>{formatLocalDate(u.lastSeen)}</td>
                              <td>
                                <code style={{ fontSize: "0.85rem" }}>{u.lastDeviceLocalTime}</code>
                              </td>
                              {canManage && (
                                <td style={{ textAlign: "right" }}>
                                  <Button
                                    variant="primary"
                                    onClick={() => {
                                      setAssignTargetUserId(u.deviceUserId);
                                      setAssignMembershipId("");
                                      setAssignModalOpen(true);
                                    }}
                                    style={{ padding: "0.3rem 0.65rem", fontSize: "0.8rem" }}
                                  >
                                    Assign to Employee
                                  </Button>
                                </td>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </PagedTable>
              )}
            </>
          )}
        </div>
      )}

      {/* 7. Tab Content: Punch Logs */}
      {activeTab === "punches" && (
        <div className="la-panel bio-panel">
          {noMachine ? (
            <NoMachinePrompt canAdd={canManage} onAdd={openAddMachine} />
          ) : (
            <>
              {/* Punch Filters Bar */}
              <div className="la-filterbar la-filterbar-fields att-history-filters bio-punch-filters">
                <SearchField
                  containerClassName="la-search"

                  type="search"
                  placeholder="Search punches..."
                  value={punchFilters.q}
                  onChange={(e) =>
                    setPunchFilters((prev) => ({ ...prev, q: e.target.value, page: 1 }))
                  }

                  aria-label="Search punches"
                />
                <Select
                  compact
                  className="bio-machine-select"
                  aria-label="Machine"
                  value={punchFilters.deviceId || "all"}
                  onChange={(deviceId) =>
                    setPunchFilters((prev) => ({
                      ...prev,
                      deviceId: deviceId === "all" ? "" : deviceId,
                      page: 1,
                    }))
                  }
                  options={[
                    { value: "all", label: "All machines" },
                    ...devices.map((device) => ({
                      value: device.id,
                      label: device.name,
                      description: device.serialNumber,
                    })),
                  ]}
                />
                <label className="la-field att-range-field">
                  <span>From</span>
                  <input
                    type="date"
                    aria-label="From"
                    value={punchFilters.from}
                    onChange={(e) =>
                      setPunchFilters((prev) => ({
                        ...prev,
                        ...orderedDateRange(e.target.value, prev.to),
                        page: 1,
                      }))
                    }
                  />
                </label>
                <label className="la-field att-range-field">
                  <span>To</span>
                  <input
                    type="date"
                    aria-label="To"
                    value={punchFilters.to}
                    onChange={(e) =>
                      setPunchFilters((prev) => ({
                        ...prev,
                        ...orderedDateRange(prev.from, e.target.value),
                        page: 1,
                      }))
                    }
                  />
                </label>
                <button
                  type="button"
                  className="bio-filter-clear"
                  disabled={
                    !punchFilters.q &&
                    !punchFilters.deviceId &&
                    !punchFilters.from &&
                    !punchFilters.to
                  }
                  onClick={() =>
                    setPunchFilters((prev) => ({
                      ...prev,
                      q: "",
                      deviceId: "",
                      from: "",
                      to: "",
                      page: 1,
                    }))
                  }
                >
                  Clear
                </button>
              </div>

              {punchLog.length === 0 ? (
                <div className="la-empty-state">
                  <Fingerprint size={36} className="muted" style={{ marginBottom: "0.5rem" }} />
                  <strong className="la-empty-title">No punches</strong>
                  <p className="la-empty-message">
                    No punches match the selected dates and filters.
                  </p>
                </div>
              ) : (
                <div className="data-table-wrap bio-punch-table-wrap" data-paginated-table>
                  <table className="data-table la-table bio-punch-table">
                    <thead>
                      <tr>
                        <th>Employee name</th>
                        <th className="compact-table-column">Machine user ID</th>
                        <th className="compact-table-column">Department</th>
                        <th className="compact-table-column bio-punch-date-col">Date</th>
                        <th className="bio-punch-time-col">Check-in</th>
                        <th className="bio-punch-time-col">Check-out</th>
                        {hasIgnoredPunches ? <th>Ignored punch</th> : null}
                      </tr>
                    </thead>
                    <tbody>
                      {visiblePunchSessions.map((session) => {
                        const checkIn = stampFromLocal(session.checkIn);
                        const checkOut = stampFromLocal(session.checkOut);
                        const ignored = stampFromLocal(session.ignoredAt);
                        const punchDate = checkIn?.date || checkOut?.date || ignored?.date || "—";
                        const deviceUser = (
                          <code style={{ fontSize: "0.85rem", fontWeight: 600 }}>
                            {session.deviceUserId}
                          </code>
                        );
                        const department = session.department || "—";
                        const details = [
                          { label: "Machine user ID", value: deviceUser },
                          { label: "Department", value: department },
                          { label: "Date", value: punchDate },
                        ];
                        return (
                          <tr key={session.id}>
                            <td>
                              <strong>{session.employeeName || "—"}</strong>
                              <CompactTableDetails items={details} />
                            </td>
                            {details.map(({ label, value }) => (
                              <td key={label} className="compact-table-column">
                                {value}
                              </td>
                            ))}
                            <td className="bio-punch-time-col">
                              <span>{checkIn?.time || "—"}</span>
                            </td>
                            <td className="bio-punch-time-col">
                              <span>{checkOut?.time || "—"}</span>
                            </td>
                            {hasIgnoredPunches ? (
                              <td>
                                {session.ignoredReason
                                  ? `${ignored?.time ?? ""} · ${session.ignoredReason}`
                                  : "—"}
                              </td>
                            ) : null}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>

                  <TablePagination
                    page={punchFilters.page}
                    pageSize={punchFilters.limit}
                    totalItems={punchLog.length}
                    itemLabel="records"
                    onPageChange={(nextPage) =>
                      setPunchFilters((prev) => ({ ...prev, page: nextPage }))
                    }
                  />
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Settings screen hidden for now. */}
      {biometricSettingsVisible() ? (
        <div
          style={{ maxWidth: "680px", display: "flex", flexDirection: "column", gap: "1.25rem" }}
        >
          <div
            className="card"
            style={{ padding: "1.25rem", display: "flex", flexDirection: "column", gap: "1rem" }}
          >
            <h3 style={{ fontSize: "1.05rem", fontWeight: 600, margin: 0 }}>
              Biometric Attendance Engine Rules
            </h3>

            {/* Pairing Mode */}
            <div>
              <label
                style={{
                  fontSize: "0.85rem",
                  fontWeight: 600,
                  display: "block",
                  marginBottom: "0.4rem",
                }}
              >
                Session Pairing Mode
              </label>
              <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
                <label
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    gap: "0.5rem",
                    padding: "0.6rem 0.75rem",
                    border:
                      settings.pairingMode === "toggle"
                        ? "1px solid var(--primary, #2563eb)"
                        : "1px solid var(--border, #e2e8f0)",
                    borderRadius: "6px",
                    background:
                      settings.pairingMode === "toggle" ? "rgba(37, 99, 235, 0.05)" : "transparent",
                    cursor: "pointer",
                  }}
                >
                  <input
                    type="radio"
                    name="pairingMode"
                    value="toggle"
                    checked={settings.pairingMode === "toggle"}
                    onChange={() => setSettings((s) => ({ ...s, pairingMode: "toggle" }))}
                  />
                  <div>
                    <strong>Toggle Mode (Recommended)</strong>
                    <p style={{ margin: 0, fontSize: "0.8rem", color: "var(--muted, #64748b)" }}>
                      Ignores the machine In/Out flag and alternates by order: 1st punch = Check In
                      (open until the next punch), 2nd = Check Out, and so on. Use this when the
                      device always sends the same status for every punch.
                    </p>
                  </div>
                </label>

                <label
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    gap: "0.5rem",
                    padding: "0.6rem 0.75rem",
                    border:
                      settings.pairingMode === "device"
                        ? "1px solid var(--primary, #2563eb)"
                        : "1px solid var(--border, #e2e8f0)",
                    borderRadius: "6px",
                    background:
                      settings.pairingMode === "device" ? "rgba(37, 99, 235, 0.05)" : "transparent",
                    cursor: "pointer",
                  }}
                >
                  <input
                    type="radio"
                    name="pairingMode"
                    value="device"
                    checked={settings.pairingMode === "device"}
                    onChange={() => setSettings((s) => ({ ...s, pairingMode: "device" }))}
                  />
                  <div>
                    <strong>Device Direction Mode</strong>
                    <p style={{ margin: 0, fontSize: "0.8rem", color: "var(--muted, #64748b)" }}>
                      Strictly honors In / Out buttons pressed on the machine keypad (Mode 0 = In,
                      Mode 1 = Out).
                    </p>
                  </div>
                </label>
              </div>
            </div>

            {/* Duplicate Window — device mode uses this setting; toggle uses a fixed ~15s bounce floor */}
            <div>
              <label
                style={{
                  fontSize: "0.85rem",
                  fontWeight: 600,
                  display: "block",
                  marginBottom: "0.25rem",
                }}
              >
                Duplicate Punch Suppression Window (Minutes)
              </label>
              <input
                type="number"
                min={0}
                max={60}
                className="input"
                style={{ width: "160px" }}
                value={settings.duplicateWindowMinutes}
                disabled={settings.pairingMode === "toggle"}
                onChange={(e) =>
                  setSettings((s) => ({
                    ...s,
                    duplicateWindowMinutes: parseInt(e.target.value, 10) || 0,
                  }))
                }
              />
              <p
                style={{
                  margin: "0.25rem 0 0",
                  fontSize: "0.75rem",
                  color: "var(--muted, #64748b)",
                }}
              >
                {settings.pairingMode === "toggle"
                  ? "In Toggle Mode, punches still alternate in order (1st = check-in, 2nd = check-out, …). Accidental double-taps within ~15 seconds are collapsed; a re-check-in after about a minute still opens a new session. Exact same-second repeats are already ignored at ingest. This minute setting applies only in Device Direction Mode."
                  : "In Device Direction Mode, rapid successive punches with the same In/Out flag within this window are collapsed into one."}
              </p>
            </div>

            {/* Offline Threshold */}
            <div>
              <label
                style={{
                  fontSize: "0.85rem",
                  fontWeight: 600,
                  display: "block",
                  marginBottom: "0.25rem",
                }}
              >
                Machine Offline Threshold (Minutes)
              </label>
              <input
                type="number"
                min={1}
                max={60}
                className="input"
                style={{ width: "160px" }}
                value={settings.offlineThresholdMinutes}
                onChange={(e) =>
                  setSettings((s) => ({
                    ...s,
                    offlineThresholdMinutes: parseInt(e.target.value, 10) || 1,
                  }))
                }
              />
              <p
                style={{
                  margin: "0.25rem 0 0",
                  fontSize: "0.75rem",
                  color: "var(--muted, #64748b)",
                }}
              >
                A machine will transition from Online to Offline if no heartbeat request arrives
                within this duration.
              </p>
            </div>

            {/* Auto-match checkbox */}
            <div style={{ paddingTop: "0.5rem", borderTop: "1px solid var(--border, #e2e8f0)" }}>
              <label
                style={{ display: "flex", alignItems: "center", gap: "0.5rem", cursor: "pointer" }}
              >
                <input
                  type="checkbox"
                  checked={settings.autoMatchOnEmployeeNumber}
                  onChange={(e) =>
                    setSettings((s) => ({ ...s, autoMatchOnEmployeeNumber: e.target.checked }))
                  }
                />
                <div>
                  <strong style={{ fontSize: "0.85rem" }}>Auto-Match Exact Employee Numbers</strong>
                  <p style={{ margin: 0, fontSize: "0.75rem", color: "var(--muted, #64748b)" }}>
                    When enabled, unmapped machine user IDs that exactly match an employee number
                    (e.g. <code>101</code> or <code>183TBP</code>) are paired automatically. Partial
                    matches are never used.
                  </p>
                </div>
              </label>
            </div>

            {canManage && (
              <div style={{ marginTop: "0.5rem" }}>
                <Button variant="primary" onClick={handleSaveSettings} disabled={savingSettings}>
                  {savingSettings ? "Saving…" : "Save Biometric Settings"}
                </Button>
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* MODALS */}

      <FormModal
        className="bio-device-modal"
        open={setupGuide !== null}
        title={
          setupGuide === "learn" ? "How to connect a biometric machine" : "Add biometric machine"
        }
        description={
          setupGuide === "learn"
            ? "These five steps are how the machine reaches this HRMS."
            : "Set the machine cloud server first. Then add the machine here."
        }
        submitLabel={setupGuide === "learn" ? "Done" : "Add biometric machine"}
        onSubmit={() => {
          const mode = setupGuide;
          setSetupGuide(null);
          if (mode === "add") setAddDeviceOpen(true);
        }}
        onClose={() => setSetupGuide(null)}
      >
        <ol className="bio-adms-steps">
          <li>
            <strong>Open the cloud server menu</strong>
            <p>On the machine, open Menu, then Comm., then Cloud Server Setting (or ADMS).</p>
          </li>
          <li>
            <strong>Enter the server address</strong>
            <p>Type the address exactly. Do not include http:// or https://.</p>
            {serverInfo ? (
              <div className="bio-adms-row">
                <span className="bio-adms-label">Server address</span>
                <span className="bio-adms-value">
                  <code>{serverInfo.serverAddress}</code>
                </span>
                <button
                  type="button"
                  className="bio-adms-copy-btn"
                  onClick={() => copyToClipboard(serverInfo.serverAddress, "addr")}
                  title="Copy address"
                >
                  {copiedField === "addr" ? <Check size={14} /> : <Copy size={14} />}
                </button>
              </div>
            ) : (
              <p>Server address is still loading.</p>
            )}
          </li>
          <li>
            <strong>Enter the server port</strong>
            <p>Use this port on the machine.</p>
            {serverInfo ? (
              <div className="bio-adms-row">
                <span className="bio-adms-label">Server port</span>
                <span className="bio-adms-value">
                  <code>{serverInfo.serverPort}</code>
                </span>
                <button
                  type="button"
                  className="bio-adms-copy-btn"
                  onClick={() => copyToClipboard(String(serverInfo.serverPort), "port")}
                  title="Copy port"
                >
                  {copiedField === "port" ? <Check size={14} /> : <Copy size={14} />}
                </button>
              </div>
            ) : (
              <p>Server port is still loading.</p>
            )}
          </li>
          <li>
            <strong>Set domain mode and HTTPS</strong>
            <p>
              {serverInfo
                ? `Set Domain mode to ${serverInfo.isDomain ? "ON" : "OFF"} and HTTPS to ${serverInfo.httpsRequired ? "ON" : "OFF"}.`
                : "Domain mode and HTTPS appear here once the server details load."}
            </p>
          </li>
          <li>
            <strong>Note the current machine settings</strong>
            <p>
              Write down the server address already on the machine, such as 192.168.0.10:9090, so
              you can switch back if needed.
            </p>
          </li>
        </ol>
        {serverInfo?.notes ? <p className="field-help">{serverInfo.notes}</p> : null}
      </FormModal>

      <FormModal
        className="bio-device-modal"
        open={addDeviceOpen}
        title="Add biometric machine"
        description="Enter the serial number, name, physical location, and time zone."
        submitLabel="Add biometric machine"
        busy={savingDevice}
        onSubmit={handleAddDevice}
        onClose={() => setAddDeviceOpen(false)}
      >
        <label>
          Machine serial number
          <input
            type="text"
            required
            placeholder="e.g. CQZ7232860416"
            value={deviceForm.serialNumber}
            onChange={(e) => setDeviceForm((f) => ({ ...f, serialNumber: e.target.value }))}
          />
        </label>
        <label>
          Machine name
          <input
            type="text"
            required
            placeholder="e.g. Office Front Gate"
            value={deviceForm.name}
            onChange={(e) => setDeviceForm((f) => ({ ...f, name: e.target.value }))}
          />
        </label>
        <label>
          Physical location
          <input
            type="text"
            placeholder="e.g. Building A - Ground Floor"
            value={deviceForm.location}
            onChange={(e) => setDeviceForm((f) => ({ ...f, location: e.target.value }))}
          />
        </label>
        <label>
          Time zone
          <input
            type="text"
            value={deviceForm.timezone}
            onChange={(e) => setDeviceForm((f) => ({ ...f, timezone: e.target.value }))}
          />
        </label>
      </FormModal>

      {/* 2. Edit Machine Modal */}
      <FormModal
        open={editDeviceOpen}
        title="Edit Biometric Machine"
        submitLabel={updatingDevice ? "Updating…" : "Save Changes"}
        busy={updatingDevice}
        onSubmit={handleEditDevice}
        onClose={() => {
          setEditDeviceOpen(false);
          setEditingDevice(null);
        }}
      >
        {editingDevice && (
          <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
            <div>
              <label
                style={{
                  fontSize: "0.8rem",
                  fontWeight: 600,
                  display: "block",
                  marginBottom: "0.25rem",
                }}
              >
                Machine Name *
              </label>
              <input
                type="text"
                className="input"
                value={editingDevice.name}
                onChange={(e) =>
                  setEditingDevice((prev) => (prev ? { ...prev, name: e.target.value } : null))
                }
              />
            </div>
            <div>
              <label
                style={{
                  fontSize: "0.8rem",
                  fontWeight: 600,
                  display: "block",
                  marginBottom: "0.25rem",
                }}
              >
                Physical Location
              </label>
              <input
                type="text"
                className="input"
                value={editingDevice.location}
                onChange={(e) =>
                  setEditingDevice((prev) => (prev ? { ...prev, location: e.target.value } : null))
                }
              />
            </div>
            <div>
              <label
                style={{
                  fontSize: "0.8rem",
                  fontWeight: 600,
                  display: "block",
                  marginBottom: "0.25rem",
                }}
              >
                Timezone
              </label>
              <input
                type="text"
                className="input"
                value={editingDevice.timezone}
                onChange={(e) =>
                  setEditingDevice((prev) => (prev ? { ...prev, timezone: e.target.value } : null))
                }
              />
            </div>
          </div>
        )}
      </FormModal>

      {/* 3. Confirm Delete Device Dialog */}
      <ConfirmDialog
        open={Boolean(deviceToDelete)}
        title={`Delete Machine ${deviceToDelete?.name}?`}
        description="Are you sure you want to delete this biometric machine? Existing attendance records will be retained, but new punches from this device will be rejected until re-registered."
        confirmLabel="Delete Machine"
        danger
        busy={deletingDevice}
        onConfirm={handleDeleteDevice}
        onClose={() => setDeviceToDelete(null)}
      />

      {/* 4. Add Manual Mapping Modal */}
      <FormModal
        open={addMappingOpen}
        title="Add Employee Biometric Mapping"
        submitLabel={savingMapping ? "Saving…" : "Save Mapping"}
        busy={savingMapping}
        onSubmit={handleCreateManualMapping}
        onClose={() => setAddMappingOpen(false)}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
          <div>
            <label
              style={{
                fontSize: "0.8rem",
                fontWeight: 600,
                display: "block",
                marginBottom: "0.25rem",
              }}
            >
              Machine User ID *
            </label>
            <input
              type="text"
              className="input"
              placeholder="e.g. 183TBP or 101"
              value={manualMappingForm.deviceUserId}
              onChange={(e) =>
                setManualMappingForm((f) => ({ ...f, deviceUserId: e.target.value }))
              }
            />
            <p
              style={{ margin: "0.25rem 0 0", fontSize: "0.75rem", color: "var(--muted, #64748b)" }}
            >
              The numeric or alphanumeric ID stored inside the biometric fingerprint machine.
            </p>
          </div>
          <div>
            <label
              style={{
                fontSize: "0.8rem",
                fontWeight: 600,
                display: "block",
                marginBottom: "0.25rem",
              }}
            >
              Employee *
            </label>
            <Select
              aria-label="Employee"
              searchable
              value={manualMappingForm.membershipId}
              placeholder="Select active employee..."
              onChange={(next) => setManualMappingForm((f) => ({ ...f, membershipId: next }))}
              options={[
                { value: "", label: "Select active employee..." },
                ...employeesList.map((emp) => ({
                  value: emp.id,
                  label: emp.name,
                  description: emp.employeeNumber || undefined,
                })),
              ]}
            />
            {employeesLoadError ? (
              <p
                style={{
                  margin: "0.35rem 0 0",
                  fontSize: "0.75rem",
                  color: "var(--danger, #b42318)",
                }}
              >
                {employeesLoadError}
              </p>
            ) : null}
          </div>
        </div>
      </FormModal>

      {/* 5. Delete Mapping Dialog */}
      <ConfirmDialog
        open={Boolean(mappingToDelete)}
        title="Remove Employee Mapping?"
        description={`Remove biometric mapping for ${mappingToDelete?.employeeName} (Machine ID: ${mappingToDelete?.deviceUserId})? Future punches from this ID will enter the unmatched queue.`}
        confirmLabel="Remove Mapping"
        danger
        busy={deletingMapping}
        onConfirm={handleDeleteMapping}
        onClose={() => setMappingToDelete(null)}
      />

      {/* 6. Assign Single Unmatched ID Modal */}
      <FormModal
        open={assignModalOpen}
        title={`Map Machine ID "${assignTargetUserId}" to Employee`}
        submitLabel={assigningSingle ? "Assigning…" : "Assign & Reprocess"}
        busy={assigningSingle}
        onSubmit={handleAssignSingle}
        onClose={() => {
          setAssignModalOpen(false);
          setAssignTargetUserId("");
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
          <p style={{ fontSize: "0.85rem", color: "var(--muted, #64748b)", margin: 0 }}>
            Select the employee who corresponds to machine user ID <code>{assignTargetUserId}</code>
            . Past punches will be automatically linked and day attendance recalculated.
          </p>
          <div>
            <label
              style={{
                fontSize: "0.8rem",
                fontWeight: 600,
                display: "block",
                marginBottom: "0.25rem",
              }}
            >
              Employee *
            </label>
            <Select
              aria-label="Employee"
              searchable
              value={assignMembershipId}
              placeholder="Select employee..."
              onChange={setAssignMembershipId}
              options={[
                { value: "", label: "Select employee..." },
                ...employeesList.map((emp) => ({
                  value: emp.id,
                  label: emp.name,
                  description: emp.employeeNumber || undefined,
                })),
              ]}
            />
            {employeesLoadError ? (
              <p
                style={{
                  margin: "0.35rem 0 0",
                  fontSize: "0.75rem",
                  color: "var(--danger, #b42318)",
                }}
              >
                {employeesLoadError}
              </p>
            ) : null}
          </div>
        </div>
      </FormModal>

      {/* 7. Bulk Assign Unmatched IDs Modal */}
      <FormModal
        open={bulkAssignOpen}
        title={`Bulk Assign ${selectedUnmatchedIds.size} Machine User ID(s)`}
        submitLabel={bulkAssigning ? "Assigning…" : "Assign & Reprocess"}
        busy={bulkAssigning}
        onSubmit={handleBulkAssign}
        onClose={() => setBulkAssignOpen(false)}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
          <p style={{ fontSize: "0.85rem", color: "var(--muted, #64748b)", margin: 0 }}>
            Select the employee to assign to the following {selectedUnmatchedIds.size} machine user
            ID(s):
          </p>
          <div
            style={{
              maxHeight: "100px",
              overflowY: "auto",
              padding: "0.5rem",
              background: "var(--surface, #f8fafc)",
              border: "1px solid var(--border, #e2e8f0)",
              borderRadius: "6px",
              display: "flex",
              flexWrap: "wrap",
              gap: "0.35rem",
            }}
          >
            {Array.from(selectedUnmatchedIds).map((id) => (
              <span key={id} className="badge" style={{ fontSize: "0.75rem", padding: "2px 6px" }}>
                {id}
              </span>
            ))}
          </div>
          <div>
            <label
              style={{
                fontSize: "0.8rem",
                fontWeight: 600,
                display: "block",
                marginBottom: "0.25rem",
              }}
            >
              Employee *
            </label>
            <Select
              aria-label="Employee"
              searchable
              value={bulkMembershipId}
              placeholder="Select employee..."
              onChange={setBulkMembershipId}
              options={[
                { value: "", label: "Select employee..." },
                ...employeesList.map((emp) => ({
                  value: emp.id,
                  label: emp.name,
                  description: emp.employeeNumber || undefined,
                })),
              ]}
            />
            {employeesLoadError ? (
              <p
                style={{
                  margin: "0.35rem 0 0",
                  fontSize: "0.75rem",
                  color: "var(--danger, #b42318)",
                }}
              >
                {employeesLoadError}
              </p>
            ) : null}
          </div>
        </div>
      </FormModal>
    </div>
  );
}
