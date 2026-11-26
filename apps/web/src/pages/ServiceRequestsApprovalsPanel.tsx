import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileCheck2,
  FileText,
  Paperclip,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  User,
  X,
  XCircle,
} from "lucide-react";
import { api, getToken } from "../lib/api";
import { readSessionItem, SESSION_ORG_KEY } from "../lib/session-store";
import { useAppSnackbar } from "../lib/app-snackbar";
import { formatDmy } from "../lib/dates";
import { downloadFromApi } from "../lib/payroll";
import { useResponsivePageSize } from "../lib/useResponsivePageSize";
import LoadingMark from "../ui/LoadingMark";
import { PersonAvatar } from "../ui/PersonAvatar";
import TablePagination from "../ui/TablePagination";

const formatUpdated = (date: Date | null) => {
  if (!date) return "just now";
  const seconds = Math.round((Date.now() - date.getTime()) / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
};

const authHeaders = () => {
  const token = getToken();
  const orgId = readSessionItem(SESSION_ORG_KEY);
  const headers: Record<string, string> = {};
  if (token) headers["Authorization"] = `Bearer ${token}`;
  if (orgId) headers["x-organization-id"] = orgId;
  return headers;
};

export type ServiceRequestApprovalItem = {
  id: string;
  reference: string;
  status: "pending" | "under_review" | "approved" | "rejected" | "withdrawn";
  category: "hr_admin" | "finance" | "forms" | "other";
  categoryLabel: string;
  requestTypeId: string;
  requestTypeName: string;
  responseDocumentRequired: boolean;
  details: string;
  addressedTo?: string | null;
  requiredBy?: string | null;
  financialYear?: string | null;
  submittedAt: string;
  updatedAt: string;
  ageDays: number;
  commentsCount: number;
  attachmentsCount: number;
  isSelfRequest: boolean;
  /** Open, and nobody but the entity admins can review it. */
  noReviewerConfigured?: boolean;
  employee: {
    membershipId: string;
    name: string;
    employeeNumber: string | null;
    department: string | null;
    designation: string | null;
  };
  assignedTo?: { name: string; membershipId: string | null } | null;
  decidedBy?: { name: string; userId: string | null } | null;
  decidedAt?: string | null;
  decisionReason?: string | null;
};

export type ServiceRequestApprovalDetail = {
  id: string;
  reference: string;
  category: "hr_admin" | "finance" | "forms" | "other";
  categoryLabel: string;
  status: "pending" | "under_review" | "approved" | "rejected" | "withdrawn";
  details: string;
  addressedTo?: string | null;
  requiredBy?: string | null;
  financialYear?: string | null;
  submittedAt: string;
  updatedAt: string;
  decidedAt?: string | null;
  decisionReason?: string | null;
  isSelfRequest: boolean;
  /** Open, and nobody but the entity admins can review it. */
  noReviewerConfigured?: boolean;
  canStartReview: boolean;
  canApprove: boolean;
  canReject: boolean;
  responseDocumentRequired: boolean;
  requestType: {
    id: string;
    name: string;
    category: string;
    description?: string | null;
    responseDocumentRequired: boolean;
    attachmentRequired: boolean;
  };
  employee: {
    membershipId: string;
    name: string;
    firstName?: string;
    lastName?: string;
    avatarUrl?: string | null;
    email: string;
    employeeNumber: string | null;
    department: string | null;
    designation: string | null;
    reportingManager?: string | null;
    joiningDate?: string | null;
    employmentStatus?: string | null;
  };
  assignedTo?: { membershipId: string | null; name: string } | null;
  decidedBy?: { userId: string | null; name: string } | null;
  attachments: Array<{
    id: string;
    fileName: string;
    mimeType: string;
    fileSize: number;
    kind: "submission" | "comment" | "response";
    downloadUrl: string;
    createdAt: string;
  }>;
  comments: Array<{
    id: string;
    authorName: string;
    body: string;
    createdAt: string;
    attachments: Array<{
      id: string;
      fileName: string;
      mimeType: string;
      fileSize: number;
      downloadUrl: string;
    }>;
  }>;
  timeline: Array<{
    id: string;
    action: string;
    actorName: string;
    fromStatus?: string | null;
    toStatus?: string | null;
    metadata?: string | null;
    createdAt: string;
  }>;
};

export default function ServiceRequestsApprovalsPanel({
  onCountChange,
  initialRequestId = null,
  employeeRecordPath,
}: {
  onCountChange?: (count: number) => void;
  /** Opens this request's detail on load, e.g. from a notification link. */
  initialRequestId?: string | null;
  /** Link to an employee's record; omitted when the viewer cannot open people records. */
  employeeRecordPath?: (membershipId: string) => string;
}) {
  const { showSuccess, showError } = useAppSnackbar();
  const downloadAttachment = (url: string, fileName: string) => {
    void downloadFromApi(url, fileName).catch((err: unknown) =>
      showError(err instanceof Error ? err.message : "Could not download the file."),
    );
  };

  // Filters
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("open");
  const [searchQuery, setSearchQuery] = useState("");
  const [assignedFilter, setAssignedFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [filterOptions, setFilterOptions] = useState<{
    requestTypes: Array<{ id: string; name: string }>;
    departments: Array<{ id: string; name: string }>;
  }>({ requestTypes: [], departments: [] });
  const [page, setPage] = useState(1);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const tableContainerRef = useRef<HTMLDivElement>(null);
  const limit = useResponsivePageSize({
    containerRef: tableContainerRef,
    measureKey: [
      categoryFilter,
      statusFilter,
      searchQuery,
      assignedFilter,
      typeFilter,
      departmentFilter,
      dateFrom,
      dateTo,
    ].join(":"),
  });

  // Data
  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<ServiceRequestApprovalItem[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  useEffect(() => {
    if (page > totalPages) setPage(Math.max(1, totalPages));
  }, [page, totalPages]);
  const [counts, setCounts] = useState({
    all: 0,
    hr_admin: 0,
    finance: 0,
    forms: 0,
    other: 0,
  });

  // Drawer / Detail
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(initialRequestId);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detail, setDetail] = useState<ServiceRequestApprovalDetail | null>(null);

  // Review actions
  const [startingReview, setStartingReview] = useState(false);
  const [showApproveModal, setShowApproveModal] = useState(false);
  const [showRejectModal, setShowRejectModal] = useState(false);
  const [approvalComment, setApprovalComment] = useState("");
  const [responseFile, setResponseFile] = useState<File | null>(null);
  const [approving, setApproving] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [rejecting, setRejecting] = useState(false);

  // Comment inside drawer
  const [commentText, setCommentText] = useState("");
  const [commentFiles, setCommentFiles] = useState<File[]>([]);
  const [submittingComment, setSubmittingComment] = useState(false);

  // Fetch list
  const fetchList = useCallback(async () => {
    setLoading(true);
    try {
      const q = new URLSearchParams();
      if (categoryFilter !== "all") q.set("category", categoryFilter);
      q.set("status", statusFilter);
      if (searchQuery.trim()) q.set("search", searchQuery.trim());
      if (assignedFilter !== "all") q.set("assignedTo", assignedFilter);
      if (typeFilter) q.set("requestTypeId", typeFilter);
      if (departmentFilter) q.set("departmentId", departmentFilter);
      if (dateFrom) q.set("from", dateFrom);
      if (dateTo) q.set("to", dateTo);
      q.set("page", String(page));
      q.set("limit", String(limit));

      const res = await api<{
        success: true;
        data: {
          items: ServiceRequestApprovalItem[];
          counts: { all: number; hr_admin: number; finance: number; forms: number; other: number };
          pagination: { page: number; limit: number; total: number; totalPages: number };
          filterOptions?: {
            requestTypes: Array<{ id: string; name: string }>;
            departments: Array<{ id: string; name: string }>;
          };
        };
      }>(`/api/org/approvals/service-requests?${q.toString()}`);

      setItems(res.data.items || []);
      if (res.data.filterOptions) setFilterOptions(res.data.filterOptions);
      setCounts(res.data.counts || { all: 0, hr_admin: 0, finance: 0, forms: 0, other: 0 });
      setTotalCount(res.data.pagination?.total || 0);
      setTotalPages(res.data.pagination?.totalPages || 1);
      onCountChange?.(res.data.counts?.all ?? 0);
    } catch (err: unknown) {
      showError(err instanceof Error ? err.message : "Failed to load requests.");
    } finally {
      setUpdatedAt(new Date());
      setLoading(false);
    }
  }, [
    categoryFilter,
    statusFilter,
    searchQuery,
    assignedFilter,
    typeFilter,
    departmentFilter,
    dateFrom,
    dateTo,
    page,
    limit,
    showError,
    onCountChange,
  ]);

  useEffect(() => {
    void fetchList();
  }, [fetchList]);

  // Load request detail
  const loadDetail = useCallback(
    async (id: string) => {
      setDetailLoading(true);
      try {
        const res = await api<{ success: true; data: ServiceRequestApprovalDetail }>(
          `/api/org/approvals/service-requests/${id}`,
        );
        setDetail(res.data);
      } catch (err: unknown) {
        showError(err instanceof Error ? err.message : "Failed to load request details.");
        setSelectedRequestId(null);
      } finally {
        setDetailLoading(false);
      }
    },
    [showError],
  );

  useEffect(() => {
    if (selectedRequestId) {
      void loadDetail(selectedRequestId);
    } else {
      setDetail(null);
    }
  }, [selectedRequestId, loadDetail]);

  // Start review
  const handleStartReview = async () => {
    if (!selectedRequestId) return;
    setStartingReview(true);
    try {
      await api(`/api/org/approvals/service-requests/${selectedRequestId}/start-review`, {
        method: "POST",
      });
      showSuccess("Review started.");
      void loadDetail(selectedRequestId);
      void fetchList();
    } catch (err: unknown) {
      showError(err instanceof Error ? err.message : "Failed to start review.");
    } finally {
      setStartingReview(false);
    }
  };

  // Approve request
  const handleApprove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRequestId || !detail) return;

    if (detail.responseDocumentRequired && !responseFile) {
      showError("Please upload the required response document.");
      return;
    }

    setApproving(true);
    try {
      const formData = new FormData();
      if (approvalComment.trim()) formData.append("comment", approvalComment.trim());
      if (responseFile) formData.append("file", responseFile);

      const res = await fetch(`/api/org/approvals/service-requests/${selectedRequestId}/approve`, {
        method: "POST",
        headers: authHeaders(),
        body: formData,
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.message || "Approval failed.");
      }

      showSuccess("Request approved successfully.");
      setShowApproveModal(false);
      setApprovalComment("");
      setResponseFile(null);
      void loadDetail(selectedRequestId);
      void fetchList();
    } catch (err: unknown) {
      showError(err instanceof Error ? err.message : "Failed to approve request.");
    } finally {
      setApproving(false);
    }
  };

  // Reject request
  const handleReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRequestId || !detail) return;

    if (!rejectReason.trim()) {
      showError("Rejection reason is required.");
      return;
    }

    setRejecting(true);
    try {
      await api(`/api/org/approvals/service-requests/${selectedRequestId}/reject`, {
        method: "POST",
        body: JSON.stringify({ reason: rejectReason.trim() }),
      });

      showSuccess("Request rejected.");
      setShowRejectModal(false);
      setRejectReason("");
      void loadDetail(selectedRequestId);
      void fetchList();
    } catch (err: unknown) {
      showError(err instanceof Error ? err.message : "Failed to reject request.");
    } finally {
      setRejecting(false);
    }
  };

  // Post comment
  const handlePostComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRequestId || !commentText.trim()) return;

    setSubmittingComment(true);
    try {
      const formData = new FormData();
      formData.append("body", commentText.trim());
      for (const file of commentFiles) {
        formData.append("files", file);
      }

      const res = await fetch(`/api/org/approvals/service-requests/${selectedRequestId}/comments`, {
        method: "POST",
        headers: authHeaders(),
        body: formData,
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.message || "Failed to post comment.");
      }

      setCommentText("");
      setCommentFiles([]);
      showSuccess("Comment posted.");
      void loadDetail(selectedRequestId);
    } catch (err: unknown) {
      showError(err instanceof Error ? err.message : "Failed to post comment.");
    } finally {
      setSubmittingComment(false);
    }
  };

  const getStatusClass = (status: string) => {
    switch (status) {
      case "pending":
        return "is-pending";
      case "under_review":
        return "is-review";
      case "approved":
        return "is-approved";
      case "rejected":
        return "is-rejected";
      case "withdrawn":
        return "is-withdrawn";
      default:
        return "";
    }
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case "approved":
        return <CheckCircle2 size={13} aria-hidden />;
      case "rejected":
        return <XCircle size={13} aria-hidden />;
      case "withdrawn":
        return <RotateCcw size={13} aria-hidden />;
      default:
        return <Clock size={13} aria-hidden />;
    }
  };

  const clearFilters = () => {
    setCategoryFilter("all");
    setStatusFilter("open");
    setSearchQuery("");
    setAssignedFilter("all");
    setTypeFilter("");
    setDepartmentFilter("");
    setDateFrom("");
    setDateTo("");
    setPage(1);
  };

  const categories = [
    { id: "all", label: "All Requests", count: counts.all },
    { id: "hr_admin", label: "HR Administration", count: counts.hr_admin },
    { id: "finance", label: "Finance", count: counts.finance },
    { id: "forms", label: "Forms", count: counts.forms },
    { id: "other", label: "Other", count: counts.other },
  ] as const;

  return (
    <div className="sra-workspace">
      <aside className="sra-rail">
        <div className="sra-rail-head">
          <h2>Filter requests</h2>
        </div>
        <div className="sra-category-list" role="group" aria-label="Request category">
          {categories.map((category) => (
            <button
              key={category.id}
              type="button"
              className={`sra-cat-pill${categoryFilter === category.id ? " is-active" : ""}`}
              onClick={() => {
                setCategoryFilter(category.id);
                setPage(1);
              }}
            >
              <span>{category.label}</span>
              <span className="sra-cat-count">({category.count})</span>
            </button>
          ))}
        </div>
        <div className="sra-fields">
          <div className="sra-primary-filters">
            <label className="sra-field">
              <span>Search</span>
              <div className="la-search-wrap sra-search">
                <Search size={16} className="la-search-icon" aria-hidden />
                <input
                  type="search"
                  placeholder="Search by reference, employee name"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setPage(1);
                  }}
                />
              </div>
            </label>
            <label className="sra-field">
              <span>From date</span>
              <input
                type="date"
                value={dateFrom}
                max={dateTo || undefined}
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  setPage(1);
                }}
                className="sra-date"
                aria-label="Submitted from date"
              />
            </label>
            <label className="sra-field">
              <span>To date</span>
              <input
                type="date"
                value={dateTo}
                min={dateFrom || undefined}
                onChange={(e) => {
                  setDateTo(e.target.value);
                  setPage(1);
                }}
                className="sra-date"
                aria-label="Submitted to date"
              />
            </label>
            <button type="button" className="sra-clear sra-clear-filters" onClick={clearFilters}>
              <RotateCcw size={14} aria-hidden />
              Clear filters
            </button>
          </div>

          <div className="sra-secondary-filters">
            <label className="sra-field">
              <span>Request type</span>
              <div className="la-select-wrap sra-select">
                <select
                  value={typeFilter}
                  onChange={(e) => {
                    setTypeFilter(e.target.value);
                    setPage(1);
                  }}
                  aria-label="Filter by request type"
                >
                  <option value="">All Request Types</option>
                  {filterOptions.requestTypes.map((type) => (
                    <option key={type.id} value={type.id}>
                      {type.name}
                    </option>
                  ))}
                </select>
              </div>
            </label>
            <label className="sra-field">
              <span>Department</span>
              <div className="la-select-wrap sra-select">
                <select
                  value={departmentFilter}
                  onChange={(e) => {
                    setDepartmentFilter(e.target.value);
                    setPage(1);
                  }}
                  aria-label="Filter by department"
                >
                  <option value="">All Departments</option>
                  {filterOptions.departments.map((department) => (
                    <option key={department.id} value={department.id}>
                      {department.name}
                    </option>
                  ))}
                </select>
              </div>
            </label>
            <label className="sra-field">
              <span>Status</span>
              <div className="la-select-wrap sra-select">
                <select
                  value={statusFilter}
                  onChange={(e) => {
                    setStatusFilter(e.target.value);
                    setPage(1);
                  }}
                  aria-label="Filter by status"
                >
                  <option value="open">Open (Pending & Review)</option>
                  <option value="all">All Statuses</option>
                  <option value="pending">Pending</option>
                  <option value="under_review">Under Review</option>
                  <option value="approved">Approved</option>
                  <option value="rejected">Rejected</option>
                  <option value="withdrawn">Withdrawn</option>
                </select>
              </div>
            </label>
            <label className="sra-field">
              <span>Assignee</span>
              <div className="la-select-wrap sra-select">
                <select
                  value={assignedFilter}
                  onChange={(e) => {
                    setAssignedFilter(e.target.value);
                    setPage(1);
                  }}
                  aria-label="Filter by assignee"
                >
                  <option value="all">All Assignees</option>
                  <option value="me">Assigned to Me</option>
                  <option value="unassigned">Unassigned</option>
                </select>
              </div>
            </label>
          </div>
        </div>
      </aside>

      <section className="sra-queue">
        <div className="sra-queue-head">
          <div>
            <h2>Service requests</h2>
            <p>{loading ? "Loading…" : `${totalCount} result${totalCount === 1 ? "" : "s"}`}</p>
          </div>
        </div>
        {loading ? (
          <LoadingMark label="Loading service requests..." />
        ) : items.length ? (
          <div ref={tableContainerRef} className="data-table-wrap sra-table-wrap">
            <table className="data-table la-table sra-table">
              <thead>
                <tr>
                  <th>Reference</th>
                  <th>Employee</th>
                  <th>Category</th>
                  <th>Request Type</th>
                  <th>Submitted</th>
                  <th>Status</th>
                  <th>Assigned To</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {items.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <button
                        type="button"
                        className="sra-ref-btn"
                        onClick={() => setSelectedRequestId(row.id)}
                      >
                        {row.reference}
                      </button>
                    </td>
                    <td>
                      <div className="la-employee-cell">
                        <strong className="la-employee-name">{row.employee.name}</strong>
                        <span className="la-employee-dept">
                          {row.employee.employeeNumber ? `${row.employee.employeeNumber} · ` : ""}
                          {row.employee.department || "No department"}
                        </span>
                      </div>
                    </td>
                    <td>
                      <span className="mr-cat-tag">{row.categoryLabel}</span>
                    </td>
                    <td>
                      <div className="sra-type-cell">
                        <strong>{row.requestTypeName}</strong>
                        {row.responseDocumentRequired ? (
                          <span className="sra-resp-badge">Response Doc Required</span>
                        ) : null}
                        {row.noReviewerConfigured ? (
                          <span className="sra-no-reviewer-badge">No reviewer configured</span>
                        ) : null}
                      </div>
                    </td>
                    <td>
                      <div className="sra-date-cell">
                        <span>{formatDmy(row.submittedAt)}</span>
                        <small className="muted">
                          {row.ageDays === 0 ? "Today" : `${row.ageDays}d ago`}
                        </small>
                      </div>
                    </td>
                    <td>
                      <span className={`mr-status-pill ${getStatusClass(row.status)}`}>
                        {getStatusIcon(row.status)}
                        <span>
                          {row.status.charAt(0).toUpperCase() +
                            row.status.slice(1).replace("_", " ")}
                        </span>
                      </span>
                    </td>
                    <td>
                      <span className={row.assignedTo ? "sra-assignee" : "muted"}>
                        {row.assignedTo ? row.assignedTo.name : "Unassigned"}
                      </span>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="la-action-btn is-review-view"
                        onClick={() => setSelectedRequestId(row.id)}
                        title="Review request"
                      >
                        <Eye size={14} aria-hidden />
                        <span>Review</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {/* Pagination */}
            <TablePagination
              page={page}
              pageSize={limit}
              totalItems={totalCount}
              totalPages={totalPages}
              onPageChange={setPage}
              itemLabel="requests"
              className="sra-foot"
            />
          </div>
        ) : (
          <div className="la-empty-state sra-empty">
            <span className="sra-empty-icon" aria-hidden>
              <FileCheck2 size={22} />
            </span>
            <strong className="la-empty-title">
              {statusFilter === "open" ? "All caught up!" : "No service requests found"}
            </strong>
            <p className="la-empty-message">
              {statusFilter === "open"
                ? "There are no pending service requests waiting for review in this category."
                : "No requests match the selected filters."}
            </p>
          </div>
        )}
        <div className="sra-updated">
          <RefreshCw size={14} aria-hidden />
          <span>Last updated {formatUpdated(updatedAt)}</span>
        </div>
      </section>

      {/* Slide-over Detail / Review Drawer */}
      {selectedRequestId && (
        <div className="mr-drawer-backdrop" onClick={() => setSelectedRequestId(null)}>
          <div
            className="mr-drawer sra-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Service request review"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mr-drawer-header">
              <div className="mr-drawer-title-group">
                <span className="mr-drawer-ref">{detail?.reference || selectedRequestId}</span>
                <h2 className="mr-drawer-title">
                  {detail?.requestType?.name || "Service Request"}
                </h2>
                {detail ? (
                  <span className={`mr-status-pill ${getStatusClass(detail.status)}`}>
                    {getStatusIcon(detail.status)}
                    <span>
                      {detail.status.charAt(0).toUpperCase() +
                        detail.status.slice(1).replace("_", " ")}
                    </span>
                  </span>
                ) : null}
              </div>
              <button
                type="button"
                className="mr-drawer-close"
                onClick={() => setSelectedRequestId(null)}
                aria-label="Close"
              >
                <X size={20} aria-hidden />
              </button>
            </div>

            <div className="mr-drawer-body">
              {detailLoading ? (
                <LoadingMark label="Loading review details..." />
              ) : detail ? (
                <>
                  {detail.noReviewerConfigured ? (
                    <div className="sra-self-warning is-info" role="status">
                      <AlertCircle size={18} aria-hidden />
                      <div>
                        <strong>No reviewer configured</strong>
                        <p>
                          Nobody besides entity admins can review this category for this employee.
                          Grant the review permission to a job role to route requests like this.
                        </p>
                      </div>
                    </div>
                  ) : null}

                  {/* Self-approval Warning */}
                  {detail.isSelfRequest ? (
                    <div className="sra-self-warning" role="alert">
                      <AlertCircle size={18} aria-hidden />
                      <div>
                        <strong>Self-Approval Restricted</strong>
                        <p>
                          You are the requester. In compliance with internal policy, you cannot
                          approve or reject your own request.
                        </p>
                      </div>
                    </div>
                  ) : null}

                  {/* Employee Summary Card */}
                  <div className="mr-detail-section sra-employee-summary">
                    <h3 className="mr-section-title">
                      <User size={16} aria-hidden />
                      <span>Employee Details</span>
                    </h3>
                    <div className="sra-emp-identity">
                      <PersonAvatar
                        firstName={detail.employee.firstName}
                        lastName={detail.employee.lastName}
                        email={detail.employee.email}
                        avatarUrl={detail.employee.avatarUrl}
                        size="md"
                      />
                      <div className="sra-emp-identity-copy">
                        <strong>{detail.employee.name}</strong>
                        <span>{detail.employee.email}</span>
                      </div>
                      {employeeRecordPath ? (
                        <Link
                          className="btn-secondary sra-emp-record-link"
                          to={employeeRecordPath(detail.employee.membershipId)}
                        >
                          Open employee record
                        </Link>
                      ) : null}
                    </div>
                    <div className="sra-emp-grid">
                      <div className="sra-emp-field">
                        <span className="sra-label">Name</span>
                        <strong>{detail.employee.name}</strong>
                      </div>
                      <div className="sra-emp-field">
                        <span className="sra-label">Employee ID</span>
                        <span>{detail.employee.employeeNumber || "—"}</span>
                      </div>
                      <div className="sra-emp-field">
                        <span className="sra-label">Department</span>
                        <span>{detail.employee.department || "—"}</span>
                      </div>
                      <div className="sra-emp-field">
                        <span className="sra-label">Designation</span>
                        <span>{detail.employee.designation || "—"}</span>
                      </div>
                      <div className="sra-emp-field">
                        <span className="sra-label">Reporting Manager</span>
                        <span>{detail.employee.reportingManager || "—"}</span>
                      </div>
                      <div className="sra-emp-field">
                        <span className="sra-label">Joined</span>
                        <span>
                          {detail.employee.joiningDate
                            ? formatDmy(detail.employee.joiningDate)
                            : "—"}
                        </span>
                      </div>
                      <div className="sra-emp-field">
                        <span className="sra-label">Employment Status</span>
                        <span className="sra-status-text">
                          {detail.employee.employmentStatus === "exited"
                            ? "Exited"
                            : detail.employee.employmentStatus || "Active"}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Request Information */}
                  <div className="mr-detail-section">
                    <h3 className="mr-section-title">Request Information</h3>
                    <div className="mr-meta-grid">
                      <div className="mr-meta-item">
                        <span className="mr-meta-label">Category</span>
                        <span className="mr-meta-value">{detail.categoryLabel}</span>
                      </div>
                      <div className="mr-meta-item">
                        <span className="mr-meta-label">Submitted On</span>
                        <span className="mr-meta-value">{formatDmy(detail.submittedAt)}</span>
                      </div>
                      {detail.addressedTo ? (
                        <div className="mr-meta-item">
                          <span className="mr-meta-label">Addressed To</span>
                          <span className="mr-meta-value">{detail.addressedTo}</span>
                        </div>
                      ) : null}
                      {detail.requiredBy ? (
                        <div className="mr-meta-item">
                          <span className="mr-meta-label">Required By</span>
                          <span className="mr-meta-value">{formatDmy(detail.requiredBy)}</span>
                        </div>
                      ) : null}
                      {detail.financialYear ? (
                        <div className="mr-meta-item">
                          <span className="mr-meta-label">Financial Year</span>
                          <span className="mr-meta-value">{detail.financialYear}</span>
                        </div>
                      ) : null}
                      <div className="mr-meta-item">
                        <span className="mr-meta-label">Assigned To</span>
                        <span className="mr-meta-value">
                          {detail.assignedTo ? detail.assignedTo.name : "Unassigned"}
                        </span>
                      </div>
                    </div>

                    <div className="mr-purpose-wrap">
                      <span className="mr-meta-label">Details / Purpose</span>
                      <p className="mr-purpose-text">{detail.details}</p>
                    </div>
                  </div>

                  {/* Submitted Attachments */}
                  {detail.attachments.filter((a) => a.kind === "submission").length > 0 && (
                    <div className="mr-detail-section">
                      <h3 className="mr-section-title">
                        <Paperclip size={16} aria-hidden />
                        <span>Submitted Attachments</span>
                      </h3>
                      <ul className="mr-attachment-list">
                        {detail.attachments
                          .filter((a) => a.kind === "submission")
                          .map((att) => (
                            <li key={att.id} className="mr-attachment-item">
                              <div className="mr-att-info">
                                <FileText size={16} className="mr-att-icon" aria-hidden />
                                <div>
                                  <span className="mr-att-name">{att.fileName}</span>
                                  <span className="mr-att-size">
                                    {(att.fileSize / 1024).toFixed(1)} KB
                                  </span>
                                </div>
                              </div>
                              <button
                                type="button"
                                className="mr-att-download"
                                title="Download attachment"
                                onClick={() => downloadAttachment(att.downloadUrl, att.fileName)}
                              >
                                <Download size={15} aria-hidden />
                                <span>Download</span>
                              </button>
                            </li>
                          ))}
                      </ul>
                    </div>
                  )}

                  {/* Response Document (if approved) */}
                  {detail.attachments.filter((a) => a.kind === "response").length > 0 && (
                    <div className="mr-detail-section sra-response-doc-section">
                      <h3 className="mr-section-title">
                        <FileCheck2 size={16} className="text-success" aria-hidden />
                        <span>Issued Response Document</span>
                      </h3>
                      <ul className="mr-attachment-list">
                        {detail.attachments
                          .filter((a) => a.kind === "response")
                          .map((att) => (
                            <li key={att.id} className="mr-attachment-item is-response">
                              <div className="mr-att-info">
                                <FileCheck2
                                  size={16}
                                  className="mr-att-icon text-success"
                                  aria-hidden
                                />
                                <div>
                                  <strong className="mr-att-name">{att.fileName}</strong>
                                  <span className="mr-att-size">
                                    {(att.fileSize / 1024).toFixed(1)} KB
                                  </span>
                                </div>
                              </div>
                              <button
                                type="button"
                                className="btn-secondary mr-att-download"
                                onClick={() => downloadAttachment(att.downloadUrl, att.fileName)}
                              >
                                <Download size={15} aria-hidden />
                                <span>Download Document</span>
                              </button>
                            </li>
                          ))}
                      </ul>
                    </div>
                  )}

                  {/* Rejection Reason (if rejected) */}
                  {detail.status === "rejected" && detail.decisionReason && (
                    <div className="mr-detail-section mr-rejection-callout">
                      <div className="mr-rejection-head">
                        <AlertCircle size={18} aria-hidden />
                        <strong>Rejection Reason</strong>
                      </div>
                      <p className="mr-rejection-body">{detail.decisionReason}</p>
                      {detail.decidedBy ? (
                        <span className="mr-rejection-actor">
                          Decided by {detail.decidedBy.name}{" "}
                          {detail.decidedAt ? `on ${formatDmy(detail.decidedAt)}` : ""}
                        </span>
                      ) : null}
                    </div>
                  )}

                  {/* Review Actions Bar */}
                  {(detail.canStartReview || detail.canApprove || detail.canReject) && (
                    <div className="mr-detail-section sra-actions-box">
                      <h3 className="mr-section-title">Review Decision</h3>

                      <div className="sra-action-buttons-row">
                        {detail.canStartReview && (
                          <button
                            type="button"
                            className="btn-secondary sra-start-review-btn"
                            disabled={startingReview}
                            onClick={handleStartReview}
                          >
                            <Clock size={16} aria-hidden />
                            <span>{startingReview ? "Assigning..." : "Start Review"}</span>
                          </button>
                        )}

                        {detail.canApprove && (
                          <button
                            type="button"
                            className="btn-primary sra-approve-btn"
                            onClick={() => setShowApproveModal(true)}
                          >
                            <Check size={16} aria-hidden />
                            <span>Approve Request</span>
                          </button>
                        )}

                        {detail.canReject && (
                          <button
                            type="button"
                            className="btn-secondary is-danger sra-reject-btn"
                            onClick={() => setShowRejectModal(true)}
                          >
                            <X size={16} aria-hidden />
                            <span>Reject</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Timeline */}
                  <div className="mr-detail-section">
                    <h3 className="mr-section-title">
                      <Clock size={16} aria-hidden />
                      <span>Request History</span>
                    </h3>
                    <div className="mr-timeline">
                      {detail.timeline.map((evt) => (
                        <div key={evt.id} className="mr-timeline-item">
                          <div className="mr-timeline-bullet" />
                          <div className="mr-timeline-content">
                            <strong className="mr-timeline-title">
                              {evt.action.replace("_", " ").toUpperCase()}
                            </strong>
                            <span className="mr-timeline-actor">by {evt.actorName}</span>
                            <span className="mr-timeline-date">{formatDmy(evt.createdAt)}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Comments Thread */}
                  <div className="mr-detail-section">
                    <h3 className="mr-section-title">Comments & Messages</h3>

                    <div className="mr-comments-thread">
                      {detail.comments.length ? (
                        detail.comments.map((c) => (
                          <div key={c.id} className="mr-comment-bubble">
                            <div className="mr-comment-head">
                              <strong>{c.authorName}</strong>
                              <span className="muted">{formatDmy(c.createdAt)}</span>
                            </div>
                            <p className="mr-comment-body">{c.body}</p>
                            {c.attachments && c.attachments.length > 0 && (
                              <ul className="mr-comment-attachments">
                                {c.attachments.map((att) => (
                                  <li key={att.id}>
                                    <button
                                      type="button"
                                      className="mr-comment-att-link"
                                      onClick={() =>
                                        downloadAttachment(att.downloadUrl, att.fileName)
                                      }
                                    >
                                      <Paperclip size={12} aria-hidden />
                                      <span>{att.fileName}</span>
                                    </button>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        ))
                      ) : (
                        <p className="muted">No comments yet.</p>
                      )}
                    </div>

                    {/* Post Comment Form */}
                    {detail.status !== "withdrawn" && (
                      <form onSubmit={handlePostComment} className="mr-comment-form">
                        <textarea
                          placeholder="Type a comment or instruction for the employee..."
                          value={commentText}
                          onChange={(e) => setCommentText(e.target.value)}
                          rows={2}
                          className="mr-comment-input"
                          required
                        />
                        <div className="mr-comment-actions">
                          <label className="mr-file-label" title="Attach file">
                            <Paperclip size={16} aria-hidden />
                            <input
                              type="file"
                              multiple
                              style={{ display: "none" }}
                              onChange={(e) => {
                                if (e.target.files) {
                                  setCommentFiles(Array.from(e.target.files));
                                }
                              }}
                            />
                            <span>
                              {commentFiles.length ? `${commentFiles.length} file(s)` : "Attach"}
                            </span>
                          </label>
                          <button
                            type="submit"
                            className="btn-primary mr-comment-submit"
                            disabled={submittingComment || !commentText.trim()}
                          >
                            <Send size={14} aria-hidden />
                            <span>{submittingComment ? "Sending..." : "Send"}</span>
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                </>
              ) : null}
            </div>
          </div>
        </div>
      )}

      {/* Approve Decision Modal */}
      {showApproveModal && detail && (
        <div className="mr-modal-backdrop" onClick={() => setShowApproveModal(false)}>
          <div
            className="mr-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Approve service request"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mr-modal-header">
              <h2>Approve Request: {detail.reference}</h2>
              <button
                type="button"
                className="mr-modal-close"
                onClick={() => setShowApproveModal(false)}
                aria-label="Close"
              >
                <X size={20} aria-hidden />
              </button>
            </div>

            <form onSubmit={handleApprove} className="mr-modal-form">
              {detail.responseDocumentRequired ? (
                <div className="mr-form-group">
                  <label htmlFor="response-file-input">
                    Response Document *
                    <small className="muted" style={{ display: "block", marginTop: "0.2rem" }}>
                      This request type requires an issued document (letter, certificate, Form 16,
                      etc.) to be provided to the employee.
                    </small>
                  </label>
                  <input
                    id="response-file-input"
                    type="file"
                    className="mr-form-input"
                    accept=".pdf,.docx,.jpg,.jpeg,.png"
                    onChange={(e) => {
                      if (e.target.files?.[0]) setResponseFile(e.target.files[0]);
                    }}
                    required
                  />
                </div>
              ) : null}

              <div className="mr-form-group">
                <label htmlFor="approve-comment">Note for Employee (Optional)</label>
                <textarea
                  id="approve-comment"
                  className="mr-form-textarea"
                  placeholder="e.g. Please find your signed document attached."
                  value={approvalComment}
                  onChange={(e) => setApprovalComment(e.target.value)}
                  rows={3}
                />
              </div>

              <div className="mr-modal-actions">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setShowApproveModal(false)}
                  disabled={approving}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn-primary sra-confirm-approve"
                  disabled={approving || (detail.responseDocumentRequired && !responseFile)}
                >
                  {approving ? "Approving..." : "Confirm & Issue Approval"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reject Decision Modal */}
      {showRejectModal && detail && (
        <div className="mr-modal-backdrop" onClick={() => setShowRejectModal(false)}>
          <div
            className="mr-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Reject service request"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mr-modal-header">
              <h2>Reject Request: {detail.reference}</h2>
              <button
                type="button"
                className="mr-modal-close"
                onClick={() => setShowRejectModal(false)}
                aria-label="Close"
              >
                <X size={20} aria-hidden />
              </button>
            </div>

            <form onSubmit={handleReject} className="mr-modal-form">
              <div className="mr-form-group">
                <label htmlFor="reject-reason-input">Rejection Reason *</label>
                <textarea
                  id="reject-reason-input"
                  className="mr-form-textarea"
                  placeholder="Specify why this request cannot be approved (required)..."
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  rows={4}
                  required
                />
              </div>

              <div className="mr-modal-actions">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setShowRejectModal(false)}
                  disabled={rejecting}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn-secondary is-danger"
                  disabled={rejecting || !rejectReason.trim()}
                >
                  {rejecting ? "Rejecting..." : "Confirm Rejection"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
