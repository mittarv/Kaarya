import { useEffect, useState } from "react";
import { Check, Copy, Cpu, Fingerprint, Plus, RefreshCw, Trash2, Users, Clock } from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import Button from "./Button";
import FormModal from "./FormModal";
import LoadingMark from "./LoadingMark";

type SubTab = "devices" | "mappings" | "unmatched" | "punches" | "settings";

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
  totalPunches: number;
  totalMappings: number;
  createdAt: string;
};

type ServerInfo = {
  serverAddress: string;
  serverPort: number;
  protocol: string;
  isDomain: boolean;
  fullUrl: string;
  admsPath: string;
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
  processedAt: string | null;
};

type BiometricSettingsData = {
  pairingMode: "device" | "toggle";
  duplicateWindowMinutes: number;
  offlineThresholdMinutes: number;
  autoMatchOnEmployeeNumber: boolean;
};

export default function BiometricAttendancePanel({ permissions }: { permissions: string[] }) {
  const { showSuccess, showError } = useAppSnackbar();
  const canManage = permissions.includes("attendance.biometric_manage");

  const [activeTab, setActiveTab] = useState<SubTab>("devices");
  const [loading, setLoading] = useState(true);
  const [serverInfo, setServerInfo] = useState<ServerInfo | null>(null);

  // Data states
  const [devices, setDevices] = useState<Device[]>([]);
  const [mappings, setMappings] = useState<Mapping[]>([]);
  const [unmatched, setUnmatched] = useState<Unmatched[]>([]);
  const [punches, setPunches] = useState<PunchLog[]>([]);
  const [settings, setSettings] = useState<BiometricSettingsData>({
    pairingMode: "device",
    duplicateWindowMinutes: 2,
    offlineThresholdMinutes: 5,
    autoMatchOnEmployeeNumber: true,
  });

  // Modal states
  const [addDeviceOpen, setAddDeviceOpen] = useState(false);
  const [deviceForm, setDeviceForm] = useState({
    serialNumber: "",
    name: "",
    location: "",
    timezone: "Asia/Kolkata",
  });
  const [savingDevice, setSavingDevice] = useState(false);

  // Map employee modal
  const [mapModalOpen, setMapModalOpen] = useState(false);
  const [selectedUnmatchedId, setSelectedUnmatchedId] = useState("");
  const [selectedMemberId, setSelectedMemberId] = useState("");
  const [employeesList, setEmployeesList] = useState<
    Array<{ id: string; name: string; employeeNumber: string | null }>
  >([]);
  const [savingMapping, setSavingMapping] = useState(false);

  // Copied indicator
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const copyToClipboard = (text: string, field: string) => {
    navigator.clipboard.writeText(text);
    setCopiedField(field);
    setTimeout(() => setCopiedField(null), 2000);
  };

  const loadAll = async () => {
    setLoading(true);
    try {
      const [infoRes, devRes, mapRes, unRes, setRes] = await Promise.all([
        api<{ success: true; data: ServerInfo }>("/api/org/attendance/biometric/server-info"),
        api<{ success: true; data: Device[] }>("/api/org/attendance/biometric/devices"),
        api<{ success: true; data: Mapping[] }>("/api/org/attendance/biometric/mappings"),
        api<{ success: true; data: Unmatched[] }>("/api/org/attendance/biometric/unmatched"),
        api<{ success: true; data: BiometricSettingsData }>(
          "/api/org/attendance/biometric/settings",
        ),
      ]);
      setServerInfo(infoRes.data);
      setDevices(devRes.data);
      setMappings(mapRes.data);
      setUnmatched(unRes.data);
      setSettings(setRes.data);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to load biometric data");
    } finally {
      setLoading(false);
    }
  };

  const loadPunches = async () => {
    try {
      const res = await api<{ success: true; data: { punches: PunchLog[] } }>(
        "/api/org/attendance/biometric/punches?limit=100",
      );
      setPunches(res.data.punches);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to load punches");
    }
  };

  const loadEmployees = async () => {
    try {
      const res = await api<{
        success: true;
        data: Array<{
          id: string;
          user: { firstName: string; lastName: string };
          employeeNumber: string | null;
        }>;
      }>("/api/org/employees?status=active");
      setEmployeesList(
        res.data.map((m) => ({
          id: m.id,
          name: `${m.user.firstName} ${m.user.lastName}`.trim(),
          employeeNumber: m.employeeNumber,
        })),
      );
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void loadAll();
    void loadEmployees();
  }, []);

  useEffect(() => {
    if (activeTab === "punches") {
      void loadPunches();
    }
  }, [activeTab]);

  const handleAddDevice = async () => {
    if (!deviceForm.serialNumber.trim() || !deviceForm.name.trim()) {
      showError("Serial number and device name are required.");
      return;
    }
    setSavingDevice(true);
    try {
      await api("/api/org/attendance/biometric/devices", {
        method: "POST",
        body: JSON.stringify(deviceForm),
      });
      showSuccess("Biometric device added successfully!");
      setAddDeviceOpen(false);
      setDeviceForm({ serialNumber: "", name: "", location: "", timezone: "Asia/Kolkata" });
      void loadAll();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to add device");
    } finally {
      setSavingDevice(false);
    }
  };

  const handleDeleteDevice = async (id: string, name: string) => {
    if (!confirm(`Are you sure you want to remove ${name}?`)) return;
    try {
      await api(`/api/org/attendance/biometric/devices/${id}`, { method: "DELETE" });
      showSuccess("Device removed.");
      void loadAll();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to remove device");
    }
  };

  const handleAutoMatch = async () => {
    try {
      const res = await api<{ success: true; message: string; data: { matchedCount: number } }>(
        "/api/org/attendance/biometric/mappings/auto-match",
        { method: "POST" },
      );
      showSuccess(res.message);
      void loadAll();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Auto-match failed");
    }
  };

  const handleMapUnmatched = async () => {
    if (!selectedUnmatchedId || !selectedMemberId) {
      showError("Select an employee to map.");
      return;
    }
    setSavingMapping(true);
    try {
      await api("/api/org/attendance/biometric/unmatched/map", {
        method: "POST",
        body: JSON.stringify({
          deviceUserId: selectedUnmatchedId,
          membershipId: selectedMemberId,
        }),
      });
      showSuccess(`Mapped Machine ID ${selectedUnmatchedId} and reprocessed punches!`);
      setMapModalOpen(false);
      setSelectedUnmatchedId("");
      setSelectedMemberId("");
      void loadAll();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to map user");
    } finally {
      setSavingMapping(false);
    }
  };

  const handleSaveSettings = async () => {
    try {
      await api("/api/org/attendance/biometric/settings", {
        method: "PATCH",
        body: JSON.stringify(settings),
      });
      showSuccess("Biometric settings saved.");
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to save settings");
    }
  };

  const handleReprocessAll = async () => {
    try {
      const res = await api<{ success: true; message: string }>(
        "/api/org/attendance/biometric/reprocess",
        {
          method: "POST",
        },
      );
      showSuccess(res.message);
      if (activeTab === "punches") void loadPunches();
      void loadAll();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Reprocess failed");
    }
  };

  if (loading) {
    return <LoadingMark label="Loading biometric attendance..." />;
  }

  const isDeviceOnline = (d: Device) => {
    if (d.status === "disabled") return false;
    if (!d.lastSeenAt) return false;
    return Date.now() - new Date(d.lastSeenAt).getTime() < 3 * 60 * 1000;
  };

  const onlineCount = devices.filter(isDeviceOnline).length;

  return (
    <div
      className="biometric-panel"
      style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}
    >
      {/* Top Banner / Cloud Server Setup Card */}
      {serverInfo && (
        <div
          style={{
            background: "linear-gradient(135deg, #1e293b 0%, #0f172a 100%)",
            color: "#f8fafc",
            borderRadius: "12px",
            padding: "1.25rem 1.5rem",
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "1.5rem",
            boxShadow: "0 4px 6px -1px rgba(0, 0, 0, 0.1)",
          }}
        >
          <div style={{ maxWidth: "520px" }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "0.5rem",
                marginBottom: "0.5rem",
              }}
            >
              <Cpu width={20} height={20} color="#38bdf8" />
              <h3 style={{ fontSize: "1.05rem", fontWeight: 600, margin: 0, color: "#fff" }}>
                Machine Cloud Server Configuration (ADMS)
              </h3>
            </div>
            <p style={{ fontSize: "0.85rem", color: "#94a3b8", margin: 0, lineHeight: 1.45 }}>
              On your eSSL / ZKTeco machine, go to:{" "}
              <strong style={{ color: "#e2e8f0" }}>
                Menu → Comm. → Cloud Server Setting (or ADMS)
              </strong>
              . Enter the host/domain and port below (do not include <code>http://</code> or{" "}
              <code>https://</code>).
            </p>
            <div
              style={{
                marginTop: "0.5rem",
                padding: "0.4rem 0.6rem",
                background: "rgba(245, 158, 11, 0.15)",
                border: "1px solid rgba(245, 158, 11, 0.3)",
                borderRadius: "6px",
                fontSize: "0.75rem",
                color: "#fde68a",
              }}
            >
              ⚠️ <strong>Pre-Cutover Note:</strong> Record your current machine server settings
              (e.g. <code>192.168.0.10:9090</code>) before pointing to Kaarya so you can revert
              anytime.
            </div>
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: "1rem", alignItems: "center" }}>
            {/* Server Address Box */}
            <div
              style={{
                background: "rgba(255, 255, 255, 0.08)",
                padding: "0.5rem 0.75rem",
                borderRadius: "8px",
                border: "1px solid rgba(255, 255, 255, 0.12)",
              }}
            >
              <div style={{ fontSize: "0.75rem", color: "#94a3b8", marginBottom: "2px" }}>
                Server Address / Domain ({serverInfo.isDomain ? "Domain ON" : "Domain OFF"}):
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                <code style={{ fontSize: "0.95rem", color: "#38bdf8", fontWeight: 600 }}>
                  {serverInfo.serverAddress}
                </code>
                <button
                  type="button"
                  onClick={() => copyToClipboard(serverInfo.serverAddress, "addr")}
                  style={{
                    background: "none",
                    border: "none",
                    cursor: "pointer",
                    color: copiedField === "addr" ? "#4ade80" : "#94a3b8",
                  }}
                  title="Copy address"
                >
                  {copiedField === "addr" ? (
                    <Check width={15} height={15} />
                  ) : (
                    <Copy width={15} height={15} />
                  )}
                </button>
              </div>
            </div>

            {/* Server Port Box */}
            <div
              style={{
                background: "rgba(255, 255, 255, 0.08)",
                padding: "0.5rem 0.75rem",
                borderRadius: "8px",
                border: "1px solid rgba(255, 255, 255, 0.12)",
              }}
            >
              <div style={{ fontSize: "0.75rem", color: "#94a3b8", marginBottom: "2px" }}>
                Server Port:
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                <code style={{ fontSize: "0.95rem", color: "#38bdf8", fontWeight: 600 }}>
                  {serverInfo.serverPort}
                </code>
                <button
                  type="button"
                  onClick={() => copyToClipboard(String(serverInfo.serverPort), "port")}
                  style={{
                    background: "none",
                    border: "none",
                    cursor: "pointer",
                    color: copiedField === "port" ? "#4ade80" : "#94a3b8",
                  }}
                  title="Copy port"
                >
                  {copiedField === "port" ? (
                    <Check width={15} height={15} />
                  ) : (
                    <Copy width={15} height={15} />
                  )}
                </button>
              </div>
            </div>

            {/* Live Indicator */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "0.5rem",
                padding: "0.5rem 0.75rem",
                borderRadius: "8px",
                background: onlineCount > 0 ? "rgba(34, 197, 94, 0.15)" : "rgba(239, 68, 68, 0.15)",
                border:
                  onlineCount > 0
                    ? "1px solid rgba(34, 197, 94, 0.3)"
                    : "1px solid rgba(239, 68, 68, 0.3)",
              }}
            >
              <span
                style={{
                  width: "10px",
                  height: "10px",
                  borderRadius: "50%",
                  backgroundColor: onlineCount > 0 ? "#22c55e" : "#ef4444",
                  display: "inline-block",
                }}
              />
              <span
                style={{
                  fontSize: "0.85rem",
                  fontWeight: 600,
                  color: onlineCount > 0 ? "#4ade80" : "#f87171",
                }}
              >
                {onlineCount > 0 ? `${onlineCount} Machine(s) Online` : "Waiting for Machine..."}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Sub Tabs Navigation */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          borderBottom: "1px solid var(--border, #e2e8f0)",
          paddingBottom: "0.5rem",
        }}
      >
        <div style={{ display: "flex", gap: "0.5rem" }}>
          <button
            type="button"
            className={`btn-subtab ${activeTab === "devices" ? "is-active" : ""}`}
            onClick={() => setActiveTab("devices")}
            style={{
              padding: "0.5rem 1rem",
              borderRadius: "6px",
              border: "none",
              background: activeTab === "devices" ? "var(--primary, #2563eb)" : "transparent",
              color: activeTab === "devices" ? "#fff" : "inherit",
              fontWeight: 500,
              cursor: "pointer",
            }}
          >
            Machines ({devices.length})
          </button>
          <button
            type="button"
            className={`btn-subtab ${activeTab === "mappings" ? "is-active" : ""}`}
            onClick={() => setActiveTab("mappings")}
            style={{
              padding: "0.5rem 1rem",
              borderRadius: "6px",
              border: "none",
              background: activeTab === "mappings" ? "var(--primary, #2563eb)" : "transparent",
              color: activeTab === "mappings" ? "#fff" : "inherit",
              fontWeight: 500,
              cursor: "pointer",
            }}
          >
            Employee Mappings ({mappings.length})
          </button>
          <button
            type="button"
            className={`btn-subtab ${activeTab === "unmatched" ? "is-active" : ""}`}
            onClick={() => setActiveTab("unmatched")}
            style={{
              padding: "0.5rem 1rem",
              borderRadius: "6px",
              border: "none",
              background: activeTab === "unmatched" ? "var(--primary, #2563eb)" : "transparent",
              color: activeTab === "unmatched" ? "#fff" : "inherit",
              fontWeight: 500,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: "0.35rem",
            }}
          >
            Unmatched Punches
            {unmatched.length > 0 && (
              <span
                style={{
                  background: "#ef4444",
                  color: "#fff",
                  fontSize: "0.75rem",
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
            className={`btn-subtab ${activeTab === "punches" ? "is-active" : ""}`}
            onClick={() => setActiveTab("punches")}
            style={{
              padding: "0.5rem 1rem",
              borderRadius: "6px",
              border: "none",
              background: activeTab === "punches" ? "var(--primary, #2563eb)" : "transparent",
              color: activeTab === "punches" ? "#fff" : "inherit",
              fontWeight: 500,
              cursor: "pointer",
            }}
          >
            Punch Logs
          </button>
          <button
            type="button"
            className={`btn-subtab ${activeTab === "settings" ? "is-active" : ""}`}
            onClick={() => setActiveTab("settings")}
            style={{
              padding: "0.5rem 1rem",
              borderRadius: "6px",
              border: "none",
              background: activeTab === "settings" ? "var(--primary, #2563eb)" : "transparent",
              color: activeTab === "settings" ? "#fff" : "inherit",
              fontWeight: 500,
              cursor: "pointer",
            }}
          >
            Settings
          </button>
        </div>

        {canManage && (
          <div style={{ display: "flex", gap: "0.5rem" }}>
            {activeTab === "devices" && (
              <Button variant="primary" onClick={() => setAddDeviceOpen(true)}>
                <Plus width={16} height={16} /> Add Machine
              </Button>
            )}
            {activeTab === "mappings" && (
              <Button variant="ghost" onClick={handleAutoMatch}>
                <Users width={16} height={16} /> Auto-Match Employees
              </Button>
            )}
            {activeTab === "punches" && (
              <Button variant="ghost" onClick={handleReprocessAll}>
                <RefreshCw width={16} height={16} /> Reprocess Punches
              </Button>
            )}
          </div>
        )}
      </div>

      {/* Tab 1: Devices */}
      {activeTab === "devices" && (
        <div>
          {devices.length === 0 ? (
            <div
              style={{ textAlign: "center", padding: "3rem 1rem", color: "var(--muted, #64748b)" }}
            >
              <Cpu width={48} height={48} style={{ margin: "0 auto 1rem", opacity: 0.5 }} />
              <h4>No Biometric Machines Registered Yet</h4>
              <p style={{ maxWidth: "450px", margin: "0.5rem auto 1.5rem" }}>
                Add your eSSL or ZKTeco machine serial number to begin receiving automated check-ins
                and check-outs.
              </p>
              {canManage && (
                <Button variant="primary" onClick={() => setAddDeviceOpen(true)}>
                  <Plus width={16} height={16} /> Register First Machine
                </Button>
              )}
            </div>
          ) : (
            <div className="table-responsive">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Machine Name</th>
                    <th>Serial Number (SN)</th>
                    <th>Location</th>
                    <th>Status</th>
                    <th>Last Seen</th>
                    <th>Last Punch</th>
                    <th>Total Punches</th>
                    {canManage && <th>Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {devices.map((d) => (
                    <tr key={d.id}>
                      <td>
                        <strong>{d.name}</strong>
                      </td>
                      <td>
                        <code>{d.serialNumber}</code>
                      </td>
                      <td>{d.location || "—"}</td>
                      <td>
                        <span
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "0.35rem",
                            fontSize: "0.85rem",
                            fontWeight: 600,
                            color: isDeviceOnline(d) ? "#16a34a" : "#dc2626",
                          }}
                        >
                          <span
                            style={{
                              width: "8px",
                              height: "8px",
                              borderRadius: "50%",
                              backgroundColor: isDeviceOnline(d) ? "#22c55e" : "#ef4444",
                            }}
                          />
                          {isDeviceOnline(d) ? "Online" : "Offline"}
                        </span>
                      </td>
                      <td>
                        {d.lastSeenAt ? new Date(d.lastSeenAt).toLocaleTimeString() : "Never"}
                      </td>
                      <td>
                        {d.lastPunchAt
                          ? new Date(d.lastPunchAt).toLocaleTimeString()
                          : "No punches yet"}
                      </td>
                      <td>{d.totalPunches.toLocaleString()}</td>
                      {canManage && (
                        <td>
                          <button
                            type="button"
                            onClick={() => handleDeleteDevice(d.id, d.name)}
                            style={{
                              background: "none",
                              border: "none",
                              color: "#ef4444",
                              cursor: "pointer",
                              padding: "4px",
                            }}
                            title="Remove machine"
                          >
                            <Trash2 width={16} height={16} />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Mappings */}
      {activeTab === "mappings" && (
        <div>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: "1rem",
            }}
          >
            <p style={{ margin: 0, fontSize: "0.9rem", color: "var(--muted, #64748b)" }}>
              Maps biometric user IDs (from the thumbprint scanner) to active employees in Kaarya.
            </p>
          </div>
          {mappings.length === 0 ? (
            <div
              style={{ textAlign: "center", padding: "3rem 1rem", color: "var(--muted, #64748b)" }}
            >
              <Fingerprint width={48} height={48} style={{ margin: "0 auto 1rem", opacity: 0.5 }} />
              <h4>No Employee Mappings Yet</h4>
              <p>Click "Auto-Match Employees" to map existing employee codes automatically.</p>
            </div>
          ) : (
            <div className="table-responsive">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Machine User ID</th>
                    <th>Employee Name</th>
                    <th>Employee Number</th>
                    <th>Department</th>
                    <th>Designation</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {mappings.map((m) => (
                    <tr key={m.id}>
                      <td>
                        <strong style={{ fontFamily: "monospace", fontSize: "0.95rem" }}>
                          {m.deviceUserId}
                        </strong>
                      </td>
                      <td>{m.employeeName}</td>
                      <td>{m.employeeNumber || "—"}</td>
                      <td>{m.department || "—"}</td>
                      <td>{m.designation || "—"}</td>
                      <td>
                        <span style={{ fontSize: "0.8rem", color: "#16a34a", fontWeight: 600 }}>
                          Active
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Tab 3: Unmatched Punches */}
      {activeTab === "unmatched" && (
        <div>
          <p style={{ fontSize: "0.9rem", color: "var(--muted, #64748b)", marginBottom: "1rem" }}>
            These user IDs punched on the biometric machine but are not yet mapped to any Kaarya
            employee. Assigning an employee will automatically process all past punches.
          </p>
          {unmatched.length === 0 ? (
            <div style={{ textAlign: "center", padding: "3rem 1rem", color: "#16a34a" }}>
              <Check width={48} height={48} style={{ margin: "0 auto 1rem", color: "#22c55e" }} />
              <h4>All Machine Punches Are Mapped!</h4>
              <p style={{ color: "var(--muted, #64748b)" }}>No unmatched punches in the queue.</p>
            </div>
          ) : (
            <div className="table-responsive">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Machine User ID</th>
                    <th>Total Punches Waiting</th>
                    <th>First Seen</th>
                    <th>Last Seen</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {unmatched.map((u) => (
                    <tr key={u.deviceUserId}>
                      <td>
                        <strong
                          style={{ fontFamily: "monospace", fontSize: "1rem", color: "#2563eb" }}
                        >
                          {u.deviceUserId}
                        </strong>
                      </td>
                      <td>
                        <strong>{u.punchCount}</strong>
                      </td>
                      <td>{new Date(u.firstSeen).toLocaleDateString()}</td>
                      <td>{u.lastDeviceLocalTime}</td>
                      <td>
                        {canManage && (
                          <Button
                            variant="primary"
                            onClick={() => {
                              setSelectedUnmatchedId(u.deviceUserId);
                              setMapModalOpen(true);
                            }}
                          >
                            Assign to Employee
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Tab 4: Punch Logs */}
      {activeTab === "punches" && (
        <div>
          {punches.length === 0 ? (
            <div
              style={{ textAlign: "center", padding: "3rem 1rem", color: "var(--muted, #64748b)" }}
            >
              <Clock width={48} height={48} style={{ margin: "0 auto 1rem", opacity: 0.5 }} />
              <h4>No Biometric Punches Yet</h4>
              <p>Punches made on your eSSL machine will appear here in real-time.</p>
            </div>
          ) : (
            <div className="table-responsive">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Punched Time</th>
                    <th>Machine User ID</th>
                    <th>Employee</th>
                    <th>Direction</th>
                    <th>Machine</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {punches.map((p) => (
                    <tr key={p.id}>
                      <td>{p.deviceLocalTime}</td>
                      <td>
                        <code>{p.deviceUserId}</code>
                      </td>
                      <td>
                        {p.employeeName ? `${p.employeeName} (${p.employeeNumber || ""})` : "—"}
                      </td>
                      <td>
                        <span
                          style={{
                            padding: "2px 8px",
                            borderRadius: "4px",
                            fontSize: "0.75rem",
                            fontWeight: 600,
                            backgroundColor: p.inOutMode === 0 ? "#dcfce7" : "#fee2e2",
                            color: p.inOutMode === 0 ? "#166534" : "#991b1b",
                          }}
                        >
                          {p.directionLabel}
                        </span>
                      </td>
                      <td>{p.deviceName}</td>
                      <td>
                        <span
                          style={{
                            fontSize: "0.8rem",
                            fontWeight: 600,
                            color:
                              p.status === "processed"
                                ? "#16a34a"
                                : p.status === "unmatched"
                                  ? "#d97706"
                                  : p.status === "locked"
                                    ? "#6b7280"
                                    : "#2563eb",
                          }}
                        >
                          {p.status.toUpperCase()}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Tab 5: Settings */}
      {activeTab === "settings" && (
        <div
          style={{ maxWidth: "600px", display: "flex", flexDirection: "column", gap: "1.25rem" }}
        >
          <div>
            <label style={{ display: "block", fontWeight: 600, marginBottom: "0.35rem" }}>
              Punch Pairing Mode
            </label>
            <p
              style={{ fontSize: "0.85rem", color: "var(--muted, #64748b)", margin: "0 0 0.5rem" }}
            >
              How biometric punches should be paired into attendance check-in and check-out
              sessions.
            </p>
            <select
              value={settings.pairingMode}
              onChange={(e) => setSettings({ ...settings, pairingMode: e.target.value as any })}
              style={{
                width: "100%",
                padding: "0.5rem",
                borderRadius: "6px",
                border: "1px solid #cbd5e1",
              }}
            >
              <option value="device">Device Mode (Uses In/Out key pressed on the machine)</option>
              <option value="toggle">Toggle Mode (Alternating In, Out, In, Out)</option>
            </select>
          </div>

          <div>
            <label style={{ display: "block", fontWeight: 600, marginBottom: "0.35rem" }}>
              Duplicate Punch Window (Minutes)
            </label>
            <p
              style={{ fontSize: "0.85rem", color: "var(--muted, #64748b)", margin: "0 0 0.5rem" }}
            >
              Double punches by the same employee within this window will be merged into one.
            </p>
            <input
              type="number"
              min={0}
              max={30}
              value={settings.duplicateWindowMinutes}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  duplicateWindowMinutes: parseInt(e.target.value, 10) || 0,
                })
              }
              style={{
                width: "100%",
                padding: "0.5rem",
                borderRadius: "6px",
                border: "1px solid #cbd5e1",
              }}
            />
          </div>

          <div>
            <label
              style={{ display: "flex", alignItems: "center", gap: "0.5rem", cursor: "pointer" }}
            >
              <input
                type="checkbox"
                checked={settings.autoMatchOnEmployeeNumber}
                onChange={(e) =>
                  setSettings({ ...settings, autoMatchOnEmployeeNumber: e.target.checked })
                }
              />
              <span style={{ fontWeight: 600 }}>
                Automatically match machine IDs to employee numbers
              </span>
            </label>
            <p
              style={{
                fontSize: "0.85rem",
                color: "var(--muted, #64748b)",
                margin: "0.25rem 0 0 1.5rem",
              }}
            >
              When a punch arrives with user ID matching an employee number (e.g. 183TBP), Kaarya
              maps it automatically.
            </p>
          </div>

          {canManage && (
            <div>
              <Button variant="primary" onClick={handleSaveSettings}>
                Save Settings
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Add Device Modal */}
      {addDeviceOpen && (
        <FormModal
          open={addDeviceOpen}
          title="Register Biometric Machine"
          busy={savingDevice}
          submitLabel={savingDevice ? "Registering..." : "Register Machine"}
          onSubmit={handleAddDevice}
          onClose={() => setAddDeviceOpen(false)}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
            <div>
              <label
                style={{
                  display: "block",
                  fontWeight: 600,
                  fontSize: "0.85rem",
                  marginBottom: "4px",
                }}
              >
                Machine Serial Number (SN) *
              </label>
              <input
                type="text"
                placeholder="e.g. CQZ7232860416"
                value={deviceForm.serialNumber}
                onChange={(e) => setDeviceForm({ ...deviceForm, serialNumber: e.target.value })}
                style={{
                  width: "100%",
                  padding: "0.5rem",
                  borderRadius: "6px",
                  border: "1px solid #cbd5e1",
                }}
              />
              <span style={{ fontSize: "0.75rem", color: "var(--muted, #64748b)" }}>
                Found on the back of the machine or under Menu → System Info → Device Info.
              </span>
            </div>

            <div>
              <label
                style={{
                  display: "block",
                  fontWeight: 600,
                  fontSize: "0.85rem",
                  marginBottom: "4px",
                }}
              >
                Machine Name *
              </label>
              <input
                type="text"
                placeholder="e.g. Main Entrance eSSL"
                value={deviceForm.name}
                onChange={(e) => setDeviceForm({ ...deviceForm, name: e.target.value })}
                style={{
                  width: "100%",
                  padding: "0.5rem",
                  borderRadius: "6px",
                  border: "1px solid #cbd5e1",
                }}
              />
            </div>

            <div>
              <label
                style={{
                  display: "block",
                  fontWeight: 600,
                  fontSize: "0.85rem",
                  marginBottom: "4px",
                }}
              >
                Location (Optional)
              </label>
              <input
                type="text"
                placeholder="e.g. Floor 2 Reception"
                value={deviceForm.location}
                onChange={(e) => setDeviceForm({ ...deviceForm, location: e.target.value })}
                style={{
                  width: "100%",
                  padding: "0.5rem",
                  borderRadius: "6px",
                  border: "1px solid #cbd5e1",
                }}
              />
            </div>

            <div>
              <label
                style={{
                  display: "block",
                  fontWeight: 600,
                  fontSize: "0.85rem",
                  marginBottom: "4px",
                }}
              >
                Timezone
              </label>
              <select
                value={deviceForm.timezone}
                onChange={(e) => setDeviceForm({ ...deviceForm, timezone: e.target.value })}
                style={{
                  width: "100%",
                  padding: "0.5rem",
                  borderRadius: "6px",
                  border: "1px solid #cbd5e1",
                }}
              >
                <option value="Asia/Kolkata">Asia/Kolkata (IST +05:30)</option>
                <option value="UTC">UTC</option>
                <option value="Asia/Dubai">Asia/Dubai (+04:00)</option>
                <option value="Asia/Singapore">Asia/Singapore (+08:00)</option>
              </select>
            </div>
          </div>
        </FormModal>
      )}

      {/* Map Unmatched User Modal */}
      {mapModalOpen && (
        <FormModal
          open={mapModalOpen}
          title={`Map Machine ID "${selectedUnmatchedId}"`}
          busy={savingMapping}
          submitLabel={savingMapping ? "Mapping..." : "Map & Reprocess Punches"}
          onSubmit={handleMapUnmatched}
          onClose={() => setMapModalOpen(false)}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
            <p style={{ fontSize: "0.85rem", color: "var(--muted, #64748b)", margin: 0 }}>
              Select which employee corresponds to Machine ID <strong>{selectedUnmatchedId}</strong>
              . All previous and future punches for this ID will automatically be credited to them.
            </p>

            <div>
              <label
                style={{
                  display: "block",
                  fontWeight: 600,
                  fontSize: "0.85rem",
                  marginBottom: "4px",
                }}
              >
                Select Employee *
              </label>
              <select
                value={selectedMemberId}
                onChange={(e) => setSelectedMemberId(e.target.value)}
                style={{
                  width: "100%",
                  padding: "0.5rem",
                  borderRadius: "6px",
                  border: "1px solid #cbd5e1",
                }}
              >
                <option value="">-- Choose Employee --</option>
                {employeesList.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.name} {emp.employeeNumber ? `(${emp.employeeNumber})` : ""}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </FormModal>
      )}
    </div>
  );
}
