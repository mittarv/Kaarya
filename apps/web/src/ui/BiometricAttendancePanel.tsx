import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Cpu,
  Download,
  Edit2,
  Fingerprint,
  Plus,
  Power,
  PowerOff,
  RefreshCw,
  Search,
  Trash2,
  Users,
} from "lucide-react";
import { api, getToken } from "../lib/api";
import { todayInTimeZone } from "../lib/attendance-time";
import { activeMembership, readUser } from "../lib/auth";
import type { PeopleDirectory } from "../lib/types";
import { readSessionItem, SESSION_ORG_KEY } from "../lib/session-store";
import { useAppSnackbar } from "../lib/app-snackbar";
import Button from "./Button";
import ConfirmDialog from "./ConfirmDialog";
import FormModal from "./FormModal";
import LoadingMark from "./LoadingMark";
import TablePagination from "./TablePagination";

const MAPPING_HISTORY_PAGE_SIZE = 50;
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

const POLL_INTERVAL_MS = 5000;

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

function verifyModeLabel(mode: number): string {
  switch (mode) {
    case 1:
      return "Fingerprint";
    case 2:
      return "PIN / Passcode";
    case 3:
      return "Card";
    case 4:
      return "Face";
    default:
      return `Mode ${mode}`;
  }
}

export default function BiometricAttendancePanel({ permissions }: { permissions: string[] }) {
  const { showSuccess, showError } = useAppSnackbar();
  const canManage = permissions.includes("attendance.biometric_manage");

  // Navigation
  const [activeTab, setActiveTab] = useState<SubTab>("devices");
  const [initialLoading, setInitialLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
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
  const [punchesTotal, setPunchesTotal] = useState(0);
  const [settings, setSettings] = useState<BiometricSettingsData>({
    pairingMode: "toggle",
    duplicateWindowMinutes: 2,
    offlineThresholdMinutes: 5,
    autoMatchOnEmployeeNumber: true,
  });
  const [employeesList, setEmployeesList] = useState<EmployeeOption[]>([]);
  const [employeesLoadError, setEmployeesLoadError] = useState<string | null>(null);

  // Setup Banner Visibility
  const [showAdmsSetup, setShowAdmsSetup] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  // Search & Filter States
  const [mappingQuery, setMappingQuery] = useState("");
  const [unmatchedQuery, setUnmatchedQuery] = useState("");
  const [mappingHistory, setMappingHistory] = useState<PunchLog[]>([]);
  const [mappingHistoryTotal, setMappingHistoryTotal] = useState(0);
  const [mappingHistoryLoading, setMappingHistoryLoading] = useState(false);
  const [mappingHistoryPage, setMappingHistoryPage] = useState(1);
  const mappingQueryRef = useRef(mappingQuery);
  mappingQueryRef.current = mappingQuery;
  const mappingHistoryReqRef = useRef(0);
  const orgTimeZone = activeMembership(readUser())?.organization.timezone;

  const todayStr = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const [punchFilters, setPunchFilters] = useState<{
    from: string;
    to: string;
    status: string;
    deviceId: string;
    q: string;
    limit: number;
    page: number;
  }>({
    from: todayStr,
    to: todayStr,
    status: "",
    deviceId: "",
    q: "",
    limit: 50,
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

  const loadMappingHistory = useCallback(
    async (search: string, page: number) => {
      const reqId = ++mappingHistoryReqRef.current;
      setMappingHistoryLoading(true);
      try {
        const toDay = todayInTimeZone(orgTimeZone);
        const fromDay = shiftDateKey(toDay, -(MAPPING_HISTORY_DAY_SPAN - 1));
        const params = new URLSearchParams({
          from: fromDay,
          to: toDay,
          limit: String(MAPPING_HISTORY_PAGE_SIZE),
          offset: String((Math.max(1, page) - 1) * MAPPING_HISTORY_PAGE_SIZE),
        });
        const q = search.trim();
        if (q) params.set("q", q);
        const res = await api<{
          success: true;
          data: { punches: PunchLog[]; total: number };
        }>(`/api/org/attendance/biometric/punches?${params.toString()}`);
        if (reqId !== mappingHistoryReqRef.current) return;
        setMappingHistory(res.data.punches);
        setMappingHistoryTotal(res.data.total);
      } catch {
        if (reqId !== mappingHistoryReqRef.current) return;
        // keep previous
      } finally {
        if (reqId === mappingHistoryReqRef.current) {
          setMappingHistoryLoading(false);
        }
      }
    },
    [orgTimeZone],
  );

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
    try {
      const params = new URLSearchParams();
      if (punchFilters.status) params.set("status", punchFilters.status);
      if (punchFilters.deviceId) params.set("deviceId", punchFilters.deviceId);
      if (punchFilters.from) params.set("from", punchFilters.from);
      if (punchFilters.to) params.set("to", punchFilters.to);
      if (punchFilters.q.trim()) params.set("q", punchFilters.q.trim());
      params.set("limit", String(punchFilters.limit));
      params.set("offset", String((punchFilters.page - 1) * punchFilters.limit));

      const res = await api<{
        success: true;
        data: { punches: PunchLog[]; total: number; limit: number; offset: number };
      }>(`/api/org/attendance/biometric/punches?${params.toString()}`);

      setPunches(res.data.punches);
      setPunchesTotal(res.data.total);
    } catch {
      // keep previous
    }
  }, [punchFilters]);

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

  // Debounced search + paging for mapping punch history
  useEffect(() => {
    if (activeTab !== "mappings") return;
    const handle = window.setTimeout(() => {
      void loadMappingHistory(mappingQuery, mappingHistoryPage);
    }, 300);
    return () => window.clearTimeout(handle);
  }, [activeTab, loadMappingHistory, mappingHistoryPage, mappingQuery]);

  // Initial load
  useEffect(() => {
    const init = async () => {
      setInitialLoading(true);
      await Promise.all([
        loadSummary(),
        loadDevices(),
        loadMappings(),
        loadUnmatched(),
        loadPunches(),
        loadSettingsAndInfo(),
        loadEmployees(),
      ]);
      setInitialLoading(false);
      setLastUpdated(new Date());
    };
    void init();
  }, [
    loadDevices,
    loadEmployees,
    loadMappings,
    loadPunches,
    loadSettingsAndInfo,
    loadSummary,
    loadUnmatched,
  ]);

  // 5-second Visibility-Aware Polling
  const pollRef = useRef(pollActiveData);
  pollRef.current = pollActiveData;

  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible") {
        setIsPolling(true);
        void pollRef.current();
      } else {
        setIsPolling(false);
      }
    };

    const intervalTimer = window.setInterval(tick, POLL_INTERVAL_MS);
    const onFocus = () => tick();
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", tick);

    return () => {
      window.clearInterval(intervalTimer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);

  // Second ticker for "Updated Xs ago"
  useEffect(() => {
    const timer = window.setInterval(() => {
      setSecondsAgo(Math.floor((Date.now() - lastUpdated.getTime()) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [lastUpdated]);

  // Tab switch immediately loads data for that tab (including mappings, which the 5s poll skips).
  useEffect(() => {
    void pollActiveData();
    if (activeTab === "mappings") {
      void loadMappings();
    }
  }, [activeTab, loadMappings, pollActiveData]);

  // Manual Refresh
  const handleManualRefresh = async () => {
    setRefreshing(true);
    await Promise.all([
      loadSummary(),
      loadDevices(),
      loadMappings(),
      loadUnmatched(),
      loadPunches(),
      loadMappingHistory(mappingQueryRef.current, mappingHistoryPage),
    ]);
    setRefreshing(false);
    setLastUpdated(new Date());
    setSecondsAgo(0);
    showSuccess("Biometric operational data refreshed.");
  };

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
      showSuccess("Biometric machine registered successfully!");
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
      showSuccess(`Mapped Machine ID ${assignTargetUserId} and reprocessed punches!`);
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
        `Mapped ${selectedUnmatchedIds.size} machine user ID(s) and reprocessed attendance!`,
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
      const params = new URLSearchParams();
      if (punchFilters.status) params.set("status", punchFilters.status);
      if (punchFilters.deviceId) params.set("deviceId", punchFilters.deviceId);
      if (punchFilters.from) params.set("from", punchFilters.from);
      if (punchFilters.to) params.set("to", punchFilters.to);
      if (punchFilters.q.trim()) params.set("q", punchFilters.q.trim());

      const headers = new Headers();
      headers.set("Accept", "text/csv");
      const token = getToken();
      if (token) headers.set("Authorization", `Bearer ${token}`);
      const orgId = readSessionItem(SESSION_ORG_KEY);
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

  // Reprocess Pending
  const handleReprocessAll = async () => {
    try {
      const res = await api<{ success: true; message: string }>(
        "/api/org/attendance/biometric/reprocess",
        {
          method: "POST",
        },
      );
      showSuccess(res.message);
      await Promise.all([loadPunches(), loadSummary()]);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Reprocess failed");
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

  if (initialLoading) {
    return <LoadingMark label="Loading biometric attendance operations..." />;
  }

  const isDeviceLive = (d: Device) => {
    if (d.status === "disabled") return false;
    if (!d.lastSeenAt) return false;
    const thresholdMs = (settings.offlineThresholdMinutes || 5) * 60 * 1000;
    return Date.now() - new Date(d.lastSeenAt).getTime() < thresholdMs;
  };

  return (
    <div
      className="biometric-ops-console"
      style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}
    >
      {/* 1. Operational Summary KPI Row */}
      <div className="la-stat-grid" style={{ marginBottom: "0.25rem" }}>
        <article
          className={`la-stat ${summary && summary.devicesOnline > 0 ? "is-green" : "is-amber"}`}
          style={{ cursor: "pointer", transition: "transform 0.15s ease" }}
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
          className="la-stat is-blue"
          style={{ cursor: "pointer", transition: "transform 0.15s ease" }}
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
          style={{ cursor: "pointer", transition: "transform 0.15s ease" }}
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
          className="la-stat is-teal"
          style={{ cursor: "pointer", transition: "transform 0.15s ease" }}
          onClick={() => setActiveTab("punches")}
          title="Click to inspect latest punch log"
        >
          <span className="la-stat-icon" aria-hidden>
            <Clock size={18} />
          </span>
          <span>
            <strong style={{ fontSize: "1.1rem" }}>
              {summary?.lastPunchAt ? formatRelativeTime(summary.lastPunchAt) : "—"}
            </strong>
            <span>
              {summary?.lastPunchDeviceUserId
                ? `Last Punch (${summary.lastPunchDeviceUserId})`
                : "Last Punch"}
            </span>
          </span>
        </article>
      </div>

      {/* 2. Top Live-Indicator & Collapsible ADMS Setup Bar */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "0.75rem",
          padding: "0.6rem 0.9rem",
          background: "var(--surface, #f8fafc)",
          border: "1px solid var(--border, #e2e8f0)",
          borderRadius: "8px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "0.65rem" }}>
          <span
            style={{
              width: "9px",
              height: "9px",
              borderRadius: "50%",
              backgroundColor: isPolling ? "#22c55e" : "#94a3b8",
              boxShadow: isPolling ? "0 0 0 3px rgba(34, 197, 94, 0.2)" : "none",
            }}
          />
          <span
            style={{ fontSize: "0.85rem", color: "var(--foreground, #334155)", fontWeight: 500 }}
          >
            {isPolling ? "Live Sync Active" : "Sync Paused"}
          </span>
          <span style={{ fontSize: "0.8rem", color: "var(--muted, #64748b)" }}>
            · Updated {secondsAgo === 0 ? "just now" : `${secondsAgo}s ago`}
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setShowAdmsSetup((prev) => !prev)}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "0.35rem",
              fontSize: "0.8rem",
            }}
          >
            <Cpu size={14} />
            <span>Machine Cloud Server (ADMS)</span>
            {showAdmsSetup ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => void handleManualRefresh()}
            disabled={refreshing}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "0.35rem",
              fontSize: "0.8rem",
            }}
            title="Refresh operational data"
          >
            <RefreshCw size={14} className={refreshing ? "spin" : ""} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Collapsible ADMS Setup Card */}
      {showAdmsSetup && serverInfo && (
        <div
          style={{
            background: "var(--surface, #ffffff)",
            color: "var(--text, #000f2d)",
            borderRadius: "var(--radius, 12px)",
            padding: "1.15rem 1.25rem",
            display: "flex",
            flexDirection: "column",
            gap: "1rem",
            border: "1px solid var(--line, #e5e7eb)",
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "flex-start",
              flexWrap: "wrap",
              gap: "1rem",
            }}
          >
            <div style={{ maxWidth: "620px", flex: "1 1 280px" }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "0.5rem",
                  marginBottom: "0.4rem",
                }}
              >
                <Cpu size={18} color="var(--primary, #2a3878)" />
                <h3
                  style={{
                    fontSize: "1rem",
                    fontWeight: 600,
                    margin: 0,
                    color: "var(--text, #000f2d)",
                    fontFamily: "var(--heading, inherit)",
                  }}
                >
                  Connect biometric machine (ADMS)
                </h3>
              </div>
              <p
                style={{
                  fontSize: "0.85rem",
                  color: "var(--muted, #62677b)",
                  margin: 0,
                  lineHeight: 1.5,
                }}
              >
                On the machine, open{" "}
                <strong style={{ color: "var(--text, #000f2d)" }}>
                  Menu → Comm. → Cloud Server Setting (or ADMS)
                </strong>
                . Enter the Server Address and Port below exactly — no <code>http://</code> or{" "}
                <code>https://</code>. Set Domain Mode {serverInfo.isDomain ? "ON" : "OFF"} and
                HTTPS {serverInfo.httpsRequired ? "ON" : "OFF"}.
              </p>
              {serverInfo.notes ? (
                <p
                  style={{
                    margin: "0.55rem 0 0",
                    fontSize: "0.8rem",
                    color: "var(--muted, #62677b)",
                    lineHeight: 1.45,
                  }}
                >
                  {serverInfo.notes}
                </p>
              ) : null}
              <div
                style={{
                  marginTop: "0.75rem",
                  padding: "0.55rem 0.7rem",
                  background: "var(--warning-surface, #fffbeb)",
                  border: "1px solid var(--warning-line, #fde68a)",
                  borderRadius: "8px",
                  fontSize: "0.78rem",
                  color: "var(--warning-text, #b45309)",
                  display: "flex",
                  gap: "0.45rem",
                  alignItems: "flex-start",
                }}
              >
                <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: "2px" }} />
                <span>
                  <strong>Before changing:</strong> note your current machine server settings (e.g.{" "}
                  <code>192.168.0.10:9090</code>) so you can switch back if needed.
                </span>
              </div>
            </div>

            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: "0.65rem",
                alignItems: "stretch",
              }}
            >
              <div
                style={{
                  background: "var(--cream, #f7f8fc)",
                  padding: "0.55rem 0.8rem",
                  borderRadius: "8px",
                  border: "1px solid var(--line, #e5e7eb)",
                  minWidth: "180px",
                }}
              >
                <div
                  style={{
                    fontSize: "0.7rem",
                    color: "var(--muted, #62677b)",
                    marginBottom: "4px",
                    fontWeight: 600,
                    textTransform: "uppercase",
                    letterSpacing: "0.02em",
                  }}
                >
                  Server Address
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                  <code
                    style={{
                      fontSize: "0.9rem",
                      color: "var(--primary, #2a3878)",
                      fontWeight: 600,
                    }}
                  >
                    {serverInfo.serverAddress}
                  </code>
                  <button
                    type="button"
                    onClick={() => copyToClipboard(serverInfo.serverAddress, "addr")}
                    style={{
                      background: "none",
                      border: "none",
                      cursor: "pointer",
                      color:
                        copiedField === "addr"
                          ? "var(--success, #059669)"
                          : "var(--muted, #62677b)",
                      padding: 0,
                      display: "inline-flex",
                    }}
                    title="Copy address"
                  >
                    {copiedField === "addr" ? <Check size={14} /> : <Copy size={14} />}
                  </button>
                </div>
                <div
                  style={{
                    marginTop: "0.35rem",
                    fontSize: "0.72rem",
                    color: "var(--muted, #62677b)",
                  }}
                >
                  Domain Mode: {serverInfo.isDomain ? "ON" : "OFF"}
                </div>
              </div>

              <div
                style={{
                  background: "var(--cream, #f7f8fc)",
                  padding: "0.55rem 0.8rem",
                  borderRadius: "8px",
                  border: "1px solid var(--line, #e5e7eb)",
                  minWidth: "120px",
                }}
              >
                <div
                  style={{
                    fontSize: "0.7rem",
                    color: "var(--muted, #62677b)",
                    marginBottom: "4px",
                    fontWeight: 600,
                    textTransform: "uppercase",
                    letterSpacing: "0.02em",
                  }}
                >
                  Server Port
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                  <code
                    style={{
                      fontSize: "0.9rem",
                      color: "var(--primary, #2a3878)",
                      fontWeight: 600,
                    }}
                  >
                    {serverInfo.serverPort}
                  </code>
                  <button
                    type="button"
                    onClick={() => copyToClipboard(String(serverInfo.serverPort), "port")}
                    style={{
                      background: "none",
                      border: "none",
                      cursor: "pointer",
                      color:
                        copiedField === "port"
                          ? "var(--success, #059669)"
                          : "var(--muted, #62677b)",
                      padding: 0,
                      display: "inline-flex",
                    }}
                    title="Copy port"
                  >
                    {copiedField === "port" ? <Check size={14} /> : <Copy size={14} />}
                  </button>
                </div>
                <div
                  style={{
                    marginTop: "0.35rem",
                    fontSize: "0.72rem",
                    color: "var(--muted, #62677b)",
                  }}
                >
                  HTTPS: {serverInfo.httpsRequired ? "ON" : "OFF"}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 3. Sub-Tabs Navigation */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "0.75rem",
          borderBottom: "1px solid var(--border, #e2e8f0)",
          paddingBottom: "0.6rem",
        }}
      >
        <div className="la-segment" role="tablist">
          <button
            type="button"
            className={`la-segment-btn ${activeTab === "devices" ? "is-active" : ""}`}
            onClick={() => setActiveTab("devices")}
          >
            Machines ({devices.length})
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
            {unmatched.length > 0 && (
              <span
                style={{
                  marginLeft: "0.4rem",
                  background: "#ef4444",
                  color: "#fff",
                  fontSize: "0.7rem",
                  fontWeight: 600,
                  padding: "1px 6px",
                  borderRadius: "10px",
                }}
              >
                {unmatched.length}
              </span>
            )}
          </button>
          <button
            type="button"
            className={`la-segment-btn ${activeTab === "punches" ? "is-active" : ""}`}
            onClick={() => setActiveTab("punches")}
          >
            Punch Logs
          </button>
          <button
            type="button"
            className={`la-segment-btn ${activeTab === "settings" ? "is-active" : ""}`}
            onClick={() => setActiveTab("settings")}
          >
            Settings
          </button>
        </div>

        {canManage && (
          <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
            {activeTab === "devices" && (
              <Button variant="primary" onClick={() => setAddDeviceOpen(true)}>
                <Plus size={16} /> Add Machine
              </Button>
            )}
            {activeTab === "mappings" && (
              <>
                <Button variant="ghost" onClick={handleAutoMatch}>
                  <Users size={16} /> Auto-Match Employees
                </Button>
                <Button variant="primary" onClick={() => setAddMappingOpen(true)}>
                  <Plus size={16} /> Add Mapping
                </Button>
              </>
            )}
            {activeTab === "unmatched" && selectedUnmatchedIds.size > 0 && (
              <Button variant="primary" onClick={() => setBulkAssignOpen(true)}>
                <Users size={16} /> Assign Selected ({selectedUnmatchedIds.size})
              </Button>
            )}
            {activeTab === "punches" && (
              <Button variant="ghost" onClick={handleReprocessAll}>
                <RefreshCw size={16} /> Reprocess Pending
              </Button>
            )}
          </div>
        )}
      </div>

      {/* 4. Tab Content: Machines */}
      {activeTab === "devices" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          {devices.length === 0 ? (
            <div className="la-empty-state">
              <Cpu size={40} className="muted" style={{ marginBottom: "0.5rem" }} />
              <strong className="la-empty-title">No biometric machines registered</strong>
              <p className="la-empty-message">
                Add your eSSL or ZKTeco device serial number to begin streaming attendance punches.
              </p>
              {canManage && (
                <Button
                  variant="primary"
                  onClick={() => setAddDeviceOpen(true)}
                  style={{ marginTop: "0.5rem" }}
                >
                  <Plus size={16} /> Register First Machine
                </Button>
              )}
            </div>
          ) : (
            <div className="data-table-wrap">
              <table className="data-table la-table">
                <thead>
                  <tr>
                    <th>Device Name</th>
                    <th>Serial Number</th>
                    <th>Location</th>
                    <th>Status</th>
                    <th>IP Address</th>
                    <th>Last Heartbeat</th>
                    <th>Last Punch</th>
                    <th>Total Punches</th>
                    {canManage && <th style={{ textAlign: "right" }}>Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {devices.map((d) => {
                    const online = isDeviceLive(d);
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
                        </td>
                        <td>
                          <code style={{ fontSize: "0.85rem", fontWeight: 600 }}>
                            {d.serialNumber}
                          </code>
                        </td>
                        <td>{d.location || "—"}</td>
                        <td>
                          <span
                            className={`la-status ${
                              disabled ? "is-muted" : online ? "is-approved" : "is-rejected"
                            }`}
                          >
                            {disabled ? "Disabled" : online ? "Online" : "Offline"}
                          </span>
                        </td>
                        <td>
                          <span style={{ fontSize: "0.85rem" }}>{d.ipAddress || "—"}</span>
                        </td>
                        <td>
                          <span
                            title={
                              d.lastSeenAt ? new Date(d.lastSeenAt).toLocaleString() : undefined
                            }
                          >
                            {formatRelativeTime(d.lastSeenAt)}
                          </span>
                        </td>
                        <td>
                          <span
                            title={
                              d.lastPunchAt ? new Date(d.lastPunchAt).toLocaleString() : undefined
                            }
                          >
                            {formatRelativeTime(d.lastPunchAt)}
                          </span>
                        </td>
                        <td>
                          <strong>{d.totalPunches}</strong>
                        </td>
                        {canManage && (
                          <td style={{ textAlign: "right" }}>
                            <div
                              style={{
                                display: "inline-flex",
                                gap: "0.4rem",
                                alignItems: "center",
                              }}
                            >
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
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
                                className="btn btn-ghost btn-sm"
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
                                className="btn btn-ghost btn-sm"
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
            </div>
          )}
        </div>
      )}

      {/* 5. Tab Content: Employee Mappings */}
      {activeTab === "mappings" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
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
            <div className="la-search-wrap" style={{ flex: "1 1 320px", maxWidth: "480px" }}>
              <Search size={16} className="la-search-icon" aria-hidden />
              <input
                type="search"
                className="input input-sm"
                placeholder="Search mappings & punch history by name, number, or machine ID..."
                value={mappingQuery}
                onChange={(e) => {
                  setMappingQuery(e.target.value);
                  setMappingHistoryPage(1);
                }}
              />
            </div>
            <div style={{ fontSize: "0.85rem", color: "var(--muted, #64748b)" }}>
              Showing {filteredMappings.length} of {mappings.length} mapping(s)
              {mappingQuery.trim() ? " · history filtered" : ""}
            </div>
          </div>
          <p className="muted" style={{ margin: 0, fontSize: "0.85rem" }}>
            Mappings are permanent links. Use search to find an employee, then review their recent
            punch history below.
          </p>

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
            <div className="data-table-wrap" style={{ maxHeight: "22rem", overflow: "auto" }}>
              <table className="data-table la-table">
                <thead>
                  <tr>
                    <th>Machine User ID</th>
                    <th>Employee Name</th>
                    <th>Employee Number</th>
                    <th>Department</th>
                    <th>Designation</th>
                    <th>Employment Status</th>
                    <th>Last punch</th>
                    <th>Linked on</th>
                    <th style={{ textAlign: "right" }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredMappings.map((m) => (
                    <tr key={m.id}>
                      <td>
                        <code style={{ fontSize: "0.85rem", fontWeight: 600 }}>
                          {m.deviceUserId}
                        </code>
                      </td>
                      <td>
                        <strong>{m.employeeName}</strong>
                      </td>
                      <td>{m.employeeNumber || "—"}</td>
                      <td>{m.department || "—"}</td>
                      <td>{m.designation || "—"}</td>
                      <td>
                        <span
                          className={`la-status ${m.employmentStatus === "active" ? "is-approved" : "is-muted"}`}
                        >
                          {m.employmentStatus}
                        </span>
                      </td>
                      <td>
                        {m.lastPunchAt ? (
                          <span title={new Date(m.lastPunchAt).toLocaleString()}>
                            {formatLocalDate(m.lastPunchAt)}
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td>{formatLocalDate(m.createdAt)}</td>
                      <td style={{ textAlign: "right" }}>
                        <div
                          style={{
                            display: "inline-flex",
                            gap: "0.35rem",
                            alignItems: "center",
                          }}
                        >
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            title="Show punch history for this employee"
                            onClick={() => {
                              setMappingQuery(m.employeeNumber || m.deviceUserId || m.employeeName);
                              setMappingHistoryPage(1);
                            }}
                          >
                            <Clock size={14} />
                          </button>
                          {canManage ? (
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              onClick={() => setMappingToDelete(m)}
                              title="Remove mapping"
                            >
                              <Trash2 size={14} color="#dc2626" />
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div
            className="card card-compact"
            style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}
          >
            <div
              className="section-head"
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "0.75rem",
                flexWrap: "wrap",
                marginBottom: 0,
              }}
            >
              <div className="section-head-copy">
                <h4 style={{ fontSize: "0.95rem", fontWeight: 600, margin: 0 }}>
                  Punch history (last 14 days)
                </h4>
                <p className="muted" style={{ margin: "0.2rem 0 0", fontSize: "0.8rem" }}>
                  {mappingHistoryLoading
                    ? "Loading…"
                    : `Showing ${mappingHistory.length} of ${mappingHistoryTotal} punch(es)${
                        mappingQuery.trim() ? ` matching “${mappingQuery.trim()}”` : ""
                      }`}
                </p>
              </div>
              {mappingQuery.trim() ? (
                <Button
                  variant="ghost"
                  onClick={() => {
                    setMappingQuery("");
                    setMappingHistoryPage(1);
                  }}
                >
                  Clear search
                </Button>
              ) : null}
            </div>

            {mappingHistory.length === 0 ? (
              <div className="la-empty-state" style={{ padding: "1.25rem 0.5rem" }}>
                <Fingerprint size={32} className="muted" style={{ marginBottom: "0.35rem" }} />
                <strong className="la-empty-title">No punch history</strong>
                <p className="la-empty-message">
                  {mappingQuery.trim()
                    ? "No punches match this search in the last 14 days."
                    : "Punches from mapped employees in the last 14 days will show here."}
                </p>
              </div>
            ) : (
              <>
                <div className="data-table-wrap" style={{ maxHeight: "22rem", overflow: "auto" }}>
                  <table className="data-table la-table">
                    <thead>
                      <tr>
                        <th>Punched time</th>
                        <th>Employee</th>
                        <th>Machine User ID</th>
                        <th>Direction</th>
                        <th>Status</th>
                        <th>Machine</th>
                      </tr>
                    </thead>
                    <tbody>
                      {mappingHistory.map((p) => (
                        <tr key={p.id}>
                          <td>
                            <strong title={new Date(p.punchedAt).toISOString()}>
                              {p.deviceLocalTime}
                            </strong>
                          </td>
                          <td>
                            {p.employeeName ? (
                              <>
                                <strong>{p.employeeName}</strong>
                                {p.employeeNumber ? (
                                  <div className="muted" style={{ fontSize: "0.75rem" }}>
                                    {p.employeeNumber}
                                  </div>
                                ) : null}
                              </>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td>
                            <code style={{ fontSize: "0.85rem" }}>{p.deviceUserId}</code>
                          </td>
                          <td>{p.directionLabel}</td>
                          <td>
                            <span
                              className={`la-status ${
                                p.status === "processed"
                                  ? "is-approved"
                                  : p.status === "pending"
                                    ? "is-pending"
                                    : p.status === "unmatched"
                                      ? "is-rejected"
                                      : "is-muted"
                              }`}
                            >
                              {p.status}
                            </span>
                          </td>
                          <td>{p.deviceName || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <TablePagination
                  page={mappingHistoryPage}
                  pageSize={MAPPING_HISTORY_PAGE_SIZE}
                  totalItems={mappingHistoryTotal}
                  onPageChange={setMappingHistoryPage}
                  itemLabel="punches"
                />
              </>
            )}
          </div>
        </div>
      )}

      {/* 6. Tab Content: Unmatched Punches */}
      {activeTab === "unmatched" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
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
            <div className="la-search-wrap" style={{ flex: "1 1 300px", maxWidth: "400px" }}>
              <Search size={16} className="la-search-icon" aria-hidden />
              <input
                type="search"
                className="input input-sm"
                placeholder="Search by machine user ID..."
                value={unmatchedQuery}
                onChange={(e) => setUnmatchedQuery(e.target.value)}
              />
            </div>

            {canManage && unmatched.length > 0 && (
              <div style={{ display: "flex", gap: "0.5rem" }}>
                <Button variant="ghost" onClick={handleAutoMatch}>
                  <Users size={16} /> Auto-Match All
                </Button>
                {selectedUnmatchedIds.size > 0 && (
                  <Button variant="primary" onClick={() => setBulkAssignOpen(true)}>
                    <Users size={16} /> Assign Selected ({selectedUnmatchedIds.size})
                  </Button>
                )}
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
            <div className="data-table-wrap">
              <table className="data-table la-table">
                <thead>
                  <tr>
                    {canManage && (
                      <th style={{ width: "38px", textAlign: "center" }}>
                        <input
                          type="checkbox"
                          checked={
                            unmatched.length > 0 && selectedUnmatchedIds.size === unmatched.length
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
                  {filteredUnmatched.map((u) => {
                    const isSelected = selectedUnmatchedIds.has(u.deviceUserId);
                    return (
                      <tr
                        key={u.deviceUserId}
                        style={{ background: isSelected ? "rgba(37, 99, 235, 0.05)" : undefined }}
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
                          <code style={{ fontSize: "0.9rem", fontWeight: 600, color: "#ef4444" }}>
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
            </div>
          )}
        </div>
      )}

      {/* 7. Tab Content: Punch Logs */}
      {activeTab === "punches" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          {/* Punch Filters Bar */}
          <div
            className="la-filterbar"
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "0.75rem",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "0.75rem",
              background: "var(--surface, #f8fafc)",
              border: "1px solid var(--border, #e2e8f0)",
              borderRadius: "8px",
            }}
          >
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", alignItems: "center" }}>
              {/* Date pickers */}
              <div style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}>
                <span style={{ fontSize: "0.75rem", color: "var(--muted, #64748b)" }}>From:</span>
                <input
                  type="date"
                  className="input input-sm"
                  value={punchFilters.from}
                  onChange={(e) =>
                    setPunchFilters((prev) => ({ ...prev, from: e.target.value, page: 1 }))
                  }
                />
              </div>
              <div style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}>
                <span style={{ fontSize: "0.75rem", color: "var(--muted, #64748b)" }}>To:</span>
                <input
                  type="date"
                  className="input input-sm"
                  value={punchFilters.to}
                  onChange={(e) =>
                    setPunchFilters((prev) => ({ ...prev, to: e.target.value, page: 1 }))
                  }
                />
              </div>

              {/* Quick Presets */}
              <div style={{ display: "inline-flex", gap: "0.25rem" }}>
                <button
                  type="button"
                  className={`btn btn-ghost btn-sm ${punchFilters.from === todayStr && punchFilters.to === todayStr ? "is-active" : ""}`}
                  style={{ fontSize: "0.75rem", padding: "0.2rem 0.5rem" }}
                  onClick={() =>
                    setPunchFilters((prev) => ({ ...prev, from: todayStr, to: todayStr, page: 1 }))
                  }
                >
                  Today
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ fontSize: "0.75rem", padding: "0.2rem 0.5rem" }}
                  onClick={() => {
                    const d = new Date();
                    d.setDate(d.getDate() - 7);
                    setPunchFilters((prev) => ({
                      ...prev,
                      from: d.toISOString().slice(0, 10),
                      to: todayStr,
                      page: 1,
                    }));
                  }}
                >
                  Last 7 Days
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ fontSize: "0.75rem", padding: "0.2rem 0.5rem" }}
                  onClick={() => {
                    const d = new Date();
                    d.setDate(1);
                    setPunchFilters((prev) => ({
                      ...prev,
                      from: d.toISOString().slice(0, 10),
                      to: todayStr,
                      page: 1,
                    }));
                  }}
                >
                  This Month
                </button>
              </div>

              {/* Status Select */}
              <select
                className="input input-sm"
                value={punchFilters.status}
                onChange={(e) =>
                  setPunchFilters((prev) => ({ ...prev, status: e.target.value, page: 1 }))
                }
              >
                <option value="">All Statuses</option>
                <option value="processed">Processed</option>
                <option value="pending">Pending</option>
                <option value="unmatched">Unmatched</option>
                <option value="locked">Locked (Payroll)</option>
                <option value="ignored">Ignored / On Leave</option>
              </select>

              {/* Device Select */}
              <select
                className="input input-sm"
                value={punchFilters.deviceId}
                onChange={(e) =>
                  setPunchFilters((prev) => ({ ...prev, deviceId: e.target.value, page: 1 }))
                }
              >
                <option value="">All Machines</option>
                {devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.serialNumber})
                  </option>
                ))}
              </select>
            </div>

            <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
              <div className="la-search-wrap" style={{ width: "200px" }}>
                <Search size={14} className="la-search-icon" aria-hidden />
                <input
                  type="search"
                  className="input input-sm"
                  placeholder="Search punches..."
                  value={punchFilters.q}
                  onChange={(e) =>
                    setPunchFilters((prev) => ({ ...prev, q: e.target.value, page: 1 }))
                  }
                />
              </div>

              <Button
                variant="ghost"
                onClick={handleExportCsv}
                disabled={exportingCsv || punchesTotal === 0}
                style={{ fontSize: "0.8rem", padding: "0.3rem 0.65rem" }}
                title="Download CSV for currently filtered range"
              >
                <Download size={14} />
                <span>{exportingCsv ? "Exporting…" : "Export CSV"}</span>
              </Button>
            </div>
          </div>

          {punches.length === 0 ? (
            <div className="la-empty-state">
              <Fingerprint size={36} className="muted" style={{ marginBottom: "0.5rem" }} />
              <strong className="la-empty-title">No punches found</strong>
              <p className="la-empty-message">
                No biometric punches match your selected date range and filter criteria.
              </p>
            </div>
          ) : (
            <div className="data-table-wrap">
              <table className="data-table la-table">
                <thead>
                  <tr>
                    <th>Punched Time (Local)</th>
                    <th>Employee</th>
                    <th>Machine User ID</th>
                    <th>Direction</th>
                    <th>Verify Mode</th>
                    <th>Machine</th>
                    <th>Status</th>
                    <th>Failure Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {punches.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <strong title={new Date(p.punchedAt).toISOString()}>
                          {p.deviceLocalTime}
                        </strong>
                        <div className="muted" style={{ fontSize: "0.75rem" }}>
                          {formatRelativeTime(p.punchedAt)}
                        </div>
                      </td>
                      <td>
                        {p.employeeName ? (
                          <div>
                            <strong>{p.employeeName}</strong>
                            {p.employeeNumber && (
                              <span
                                className="muted"
                                style={{ fontSize: "0.75rem", marginLeft: "0.35rem" }}
                              >
                                ({p.employeeNumber})
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="muted" style={{ fontStyle: "italic" }}>
                            Unmatched
                          </span>
                        )}
                      </td>
                      <td>
                        <code style={{ fontSize: "0.85rem", fontWeight: 600 }}>
                          {p.deviceUserId}
                        </code>
                      </td>
                      <td>
                        <span
                          className={`la-status ${p.inOutMode === 0 ? "is-approved" : p.inOutMode === 1 ? "is-rejected" : "is-muted"}`}
                        >
                          {p.directionLabel}
                        </span>
                      </td>
                      <td>{verifyModeLabel(p.verifyMode)}</td>
                      <td>
                        <span>{p.deviceName}</span>
                      </td>
                      <td>
                        <span
                          className={`la-status ${
                            p.status === "processed"
                              ? "is-approved"
                              : p.status === "pending"
                                ? "is-pending"
                                : p.status === "unmatched"
                                  ? "is-rejected"
                                  : "is-muted"
                          }`}
                        >
                          {p.status}
                        </span>
                      </td>
                      <td>
                        {p.failureReason ? (
                          <span style={{ fontSize: "0.8rem", color: "#ef4444" }}>
                            {p.failureReason}
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <TablePagination
                page={punchFilters.page}
                pageSize={punchFilters.limit}
                totalItems={punchesTotal}
                itemLabel="punches"
                onPageChange={(nextPage) =>
                  setPunchFilters((prev) => ({ ...prev, page: nextPage }))
                }
              />
            </div>
          )}
        </div>
      )}

      {/* 8. Tab Content: Settings */}
      {activeTab === "settings" && (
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
      )}

      {/* MODALS */}

      {/* 1. Register Machine Modal */}
      <FormModal
        open={addDeviceOpen}
        title="Register Biometric Machine"
        submitLabel={savingDevice ? "Registering…" : "Register Machine"}
        busy={savingDevice}
        onSubmit={handleAddDevice}
        onClose={() => setAddDeviceOpen(false)}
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
              Machine Serial Number *
            </label>
            <input
              type="text"
              className="input"
              placeholder="e.g. CQZ7232860416"
              value={deviceForm.serialNumber}
              onChange={(e) => setDeviceForm((f) => ({ ...f, serialNumber: e.target.value }))}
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
              Machine Name *
            </label>
            <input
              type="text"
              className="input"
              placeholder="e.g. Office Front Gate"
              value={deviceForm.name}
              onChange={(e) => setDeviceForm((f) => ({ ...f, name: e.target.value }))}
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
              placeholder="e.g. Building A - Ground Floor"
              value={deviceForm.location}
              onChange={(e) => setDeviceForm((f) => ({ ...f, location: e.target.value }))}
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
              value={deviceForm.timezone}
              onChange={(e) => setDeviceForm((f) => ({ ...f, timezone: e.target.value }))}
            />
          </div>
        </div>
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
            <select
              className="input"
              value={manualMappingForm.membershipId}
              onChange={(e) =>
                setManualMappingForm((f) => ({ ...f, membershipId: e.target.value }))
              }
            >
              <option value="">Select active employee...</option>
              {employeesList.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.name} {emp.employeeNumber ? `(${emp.employeeNumber})` : ""}
                </option>
              ))}
            </select>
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
            <select
              className="input"
              value={assignMembershipId}
              onChange={(e) => setAssignMembershipId(e.target.value)}
            >
              <option value="">Select employee...</option>
              {employeesList.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.name} {emp.employeeNumber ? `(${emp.employeeNumber})` : ""}
                </option>
              ))}
            </select>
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
            <select
              className="input"
              value={bulkMembershipId}
              onChange={(e) => setBulkMembershipId(e.target.value)}
            >
              <option value="">Select employee...</option>
              {employeesList.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.name} {emp.employeeNumber ? `(${emp.employeeNumber})` : ""}
                </option>
              ))}
            </select>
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
