import { useCallback, useEffect, useState } from "react";
import { Download, TrendingUp, Users, Wallet, X } from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { getToken } from "../lib/auth";
import { readStoredOrganizationId } from "../lib/org-routes";
import Button from "../ui/Button";
import LoadingMark from "../ui/LoadingMark";
import PagedTable from "../ui/PagedTable";
import Select from "../ui/Select";

type CenterReportRow = {
  centerId: string;
  name: string;
  code: string;
  status: string;
  owner: {
    id: string;
    name: string;
    inactive: boolean;
  } | null;
  budgetAmount: number | null;
  headcount: number;
  payrollCost: number | null;
  isUnassigned?: boolean;
};

type ReportResponse = {
  period: string;
  asOf: string;
  type: "cost" | "revenue";
  currency?: string;
  rows: CenterReportRow[];
};

type DrilldownEmployee = {
  membershipId: string;
  employeeNumber: string;
  name: string;
  department: string;
  designation: string;
  payrollCost: number | null;
};

type DrilldownResponse = {
  center: {
    id: string;
    name: string;
    code: string;
    type: "cost" | "revenue";
  };
  period: string;
  asOf: string;
  currency?: string;
  totalHeadcount: number;
  totalPayrollCost: number | null;
  employees: DrilldownEmployee[];
};

type DepartmentOption = {
  id: string;
  name: string;
};

type CenterOption = {
  id: string;
  name: string;
  code: string;
};

