import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatDmy } from "../lib/dates";
import {
  ArrowUpDown,
  Check,
  ChevronLeft,
  ChevronRight,
  LogIn,
  LogOut,
  Search,
  Settings2,
  Trash2,
  UserRound,
  X,
} from "lucide-react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { api, getToken } from "../lib/api";
import { readStoredOrganizationId } from "../lib/org-routes";
import { useResponsivePageSize } from "../lib/useResponsivePageSize";
import { orgPath } from "../lib/paths";
import { useAppSnackbar } from "../lib/app-snackbar";
import Select from "../ui/Select";
import {
  adjustmentLabel,
  canWithdrawOwnLeave,
  localTodayIso,
  withdrawDialogCopy,
} from "../lib/leave";
import type {
  AttendanceRegularization,
  CompOffRequest,
  LeaveBalance,
  LeaveRequest,
  LeaveType,
  PendingDocumentVerification,
  PendingProfileChangeRequest,
  PeopleDirectory,
} from "../lib/types";
import Button from "../ui/Button";
import CsvExportDialog from "../ui/CsvExportDialog";
import CompOffTeamPanel from "./CompOffTeamPanel";
import ReimbursementApprovalsPanel from "./ReimbursementApprovalsPanel";
import ServiceRequestsApprovalsPanel from "./ServiceRequestsApprovalsPanel";
import RequestTypesCatalogPanel from "./RequestTypesCatalogPanel";
import ConfirmDialog from "../ui/ConfirmDialog";
import EmployeeDocumentModal from "../ui/EmployeeDocumentModal";
import FormModal from "../ui/FormModal";
import { ProfileChangeReviewModal, getProfileChangeSummary } from "../ui/ProfileChangeReviewModal";
import LeavePayTag from "../ui/LeavePayTag";
import LoadingMark from "../ui/LoadingMark";

type RequestForm = {
  leaveTypeId: string;
  startDate: string;
  endDate: string;
  startHalfDay: "" | "am" | "pm";
  endHalfDay: "" | "am" | "pm";
  reason: string;
};

const emptyForm = (): RequestForm => ({
  leaveTypeId: "",
  startDate: "",
  endDate: "",
  startHalfDay: "",
  endHalfDay: "",
  reason: "",
});

function pad2(value: number) {
  return String(value).padStart(2, "0");
}