const formatAmount = (val: number | null | undefined, currency = "INR") => {
  if (val === null || val === undefined) return "—";
  try {
    const code = (currency || "INR").toUpperCase();
    return new Intl.NumberFormat(code === "INR" ? "en-IN" : undefined, {
      style: "currency",
      currency: code,
      currencyDisplay: "narrowSymbol",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(val);
  } catch {
    return val.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
};

export default function OrgCenterReportsPage({ permissions }: { permissions: string[] }) {
  const { showError, showSuccess } = useAppSnackbar();

  const canCostReports = permissions.includes("cost_center.reports");
  const canRevReports = permissions.includes("revenue_center.reports");
  const canViewPayroll = Boolean(
    permissions.includes("payroll.view") ||
    permissions.includes("payroll.create") ||
    permissions.includes("payroll.edit"),
  );

  const [centerType, setCenterType] = useState<"cost" | "revenue">(() =>
    canCostReports ? "cost" : "revenue",
  );

  const [period, setPeriod] = useState<string>(() => {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    return `${y}-${m}`;
  });

  const [selectedCenterId, setSelectedCenterId] = useState<string>("");
  const [selectedDepartmentId, setSelectedDepartmentId] = useState<string>("");

  const [departments, setDepartments] = useState<DepartmentOption[]>([]);
  const [centerOptions, setCenterOptions] = useState<CenterOption[]>([]);

  const [report, setReport] = useState<ReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [exportingReport, setExportingReport] = useState(false);

  // Drilldown state
  const [drilldownTargetId, setDrilldownTargetId] = useState<string | null>(null);
  const [drilldown, setDrilldown] = useState<DrilldownResponse | null>(null);
  const [drilldownLoading, setDrilldownLoading] = useState(false);
  const [exportingDrilldown, setExportingDrilldown] = useState(false);

  // Load departments
  useEffect(() => {
    let active = true;
    api<{ departments: DepartmentOption[] }>("/api/org/employees/options")
      .then((res) => {
        if (active && res.departments) setDepartments(res.departments);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  // Load center options when centerType changes
  useEffect(() => {
    let active = true;
    const url = centerType === "cost" ? "/api/org/cost-centers" : "/api/org/revenue-centers";
    api<{ items?: CenterOption[]; costCenters?: CenterOption[]; revenueCenters?: CenterOption[] }>(
      url,
    )
      .then((res) => {
        if (!active) return;
        const items = res.items || res.costCenters || res.revenueCenters || [];
        setCenterOptions(items);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [centerType]);

  // Load report data
  const loadReport = useCallback(async () => {
    if (!canCostReports && !canRevReports) return;
    setLoading(true);
    try {
      const endpoint =
        centerType === "cost"
          ? "/api/org/cost-centers/reports"
          : "/api/org/revenue-centers/reports";
      const params = new URLSearchParams();
      if (period) params.set("period", period);
      if (selectedCenterId) params.set("centerId", selectedCenterId);
      if (selectedDepartmentId) params.set("departmentId", selectedDepartmentId);

      const res = await api<{ success: true; data: ReportResponse }>(
        `${endpoint}?${params.toString()}`,
      );
      setReport(res.data);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to load report data.");
    } finally {
      setLoading(false);
    }
  }, [
    centerType,
    period,
    selectedCenterId,
    selectedDepartmentId,
    canCostReports,
    canRevReports,
    showError,
  ]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  // Load drilldown
  const openDrilldown = async (centerId: string) => {
    setDrilldownTargetId(centerId);
    setDrilldownLoading(true);
    try {
      const endpoint =
        centerType === "cost"
          ? `/api/org/cost-centers/reports/${centerId}/drilldown`
          : `/api/org/revenue-centers/reports/${centerId}/drilldown`;
      const params = new URLSearchParams();
      if (period) params.set("period", period);
      if (selectedDepartmentId) params.set("departmentId", selectedDepartmentId);

      const res = await api<{ success: true; data: DrilldownResponse }>(
        `${endpoint}?${params.toString()}`,
      );
      setDrilldown(res.data);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to load employee details.");
      setDrilldownTargetId(null);
    } finally {
      setDrilldownLoading(false);
    }
  };

  const closeDrilldown = () => {
    setDrilldownTargetId(null);
    setDrilldown(null);
  };

  // Export report CSV
  const handleExportReport = async () => {
    setExportingReport(true);
    try {
      const endpoint =
        centerType === "cost"
          ? "/api/org/cost-centers/reports/export"
          : "/api/org/revenue-centers/reports/export";
      const params = new URLSearchParams();
      if (period) params.set("period", period);
      if (selectedCenterId) params.set("centerId", selectedCenterId);
      if (selectedDepartmentId) params.set("departmentId", selectedDepartmentId);

      const token = getToken();
      const org = readStoredOrganizationId();
      const response = await fetch(`${endpoint}?${params.toString()}`, {
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(org ? { "x-organization-id": org } : {}),
        },
      });

      if (!response.ok) throw new Error("Failed to export report.");
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${centerType}_center_report_${period}.csv`;
      link.click();
      URL.revokeObjectURL(url);
      showSuccess("Report exported successfully.");
    } catch (err) {
      showError(err instanceof Error ? err.message : "Export failed.");
    } finally {
      setExportingReport(false);
    }
  };

  // Export employee breakdown CSV
  const handleExportDrilldown = async () => {
    if (!drilldownTargetId || !drilldown) return;
    setExportingDrilldown(true);
    try {
      const endpoint =
        centerType === "cost"
          ? `/api/org/cost-centers/reports/${drilldownTargetId}/drilldown/export`
          : `/api/org/revenue-centers/reports/${drilldownTargetId}/drilldown/export`;
      const params = new URLSearchParams();
      if (period) params.set("period", period);
      if (selectedDepartmentId) params.set("departmentId", selectedDepartmentId);

      const token = getToken();
      const org = readStoredOrganizationId();
      const response = await fetch(`${endpoint}?${params.toString()}`, {
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(org ? { "x-organization-id": org } : {}),
        },
      });

      if (!response.ok) throw new Error("Failed to export employee breakdown.");
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${centerType}_center_${drilldown.center.code}_employees_${period}.csv`;
      link.click();
      URL.revokeObjectURL(url);
      showSuccess("Employee breakdown exported successfully.");
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to export employee breakdown.");
    } finally {
      setExportingDrilldown(false);
    }
  };

  if (!canCostReports && !canRevReports) {
    return (
      <div className="org-stack">
        <p className="error">You do not have permission to view Cost & Revenue Center reports.</p>
      </div>
    );
  }

  const isCost = centerType === "cost";
  const rows = report?.rows || [];

  return (
    <div className="org-stack">
      <header className="page-header" style={{ marginBottom: "1.25rem" }}>
        <div>
          <h1 style={{ margin: 0, fontSize: "1.5rem", fontWeight: 700 }}>
            Cost & Revenue Center Reports
          </h1>
          <p className="lede" style={{ margin: "0.25rem 0 0", color: "var(--muted)" }}>
            View employee headcount and payroll cost attribution across cost centers and revenue
            centers.
          </p>
        </div>
      </header>

      {/* Type Toggle & Filters */}
      <div
        className="card"
        style={{
          padding: "1rem 1.25rem",
          display: "flex",
          flexDirection: "column",
          gap: "1rem",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: "0.75rem",
          }}
        >
          {canCostReports && canRevReports ? (
            <div className="people-tabs-bar" style={{ margin: 0 }}>
              <button
                type="button"
                className={`people-tab-pill ${centerType === "cost" ? "is-active" : ""}`}
                onClick={() => {
                  setCenterType("cost");
                  setSelectedCenterId("");
                }}
              >
                <Wallet size={15} style={{ marginRight: "0.35rem" }} />
                Cost Centers
              </button>
              <button
                type="button"
                className={`people-tab-pill ${centerType === "revenue" ? "is-active" : ""}`}
                onClick={() => {
                  setCenterType("revenue");
                  setSelectedCenterId("");
                }}
              >
                <TrendingUp size={15} style={{ marginRight: "0.35rem" }} />
                Revenue Centers
              </button>
            </div>
          ) : (
            <div style={{ fontWeight: 600, fontSize: "1.1rem" }}>
              {isCost ? "Cost Centers Report" : "Revenue Centers Report"}
            </div>
          )}

          <Button
            type="button"
            variant="ghost"
            onClick={handleExportReport}
            disabled={exportingReport || loading || rows.length === 0}
            style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem" }}
          >
            <Download size={15} />
            <span>{exportingReport ? "Exporting…" : "Export Report (CSV)"}</span>
          </Button>
        </div>

        {/* Filters */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
            gap: "0.75rem",
            alignItems: "flex-end",
          }}
        >
          <div>
            <label
              htmlFor="report-period"
              style={{
                display: "block",
                fontSize: "0.8rem",
                fontWeight: 500,
                marginBottom: "0.25rem",
              }}
            >
              Pay Period
            </label>
            <input
              id="report-period"
              type="month"
              className="form-input"
              style={{ width: "100%", height: "36px" }}
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
            />
          </div>

          <div>
            <label
              htmlFor="report-center"
              style={{
                display: "block",
                fontSize: "0.8rem",
                fontWeight: 500,
                marginBottom: "0.25rem",
              }}
            >
              {isCost ? "Cost Center" : "Revenue Center"}
            </label>
            <Select
              id="report-center"
              value={selectedCenterId}
              onChange={setSelectedCenterId}
              options={[
                { value: "", label: "All Centers" },
                { value: "unassigned", label: "Unassigned Only" },
                ...centerOptions.map((c) => ({
                  value: c.id,
                  label: `${c.name} (${c.code})`,
                })),
              ]}
            />
          </div>

          <div>
            <label
              htmlFor="report-department"
              style={{
                display: "block",
                fontSize: "0.8rem",
                fontWeight: 500,
                marginBottom: "0.25rem",
              }}
            >
              Department
            </label>
            <Select
              id="report-department"
              value={selectedDepartmentId}
              onChange={setSelectedDepartmentId}
              options={[
                { value: "", label: "All Departments" },
                ...departments.map((d) => ({
                  value: d.id,
                  label: d.name,
                })),
              ]}
            />
          </div>
        </div>
      </div>

      {/* Main Table */}
      <section className="card" style={{ padding: 0, overflow: "hidden", marginTop: "1rem" }}>
        {loading ? (
          <div style={{ padding: "3rem 1rem" }}>
            <LoadingMark label="Loading center reports" />
          </div>
        ) : rows.length === 0 ? (
          <div className="struct-empty-panel" style={{ padding: "3rem 1rem" }}>
            <h3>No data available</h3>
            <p>No records found matching the selected filters for {period}.</p>
          </div>
        ) : (
          <PagedTable
            items={rows}
            resetKey={`${centerType}|${period}|${selectedCenterId}|${selectedDepartmentId}`}
            itemLabel="centers"
            className="data-table-wrap"
          >
            {(pageRows) => (
              <table className="data-table" style={{ width: "100%", margin: 0 }}>
                <thead>
                  <tr>
                    <th>{isCost ? "Cost Center" : "Revenue Center"}</th>
                    <th>Code</th>
                    <th>Owner</th>
                    <th style={{ textAlign: "right" }}>Headcount</th>
                    {canViewPayroll ? <th style={{ textAlign: "right" }}>Payroll Cost</th> : null}
                    {isCost ? <th style={{ textAlign: "right" }}>Budget Amount</th> : null}
                    <th>Status</th>
                    <th style={{ textAlign: "center" }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((row) => {
                    const isUnassigned = row.isUnassigned || row.centerId === "unassigned";
                    return (
                      <tr
                        key={row.centerId}
                        style={
                          isUnassigned
                            ? { backgroundColor: "rgba(241, 245, 249, 0.6)", fontWeight: 500 }
                            : undefined
                        }
                      >
                        <td>
                          <span style={{ fontWeight: isUnassigned ? 600 : 500 }}>{row.name}</span>
                        </td>
                        <td>
                          <span style={{ color: "var(--muted)" }}>{row.code}</span>
                        </td>
                        <td>
                          {row.owner ? (
                            <span>
                              {row.owner.name}
                              {row.owner.inactive ? (
                                <span
                                  style={{
                                    marginLeft: "0.35rem",
                                    fontSize: "0.75rem",
                                    color: "#dc2626",
                                    backgroundColor: "#fee2e2",
                                    padding: "0.1rem 0.35rem",
                                    borderRadius: "0.25rem",
                                  }}
                                >
                                  Inactive
                                </span>
                              ) : null}
                            </span>
                          ) : (
                            <span style={{ color: "var(--muted)" }}>—</span>
                          )}
                        </td>
                        <td style={{ textAlign: "right" }}>
                          <button
                            type="button"
                            onClick={() => void openDrilldown(row.centerId)}
                            style={{
                              background: "none",
                              border: "none",
                              color: "#2563eb",
                              fontWeight: 600,
                              cursor: "pointer",
                              textDecoration: "underline",
                              padding: 0,
                            }}
                            title="View assigned employees"
                          >
                            {row.headcount}
                          </button>
                        </td>
                        {canViewPayroll ? (
                          <td style={{ textAlign: "right", fontFamily: "monospace" }}>
                            {row.payrollCost !== null
                              ? formatAmount(row.payrollCost, report?.currency)
                              : "—"}
                          </td>
                        ) : null}
                        {isCost ? (
                          <td style={{ textAlign: "right", fontFamily: "monospace" }}>
                            {row.budgetAmount !== null
                              ? formatAmount(row.budgetAmount, report?.currency)
                              : "—"}
                          </td>
                        ) : null}
                        <td>
                          {isUnassigned ? (
                            <span style={{ color: "var(--muted)" }}>—</span>
                          ) : (
                            <span
                              className={`badge ${
                                row.status === "active" ? "is-active" : "is-inactive"
                              }`}
                            >
                              {row.status}
                            </span>
                          )}
                        </td>
                        <td style={{ textAlign: "center" }}>
                          <Button
                            type="button"
                            variant="ghost"
                            className="btn-sm"
                            onClick={() => void openDrilldown(row.centerId)}
                            style={{
                              padding: "0.3rem 0.65rem",
                              fontSize: "0.8rem",
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "0.35rem",
                            }}
                          >
                            <Users size={14} />
                            View Employees
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </PagedTable>
        )}
      </section>

      {/* Drill-down / Employee Breakdown Modal */}
      {drilldownTargetId ? (
        <div className="guide-overlay" role="presentation" onClick={closeDrilldown}>
          <div
            className="guide-modal guide-modal-wide"
            role="dialog"
            aria-modal="true"
            style={{
              width: "min(50rem, 95vw)",
              maxHeight: "90vh",
              display: "flex",
              flexDirection: "column",
              padding: "1.5rem",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="guide-modal-head"
              style={{
                display: "flex",
                alignItems: "flex-start",
                justifyContent: "space-between",
                borderBottom: "1px solid var(--border)",
                paddingBottom: "0.75rem",
                marginBottom: "1rem",
              }}
            >
              <div>
                <h2 style={{ margin: 0, fontSize: "1.2rem", fontWeight: 700 }}>
                  {drilldownLoading
                    ? "Loading Employee Breakdown…"
                    : drilldown?.center.id === "unassigned"
                      ? "Unassigned Employees — Employee Breakdown"
                      : `${drilldown?.center.name || "Center"} (${drilldown?.center.code || "—"}) — Employee Breakdown`}
                </h2>
                <p
                  className="hint"
                  style={{ margin: "0.2rem 0 0", fontSize: "0.85rem", color: "var(--muted)" }}
                >
                  {drilldown
                    ? `Employees attributed to this center for ${drilldown.period} (as of last day ${drilldown.asOf}).`
                    : "Fetching assigned employees…"}
                </p>
              </div>
              <button
                type="button"
                className="guide-modal-close"
                aria-label="Close"
                onClick={closeDrilldown}
                style={{
                  background: "none",
                  border: "none",
                  cursor: "pointer",
                  color: "var(--muted)",
                }}
              >
                <X size={18} />
              </button>
            </div>
            {drilldownLoading ? (
              <div style={{ padding: "2rem 1rem" }}>
                <LoadingMark label="Loading employee details" />
              </div>
            ) : drilldown ? (
              <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
                {/* Summary stats */}
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: "1rem",
                    padding: "0.75rem 1rem",
                    backgroundColor: "#f8fafc",
                    borderRadius: "0.5rem",
                    border: "1px solid var(--border)",
                  }}
                >
                  <div style={{ display: "flex", gap: "1.5rem" }}>
                    <div>
                      <span
                        style={{ fontSize: "0.75rem", color: "var(--muted)", display: "block" }}
                      >
                        Total Headcount
                      </span>
                      <strong style={{ fontSize: "1.1rem" }}>
                        <Users
                          size={16}
                          style={{ verticalAlign: "middle", marginRight: "0.3rem" }}
                        />
                        {drilldown.totalHeadcount}
                      </strong>
                    </div>
                    {canViewPayroll && drilldown.totalPayrollCost !== null ? (
                      <div>
                        <span
                          style={{ fontSize: "0.75rem", color: "var(--muted)", display: "block" }}
                        >
                          Total Payroll Cost
                        </span>
                        <strong style={{ fontSize: "1.1rem", fontFamily: "monospace" }}>
                          {formatAmount(
                            drilldown.totalPayrollCost,
                            drilldown.currency || report?.currency,
                          )}
                        </strong>
                      </div>
                    ) : null}
                  </div>

                  <Button
                    type="button"
                    variant="ghost"
                    className="btn-sm"
                    onClick={handleExportDrilldown}
                    disabled={exportingDrilldown || drilldown.employees.length === 0}
                    style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}
                  >
                    <Download size={14} />
                    <span>{exportingDrilldown ? "Exporting…" : "Export Employees (CSV)"}</span>
                  </Button>
                </div>

                {/* Employee table */}
                {drilldown.employees.length === 0 ? (
                  <p style={{ textAlign: "center", color: "var(--muted)", padding: "1.5rem" }}>
                    No employees attributed to this center for {drilldown.period}.
                  </p>
                ) : (
                  <PagedTable
                    items={drilldown.employees}
                    resetKey={`${drilldown.center.id}|${drilldown.period}`}
                    itemLabel="employees"
                    className="data-table-wrap"
                  >
                    {(pageRows) => (
                      <table className="data-table" style={{ width: "100%", margin: 0 }}>
                        <thead>
                          <tr>
                            <th>Employee ID</th>
                            <th>Name</th>
                            <th>Department</th>
                            <th>Job Title</th>
                            {canViewPayroll ? (
                              <th style={{ textAlign: "right" }}>Payroll Cost</th>
                            ) : null}
                          </tr>
                        </thead>
                        <tbody>
                          {pageRows.map((emp) => (
                            <tr key={emp.membershipId}>
                              <td>{emp.employeeNumber}</td>
                              <td>
                                <strong>{emp.name}</strong>
                              </td>
                              <td>{emp.department}</td>
                              <td>{emp.designation}</td>
                              {canViewPayroll ? (
                                <td style={{ textAlign: "right", fontFamily: "monospace" }}>
                                  {emp.payrollCost !== null
                                    ? formatAmount(
                                        emp.payrollCost,
                                        drilldown.currency || report?.currency,
                                      )
                                    : "—"}
                                </td>
                              ) : null}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </PagedTable>
                )}

                <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "0.5rem" }}>
                  <Button type="button" variant="primary" onClick={closeDrilldown}>
                    Close
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