function monthKey(date: Date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`;
}

function dateKey(date: Date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function parseDateKey(value: string) {
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  return new Date(year!, (month ?? 1) - 1, day ?? 1);
}

function formatPretty(value: string) {
  return formatDmy(value);
}

function formatSlashDate(value: string | null | undefined) {
  return formatDmy(value);
}

const documentAuthHeaders = () => {
  const token = getToken();
  const orgId = readStoredOrganizationId();
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (orgId) headers["x-organization-id"] = orgId;
  return headers;
};

function formatBalance(value: string | number | null | undefined) {
  if (value === null || value === undefined || value === "") return "—";
  const n = Number(value);
  if (Number.isNaN(n)) return String(value);
  const formatted = String(n);
  return Number.isInteger(n) && n >= 0 && n < 10 ? `0${formatted}` : formatted;
}

function halfDayLabel(
  request: Pick<LeaveRequest, "startDate" | "endDate" | "startHalfDay" | "endHalfDay">,
) {
  const startHalf = request.startHalfDay?.toUpperCase();
  const endHalf = request.endHalfDay?.toUpperCase();
  if (request.startDate === request.endDate) {
    const half = startHalf ?? endHalf;
    return half ? `${half} half-day` : null;
  }
  const boundaries = [
    startHalf ? `Starts ${startHalf}` : null,
    endHalf ? `Ends ${endHalf}` : null,
  ].filter(Boolean);
  return boundaries.length ? `${boundaries.join(" · ")} half-day` : null;
}

function formatDays(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  const num = typeof value === "number" ? value : Number.parseFloat(String(value));
  if (Number.isNaN(num)) return String(value);
  return num.toFixed(1);
}

const STATUS_LABELS: Record<string, string> = {
  pending: "Pending",
  approved: "Approved",
  rejected: "Rejected",
  cancelled: "Cancelled",
  present: "Present",
  absent: "Absent",
};

function statusLabel(status: string) {
  return STATUS_LABELS[status.toLowerCase()] ?? status.charAt(0).toUpperCase() + status.slice(1);
}

function formatWeekday(value: string) {
  return parseDateKey(value).toLocaleDateString("en-GB", { weekday: "short" });
}

function formatLongDay(value: string) {
  return formatDmy(value);
}

function formatClock(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
}

function shiftMonth(yearMonth: string, delta: number) {
  const cursor = parseDateKey(`${yearMonth}-01`);
  cursor.setMonth(cursor.getMonth() + delta);
  return monthKey(cursor);
}

function leaveTone(name: string, code: string) {
  const key = `${code} ${name}`.toLowerCase();
  if (/\bsick\b|\bsl\b/.test(key)) return "rose";
  if (/privilege|earned|\bpl\b/.test(key)) return "green";
  if (/comp/.test(key)) return "amber";
  if (/wfh|work from home/.test(key)) return "pink";
  if (/casual|\bcl\b/.test(key)) return "blue";
  return "slate";
}

function coversDay(row: LeaveRequest, day: string) {
  return row.startDate.slice(0, 10) <= day && row.endDate.slice(0, 10) >= day;
}

function monthCells(yearMonth: string) {
  const first = parseDateKey(`${yearMonth}-01`);
  const start = new Date(first);
  start.setDate(1 - first.getDay());
  return Array.from({ length: 42 }, (_, index) => {
    const cursor = new Date(start);
    cursor.setDate(start.getDate() + index);
    return {
      key: dateKey(cursor),
      day: cursor.getDate(),
      outside: monthKey(cursor) !== yearMonth,
    };
  });
}

function PendingVerificationsTable({
  rows,
  query,
  page,
  decidingId,
  onQueryChange,
  onPageChange,
  onView,
  onApprove,
  onReject,
}: {
  rows: PendingDocumentVerification[];
  query: string;
  page: number;
  decidingId: string | null;
  onQueryChange: (value: string) => void;
  onPageChange: (page: number) => void;
  onView: (row: PendingDocumentVerification) => void;
  onApprove: (row: PendingDocumentVerification) => void;
  onReject: (row: PendingDocumentVerification) => void;
}) {
  const tableContainerRef = useRef<HTMLDivElement>(null);
  const pageSize = useResponsivePageSize({
    containerRef: tableContainerRef,
    measureKey: `${query}:${rows.length}`,
  });
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return rows;
    return rows.filter((row) => {
      const haystack =
        `${row.employee.name} ${row.title} ${row.documentTypeLabel} ${row.category ?? ""}`.toLowerCase();
      return haystack.includes(needle);
    });
  }, [query, rows]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const pageSafe = Math.min(page, pageCount);
  const start = (pageSafe - 1) * pageSize;
  const visible = filtered.slice(start, start + pageSize);

  if (!rows.length) {
    return (
      <div className="la-empty-state">
        <strong className="la-empty-title">All caught up!</strong>
        <p className="la-empty-message">No documents are waiting for verification.</p>
      </div>
    );
  }

  return (
    <>
      <div className="la-filterbar">
        <div className="la-search-wrap">
          <Search size={18} className="la-search-icon" aria-hidden />
          <input
            type="text"
            value={query}
            placeholder="Search by employee, document, or module..."
            aria-label="Search document verifications"
            onChange={(event) => onQueryChange(event.target.value)}
          />
        </div>
      </div>
      {visible.length ? (
        <div ref={tableContainerRef} className="data-table-wrap">
          <table className="data-table la-table">
            <thead>
              <tr>
                <th>Employee</th>
                <th>Document</th>
                <th>Module</th>
                <th>Uploaded</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => {
                const busy = decidingId === row.id;
                return (
                  <tr key={row.id}>
                    <td>
                      <div className="la-employee-cell">
                        <strong className="la-employee-name">{row.employee.name}</strong>
                        <span className="la-employee-dept">{row.employee.email}</span>
                      </div>
                    </td>
                    <td>
                      <div className="la-employee-cell">
                        <strong className="la-employee-name">{row.title}</strong>
                        <span className="la-employee-dept">{row.documentTypeLabel}</span>
                      </div>
                    </td>
                    <td>{row.category || "Other"}</td>
                    <td className="la-approval-date">{formatSlashDate(row.uploadedAt)}</td>
                    <td>
                      <div className="la-action-buttons">
                        <button
                          type="button"
                          className="la-view-link view-action"
                          onClick={() => onView(row)}
                        >
                          View
                        </button>
                        <button
                          type="button"
                          className="la-action-btn is-approve"
                          aria-label={`Approve ${row.title} for ${row.employee.name}`}
                          disabled={busy}
                          onClick={() => onApprove(row)}
                        >
                          <Check size={18} strokeWidth={2.5} />
                        </button>
                        <button
                          type="button"
                          className="la-action-btn is-reject"
                          aria-label={`Reject ${row.title} for ${row.employee.name}`}
                          disabled={busy}
                          onClick={() => onReject(row)}
                        >
                          <X size={18} strokeWidth={2.5} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="la-empty-state">
          <p className="la-empty-message">No documents match your search.</p>
        </div>
      )}
      {filtered.length > 0 ? (
        <footer className="la-table-foot">
          <span>
            Showing {start + 1}–{Math.min(start + pageSize, filtered.length)} of {filtered.length}
          </span>
          <div className="la-pager">
            <button
              type="button"
              className="la-page-btn"
              aria-label="Previous page"
              disabled={pageSafe <= 1}
              onClick={() => onPageChange(pageSafe - 1)}
            >
              <ChevronLeft size={16} />
            </button>
            <button type="button" className="la-page-btn is-active" aria-label={`Page ${pageSafe}`}>
              {pageSafe}
            </button>
            <button
              type="button"
              className="la-page-btn"
              aria-label="Next page"
              disabled={pageSafe >= pageCount}
              onClick={() => onPageChange(pageSafe + 1)}
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </footer>
      ) : null}
    </>
  );
}

function ProfileChangeTableSummary({
  payload,
  currentProfile,
}: {
  payload: Record<string, unknown> | null;
  currentProfile?: Record<string, unknown> | null;
}) {
  const summary = useMemo(
    () => getProfileChangeSummary(payload, currentProfile),
    [payload, currentProfile],
  );
  return (
    <div className="profile-change-chips-container">
      {summary.tags.length > 0 && (
        <div className="profile-change-chips-row">
          {summary.tags.slice(0, 3).map((tag) => (
            <span key={tag.label} className={`profile-change-chip is-${tag.tone}`}>
              {tag.label}
            </span>
          ))}
          {summary.tags.length > 3 && (
            <span className="profile-change-chip is-blue">+{summary.tags.length - 3}</span>
          )}
        </div>
      )}
      <div className="profile-change-preview-line">{summary.previewText}</div>
    </div>
  );
}

/** Bank, tax and identity values must be seen in the review modal before approval. */
const SENSITIVE_PROFILE_SECTIONS = new Set(["bank", "statutory", "identity"]);

function PendingProfileChangesTable({
  rows,
  query,
  page,
  decidingId,
  onQueryChange,
  onPageChange,
  onView,
  onApprove,
  onReject,
}: {
  rows: PendingProfileChangeRequest[];
  query: string;
  page: number;
  decidingId: string | null;
  onQueryChange: (value: string) => void;
  onPageChange: (page: number) => void;
  onView: (row: PendingProfileChangeRequest) => void;
  onApprove: (row: PendingProfileChangeRequest) => void;
  onReject: (row: PendingProfileChangeRequest) => void;
}) {
  const tableContainerRef = useRef<HTMLDivElement>(null);
  const pageSize = useResponsivePageSize({
    containerRef: tableContainerRef,
    measureKey: `${query}:${rows.length}`,
  });
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return rows;
    return rows.filter((row) => {
      const haystack =
        `${row.name} ${row.email ?? ""} ${row.employeeNumber ?? ""} ${row.departmentName ?? ""} ${row.section}`.toLowerCase();
      return haystack.includes(needle);
    });
  }, [query, rows]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const pageSafe = Math.min(page, pageCount);
  const start = (pageSafe - 1) * pageSize;
  const visible = filtered.slice(start, start + pageSize);

  if (!rows.length) {
    return (
      <div className="la-empty-state">
        <strong className="la-empty-title">All caught up!</strong>
        <p className="la-empty-message">
          No employee profile data change requests are waiting for approval.
        </p>
      </div>
    );
  }

  return (
    <>
      <div className="la-filterbar">
        <div className="la-search-wrap">
          <Search size={18} className="la-search-icon" aria-hidden />
          <input
            type="text"
            value={query}
            placeholder="Search by employee, department, or section..."
            aria-label="Search pending profile changes"
            onChange={(event) => onQueryChange(event.target.value)}
          />
        </div>
      </div>
      {visible.length ? (
        <div ref={tableContainerRef} className="data-table-wrap">
          <table className="data-table la-table">
            <thead>
              <tr>
                <th>Employee</th>
                <th>Section</th>
                <th>Requested Changes</th>
                <th>Submitted</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => {
                const busy = decidingId === row.id;
                const requiresReview = SENSITIVE_PROFILE_SECTIONS.has(row.section);
                const sectionLabel =
                  row.section === "personal"
                    ? "Personal Details"
                    : row.section === "statutory"
                      ? "Statutory / Tax"
                      : row.section === "identity"
                        ? "Identity Details"
                        : row.section;
                return (
                  <tr key={row.id}>
                    <td>
                      <div className="la-employee-cell">
                        <strong className="la-employee-name">{row.name}</strong>
                        <span className="la-employee-dept">
                          {[row.employeeNumber, row.departmentName].filter(Boolean).join(" • ") ||
                            row.email}
                        </span>
                      </div>
                    </td>
                    <td>
                      <span className="policy-badge is-active">{sectionLabel}</span>
                    </td>
                    <td style={{ maxWidth: "24rem" }}>
                      <ProfileChangeTableSummary
                        payload={row.payload}
                        currentProfile={row.currentProfile}
                      />
                    </td>
                    <td className="la-approval-date">{formatSlashDate(row.createdAt)}</td>
                    <td>
                      <span className="policy-badge">{row.status}</span>
                    </td>
                    <td>
                      <div className="la-action-buttons">
                        <button
                          type="button"
                          className="la-view-link view-action"
                          onClick={() => onView(row)}
                        >
                          View
                        </button>
                        <button
                          type="button"
                          className="la-action-btn is-approve"
                          aria-label={
                            requiresReview
                              ? `Review and approve profile change for ${row.name}`
                              : `Approve profile change for ${row.name}`
                          }
                          title={requiresReview ? "Review before approving" : undefined}
                          disabled={busy}
                          onClick={() => (requiresReview ? onView(row) : onApprove(row))}
                        >
                          <Check size={18} strokeWidth={2.5} />
                        </button>
                        <button
                          type="button"
                          className="la-action-btn is-reject"
                          aria-label={`Reject profile change for ${row.name}`}
                          disabled={busy}
                          onClick={() => onReject(row)}
                        >
                          <X size={18} strokeWidth={2.5} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="la-empty-state">
          <p className="la-empty-message">No profile changes match your search.</p>
        </div>
      )}
      {filtered.length > 0 ? (
        <footer className="la-table-foot">
          <span>
            Showing {start + 1}–{Math.min(start + pageSize, filtered.length)} of {filtered.length}
          </span>
          <div className="la-pager">
            <button
              type="button"
              className="la-page-btn"
              aria-label="Previous page"
              disabled={pageSafe <= 1}
              onClick={() => onPageChange(pageSafe - 1)}
            >
              <ChevronLeft size={16} />
            </button>
            <button type="button" className="la-page-btn is-active" aria-label={`Page ${pageSafe}`}>
              {pageSafe}
            </button>
            <button
              type="button"
              className="la-page-btn"
              aria-label="Next page"
              disabled={pageSafe >= pageCount}
              onClick={() => onPageChange(pageSafe + 1)}
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </footer>
      ) : null}
    </>
  );
}

export default function OrgLeaveOpsPage({
  permissions,
  mode = "leave",
  applyOpen,
  onApplyOpenChange,
  onOpenAttendance,
  isEmployed = true,
  attendanceEnabled = true,
  leaveEnabled = true,
  employeesEnabled = true,
  reimbursementsEnabled = false,
}: {
  permissions: string[];
  mode?:
    "approvals" | "leave" | "request" | "requests" | "adjust" | "inbox" | "regularization" | "team";
  applyOpen?: boolean;
  onApplyOpenChange?: (open: boolean) => void;
  onOpenAttendance?: () => void;
  isEmployed?: boolean;
  attendanceEnabled?: boolean;
  leaveEnabled?: boolean;
  employeesEnabled?: boolean;
  reimbursementsEnabled?: boolean;
}) {
  const { orgSlug = "" } = useParams();
  const { showError, showSuccess } = useAppSnackbar();
  const [csvOpen, setCsvOpen] = useState(false);
  const [csvBusy, setCsvBusy] = useState(false);

  const canCreate = isEmployed && permissions.includes("leave.create");
  const canApproveLeave = leaveEnabled && permissions.includes("leave.approve");
  const canApproveAttendance = attendanceEnabled && permissions.includes("attendance.approve");
  const canReviewDocuments = employeesEnabled && permissions.includes("documents.verify");
  const canReviewProfileChanges = employeesEnabled && permissions.includes("people.edit");
  const canReviewServiceRequests =
    permissions.includes("requests.hr.review") || permissions.includes("requests.finance.review");
  const canManageRequestTypes =
    permissions.includes("requests.types.manage") ||
    permissions.includes("people.edit") ||
    permissions.includes("structure.manage");
  const canReviewReimbursements =
    reimbursementsEnabled && permissions.includes("reimbursement.claims.review");
  const canApprove = canApproveLeave || canApproveAttendance;
  const canOpenApprovalQueue =
    canApprove ||
    canReviewDocuments ||
    canReviewProfileChanges ||
    canReviewServiceRequests ||
    canReviewReimbursements ||
    canManageRequestTypes;
  const showApprovals = mode === "approvals" || mode === "inbox";
  const showLeave = mode === "leave" || mode === "request";
  const showRequests = mode === "leave" || mode === "requests";
  const showHero = mode === "approvals" || mode === "leave";
  const showInlineApply = mode === "leave";
  /** Own history and balances exist only for employees, and only these views show them. */
  const needsOwnLeave = isEmployed && (showLeave || showRequests);
  const canAdjust =
    permissions.includes("leave.adjust") &&
    (mode === "leave" || mode === "adjust" || mode === "team");
  const canExport = permissions.includes("leave.export") && mode === "leave";
  const [loading, setLoading] = useState(true);
  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [pending, setPending] = useState<LeaveRequest[]>([]);
  const [balances, setBalances] = useState<LeaveBalance[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const setApplyModal = (open: boolean) => {
    setModalOpen(open);
    onApplyOpenChange?.(open);
  };
  const [form, setForm] = useState<RequestForm>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [searchParams] = useSearchParams();
  const [pendingCancelId, setPendingCancelId] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [pendingRegs, setPendingRegs] = useState<AttendanceRegularization[]>([]);
  const [directory, setDirectory] = useState<PeopleDirectory | null>(null);
  const [historyFilters, setHistoryFilters] = useState({
    status: "",
    leaveTypeId: "",
    from: "",
    to: "",
  });
  const [teamMonth, setTeamMonth] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  });
  const [teamRequests, setTeamRequests] = useState<LeaveRequest[]>([]);
  const canReviewExit = permissions.includes("exit.view");
  const [voluntaryExits, setVoluntaryExits] = useState<
    Array<{
      id: string;
      status: string;
      lastWorkingDay: string | null;
      employee: { name: string; department: string | null } | null;
    }>
  >([]);
  const [approvalPane, setApprovalPane] = useState<
    | "leave"
    | "regularization"
    | "comp-off"
    | "exit"
    | "documents"
    | "profile-changes"
    | "service-requests"
    | "request-types"
    | "reimbursements"
  >(() => {
    const pane = searchParams.get("pane");
    if (pane === "reimbursements" && canReviewReimbursements) return "reimbursements";
    if (pane === "service-requests" && canReviewServiceRequests) return "service-requests";
    if (pane === "request-types" && canManageRequestTypes) return "request-types";
    if (pane === "documents" && canReviewDocuments) return "documents";
    if (pane === "comp-off" && canApproveLeave) return "comp-off";
    if (pane === "profile-changes" && canReviewProfileChanges) return "profile-changes";
    if (pane === "regularization" && canApproveAttendance) return "regularization";
    if (canApproveLeave) return "leave";
    if (canReviewProfileChanges) return "profile-changes";
    if (canReviewReimbursements) return "reimbursements";
    if (canApproveAttendance) return "regularization";
    if (canReviewServiceRequests) return "service-requests";
    if (canReviewExit) return "exit";
    if (canReviewDocuments) return "documents";
    return "leave";
  });
  const [pendingCompOffCount, setPendingCompOffCount] = useState(0);
  const [pendingServiceRequestsCount, setPendingServiceRequestsCount] = useState(0);
  const [pendingReimbursementCount, setPendingReimbursementCount] = useState(0);
  const [pendingDocuments, setPendingDocuments] = useState<PendingDocumentVerification[]>([]);
  const [documentQuery, setDocumentQuery] = useState("");
  const [viewingDocument, setViewingDocument] = useState<PendingDocumentVerification | null>(null);
  const [documentBlobUrl, setDocumentBlobUrl] = useState<string | null>(null);
  const [documentPreviewLoading, setDocumentPreviewLoading] = useState(false);
  const [documentPreviewError, setDocumentPreviewError] = useState<string | null>(null);
  const documentBlobRef = useRef<string | null>(null);
  const previewRequestRef = useRef(0);
  const [decidingDocumentId, setDecidingDocumentId] = useState<string | null>(null);
  const [rejectingDocument, setRejectingDocument] = useState<PendingDocumentVerification | null>(
    null,
  );
  const [documentRejectReason, setDocumentRejectReason] = useState("");
  const [pendingProfileChanges, setPendingProfileChanges] = useState<PendingProfileChangeRequest[]>(
    [],
  );
  const [profileChangeQuery, setProfileChangeQuery] = useState("");
  const [viewingProfileChange, setViewingProfileChange] =
    useState<PendingProfileChangeRequest | null>(null);
  const [rejectingProfileChange, setRejectingProfileChange] =
    useState<PendingProfileChangeRequest | null>(null);
  const [profileChangeRejectReason, setProfileChangeRejectReason] = useState("");
  const [decidingProfileChangeId, setDecidingProfileChangeId] = useState<string | null>(null);

  useEffect(() => {
    if (!showApprovals || !canReviewExit) return;
    let cancelled = false;
    void api<{
      success: true;
      data: Array<{
        id: string;
        status: string;
        lastWorkingDay: string | null;
        employee: { name: string; department: string | null } | null;
      }>;
    }>("/api/org/exit/cases?exitType=voluntary&status=draft")
      .then((body) => {
        if (!cancelled) setVoluntaryExits(body.data);
      })
      .catch(() => {
        if (!cancelled) setVoluntaryExits([]);
      });
    return () => {
      cancelled = true;
    };
  }, [showApprovals, canReviewExit]);
  const [approvalQuery, setApprovalQuery] = useState("");
  const [approvalTypeId, setApprovalTypeId] = useState("");
  const [approvalStatus, setApprovalStatus] = useState("all");
  const [approvalFromDate, setApprovalFromDate] = useState("");
  const [approvalToDate, setApprovalToDate] = useState("");
  const [sortColumn, setSortColumn] = useState<
    "employee" | "leaveType" | "from" | "to" | "balance" | "status" | "submitted"
  >("submitted");
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("desc");
  const [viewingLeave, setViewingLeave] = useState<LeaveRequest | null>(null);
  const [viewingReg, setViewingReg] = useState<AttendanceRegularization | null>(null);
  const [approvingItem, setApprovingItem] = useState<
    | { type: "leave"; item: LeaveRequest }
    | { type: "regularization"; item: AttendanceRegularization }
    | null
  >(null);
  const [approving, setApproving] = useState(false);
  const [rejectingItem, setRejectingItem] = useState<
    | { type: "leave"; item: LeaveRequest }
    | { type: "regularization"; item: AttendanceRegularization }
    | null
  >(null);
  const [rejectReason, setRejectReason] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [approvalPage, setApprovalPage] = useState(1);
  const [leavePane, setLeavePane] = useState<"calendar" | "balances">("calendar");
  const [leaveView, setLeaveView] = useState<"month" | "week" | "list">("month");
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const canViewTeam = permissions.includes("leave.view") && (mode === "leave" || mode === "team");
  const [adjustForm, setAdjustForm] = useState({
    membershipId: "",
    leaveTypeId: "",
    amount: "",
    note: "",
  });
  const [adjustSaving, setAdjustSaving] = useState(false);
  const load = useCallback(async () => {
    const historyParams = new URLSearchParams({ mine: "true" });
    if (historyFilters.status) historyParams.set("status", historyFilters.status);
    if (historyFilters.leaveTypeId) historyParams.set("leaveTypeId", historyFilters.leaveTypeId);
    if (historyFilters.from) historyParams.set("from", historyFilters.from);
    if (historyFilters.to) historyParams.set("to", historyFilters.to);

    const [year, month] = teamMonth.split("-").map(Number);
    const monthStart = `${teamMonth}-01`;
    const monthEndDate = new Date(Date.UTC(year!, month!, 0));
    const monthEnd = monthEndDate.toISOString().slice(0, 10);

    const [reqBody, balBody, typesBody, pendingCombined, optionsBody, teamBody] = await Promise.all(
      [
        needsOwnLeave
          ? api<{ success: true; data: LeaveRequest[] }>(`/api/org/leave/requests?${historyParams}`)
          : Promise.resolve({ success: true as const, data: [] as LeaveRequest[] }),
        needsOwnLeave
          ? api<{ success: true; data: LeaveBalance[] }>("/api/org/leave/balances")
          : Promise.resolve({ success: true as const, data: [] as LeaveBalance[] }),
        canApproveLeave || mode !== "approvals"
          ? api<{ success: true; data: LeaveType[] }>("/api/org/policies/leave-types").catch(
              (err) => {
                if (mode === "team" || mode === "adjust")
                  return { success: true as const, data: [] as LeaveType[] };
                throw err;
              },
            )
          : Promise.resolve({ success: true as const, data: [] as LeaveType[] }),
        canOpenApprovalQueue
          ? api<{
              success: true;
              data: {
                leave: LeaveRequest[];
                regularizations: AttendanceRegularization[];
                compOff?: CompOffRequest[];
                documents?: PendingDocumentVerification[];
                profileChanges?: PendingProfileChangeRequest[];
                serviceRequests?: unknown[];
                serviceRequestsCount?: number;
                reimbursementClaimsCount?: number;
              };
            }>("/api/org/approvals/pending")
          : Promise.resolve({
              success: true as const,
              data: {
                leave: [] as LeaveRequest[],
                regularizations: [] as AttendanceRegularization[],
                compOff: [] as CompOffRequest[],
                documents: [] as PendingDocumentVerification[],
                profileChanges: [] as PendingProfileChangeRequest[],
                serviceRequests: [] as unknown[],
                serviceRequestsCount: 0,
                reimbursementClaimsCount: 0,
              },
            }),
        canAdjust || canApprove
          ? api<{ success: true; data: PeopleDirectory }>("/api/org/employees?perPage=100").catch(
              () => ({ success: true as const, data: null as PeopleDirectory | null }),
            )
          : Promise.resolve({ success: true as const, data: null as PeopleDirectory | null }),
        canViewTeam
          ? api<{ success: true; data: LeaveRequest[] }>(
              `/api/org/leave/requests?from=${monthStart}&to=${monthEnd}&status=approved`,
            ).catch(() => ({ success: true as const, data: [] as LeaveRequest[] }))
          : canApprove
            ? api<{ success: true; data: LeaveRequest[] }>(`/api/org/leave/requests`).catch(() => ({
                success: true as const,
                data: [] as LeaveRequest[],
              }))
            : Promise.resolve({ success: true as const, data: [] as LeaveRequest[] }),
      ],
    );
    setRequests(reqBody.data);
    setBalances(balBody.data);
    setLeaveTypes(typesBody.data.filter((row) => row.status === "active"));
    setPending(pendingCombined.data.leave);
    setPendingRegs(pendingCombined.data.regularizations);
    setPendingCompOffCount(pendingCombined.data.compOff?.length ?? 0);
    setPendingDocuments(pendingCombined.data.documents ?? []);
    setPendingProfileChanges(pendingCombined.data.profileChanges ?? []);
    setPendingServiceRequestsCount(
      pendingCombined.data.serviceRequestsCount ??
        pendingCombined.data.serviceRequests?.length ??
        0,
    );
    setPendingReimbursementCount(pendingCombined.data.reimbursementClaimsCount ?? 0);
    if (optionsBody.data) setDirectory(optionsBody.data);
    setTeamRequests(teamBody.data);
  }, [
    canApprove,
    canApproveLeave,
    canOpenApprovalQueue,
    canReviewProfileChanges,
    canReviewServiceRequests,
    canManageRequestTypes,
    canAdjust,
    canViewTeam,
    historyFilters,
    mode,
    needsOwnLeave,
    teamMonth,
  ]);

  const decideProfileChange = async (
    row: PendingProfileChangeRequest,
    decision: "approved" | "rejected",
    reason?: string,
  ) => {
    setDecidingProfileChangeId(row.id);
    try {
      const targetId = row.userId || row.membershipId;
      await api(`/api/org/employees/${targetId}/profile-changes/${row.id}/decision`, {
        method: "POST",
        body: JSON.stringify({ decision, reason }),
      });
      showSuccess(`Profile change request ${decision}.`);
      setPendingProfileChanges((prev) => prev.filter((p) => p.id !== row.id));
      if (viewingProfileChange?.id === row.id) setViewingProfileChange(null);
      if (rejectingProfileChange?.id === row.id) {
        setRejectingProfileChange(null);
        setProfileChangeRejectReason("");
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : `Could not ${decision} request.`);
    } finally {
      setDecidingProfileChangeId(null);
    }
  };

  useEffect(() => {
    void load()
      .catch((err) =>
        showError(
          err instanceof Error
            ? err.message
            : showApprovals
              ? "Could not load approvals."
              : "Could not load leave.",
        ),
      )
      .finally(() => setLoading(false));
  }, [load, showApprovals, showError]);

  const closeDocumentPreview = useCallback(() => {
    setViewingDocument(null);
    setDocumentPreviewError(null);
    setDocumentPreviewLoading(false);
    if (documentBlobRef.current) {
      URL.revokeObjectURL(documentBlobRef.current);
      documentBlobRef.current = null;
    }
    setDocumentBlobUrl(null);
  }, []);

  useEffect(
    () => () => {
      if (documentBlobRef.current) {
        URL.revokeObjectURL(documentBlobRef.current);
        documentBlobRef.current = null;
      }
    },
    [],
  );

  const previewDocument = async (row: PendingDocumentVerification) => {
    const requestId = previewRequestRef.current + 1;
    previewRequestRef.current = requestId;
    setViewingDocument(row);
    setDocumentPreviewLoading(true);
    setDocumentPreviewError(null);
    setDocumentBlobUrl(null);
    try {
      const response = await fetch(
        `/api/org/employees/${row.userId}/documents/${row.id}/download?inline=1`,
        { headers: documentAuthHeaders(), credentials: "include", cache: "no-store" },
      );
      if (requestId !== previewRequestRef.current) return;
      const contentType = response.headers.get("content-type") || "";
      if (!response.ok || contentType.includes("application/json")) {
        const body = (await response.json().catch(() => null)) as { message?: string } | null;
        throw new Error(body?.message || "Could not preview document.");
      }
      const blob = await response.blob();
      if (requestId !== previewRequestRef.current) return;
      const typed = row.mimeType ? new Blob([blob], { type: row.mimeType }) : blob;
      const url = URL.createObjectURL(typed);
      if (requestId !== previewRequestRef.current) {
        URL.revokeObjectURL(url);
        return;
      }
      if (documentBlobRef.current) URL.revokeObjectURL(documentBlobRef.current);
      documentBlobRef.current = url;
      setDocumentBlobUrl(url);
    } catch (err) {
      if (requestId !== previewRequestRef.current) return;
      const message = err instanceof Error ? err.message : "Could not preview document.";
      setDocumentPreviewError(message);
      showError(message);
    } finally {
      if (requestId === previewRequestRef.current) setDocumentPreviewLoading(false);
    }
  };

  const downloadDocument = async (row: PendingDocumentVerification) => {
    try {
      const response = await fetch(
        `/api/org/employees/${row.userId}/documents/${row.id}/download`,
        { headers: documentAuthHeaders(), credentials: "include", cache: "no-store" },
      );
      const contentType = response.headers.get("content-type") || "";
      if (!response.ok || contentType.includes("application/json")) {
        const body = (await response.json().catch(() => null)) as { message?: string } | null;
        throw new Error(body?.message || "Could not download document.");
      }
      const blob = await response.blob();
      const typed = row.mimeType ? new Blob([blob], { type: row.mimeType }) : blob;
      const url = URL.createObjectURL(typed);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = row.fileName || row.title;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not download document.");
    }
  };

  const decideDocument = async (
    row: PendingDocumentVerification,
    decision: "approved" | "rejected",
    reason?: string,
  ) => {
    setDecidingDocumentId(row.id);
    try {
      await api(`/api/org/employees/${row.userId}/documents/${row.id}/decision`, {
        method: "POST",
        body: JSON.stringify({ decision, reason }),
      });
      showSuccess(decision === "approved" ? "Document approved." : "Document rejected.");
      setRejectingDocument(null);
      setDocumentRejectReason("");
      if (viewingDocument?.id === row.id) closeDocumentPreview();
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not update the document.");
    } finally {
      setDecidingDocumentId(null);
    }
  };

  useEffect(() => {
    if (!canCreate || loading) return;
    if (searchParams.get("action") === "request") {
      setForm(emptyForm());
      setApplyModal(true);
    }
    if (searchParams.get("focus") === "requests") {
      window.requestAnimationFrame(() => {
        document
          .getElementById("my-leave-requests")
          ?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
  }, [canCreate, loading, searchParams]);

  useEffect(() => {
    if (applyOpen === undefined) return;
    if (applyOpen) {
      setForm(emptyForm());
      setModalOpen(true);
    } else {
      setModalOpen(false);
    }
  }, [applyOpen]);

  const selectedApplyType = leaveTypes.find((row) => row.id === form.leaveTypeId);
  const applyMinNotice = selectedApplyType?.minNoticeDays ?? 0;
  const applyNoticeGap = useMemo(() => {
    if (!form.startDate) return null;
    const todayStr = new Date().toLocaleDateString("en-CA");
    const startMs = Date.parse(`${form.startDate}T00:00:00Z`);
    const todayMs = Date.parse(`${todayStr}T00:00:00Z`);
    return Math.round((startMs - todayMs) / (24 * 60 * 60 * 1000));
  }, [form.startDate]);
  const isApplyNoticeViolated = Boolean(
    applyMinNotice > 0 && applyNoticeGap !== null && applyNoticeGap < applyMinNotice,
  );
  const applyNoticeMessage = isApplyNoticeViolated
    ? `You must apply at least ${applyMinNotice} days before the leave start date. Current gap: ${Math.max(0, applyNoticeGap!)} days.`
    : null;

  const submitRequest = async () => {
    if (!form.leaveTypeId || !form.startDate || !form.endDate) {
      showError("Leave type and dates are required.");
      return;
    }
    if (form.startDate < localTodayIso()) {
      showError("Leave can only be requested for today or a future date.");
      return;
    }
    if (!form.reason.trim()) {
      showError("Reason is required.");
      return;
    }
    if (isApplyNoticeViolated) {
      showError(applyNoticeMessage || "You do not meet the minimum advance notice requirement.");
      return;
    }
    setSaving(true);
    try {
      await api("/api/org/leave/requests", {
        method: "POST",
        body: JSON.stringify({
          leaveTypeId: form.leaveTypeId,
          startDate: form.startDate,
          endDate: form.endDate,
          startHalfDay: form.startHalfDay || null,
          endHalfDay: form.endHalfDay || null,
          reason: form.reason.trim() || null,
        }),
      });
      setApplyModal(false);
      setForm(emptyForm());
      showSuccess("Leave request submitted.");
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not submit leave request.");
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmApprove = async () => {
    if (!approvingItem) return;
    setApproving(true);
    try {
      if (approvingItem.type === "leave") {
        await api(`/api/org/leave/requests/${approvingItem.item.id}/approve`, {
          method: "POST",
          body: JSON.stringify({}),
        });
        showSuccess("Leave approved.");
      } else {
        await api(`/api/org/attendance/regularizations/${approvingItem.item.id}/decide`, {
          method: "POST",
          body: JSON.stringify({ decision: "approve" }),
        });
        showSuccess("Regularization approved.");
      }
      setApprovingItem(null);
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not approve request.");
    } finally {
      setApproving(false);
    }
  };

  const handleConfirmReject = async () => {
    if (!rejectingItem) return;
    const trimmed = rejectReason.trim();
    if (!trimmed) {
      showError("A reason is required when rejecting.");
      return;
    }
    setRejecting(true);
    try {
      if (rejectingItem.type === "leave") {
        await api(`/api/org/leave/requests/${rejectingItem.item.id}/reject`, {
          method: "POST",
          body: JSON.stringify({ decisionNote: trimmed }),
        });
        showSuccess("Leave rejected.");
      } else {
        await api(`/api/org/attendance/regularizations/${rejectingItem.item.id}/decide`, {
          method: "POST",
          body: JSON.stringify({ decision: "reject", decisionNote: trimmed }),
        });
        showSuccess("Regularization rejected.");
      }
      setRejectingItem(null);
      setRejectReason("");
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not reject request.");
    } finally {
      setRejecting(false);
    }
  };

  const submitAdjust = async () => {
    if (
      !adjustForm.membershipId ||
      !adjustForm.leaveTypeId ||
      !adjustForm.amount.trim() ||
      !adjustForm.note.trim()
    ) {
      showError("Employee, leave type, amount, and note are required.");
      return;
    }
    setAdjustSaving(true);
    try {
      await api("/api/org/leave/balances/adjust", {
        method: "POST",
        body: JSON.stringify({
          membershipId: adjustForm.membershipId,
          leaveTypeId: adjustForm.leaveTypeId,
          amount: adjustForm.amount.trim(),
          note: adjustForm.note.trim(),
        }),
      });
      showSuccess("Balance adjusted.");
      setAdjustForm({ membershipId: "", leaveTypeId: "", amount: "", note: "" });
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not adjust balance.");
    } finally {
      setAdjustSaving(false);
    }
  };

  const cancelTarget = pendingCancelId
    ? (requests.find((row) => row.id === pendingCancelId) ?? null)
    : null;
  const cancelCopy = cancelTarget ? withdrawDialogCopy(cancelTarget) : null;

  const cancel = async () => {
    if (!pendingCancelId || cancelling) {
      return;
    }
    const id = pendingCancelId;
    setCancelling(true);
    try {
      await api(`/api/org/leave/requests/${id}/cancel`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      showSuccess(cancelCopy?.success ?? "Leave withdrawn.");
      setPendingCancelId(null);
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not cancel leave.");
    } finally {
      setCancelling(false);
    }
  };

  const exportCsv = async (fileName: string) => {
    setCsvBusy(true);
    // Export matches the visible team calendar month (not My-requests filters).
    const [year, month] = teamMonth.split("-").map(Number);
    const monthStart = `${teamMonth}-01`;
    const monthEndDate = new Date(Date.UTC(year!, month!, 0));
    const monthEnd = monthEndDate.toISOString().slice(0, 10);
    const params = new URLSearchParams({
      status: "approved",
      from: monthStart,
      to: monthEnd,
    });
    const headers = new Headers();
    const token = getToken();
    if (token) headers.set("Authorization", `Bearer ${token}`);
    const organizationId = readStoredOrganizationId();
    if (organizationId) headers.set("x-organization-id", organizationId);
    try {
      const response = await fetch(`/api/org/leave/export?${params}`, { headers });
      if (!response.ok) throw new Error("Export failed.");
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = fileName;
      anchor.click();
      URL.revokeObjectURL(url);
      showSuccess("Leave export downloaded.");
      setCsvOpen(false);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Export failed.");
    } finally {
      setCsvBusy(false);
    }
  };

  const approvalQueryNorm = approvalQuery.trim().toLowerCase();

  const allLeaveList = useMemo(() => {
    const map = new Map<string, LeaveRequest>();
    for (const item of teamRequests) {
      map.set(item.id, item);
    }
    for (const item of requests) {
      map.set(item.id, item);
    }
    for (const item of pending) {
      map.set(item.id, item);
    }
    return [...map.values()];
  }, [teamRequests, requests, pending]);

  const departmentByMemberId = useMemo(() => {
    const map = new Map<string, string>();
    if (directory?.members) {
      for (const m of directory.members) {
        if (m.department) {
          if (m.membershipId) map.set(m.membershipId, m.department);
          if (m.id) map.set(m.id, m.department);
        }
      }
    }
    return map;
  }, [directory]);

  const getEmployeeDepartment = useCallback(
    (
      membershipId: string,
      membership?: {
        id: string;
        employeeNumber: string | null;
        name: string | null;
        department?: string | null;
      },
    ) => {
      if (membership?.department) return membership.department;
      if (membership?.id && departmentByMemberId.has(membership.id)) {
        return departmentByMemberId.get(membership.id)!;
      }
      if (departmentByMemberId.has(membershipId)) {
        return departmentByMemberId.get(membershipId)!;
      }
      return membership?.employeeNumber || "—";
    },
    [departmentByMemberId],
  );

  const toggleSort = (
    column: "employee" | "leaveType" | "from" | "to" | "balance" | "status" | "submitted",
  ) => {
    if (sortColumn === column) {
      setSortDirection((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortColumn(column);
      setSortDirection("asc");
    }
    setApprovalPage(1);
  };

  const sortedLeave = useMemo(() => {
    const list = allLeaveList.filter((row) => {
      const name = row.membership?.name ?? "";
      const empNo = row.membership?.employeeNumber ?? "";
      const dept = getEmployeeDepartment(row.membershipId, row.membership);
      const typeName = row.leaveType?.name ?? "";
      const reason = row.reason ?? "";
      const haystack = `${name} ${empNo} ${dept} ${typeName} ${reason}`.toLowerCase();
      const matchesQuery = !approvalQueryNorm || haystack.includes(approvalQueryNorm);
      const matchesType = !approvalTypeId || row.leaveTypeId === approvalTypeId;
      const matchesStatus =
        approvalStatus === "all" ||
        (approvalStatus === "pending"
          ? row.status === "pending" || row.status === "under_review"
          : row.status === approvalStatus);
      const matchesFrom = !approvalFromDate || row.endDate >= approvalFromDate;
      const matchesTo = !approvalToDate || row.startDate <= approvalToDate;
      return matchesQuery && matchesType && matchesStatus && matchesFrom && matchesTo;
    });

    return list.toSorted((a, b) => {
      let cmp = 0;
      if (sortColumn === "employee") {
        cmp = (a.membership?.name ?? "").localeCompare(b.membership?.name ?? "");
      } else if (sortColumn === "leaveType") {
        cmp = (a.leaveType?.name ?? "").localeCompare(b.leaveType?.name ?? "");
      } else if (sortColumn === "from") {
        cmp = a.startDate.localeCompare(b.startDate);
      } else if (sortColumn === "to") {
        cmp = a.endDate.localeCompare(b.endDate);
      } else if (sortColumn === "balance") {
        cmp = Number(a.balanceAtSubmit || 0) - Number(b.balanceAtSubmit || 0);
      } else if (sortColumn === "status") {
        cmp = a.status.localeCompare(b.status);
      } else if (sortColumn === "submitted") {
        cmp = a.createdAt.localeCompare(b.createdAt);
      }
      return sortDirection === "asc" ? cmp : -cmp;
    });
  }, [
    allLeaveList,
    approvalQueryNorm,
    approvalTypeId,
    approvalStatus,
    approvalFromDate,
    approvalToDate,
    sortColumn,
    sortDirection,
    getEmployeeDepartment,
  ]);

  const sortedRegs = useMemo(() => {
    const list = pendingRegs.filter((row) => {
      const name = row.membership?.name ?? "";
      const reason = row.reason ?? "";
      const dept = getEmployeeDepartment(row.membershipId, row.membership);
      const haystack = `${name} ${reason} ${dept}`.toLowerCase();
      const matchesQuery = !approvalQueryNorm || haystack.includes(approvalQueryNorm);
      const matchesStatus = approvalStatus === "all" || row.status === approvalStatus;
      return matchesQuery && matchesStatus;
    });

    return list.toSorted((a, b) => {
      let cmp = 0;
      if (sortColumn === "employee") {
        cmp = (a.membership?.name ?? "").localeCompare(b.membership?.name ?? "");
      } else if (sortColumn === "from") {
        cmp = (a.record?.workDate ?? "").localeCompare(b.record?.workDate ?? "");
      } else if (sortColumn === "status") {
        cmp = a.status.localeCompare(b.status);
      }
      return sortDirection === "asc" ? cmp : -cmp;
    });
  }, [
    pendingRegs,
    approvalQueryNorm,
    approvalStatus,
    sortColumn,
    sortDirection,
    getEmployeeDepartment,
  ]);

  const activeSource = approvalPane === "leave" ? sortedLeave : sortedRegs;
  const approvalTableRef = useRef<HTMLDivElement>(null);
  const approvalPageSize = useResponsivePageSize({
    containerRef: approvalTableRef,
    measureKey: `${approvalPane}:${activeSource.length}`,
  });
  const totalApprovalPages = Math.max(1, Math.ceil(activeSource.length / approvalPageSize));
  const approvalPageSafe = Math.min(approvalPage, totalApprovalPages);
  const activeStart = (approvalPageSafe - 1) * approvalPageSize;
  const paginatedLeave = sortedLeave.slice(activeStart, activeStart + approvalPageSize);
  const paginatedRegs = sortedRegs.slice(activeStart, activeStart + approvalPageSize);

  const calendarDays = monthCells(teamMonth);
  const weekAnchor =
    selectedDay && selectedDay.startsWith(teamMonth) ? selectedDay : `${teamMonth}-01`;
  const weekStart = parseDateKey(weekAnchor);
  weekStart.setDate(weekStart.getDate() - weekStart.getDay());
  const weekDays = Array.from({ length: 7 }, (_, index) => {
    const cursor = new Date(weekStart);
    cursor.setDate(weekStart.getDate() + index);
    return dateKey(cursor);
  });
  const selectedLeaves = selectedDay
    ? teamRequests.filter((row) => coversDay(row, selectedDay))
    : [];
  const legendTypes = useMemo(() => {
    const seen = new Map<string, { name: string; code: string }>();
    for (const row of teamRequests) {
      const name = row.leaveType?.name ?? "Leave";
      const code = row.leaveType?.code ?? "";
      seen.set(row.leaveTypeId, { name, code });
    }
    return [...seen.values()];
  }, [teamRequests]);

  if (loading) {
    return <LoadingMark label={showApprovals ? "Loading approvals" : "Loading leave"} />;
  }

  return (
    <div className="org-stack org-stack-compact">
      {showHero ? (
        <header className={`la-page-head${showApprovals ? " approvals-head" : ""}`}>
          <div>
            <h1>{showApprovals ? "Approvals" : "Leave"}</h1>
            <p className="lede">
              {showApprovals
                ? canReviewDocuments && !canApproveLeave
                  ? "Review documents employees uploaded from My Profile."
                  : canReviewDocuments
                    ? "Review pending leave requests and document verifications."
                    : "Review pending leave requests."
                : "Submit time off requests, check balances, and track your leave."}
            </p>
          </div>
          {showApprovals ? (
            <div className="la-page-head-actions">
              {canManageRequestTypes ? (
                <Button
                  variant="ghost"
                  className="btn-sm approvals-catalog-btn"
                  aria-pressed={approvalPane === "request-types"}
                  onClick={() => setApprovalPane("request-types")}
                >
                  <Settings2 size={16} aria-hidden />
                  Request Types Catalog
                </Button>
              ) : null}
            </div>
          ) : null}
          {!showApprovals && onOpenAttendance ? (
            <div className="la-page-head-actions">
              <div
                className="la-segment karya-tabs"
                role="tablist"
                aria-label="Attendance or Leave"
              >
                <button
                  type="button"
                  className="la-segment-btn"
                  role="tab"
                  onClick={() => onOpenAttendance()}
                >
                  Attendance
                </button>
                <button type="button" className="la-segment-btn is-active" role="tab" aria-selected>
                  Leave
                </button>
              </div>
            </div>
          ) : null}
        </header>
      ) : null}

      {showLeave || mode === "adjust" ? (
        <>
          {showLeave ? (
            <section
              className={`card card-compact${mode === "request" ? " leave-balances-card" : ""}`}
            >
              <div className="section-head">
                <div className="section-head-copy">
                  <h2>{mode === "request" ? "Leaves Available" : "Balances"}</h2>
                </div>
                {canCreate && showInlineApply ? (
                  <div className="section-head-actions">
                    <Button
                      type="button"
                      onClick={() => {
                        setForm(emptyForm());
                        setApplyModal(true);
                      }}
                    >
                      + Apply for Leave
                    </Button>
                  </div>
                ) : null}
              </div>
              {balances.length ? (
                <div
                  className={`data-table-wrap${mode === "request" ? " leave-balances-table-wrap" : ""}`}
                >
                  <table
                    className={`data-table${mode === "request" ? " leave-balances-table" : ""}`}
                  >
                    <thead>
                      <tr>
                        <th>Leave Type</th>
                        <th>Code</th>
                        <th>Allotted</th>
                        <th>Used</th>
                        <th>Pending</th>
                        <th>Available</th>
                        <th>Balance</th>
                      </tr>
                    </thead>
                    <tbody>
                      {balances.map((row) => (
                        <tr key={row.leaveTypeId}>
                          <td className="is-strong">
                            {row.leaveTypeName}
                            <LeavePayTag paid={row.paid} />
                          </td>
                          <td>{row.leaveTypeCode}</td>
                          <td>
                            {row.annualAllowance !== null && row.annualAllowance !== undefined
                              ? formatDays(row.annualAllowance)
                              : "—"}
                            {adjustmentLabel(row) ? (
                              <span className="la-adjusted-tag">({adjustmentLabel(row)})</span>
                            ) : null}
                          </td>
                          <td>{row.used ? formatDays(row.used) : "—"}</td>
                          <td>{row.pending ? formatDays(row.pending) : "—"}</td>
                          <td>{formatDays(row.available ?? row.balance)}</td>
                          <td>{formatDays(row.balance)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="muted">No leave types configured yet.</p>
              )}
            </section>
          ) : null}

          {canAdjust ? (
            <section className="card card-compact">
              <h2>Adjust balance</h2>
              <div className="grid-2">
                <label>
                  Employee
                  <Select
                    aria-label="Employee"
                    searchable
                    value={adjustForm.membershipId}
                    placeholder="Select…"
                    onChange={(next) => setAdjustForm((c) => ({ ...c, membershipId: next }))}
                    options={[
                      { value: "", label: "Select…" },
                      ...(directory?.members ?? []).map((m) => ({
                        value: m.membershipId ?? m.id,
                        label: [m.firstName, m.lastName].filter(Boolean).join(" ") || m.email,
                        description: m.email,
                      })),
                    ]}
                  />
                </label>
                <label>
                  Leave type
                  <select
                    value={adjustForm.leaveTypeId}
                    onChange={(e) => setAdjustForm((c) => ({ ...c, leaveTypeId: e.target.value }))}
                  >
                    <option value="">Select…</option>
                    {leaveTypes.map((row) => (
                      <option key={row.id} value={row.id}>
                        {row.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Amount (days)
                  <input
                    value={adjustForm.amount}
                    onChange={(e) => setAdjustForm((c) => ({ ...c, amount: e.target.value }))}
                    placeholder="e.g. 1.0 or -0.5"
                  />
                </label>
                <label>
                  Note
                  <input
                    value={adjustForm.note}
                    onChange={(e) => setAdjustForm((c) => ({ ...c, note: e.target.value }))}
                    required
                  />
                </label>
              </div>
              <div className="la-adjust-foot">
                <Button type="button" disabled={adjustSaving} onClick={() => void submitAdjust()}>
                  {adjustSaving ? "Saving…" : "Apply adjustment"}
                </Button>
              </div>
            </section>
          ) : null}
        </>
      ) : null}

      {showApprovals && canOpenApprovalQueue ? (
        <section className="approvals-workspace">
          <div className="approvals-tab-layout" role="tablist" aria-label="Approval type">
            <div
              className="approvals-tabs-row approvals-primary-row karya-tabs"
              role="presentation"
            >
              {canApproveLeave ? (
                <button
                  type="button"
                  role="tab"
                  aria-selected={approvalPane === "leave"}
                  className={`people-tab-pill${approvalPane === "leave" ? " is-active" : ""}`}
                  onClick={() => {
                    setApprovalPane("leave");
                    setApprovalPage(1);
                  }}
                >
                  Leave Request <span className="approvals-tab-count">({allLeaveList.length})</span>
                </button>
              ) : null}
              {canApproveLeave ? (
                <button
                  type="button"
                  role="tab"
                  aria-selected={approvalPane === "comp-off"}
                  className={`people-tab-pill${approvalPane === "comp-off" ? " is-active" : ""}`}
                  onClick={() => setApprovalPane("comp-off")}
                >
                  Comp Off <span className="approvals-tab-count">({pendingCompOffCount})</span>
                </button>
              ) : null}
              {canReviewProfileChanges ? (
                <button
                  type="button"
                  role="tab"
                  aria-selected={approvalPane === "profile-changes"}
                  className={`people-tab-pill${approvalPane === "profile-changes" ? " is-active" : ""}`}
                  onClick={() => {
                    setApprovalPane("profile-changes");
                    setApprovalPage(1);
                  }}
                >
                  Profile Changes{" "}
                  <span className="approvals-tab-count">({pendingProfileChanges.length})</span>
                </button>
              ) : null}
              {canReviewReimbursements ? (
                <button
                  type="button"
                  role="tab"
                  aria-selected={approvalPane === "reimbursements"}
                  className={`people-tab-pill${approvalPane === "reimbursements" ? " is-active" : ""}`}
                  onClick={() => setApprovalPane("reimbursements")}
                >
                  Reimbursements{" "}
                  <span className="approvals-tab-count">({pendingReimbursementCount})</span>
                </button>
              ) : null}
            </div>

            {canApproveAttendance ||
            canReviewServiceRequests ||
            canReviewExit ||
            canReviewDocuments ? (
              <div className="approvals-other-queues" role="presentation">
                <span className="approvals-other-label" role="presentation">
                  Other approval queues
                </span>
                <div
                  className="approvals-tabs-row approvals-secondary-row karya-tabs"
                  role="presentation"
                >
                  {canApproveAttendance ? (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={approvalPane === "regularization"}
                      className={`people-tab-pill${approvalPane === "regularization" ? " is-active" : ""}`}
                      onClick={() => {
                        setApprovalPane("regularization");
                        setApprovalPage(1);
                      }}
                    >
                      Attendance Regularization{" "}
                      <span className="approvals-tab-count">({pendingRegs.length})</span>
                    </button>
                  ) : null}
                  {canReviewServiceRequests ? (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={approvalPane === "service-requests"}
                      className={`people-tab-pill${approvalPane === "service-requests" ? " is-active" : ""}`}
                      onClick={() => {
                        setApprovalPane("service-requests");
                        setApprovalPage(1);
                      }}
                    >
                      Service Requests{" "}
                      <span className="approvals-tab-count">({pendingServiceRequestsCount})</span>
                    </button>
                  ) : null}
                  {canReviewExit ? (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={approvalPane === "exit"}
                      className={`people-tab-pill${approvalPane === "exit" ? " is-active" : ""}`}
                      onClick={() => setApprovalPane("exit")}
                    >
                      Voluntary exit{" "}
                      <span className="approvals-tab-count">({voluntaryExits.length})</span>
                    </button>
                  ) : null}
                  {canReviewDocuments ? (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={approvalPane === "documents"}
                      className={`people-tab-pill${approvalPane === "documents" ? " is-active" : ""}`}
                      onClick={() => {
                        setApprovalPane("documents");
                        setApprovalPage(1);
                      }}
                    >
                      Document Verifications{" "}
                      <span className="approvals-tab-count">({pendingDocuments.length})</span>
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>

          <div
            className={
              approvalPane === "service-requests"
                ? "approvals-pane is-split"
                : "approvals-pane la-panel"
            }
          >
            {approvalPane === "exit" ? (
              voluntaryExits.length ? (
                <div className="data-table-wrap">
                  <table className="data-table la-table">
                    <thead>
                      <tr>
                        <th>Employee</th>
                        <th>Department</th>
                        <th>Proposed last day</th>
                        <th>Status</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {voluntaryExits.map((row) => (
                        <tr key={row.id}>
                          <td className="is-strong">{row.employee?.name ?? "Employee"}</td>
                          <td>{row.employee?.department ?? "—"}</td>
                          <td>{row.lastWorkingDay ?? "—"}</td>
                          <td>Awaiting review</td>
                          <td>
                            <Link to={`${orgPath(orgSlug, "people")}?tab=exit&caseId=${row.id}`}>
                              Review
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="la-empty-state">
                  <p className="la-empty-message">No voluntary exit requests waiting for review.</p>
                </div>
              )
            ) : approvalPane === "comp-off" ? (
              <CompOffTeamPanel mode="approvals" canApprove onChanged={() => void load()} />
            ) : approvalPane === "documents" ? (
              <PendingVerificationsTable
                rows={pendingDocuments}
                query={documentQuery}
                page={approvalPage}
                decidingId={decidingDocumentId}
                onQueryChange={(value) => {
                  setDocumentQuery(value);
                  setApprovalPage(1);
                }}
                onPageChange={setApprovalPage}
                onView={(row) => void previewDocument(row)}
                onApprove={(row) => void decideDocument(row, "approved")}
                onReject={(row) => {
                  setRejectingDocument(row);
                  setDocumentRejectReason("");
                }}
              />
            ) : approvalPane === "profile-changes" ? (
              <PendingProfileChangesTable
                rows={pendingProfileChanges}
                query={profileChangeQuery}
                page={approvalPage}
                decidingId={decidingProfileChangeId}
                onQueryChange={(value) => {
                  setProfileChangeQuery(value);
                  setApprovalPage(1);
                }}
                onPageChange={setApprovalPage}
                onView={(row) => setViewingProfileChange(row)}
                onApprove={(row) => void decideProfileChange(row, "approved")}
                onReject={(row) => {
                  setRejectingProfileChange(row);
                  setProfileChangeRejectReason("");
                }}
              />
            ) : approvalPane === "service-requests" ? (
              <ServiceRequestsApprovalsPanel
                onCountChange={setPendingServiceRequestsCount}
                initialRequestId={searchParams.get("request")}
                employeeRecordPath={
                  permissions.includes("people.read") || permissions.includes("people.edit")
                    ? (membershipId) => orgPath(orgSlug, `people/${membershipId}`)
                    : undefined
                }
              />
            ) : approvalPane === "reimbursements" ? (
              <ReimbursementApprovalsPanel
                reimbursementPath={orgPath(orgSlug, "reimbursement")}
                onCountChange={setPendingReimbursementCount}
              />
            ) : approvalPane === "request-types" ? (
              <RequestTypesCatalogPanel onClose={() => setApprovalPane("service-requests")} />
            ) : approvalPane === "regularization" && pendingRegs.length === 0 ? (
              <div className="la-empty-state">
                <p className="la-empty-message">No attendance regularizations found.</p>
              </div>
            ) : (
              <>
                {approvalPane === "leave" ? (
                  <div
                    className="approvals-status-grid"
                    role="group"
                    aria-label="Filter leave requests by status"
                  >
                    {[
                      { label: "All Requests", value: "all", count: allLeaveList.length },
                      {
                        label: "Pending & Review",
                        value: "pending",
                        count: allLeaveList.filter(
                          (row) => row.status === "pending" || row.status === "under_review",
                        ).length,
                      },
                      {
                        label: "Approved",
                        value: "approved",
                        count: allLeaveList.filter((row) => row.status === "approved").length,
                      },
                      {
                        label: "Rejected",
                        value: "rejected",
                        count: allLeaveList.filter((row) => row.status === "rejected").length,
                      },
                      {
                        label: "Withdrawn",
                        value: "cancelled",
                        count: allLeaveList.filter((row) => row.status === "cancelled").length,
                      },
                    ].map((item) => (
                      <button
                        key={item.value}
                        type="button"
                        className={`approvals-status-card is-${item.value}${approvalStatus === item.value ? " is-active" : ""}`}
                        aria-pressed={approvalStatus === item.value}
                        onClick={() => {
                          setApprovalStatus(item.value);
                          setApprovalPage(1);
                        }}
                      >
                        <span>{item.label}</span>
                        <strong>{item.count}</strong>
                      </button>
                    ))}
                  </div>
                ) : null}

                <div className="la-filterbar">
                  <div className="la-search-wrap">
                    <Search size={18} className="la-search-icon" aria-hidden />
                    <input
                      type="text"
                      value={approvalQuery}
                      placeholder="Search by employee name, ID or leave type..."
                      aria-label="Search approvals"
                      onChange={(event) => {
                        setApprovalQuery(event.target.value);
                        setApprovalPage(1);
                      }}
                    />
                  </div>
                  {approvalPane === "leave" ? (
                    <div className="la-select-wrap">
                      <select
                        value={approvalTypeId}
                        aria-label="Filter by leave type"
                        onChange={(event) => {
                          setApprovalTypeId(event.target.value);
                          setApprovalPage(1);
                        }}
                      >
                        <option value="">All leave types</option>
                        {leaveTypes.map((row) => (
                          <option key={row.id} value={row.id}>
                            {row.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : null}
                  {approvalPane === "leave" ? (
                    <>
                      <label className="approvals-date-field">
                        {!approvalFromDate ? (
                          <span className="approvals-date-placeholder" aria-hidden="true">
                            From Date
                          </span>
                        ) : null}
                        <input
                          type="date"
                          className={approvalFromDate ? "" : "is-empty"}
                          value={approvalFromDate}
                          aria-label="From date"
                          onChange={(event) => {
                            setApprovalFromDate(event.target.value);
                            if (approvalToDate && event.target.value > approvalToDate) {
                              setApprovalToDate("");
                            }
                            setApprovalPage(1);
                          }}
                        />
                      </label>
                      <label className="approvals-date-field">
                        {!approvalToDate ? (
                          <span className="approvals-date-placeholder" aria-hidden="true">
                            To Date
                          </span>
                        ) : null}
                        <input
                          type="date"
                          className={approvalToDate ? "" : "is-empty"}
                          value={approvalToDate}
                          aria-label="To date"
                          min={approvalFromDate || undefined}
                          onChange={(event) => {
                            setApprovalToDate(event.target.value);
                            setApprovalPage(1);
                          }}
                        />
                      </label>
                    </>
                  ) : (
                    <div className="la-select-wrap">
                      <select
                        value={approvalStatus}
                        aria-label="Filter by status"
                        onChange={(event) => {
                          setApprovalStatus(event.target.value);
                          setApprovalPage(1);
                        }}
                      >
                        <option value="all">All statuses</option>
                        <option value="pending">Pending</option>
                        <option value="approved">Approved</option>
                        <option value="rejected">Rejected</option>
                      </select>
                    </div>
                  )}
                  {approvalQuery ||
                  approvalTypeId ||
                  approvalStatus !== "all" ||
                  approvalFromDate ||
                  approvalToDate ? (
                    <button
                      type="button"
                      className="approvals-reset"
                      onClick={() => {
                        setApprovalQuery("");
                        setApprovalTypeId("");
                        setApprovalStatus("all");
                        setApprovalFromDate("");
                        setApprovalToDate("");
                        setApprovalPage(1);
                      }}
                    >
                      Reset filters
                    </button>
                  ) : null}
                </div>

                {approvalPane === "leave" && canApproveLeave ? (
                  paginatedLeave.length ? (
                    <div ref={approvalTableRef} className="data-table-wrap">
                      <table className="data-table la-table">
                        <thead>
                          <tr>
                            <th className="is-sortable" onClick={() => toggleSort("employee")}>
                              <span className="la-th-content">
                                Employee{" "}
                                <ArrowUpDown
                                  size={12}
                                  className={`la-sort-icon ${sortColumn === "employee" ? "is-active" : ""}`}
                                />
                              </span>
                            </th>
                            <th className="is-sortable" onClick={() => toggleSort("leaveType")}>
                              <span className="la-th-content">
                                Leave Type{" "}
                                <ArrowUpDown
                                  size={12}
                                  className={`la-sort-icon ${sortColumn === "leaveType" ? "is-active" : ""}`}
                                />
                              </span>
                            </th>
                            <th className="is-sortable" onClick={() => toggleSort("from")}>
                              <span className="la-th-content">
                                From{" "}
                                <ArrowUpDown
                                  size={12}
                                  className={`la-sort-icon ${sortColumn === "from" ? "is-active" : ""}`}
                                />
                              </span>
                            </th>
                            <th className="is-sortable" onClick={() => toggleSort("to")}>
                              <span className="la-th-content">
                                To{" "}
                                <ArrowUpDown
                                  size={12}
                                  className={`la-sort-icon ${sortColumn === "to" ? "is-active" : ""}`}
                                />
                              </span>
                            </th>
                            <th>Days</th>
                            <th className="is-sortable" onClick={() => toggleSort("status")}>
                              <span className="la-th-content">
                                Status{" "}
                                <ArrowUpDown
                                  size={12}
                                  className={`la-sort-icon ${sortColumn === "status" ? "is-active" : ""}`}
                                />
                              </span>
                            </th>
                            <th>Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {paginatedLeave.map((row) => {
                            const dept = getEmployeeDepartment(row.membershipId, row.membership);
                            const isPending = row.status === "pending";
                            return (
                              <tr key={row.id}>
                                <td>
                                  <div className="la-employee-cell">
                                    <strong className="la-employee-name">
                                      {row.membership?.name ?? "—"}
                                    </strong>
                                    <span className="la-employee-dept">{dept}</span>
                                  </div>
                                </td>
                                <td>{row.leaveType?.name ?? row.leaveTypeId}</td>
                                <td className="la-approval-date">
                                  {formatSlashDate(row.startDate)}
                                </td>
                                <td className="la-approval-date">{formatSlashDate(row.endDate)}</td>
                                <td>{formatDays(row.dayCount)}</td>
                                <td>
                                  <span className={`la-status-badge is-${row.status}`}>
                                    {row.status === "cancelled"
                                      ? "Withdrawn"
                                      : statusLabel(row.status)}
                                  </span>
                                </td>
                                <td>
                                  {isPending ? (
                                    <div className="la-action-buttons">
                                      <button
                                        type="button"
                                        className="la-action-btn is-approve"
                                        aria-label={`Approve leave for ${row.membership?.name ?? "employee"}`}
                                        onClick={() =>
                                          setApprovingItem({ type: "leave", item: row })
                                        }
                                      >
                                        <Check size={18} strokeWidth={2.5} />
                                      </button>
                                      <button
                                        type="button"
                                        className="la-action-btn is-reject"
                                        aria-label={`Reject leave for ${row.membership?.name ?? "employee"}`}
                                        onClick={() => {
                                          setRejectingItem({ type: "leave", item: row });
                                          setRejectReason("");
                                        }}
                                      >
                                        <X size={18} strokeWidth={2.5} />
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      className="la-view-link view-action"
                                      onClick={() => setViewingLeave(row)}
                                    >
                                      View
                                    </button>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="la-empty-state">
                      {allLeaveList.length === 0 ? (
                        <>
                          <img
                            className="la-empty-illustration"
                            src="/images/pending-leave-empty.png"
                            alt=""
                            aria-hidden="true"
                          />
                          <strong className="la-empty-title">No leave requests yet</strong>
                          <p className="la-empty-message">
                            Leave requests will appear here when employees submit them.
                          </p>
                        </>
                      ) : (
                        <p className="la-empty-message">
                          No leave requests match the selected filters.
                        </p>
                      )}
                    </div>
                  )
                ) : null}

                {approvalPane === "regularization" && canApproveAttendance ? (
                  paginatedRegs.length ? (
                    <div ref={approvalTableRef} className="data-table-wrap">
                      <table className="data-table la-table">
                        <thead>
                          <tr>
                            <th className="is-sortable" onClick={() => toggleSort("employee")}>
                              <span className="la-th-content">
                                Employee{" "}
                                <ArrowUpDown
                                  size={12}
                                  className={`la-sort-icon ${sortColumn === "employee" ? "is-active" : ""}`}
                                />
                              </span>
                            </th>
                            <th className="is-sortable" onClick={() => toggleSort("from")}>
                              <span className="la-th-content">
                                Date{" "}
                                <ArrowUpDown
                                  size={12}
                                  className={`la-sort-icon ${sortColumn === "from" ? "is-active" : ""}`}
                                />
                              </span>
                            </th>
                            <th>Existing Punch Record</th>
                            <th>Requested Correction</th>
                            <th>Reason</th>
                            <th className="is-sortable" onClick={() => toggleSort("status")}>
                              <span className="la-th-content">
                                Status{" "}
                                <ArrowUpDown
                                  size={12}
                                  className={`la-sort-icon ${sortColumn === "status" ? "is-active" : ""}`}
                                />
                              </span>
                            </th>
                            <th>Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {paginatedRegs.map((row) => {
                            const dept = getEmployeeDepartment(row.membershipId, row.membership);
                            const isPending = row.status === "pending";
                            return (
                              <tr key={row.id}>
                                <td>
                                  <div className="la-employee-cell">
                                    <strong className="la-employee-name">
                                      {row.membership?.name ?? "—"}
                                    </strong>
                                    <span className="la-employee-dept">{dept}</span>
                                  </div>
                                </td>
                                <td>
                                  <div className="la-date-cell">
                                    <span className="la-date-main">
                                      {row.record?.workDate
                                        ? formatPretty(row.record.workDate)
                                        : "—"}
                                    </span>
                                    <span className="la-date-sub">
                                      {row.record?.workDate
                                        ? formatWeekday(row.record.workDate)
                                        : ""}
                                    </span>
                                  </div>
                                </td>
                                <td>
                                  <div className="la-punch-badge is-existing">
                                    <span className="la-punch-row">
                                      <LogIn size={13} className="la-punch-icon" />{" "}
                                      {formatClock(row.record?.checkIn)}
                                    </span>
                                    <span className="la-punch-row">
                                      <LogOut size={13} className="la-punch-icon" />{" "}
                                      {formatClock(row.record?.checkOut)}
                                    </span>
                                  </div>
                                </td>
                                <td>
                                  <div className="la-punch-badge is-requested">
                                    <span className="la-punch-row">
                                      <LogIn size={13} className="la-punch-icon" />{" "}
                                      {formatClock(row.proposedCheckIn)}
                                    </span>
                                    <span className="la-punch-row">
                                      <LogOut size={13} className="la-punch-icon" />{" "}
                                      {formatClock(row.proposedCheckOut)}
                                    </span>
                                  </div>
                                </td>
                                <td className="la-reason-cell" title={row.reason}>
                                  {row.reason || "—"}
                                </td>
                                <td>
                                  <span className={`la-status-badge is-${row.status}`}>
                                    {statusLabel(row.status)}
                                  </span>
                                </td>
                                <td>
                                  {isPending ? (
                                    <div className="la-action-buttons">
                                      <button
                                        type="button"
                                        className="la-action-btn is-approve"
                                        aria-label={`Approve regularization for ${row.membership?.name ?? "employee"}`}
                                        onClick={() =>
                                          setApprovingItem({ type: "regularization", item: row })
                                        }
                                      >
                                        <Check size={18} strokeWidth={2.5} />
                                      </button>
                                      <button
                                        type="button"
                                        className="la-action-btn is-reject"
                                        aria-label={`Reject regularization for ${row.membership?.name ?? "employee"}`}
                                        onClick={() => {
                                          setRejectingItem({ type: "regularization", item: row });
                                          setRejectReason("");
                                        }}
                                      >
                                        <X size={18} strokeWidth={2.5} />
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      className="la-view-link view-action"
                                      onClick={() => setViewingReg(row)}
                                    >
                                      View
                                    </button>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="la-empty-state">
                      <p className="la-empty-message">
                        No attendance regularizations matching your filters.
                      </p>
                    </div>
                  )
                ) : null}

                {activeSource.length > 0 ? (
                  <footer className="la-table-foot">
                    <span>
                      Showing {activeStart + 1} -{" "}
                      {Math.min(activeStart + approvalPageSize, activeSource.length)} of{" "}
                      {activeSource.length} requests
                    </span>
                    <div className="la-pager">
                      <button
                        type="button"
                        className="la-page-btn"
                        aria-label="Previous page"
                        disabled={approvalPageSafe <= 1}
                        onClick={() => setApprovalPage(approvalPageSafe - 1)}
                      >
                        <ChevronLeft size={16} />
                      </button>
                      {Array.from({ length: totalApprovalPages }, (_, i) => i + 1).map((p) => (
                        <button
                          key={p}
                          type="button"
                          className={`la-page-btn${approvalPageSafe === p ? " is-active" : ""}`}
                          aria-label={`Page ${p}`}
                          onClick={() => setApprovalPage(p)}
                        >
                          {p}
                        </button>
                      ))}
                      <button
                        type="button"
                        className="la-page-btn"
                        aria-label="Next page"
                        disabled={approvalPageSafe >= totalApprovalPages}
                        onClick={() => setApprovalPage(approvalPageSafe + 1)}
                      >
                        <ChevronRight size={16} />
                      </button>
                    </div>
                  </footer>
                ) : null}
              </>
            )}
          </div>
        </section>
      ) : null}

      {/* Approve Confirmation Modal (Screenshot 4) */}
      {approvingItem ? (
        <div
          className="la-modal-overlay"
          role="presentation"
          onClick={() => !approving && setApprovingItem(null)}
        >
          <div
            className="la-modal-box"
            role="dialog"
            aria-modal="true"
            aria-labelledby="approve-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="la-modal-close"
              aria-label="Close"
              disabled={approving}
              onClick={() => setApprovingItem(null)}
            >
              <X size={18} />
            </button>

            <div className="la-modal-icon-circle is-approve">
              <Check size={28} strokeWidth={3} />
            </div>

            <h2 id="approve-modal-title" className="la-modal-title">
              {approvingItem.type === "regularization"
                ? "Approve Attendance Requests?"
                : "Approve Leave Request?"}
            </h2>

            <p className="la-modal-subtitle">
              {approvingItem.type === "regularization"
                ? `This will Update the attendance record with the requeted correction for ${
                    approvingItem.item.membership?.name || "employee"
                  } on ${
                    approvingItem.item.record?.workDate
                      ? formatPretty(approvingItem.item.record.workDate)
                      : "the requested date"
                  }`
                : `This will approve the leave request for ${
                    approvingItem.item.membership?.name || "employee"
                  } (${formatSlashDate(approvingItem.item.startDate)} – ${formatSlashDate(
                    approvingItem.item.endDate,
                  )})`}
            </p>

            <div className="la-modal-card">
              {approvingItem.type === "regularization" ? (
                <>
                  <div className="la-modal-card-grid">
                    <div>
                      <span className="la-modal-card-label">REQUESTED CORRECTION</span>
                      <div className="la-punch-badge is-existing">
                        <span className="la-punch-row">
                          <LogIn size={12} strokeWidth={2.5} />{" "}
                          {formatClock(approvingItem.item.record?.checkIn)}
                        </span>
                        <span className="la-punch-row">
                          <LogOut size={12} strokeWidth={2.5} />{" "}
                          {formatClock(approvingItem.item.record?.checkOut)}
                        </span>
                      </div>
                    </div>
                    <div>
                      <span className="la-modal-card-label">REQUESTED CORRECTION</span>
                      <div className="la-punch-badge is-requested">
                        <span className="la-punch-row">
                          <LogIn size={12} strokeWidth={2.5} />{" "}
                          {formatClock(approvingItem.item.proposedCheckIn)}
                        </span>
                        <span className="la-punch-row">
                          <LogOut size={12} strokeWidth={2.5} />{" "}
                          {formatClock(approvingItem.item.proposedCheckOut)}
                        </span>
                      </div>
                    </div>
                  </div>
                  {approvingItem.item.reason && (
                    <div className="la-modal-card-reason">
                      <span className="la-modal-card-label">REASON</span>
                      <p className="la-modal-reason-text">{approvingItem.item.reason}</p>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="la-modal-card-grid">
                    <div>
                      <span className="la-modal-card-label">EMPLOYEE</span>
                      <div className="la-modal-card-value">
                        {approvingItem.item.membership?.name ?? "—"}
                      </div>
                      <div className="la-modal-card-sub">
                        {getEmployeeDepartment(
                          approvingItem.item.membershipId,
                          approvingItem.item.membership,
                        )}
                      </div>
                    </div>
                    <div>
                      <span className="la-modal-card-label">LEAVE TYPE</span>
                      <div className="la-modal-card-value la-approval-leave-type">
                        {approvingItem.item.leaveType?.name ?? "—"}
                        <LeavePayTag paid={approvingItem.item.leaveType?.paid} />
                      </div>
                    </div>
                    <div>
                      <span className="la-modal-card-label">DURATION</span>
                      <div className="la-modal-card-value">
                        {formatSlashDate(approvingItem.item.startDate)} –{" "}
                        {formatSlashDate(approvingItem.item.endDate)}
                      </div>
                      <div className="la-modal-card-sub">
                        {approvingItem.item.dayCount} day
                        {Number(approvingItem.item.dayCount) === 1 ? "" : "s"}
                      </div>
                      {halfDayLabel(approvingItem.item) ? (
                        <div className="la-modal-card-sub">{halfDayLabel(approvingItem.item)}</div>
                      ) : null}
                    </div>
                    <div>
                      <span className="la-modal-card-label">BALANCE AT SUBMISSION</span>
                      <div className="la-modal-card-value">
                        {formatBalance(approvingItem.item.balanceAtSubmit)}
                      </div>
                    </div>
                  </div>
                  {approvingItem.item.reason && (
                    <div className="la-modal-card-reason">
                      <span className="la-modal-card-label">REASON</span>
                      <p className="la-modal-reason-text">{approvingItem.item.reason}</p>
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="la-modal-actions">
              <button
                type="button"
                className="la-modal-btn is-cancel"
                disabled={approving}
                onClick={() => setApprovingItem(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="la-modal-btn is-approve-solid"
                disabled={approving}
                onClick={() => void handleConfirmApprove()}
              >
                {approving ? "Approving…" : "Approve"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Reject Confirmation Modal (Screenshot 3) */}
      {rejectingItem ? (
        <div
          className="la-modal-overlay"
          role="presentation"
          onClick={() => !rejecting && setRejectingItem(null)}
        >
          <div
            className="la-modal-box"
            role="dialog"
            aria-modal="true"
            aria-labelledby="reject-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="la-modal-close"
              aria-label="Close"
              disabled={rejecting}
              onClick={() => setRejectingItem(null)}
            >
              <X size={18} />
            </button>

            <div className="la-modal-icon-circle is-reject">
              <Trash2 size={26} strokeWidth={2} />
            </div>

            <h2 id="reject-modal-title" className="la-modal-title">
              {rejectingItem.type === "regularization"
                ? "Reject Attendance Regularization?"
                : "Reject Leave Request?"}
            </h2>

            <p className="la-modal-subtitle">
              {rejectingItem.type === "regularization"
                ? `Are you sure you want to reject "${
                    rejectingItem.item.membership?.name || "employee"
                  }" Attendance regularization?`
                : `Are you sure you want to reject "${
                    rejectingItem.item.membership?.name || "employee"
                  }" Leave request?`}
            </p>

            <div className="la-modal-card">
              {rejectingItem.type === "regularization" ? (
                <>
                  <div className="la-modal-card-grid">
                    <div>
                      <span className="la-modal-card-label">EMPLOYEE</span>
                      <div className="la-modal-card-value">
                        {rejectingItem.item.membership?.name ?? "—"}
                      </div>
                      <div className="la-modal-card-sub">
                        {getEmployeeDepartment(
                          rejectingItem.item.membershipId,
                          rejectingItem.item.membership,
                        )}
                      </div>
                    </div>
                    <div>
                      <span className="la-modal-card-label">DATE</span>
                      <div className="la-modal-card-value">
                        {rejectingItem.item.record?.workDate
                          ? formatPretty(rejectingItem.item.record.workDate)
                          : "—"}
                      </div>
                      <div className="la-modal-card-sub">
                        {rejectingItem.item.record?.workDate
                          ? formatWeekday(rejectingItem.item.record.workDate)
                          : ""}
                      </div>
                    </div>
                    <div>
                      <span className="la-modal-card-label">REQUESTED CORRECTION</span>
                      <div className="la-punch-badge is-existing">
                        <span className="la-punch-row">
                          <LogIn size={12} strokeWidth={2.5} />{" "}
                          {formatClock(rejectingItem.item.record?.checkIn)}
                        </span>
                        <span className="la-punch-row">
                          <LogOut size={12} strokeWidth={2.5} />{" "}
                          {formatClock(rejectingItem.item.record?.checkOut)}
                        </span>
                      </div>
                    </div>
                  </div>
                  {rejectingItem.item.reason && (
                    <div className="la-modal-card-reason">
                      <span className="la-modal-card-label">REASON</span>
                      <p className="la-modal-reason-text">{rejectingItem.item.reason}</p>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="la-modal-card-grid">
                    <div>
                      <span className="la-modal-card-label">EMPLOYEE</span>
                      <div className="la-modal-card-value">
                        {rejectingItem.item.membership?.name ?? "—"}
                      </div>
                      <div className="la-modal-card-sub">
                        {getEmployeeDepartment(
                          rejectingItem.item.membershipId,
                          rejectingItem.item.membership,
                        )}
                      </div>
                    </div>
                    <div>
                      <span className="la-modal-card-label">DATES</span>
                      <div className="la-modal-card-value">
                        {formatSlashDate(rejectingItem.item.startDate)} –{" "}
                        {formatSlashDate(rejectingItem.item.endDate)}
                      </div>
                      <div className="la-modal-card-sub">
                        {rejectingItem.item.dayCount} day
                        {Number(rejectingItem.item.dayCount) === 1 ? "" : "s"}
                      </div>
                    </div>
                    <div>
                      <span className="la-modal-card-label">LEAVE TYPE</span>
                      <div className="la-modal-card-value">
                        {rejectingItem.item.leaveType?.name ?? "—"}
                      </div>
                      <div className="la-modal-card-sub">
                        Balance: {formatBalance(rejectingItem.item.balanceAtSubmit)}
                      </div>
                    </div>
                  </div>
                  {rejectingItem.item.reason && (
                    <div className="la-modal-card-reason">
                      <span className="la-modal-card-label">REASON</span>
                      <p className="la-modal-reason-text">{rejectingItem.item.reason}</p>
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="la-modal-input-wrap">
              <label className="la-modal-input-label" htmlFor="reject-reason-input">
                REASON FOR REJECTION <span className="la-required-mark">*</span>
              </label>
              <textarea
                id="reject-reason-input"
                rows={2}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Enter reason for rejection..."
                className="la-modal-textarea"
                required
              />
            </div>

            <div className="la-modal-actions">
              <button
                type="button"
                className="la-modal-btn is-cancel"
                disabled={rejecting}
                onClick={() => setRejectingItem(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="la-modal-btn is-reject-solid"
                disabled={rejecting}
                onClick={() => void handleConfirmReject()}
              >
                {rejecting ? "Rejecting…" : "Reject Request"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* View Leave Request Details Modal */}
      {viewingLeave ? (
        <div className="la-modal-overlay" role="presentation" onClick={() => setViewingLeave(null)}>
          <div
            className="la-modal-box is-detail la-leave-view-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="leave-detail-title"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="la-modal-close"
              aria-label="Close"
              onClick={() => setViewingLeave(null)}
            >
              <X size={18} />
            </button>
            <h2 id="leave-detail-title" className="la-modal-title la-leave-view-title">
              Leave Request Details
            </h2>
            <div className="la-leave-view-employee">
              <div className="la-leave-view-avatar" aria-hidden="true">
                {viewingLeave.membership?.avatarUrl ? (
                  <img src={viewingLeave.membership.avatarUrl} alt="" />
                ) : (
                  <UserRound size={19} strokeWidth={1.8} />
                )}
              </div>
              <div className="la-leave-view-employee-copy">
                <strong>{viewingLeave.membership?.name ?? "Employee"}</strong>
                <span>
                  {[
                    viewingLeave.membership?.designationName,
                    getEmployeeDepartment(viewingLeave.membershipId, viewingLeave.membership),
                  ]
                    .filter(Boolean)
                    .join(" · ") || "—"}
                </span>
              </div>
              <span className={`la-status-badge is-${viewingLeave.status}`}>
                {statusLabel(viewingLeave.status)}
              </span>
            </div>
            <div className="la-leave-view-details">
              <div className="la-leave-view-row">
                <span>Leave Type</span>
                <strong className="la-leave-view-type">
                  {viewingLeave.leaveType?.name ?? "—"}
                  <LeavePayTag paid={viewingLeave.leaveType?.paid} />
                </strong>
              </div>
              <div className="la-leave-view-row">
                <span>Duration</span>
                <strong>
                  {formatSlashDate(viewingLeave.startDate)} –{" "}
                  {formatSlashDate(viewingLeave.endDate)}
                  {` (${Number(viewingLeave.dayCount).toFixed(2)} ${Number(viewingLeave.dayCount) === 1 ? "day" : "days"})`}
                </strong>
              </div>
              {halfDayLabel(viewingLeave) ? (
                <div className="la-leave-view-row">
                  <span>Period</span>
                  <strong>{halfDayLabel(viewingLeave)}</strong>
                </div>
              ) : null}
              <div className="la-leave-view-row">
                <span>Balance at submission</span>
                <strong>
                  {formatBalance(viewingLeave.balanceAtSubmit)}
                  {viewingLeave.balanceAtSubmit !== null &&
                  viewingLeave.balanceAtSubmit !== undefined &&
                  viewingLeave.balanceAtSubmit !== ""
                    ? " days"
                    : ""}
                </strong>
              </div>
              <div className="la-leave-view-row">
                <span>Submitted On</span>
                <strong>{formatSlashDate(viewingLeave.createdAt)}</strong>
              </div>
              <div className="la-leave-view-row is-reason">
                <span>Reason</span>
                <strong>{viewingLeave.reason?.trim() || "No reason provided."}</strong>
              </div>
              {viewingLeave.decisionNote?.trim() ? (
                <div className="la-leave-view-row is-reason">
                  <span>Decision note</span>
                  <strong>{viewingLeave.decisionNote.trim()}</strong>
                </div>
              ) : null}
            </div>
            <div className="la-leave-view-actions">
              <Button type="button" variant="ghost" onClick={() => setViewingLeave(null)}>
                Close
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {/* View Regularization Details Modal */}
      {viewingReg ? (
        <div className="la-modal-overlay" role="presentation" onClick={() => setViewingReg(null)}>
          <div
            className="la-modal-box is-detail"
            role="dialog"
            aria-modal="true"
            aria-labelledby="reg-detail-title"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="la-modal-close"
              aria-label="Close"
              onClick={() => setViewingReg(null)}
            >
              <X size={18} />
            </button>
            <div style={{ marginBottom: "1rem" }}>
              <h2 id="reg-detail-title" className="la-modal-title" style={{ textAlign: "left" }}>
                Regularization Details
              </h2>
              <p className="la-modal-subtitle" style={{ textAlign: "left", marginBottom: 0 }}>
                {viewingReg.membership?.name ?? "Employee"}
              </p>
            </div>
            <div className="la-modal-card" style={{ marginBottom: "1.25rem" }}>
              <div
                className="la-modal-card-grid"
                style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}
              >
                <div>
                  <span className="la-modal-card-label">Employee</span>
                  <div className="la-modal-card-value">{viewingReg.membership?.name ?? "—"}</div>
                  <div className="la-modal-card-sub">
                    {getEmployeeDepartment(viewingReg.membershipId, viewingReg.membership)}
                  </div>
                </div>
                <div>
                  <span className="la-modal-card-label">Date</span>
                  <div className="la-modal-card-value">
                    {viewingReg.record?.workDate ? formatPretty(viewingReg.record.workDate) : "—"}
                  </div>
                  <div className="la-modal-card-sub">
                    {viewingReg.record?.workDate ? formatWeekday(viewingReg.record.workDate) : ""}
                  </div>
                </div>
                <div>
                  <span className="la-modal-card-label">Existing Check-in / Out</span>
                  <div className="la-punch-badge is-existing" style={{ marginTop: "0.25rem" }}>
                    <span className="la-punch-row">
                      <LogIn size={12} strokeWidth={2.5} />{" "}
                      {formatClock(viewingReg.record?.checkIn)}
                    </span>
                    <span className="la-punch-row">
                      <LogOut size={12} strokeWidth={2.5} />{" "}
                      {formatClock(viewingReg.record?.checkOut)}
                    </span>
                  </div>
                </div>
                <div>
                  <span className="la-modal-card-label">Requested Check-in / Out</span>
                  <div className="la-punch-badge is-requested" style={{ marginTop: "0.25rem" }}>
                    <span className="la-punch-row">
                      <LogIn size={12} strokeWidth={2.5} />{" "}
                      {formatClock(viewingReg.proposedCheckIn)}
                    </span>
                    <span className="la-punch-row">
                      <LogOut size={12} strokeWidth={2.5} />{" "}
                      {formatClock(viewingReg.proposedCheckOut)}
                    </span>
                  </div>
                </div>
                <div>
                  <span className="la-modal-card-label">Status</span>
                  <div>
                    <span className={`la-status-badge is-${viewingReg.status}`}>
                      {statusLabel(viewingReg.status)}
                    </span>
                  </div>
                </div>
              </div>
              <div className="la-modal-card-reason">
                <span className="la-modal-card-label">Reason</span>
                <p className="la-modal-reason-text">{viewingReg.reason || "No reason provided."}</p>
              </div>
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <Button type="button" variant="ghost" onClick={() => setViewingReg(null)}>
                Close
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {showRequests && (canCreate || mode === "requests") ? (
        <section className="card card-compact" id="my-leave-requests">
          <div className="section-head">
            <div className="section-head-copy">
              <h2>My requests</h2>
            </div>
          </div>
          <div className="grid-2 filter-grid" style={{ marginBottom: "1rem" }}>
            <label>
              Status
              <select
                value={historyFilters.status}
                onChange={(e) => setHistoryFilters((c) => ({ ...c, status: e.target.value }))}
              >
                <option value="">All</option>
                <option value="pending">Pending</option>
                <option value="approved">Approved</option>
                <option value="rejected">Rejected</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </label>
            <label>
              Leave type
              <select
                value={historyFilters.leaveTypeId}
                onChange={(e) => setHistoryFilters((c) => ({ ...c, leaveTypeId: e.target.value }))}
              >
                <option value="">All</option>
                {leaveTypes.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              From
              <input
                type="date"
                value={historyFilters.from}
                onChange={(e) => setHistoryFilters((c) => ({ ...c, from: e.target.value }))}
              />
            </label>
            <label>
              To
              <input
                type="date"
                value={historyFilters.to}
                onChange={(e) => setHistoryFilters((c) => ({ ...c, to: e.target.value }))}
              />
            </label>
          </div>
          {requests.length ? (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>Dates</th>
                    <th>Days</th>
                    <th>Reason</th>
                    <th>Status</th>
                    <th>Decision</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {requests.map((row) => {
                    const canCancel = canWithdrawOwnLeave(row);
                    return (
                      <tr key={row.id}>
                        <td>{row.leaveType?.name ?? row.leaveTypeId}</td>
                        <td>
                          {row.startDate}
                          {row.endDate !== row.startDate ? ` → ${row.endDate}` : ""}
                        </td>
                        <td>{row.dayCount}</td>
                        <td className="muted">{row.reason?.trim() || "—"}</td>
                        <td>
                          <span className="status-pill">{row.status}</span>
                        </td>
                        <td className="muted">{row.decisionNote ?? "—"}</td>
                        <td>
                          {canCancel ? (
                            <button
                              type="button"
                              className="text-btn is-danger-text"
                              onClick={() => setPendingCancelId(row.id)}
                            >
                              Withdraw
                            </button>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted">You have not submitted any leave requests yet.</p>
          )}
        </section>
      ) : null}

      {canViewTeam ? (
        <section className="la-leave-screen">
          <header className="la-page-head">
            <div>
              <h1>Leave</h1>
              <p className="lede">View and manage team or organization leave schedules.</p>
            </div>
            {canExport ? (
              <Button type="button" variant="ghost" onClick={() => setCsvOpen(true)}>
                Export CSV
              </Button>
            ) : null}
          </header>
          {canAdjust ? (
            <div className="la-switch karya-tabs" role="tablist" aria-label="Leave views">
              <button
                type="button"
                role="tab"
                aria-selected={leavePane === "calendar"}
                className={`la-switch-btn${leavePane === "calendar" ? " is-active" : ""}`}
                onClick={() => setLeavePane("calendar")}
              >
                Leave Calendar
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={leavePane === "balances"}
                className={`la-switch-btn${leavePane === "balances" ? " is-active" : ""}`}
                onClick={() => setLeavePane("balances")}
              >
                Balance Adjustments
              </button>
            </div>
          ) : null}
          {leavePane === "balances" && canAdjust ? (
            <section className="la-panel">
              <header className="la-panel-head">
                <h2>Adjust Leave Balance</h2>
                <p>Update an employee&apos;s leave balance manually.</p>
              </header>
              <div className="grid-2">
                <label>
                  Employee
                  <Select
                    aria-label="Employee"
                    searchable
                    value={adjustForm.membershipId}
                    placeholder="Select…"
                    onChange={(next) => setAdjustForm((c) => ({ ...c, membershipId: next }))}
                    options={[
                      { value: "", label: "Select…" },
                      ...(directory?.members ?? []).map((m) => ({
                        value: m.membershipId ?? m.id,
                        label: [m.firstName, m.lastName].filter(Boolean).join(" ") || m.email,
                        description: m.email,
                      })),
                    ]}
                  />
                </label>
                <label>
                  Leave type
                  <select
                    value={adjustForm.leaveTypeId}
                    onChange={(e) => setAdjustForm((c) => ({ ...c, leaveTypeId: e.target.value }))}
                  >
                    <option value="">Select…</option>
                    {leaveTypes.map((row) => (
                      <option key={row.id} value={row.id}>
                        {row.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Adjustment amount
                  <input
                    value={adjustForm.amount}
                    onChange={(e) => setAdjustForm((c) => ({ ...c, amount: e.target.value }))}
                    placeholder="e.g. 1.0 or -0.5"
                  />
                </label>
                <label>
                  Note
                  <input
                    value={adjustForm.note}
                    onChange={(e) => setAdjustForm((c) => ({ ...c, note: e.target.value }))}
                    required
                  />
                </label>
              </div>
              <div className="la-adjust-foot">
                <Button type="button" disabled={adjustSaving} onClick={() => void submitAdjust()}>
                  {adjustSaving ? "Saving…" : "Apply adjustment"}
                </Button>
              </div>
            </section>
          ) : (
            <div className="la-cal-layout">
              <section className="la-panel la-cal-panel">
                <div className="la-cal-toolbar">
                  <div className="la-cal-nav">
                    <button
                      type="button"
                      aria-label="Previous month"
                      onClick={() => setTeamMonth((current) => shiftMonth(current, -1))}
                    >
                      <ChevronLeft size={16} />
                    </button>
                    <button
                      type="button"
                      aria-label="Next month"
                      onClick={() => setTeamMonth((current) => shiftMonth(current, 1))}
                    >
                      <ChevronRight size={16} />
                    </button>
                    <strong>
                      {parseDateKey(`${teamMonth}-01`).toLocaleDateString("en-GB", {
                        month: "long",
                        year: "numeric",
                      })}
                    </strong>
                    <button
                      type="button"
                      className="la-today"
                      onClick={() => {
                        const today = new Date();
                        setTeamMonth(monthKey(today));
                        setSelectedDay(dateKey(today));
                      }}
                    >
                      Today
                    </button>
                  </div>
                  <div
                    className="la-view-switch karya-tabs"
                    role="tablist"
                    aria-label="Calendar view"
                  >
                    {(["month", "week", "list"] as const).map((view) => (
                      <button
                        key={view}
                        type="button"
                        role="tab"
                        aria-selected={leaveView === view}
                        className={leaveView === view ? "is-active" : ""}
                        onClick={() => setLeaveView(view)}
                      >
                        {view[0]!.toUpperCase() + view.slice(1)}
                      </button>
                    ))}
                  </div>
                </div>
                {leaveView === "list" ? (
                  teamRequests.length ? (
                    <div className="data-table-wrap">
                      <table className="data-table la-table">
                        <thead>
                          <tr>
                            <th>Person</th>
                            <th>Type</th>
                            <th>Dates</th>
                            <th>Days</th>
                          </tr>
                        </thead>
                        <tbody>
                          {teamRequests.map((row) => (
                            <tr key={row.id}>
                              <td>{row.membership?.name ?? row.membershipId}</td>
                              <td>{row.leaveType?.name ?? row.leaveTypeId}</td>
                              <td>
                                {formatPretty(row.startDate)}
                                {row.endDate !== row.startDate
                                  ? ` – ${formatPretty(row.endDate)}`
                                  : ""}
                              </td>
                              <td>{row.dayCount}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="muted la-empty">No approved team leave in this month.</p>
                  )
                ) : (
                  <div className="la-cal-grid" role="grid" aria-label="Leave calendar">
                    {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((label) => (
                      <div key={label} className="la-cal-dow" role="columnheader">
                        {label}
                      </div>
                    ))}
                    {(leaveView === "week" ? weekDays : calendarDays.map((cell) => cell.key)).map(
                      (day) => {
                        const outside = !day.startsWith(teamMonth);
                        const events = teamRequests.filter((row) => coversDay(row, day));
                        const shown = events.slice(0, 2);
                        return (
                          <button
                            key={day}
                            type="button"
                            role="gridcell"
                            className={`la-cal-day${outside ? " is-outside" : ""}${
                              selectedDay === day ? " is-selected" : ""
                            }`}
                            onClick={() => setSelectedDay(day)}
                          >
                            <span>{parseDateKey(day).getDate()}</span>
                            {shown.map((row) => {
                              const half =
                                (day === row.startDate.slice(0, 10) && row.startHalfDay) ||
                                (day === row.endDate.slice(0, 10) && row.endHalfDay);
                              return (
                                <span
                                  key={row.id}
                                  className={`la-cal-badge is-${leaveTone(
                                    row.leaveType?.name ?? "",
                                    row.leaveType?.code ?? "",
                                  )}${half ? " is-half" : ""}`}
                                >
                                  {row.membership?.name ?? "Leave"}
                                  {half ? " · Half" : ""}
                                </span>
                              );
                            })}
                            {events.length > shown.length ? (
                              <span className="la-cal-more">+{events.length - shown.length}</span>
                            ) : null}
                          </button>
                        );
                      },
                    )}
                  </div>
                )}
              </section>
              {leaveView !== "list" ? (
                <aside className="la-panel la-cal-side">
                  <p className="la-cal-side-date">
                    {selectedDay ? formatLongDay(selectedDay) : "Select a day"}
                  </p>
                  {selectedDay ? (
                    <p className="la-cal-side-week">{formatWeekday(selectedDay)}</p>
                  ) : null}
                  <p className="la-cal-side-count">
                    <strong>{selectedLeaves.length}</strong>
                    <span>
                      {selectedLeaves.length === 1 ? "Employee on leave" : "Employees on leave"}
                    </span>
                  </p>
                  <ul className="la-cal-people">
                    {selectedLeaves.length ? (
                      selectedLeaves.map((row) => (
                        <li key={row.id}>
                          <span className="la-avatar" aria-hidden>
                            {(row.membership?.name ?? "?").slice(0, 1)}
                          </span>
                          <span>
                            <strong>{row.membership?.name ?? "Employee"}</strong>
                            <span>
                              {row.leaveType?.name ?? "Leave"}
                              {row.reason?.trim() ? ` · ${row.reason.trim()}` : ""}
                            </span>
                          </span>
                        </li>
                      ))
                    ) : (
                      <li className="muted">No approved leave on this day.</li>
                    )}
                  </ul>
                  {legendTypes.length ? (
                    <ul className="la-cal-legend">
                      {legendTypes.map((type) => (
                        <li key={type.code || type.name}>
                          <span className={`la-dot is-${leaveTone(type.name, type.code)}`} />
                          {type.name}
                          {type.code ? ` (${type.code})` : ""}
                        </li>
                      ))}
                      <li>
                        <span className="la-dot is-half" />
                        Half day
                      </li>
                    </ul>
                  ) : null}
                </aside>
              ) : null}
            </div>
          )}
        </section>
      ) : null}

      <FormModal
        open={modalOpen}
        title="Request leave"
        description="Choose a leave type and the dates you need off."
        busy={saving}
        submitLabel="Submit request"
        onClose={() => setApplyModal(false)}
        onSubmit={submitRequest}
      >
        <label>
          Leave type
          <select
            value={form.leaveTypeId}
            onChange={(event) =>
              setForm((current) => ({ ...current, leaveTypeId: event.target.value }))
            }
            required
          >
            <option value="">Select…</option>
            {leaveTypes.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name} ({row.code})
              </option>
            ))}
          </select>
        </label>
        <div className="grid-2">
          <label>
            Start date
            <input
              type="date"
              value={form.startDate}
              min={localTodayIso()}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  startDate: event.target.value,
                  endDate:
                    !current.endDate || current.endDate < event.target.value
                      ? event.target.value
                      : current.endDate,
                }))
              }
              required
            />
          </label>
          <label>
            End date
            <input
              type="date"
              value={form.endDate}
              min={form.startDate || localTodayIso()}
              onChange={(event) =>
                setForm((current) => ({ ...current, endDate: event.target.value }))
              }
              required
            />
          </label>
        </div>
        <div className="grid-2">
          <label>
            Start half-day
            <select
              value={form.startHalfDay}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  startHalfDay: event.target.value as RequestForm["startHalfDay"],
                }))
              }
            >
              <option value="">Full</option>
              <option value="am">AM</option>
              <option value="pm">PM</option>
            </select>
          </label>
          <label>
            End half-day
            <select
              value={form.endHalfDay}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  endHalfDay: event.target.value as RequestForm["endHalfDay"],
                }))
              }
            >
              <option value="">Full</option>
              <option value="am">AM</option>
              <option value="pm">PM</option>
            </select>
          </label>
        </div>
        <label>
          Reason
          <input
            value={form.reason}
            onChange={(event) => setForm((current) => ({ ...current, reason: event.target.value }))}
            placeholder="Add a reason for your leave"
            maxLength={300}
            required
          />
        </label>
        {isApplyNoticeViolated ? (
          <p style={{ color: "#991b1b", fontWeight: 600, fontSize: "13.5px", margin: "8px 0" }}>
            {applyNoticeMessage}
          </p>
        ) : null}
      </FormModal>
      <ConfirmDialog
        open={Boolean(pendingCancelId)}
        title={cancelCopy?.title ?? "Withdraw leave?"}
        description={cancelCopy?.description}
        confirmLabel={cancelCopy?.confirmLabel ?? "Withdraw"}
        danger
        busy={cancelling}
        onClose={() => !cancelling && setPendingCancelId(null)}
        onConfirm={() => void cancel()}
      />
      {viewingDocument ? (
        <EmployeeDocumentModal
          document={viewingDocument}
          relatedFields={viewingDocument.relatedFields}
          blobUrl={documentBlobUrl}
          loading={documentPreviewLoading}
          error={documentPreviewError}
          onClose={closeDocumentPreview}
          onDownload={() => void downloadDocument(viewingDocument)}
          onRetry={() => void previewDocument(viewingDocument)}
          onOpenInNewTab={() => {
            if (documentBlobUrl) window.open(documentBlobUrl, "_blank", "noopener,noreferrer");
          }}
        />
      ) : null}
      <ConfirmDialog
        open={Boolean(rejectingDocument)}
        title="Reject document?"
        description={
          <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
            <p style={{ margin: 0 }}>
              {rejectingDocument
                ? `${rejectingDocument.employee.name} will be notified that "${rejectingDocument.title}" was rejected so they can upload it again.`
                : "The employee will be notified so they can upload the document again."}
            </p>
            <label style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
              <span>Reason for rejection</span>
              <textarea
                rows={3}
                value={documentRejectReason}
                maxLength={500}
                placeholder="e.g. Expired document, blurry text, incorrect file uploaded..."
                onChange={(event) => setDocumentRejectReason(event.target.value)}
              />
            </label>
          </div>
        }
        confirmLabel="Reject document"
        danger
        busy={Boolean(rejectingDocument && decidingDocumentId === rejectingDocument.id)}
        onClose={() => {
          if (!decidingDocumentId) {
            setRejectingDocument(null);
            setDocumentRejectReason("");
          }
        }}
        onConfirm={() => {
          if (rejectingDocument) {
            void decideDocument(
              rejectingDocument,
              "rejected",
              documentRejectReason.trim() || undefined,
            );
          }
        }}
      />
      <CsvExportDialog
        open={csvOpen}
        defaultName={`leave-export-${teamMonth}.csv`}
        busy={csvBusy}
        onClose={() => setCsvOpen(false)}
        onDownload={(fileName) => void exportCsv(fileName)}
      />
      <ConfirmDialog
        open={Boolean(rejectingProfileChange)}
        title="Reject Profile Change Request?"
        description={
          <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
            <p style={{ margin: 0 }}>
              {rejectingProfileChange
                ? `Are you sure you want to reject the profile change request for ${rejectingProfileChange.name}?`
                : "The employee will be notified that the profile change was rejected."}
            </p>
            <label style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
              <span className="profile-review-label">Reason for rejection (optional)</span>
              <textarea
                rows={3}
                value={profileChangeRejectReason}
                maxLength={500}
                placeholder="e.g. Incomplete address, invalid contact details..."
                onChange={(event) => setProfileChangeRejectReason(event.target.value)}
                className="profile-review-textarea"
              />
            </label>
          </div>
        }
        confirmLabel="Reject request"
        danger
        busy={Boolean(
          rejectingProfileChange && decidingProfileChangeId === rejectingProfileChange.id,
        )}
        onClose={() => {
          if (!decidingProfileChangeId) {
            setRejectingProfileChange(null);
            setProfileChangeRejectReason("");
          }
        }}
        onConfirm={() => {
          if (rejectingProfileChange) {
            void decideProfileChange(
              rejectingProfileChange,
              "rejected",
              profileChangeRejectReason.trim() || undefined,
            );
          }
        }}
      />
      {viewingProfileChange ? (
        <ProfileChangeReviewModal
          open={Boolean(viewingProfileChange)}
          request={viewingProfileChange}
          deciding={decidingProfileChangeId === viewingProfileChange.id}
          onClose={() => setViewingProfileChange(null)}
          onApprove={() => void decideProfileChange(viewingProfileChange, "approved")}
          onReject={(reason) => void decideProfileChange(viewingProfileChange, "rejected", reason)}
        />
      ) : null}
    </div>
  );
}
