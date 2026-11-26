import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Clock,
  Download,
  Eye,
  FileCheck2,
  FileText,
  FileUp,
  LogOut,
  Paperclip,
  Plus,
  Receipt,
  RotateCcw,
  RotateCw,
  Search,
  Send,
  Stethoscope,
  Trash2,
  User,
  X,
  XCircle,
} from "lucide-react";
import { api, getToken } from "../lib/api";
import { readSessionItem, SESSION_ORG_KEY } from "../lib/session-store";
import { useAppSnackbar } from "../lib/app-snackbar";
import { formatDmy } from "../lib/dates";
import { markMyRequestSeen } from "../lib/my-requests";
import { downloadFromApi } from "../lib/payroll";
import { useResponsivePageSize } from "../lib/useResponsivePageSize";
import type {
  EmployeeRequestDetail,
  EmployeeRequestTypeCatalogItem,
  UnifiedMyRequestItem,
} from "../lib/types";
import LoadingMark from "../ui/LoadingMark";
import Select from "../ui/Select";
import TablePagination from "../ui/TablePagination";

const authHeaders = () => {
  const token = getToken();
  const orgId = readSessionItem(SESSION_ORG_KEY);
  const headers: Record<string, string> = {};
  if (token) headers["Authorization"] = `Bearer ${token}`;
  if (orgId) headers["x-organization-id"] = orgId;
  return headers;
};

const CATEGORY_NAMES: Record<string, string> = {
  all: "All Categories",
  hr_admin: "HR Administration",
  finance: "Finance",
  forms: "Forms",
  document_review: "Document Review",
  leave: "Leave",
  comp_off: "Comp Off",
  regularization: "Attendance Regularization",
  reimbursement: "Reimbursement",
  profile_change: "Profile Change",
  resignation: "Resignation",
  other: "Other",
};

const FY_OPTIONS = ["2025-26", "2024-25", "2023-24", "2022-23"];

export default function OrgMyRequestsPage({
  permissions: _permissions = [],
}: {
  permissions?: string[];
}) {
  const { showSuccess, showError } = useAppSnackbar();
  const downloadAttachment = (url: string, fileName: string) => {
    void downloadFromApi(url, fileName).catch((err: unknown) =>
      showError(err instanceof Error ? err.message : "Could not download the file."),
    );
  };
  const [searchParams, setSearchParams] = useSearchParams();

  // Filters & pagination
  const [statusTab, setStatusTab] = useState<string>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(1);
  const tableContainerRef = useRef<HTMLDivElement>(null);
  const [loadedLimit, setLoadedLimit] = useState<number | null>(null);
  const [pageSizeSettled, setPageSizeSettled] = useState(false);
  const handlePageSizeMeasure = useCallback(
    (measuredPageSize: number) => {
      if (loadedLimit !== null && measuredPageSize === loadedLimit) {
        setPageSizeSettled(true);
      }
    },
    [loadedLimit],
  );
  // Data
  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<UnifiedMyRequestItem[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const limit = useResponsivePageSize({
    containerRef: tableContainerRef,
    measureKey: items,
    onMeasure: handlePageSizeMeasure,
    lockRowHeightAfterFirstMeasure: true,
  });
  useEffect(() => {
    if (page > totalPages) setPage(Math.max(1, totalPages));
  }, [page, totalPages]);
  const [counts, setCounts] = useState({
    all: 0,
    open: 0,
    approved: 0,
    rejected: 0,
    withdrawn: 0,
  });

  // Catalog
  const [catalog, setCatalog] = useState<EmployeeRequestTypeCatalogItem[]>([]);

  // Selected request detail drawer (for service requests) & summary modal (for other request types)
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(() =>
    searchParams.get("id"),
  );
  const [selectedSummaryItem, setSelectedSummaryItem] = useState<UnifiedMyRequestItem | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [requestDetail, setRequestDetail] = useState<EmployeeRequestDetail | null>(null);

  // New Request Modal state
  const [isNewModalOpen, setIsNewModalOpen] = useState(false);
  const [attachmentsExpanded, setAttachmentsExpanded] = useState(true);
  const [previewFile, setPreviewFile] = useState<{
    file: File;
    url: string;
    kind: "image" | "pdf" | "unsupported";
  } | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [newCategory, setNewCategory] = useState<"hr_admin" | "finance" | "forms" | "other">(
    "hr_admin",
  );
  const [selectedTypeId, setSelectedTypeId] = useState<string>("");
  const [detailsText, setDetailsText] = useState("");
  const [addressedToText, setAddressedToText] = useState("");
  const [requiredByDate, setRequiredByDate] = useState("");
  const [financialYearVal, setFinancialYearVal] = useState("2024-25");
  const [filesToUpload, setFilesToUpload] = useState<File[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [form16PublishedId, setForm16PublishedId] = useState<string | null>(null);
  const [duplicateOpenError, setDuplicateOpenError] = useState<{
    message: string;
    existingId: string;
    existingReference: string;
  } | null>(null);

  // Re-upload Modal state
  const [isReuploadModalOpen, setIsReuploadModalOpen] = useState(false);
  const [documentToReupload, setDocumentToReupload] = useState<{
    id: string;
    title: string;
    reason?: string | null;
  } | null>(null);
  const [reuploadFile, setReuploadFile] = useState<File | null>(null);
  const [reuploading, setReuploading] = useState(false);

  // Comment state inside drawer
  const [commentText, setCommentText] = useState("");
  const [commentFiles, setCommentFiles] = useState<File[]>([]);
  const [submittingComment, setSubmittingComment] = useState(false);

  // Withdraw state
  const [withdrawing, setWithdrawing] = useState(false);
  const [withdrawTarget, setWithdrawTarget] = useState<{ id: string; sourceType?: string } | null>(
    null,
  );

  // Load catalog on mount
  useEffect(() => {
    let cancelled = false;
    api<{ success: true; data: EmployeeRequestTypeCatalogItem[] }>("/api/org/my-requests/catalog")
      .then((res) => {
        if (!cancelled && res.data) {
          setCatalog(res.data);
          const firstInCat = res.data.find((t) => t.category === "hr_admin");
          if (firstInCat) setSelectedTypeId(firstInCat.id);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!isNewModalOpen) return;
    api<{ success: true; data: EmployeeRequestTypeCatalogItem[] }>("/api/org/my-requests/catalog")
      .then((res) => {
        if (res.data) setCatalog(res.data);
      })
      .catch(() => {});
  }, [isNewModalOpen]);

  // Fetch unified requests list
  const fetchRequests = useCallback(async () => {
    setLoading(true);
    setPageSizeSettled(false);
    try {
      const q = new URLSearchParams();
      if (statusTab !== "all") q.set("status", statusTab);
      if (categoryFilter !== "all") q.set("category", categoryFilter);
      if (searchQuery.trim()) q.set("search", searchQuery.trim());
      if (dateFrom) q.set("from", dateFrom);
      if (dateTo) q.set("to", dateTo);
      q.set("page", String(page));
      q.set("limit", String(limit));

      const res = await api<{
        success: true;
        data: {
          items: UnifiedMyRequestItem[];
          total: number;
          totalPages: number;
          counts: {
            all: number;
            open: number;
            approved: number;
            rejected: number;
            withdrawn: number;
          };
        };
      }>(`/api/org/my-requests?${q.toString()}`);

      setLoadedLimit(limit);
      setItems(res.data.items);
      if (res.data.items.length === 0) setPageSizeSettled(true);
      setTotalCount(res.data.total || 0);
      setTotalPages(res.data.totalPages || 1);
      setCounts(res.data.counts);
    } catch (err: unknown) {
      setPageSizeSettled(true);
      showError(err instanceof Error ? err.message : "Failed to load requests.");
    } finally {
      setLoading(false);
    }
  }, [statusTab, categoryFilter, searchQuery, dateFrom, dateTo, page, limit, showError]);

  useEffect(() => {
    void fetchRequests();
  }, [fetchRequests]);

  // Load request detail when drawer opens
  useEffect(() => {
    if (!selectedRequestId) {
      setRequestDetail(null);
      return;
    }
    // If it's a service request ID (UUID)
    if (
      selectedRequestId.startsWith("leave_") ||
      selectedRequestId.startsWith("comp_off_") ||
      selectedRequestId.startsWith("reg_") ||
      selectedRequestId.startsWith("doc_") ||
      selectedRequestId.startsWith("prof_") ||
      selectedRequestId.startsWith("rmb_") ||
      selectedRequestId.startsWith("exit_") ||
      selectedRequestId.startsWith("tax_")
    ) {
      return;
    }

    let cancelled = false;
    setDetailLoading(true);
    api<{ success: true; data: EmployeeRequestDetail }>(`/api/org/my-requests/${selectedRequestId}`)
      .then((res) => {
        if (cancelled) return;
        setRequestDetail(res.data);
        void markMyRequestSeen("service_request", res.data.id).catch(() => undefined);
      })
      .catch((err) => {
        if (!cancelled) {
          showError(err instanceof Error ? err.message : "Failed to load request detail.");
          setSelectedRequestId(null);
          const next = new URLSearchParams(searchParams);
          next.delete("id");
          setSearchParams(next, { replace: true });
        }
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedRequestId, searchParams, setSearchParams, showError]);

  // Handle open request detail
  const handleOpenDetail = (item: UnifiedMyRequestItem) => {
    if (item.sourceType === "profile_change" || item.sourceType === "document") {
      void markMyRequestSeen(item.sourceType, item.sourceId).catch(() => undefined);
    }
    if (item.sourceType !== "service_request") {
      setSelectedSummaryItem(item);
      return;
    }
    setSelectedRequestId(item.id);
    const next = new URLSearchParams(searchParams);
    next.set("id", item.id);
    setSearchParams(next, { replace: true });
  };

  const handleCloseDetail = () => {
    setSelectedRequestId(null);
    setRequestDetail(null);
    const next = new URLSearchParams(searchParams);
    next.delete("id");
    setSearchParams(next, { replace: true });
  };

  // Open withdraw confirmation modal
  const handleWithdraw = (id: string, sourceType?: string) => {
    setWithdrawTarget({ id, sourceType });
  };

  // Execute withdraw after confirmation
  const confirmWithdraw = async () => {
    if (!withdrawTarget) return;
    const { id, sourceType } = withdrawTarget;
    setWithdrawing(true);
    try {
      if (sourceType === "leave") {
        await api(`/api/org/leave/requests/${id}/cancel`, {
          method: "POST",
          body: JSON.stringify({ cancelReason: "Withdrawn by employee" }),
        });
      } else if (sourceType === "comp_off") {
        await api(`/api/org/leave/comp-off/requests/${id}/cancel`, { method: "POST" });
      } else if (sourceType === "reimbursement") {
        await api(`/api/org/payroll/reimbursements/me/claims/${id}/withdraw`, { method: "POST" });
      } else {
        await api(`/api/org/my-requests/${id}/withdraw`, { method: "POST" });
      }
      showSuccess("Request has been withdrawn.");
      setWithdrawTarget(null);
      void fetchRequests();
      if (requestDetail?.id === id) {
        setRequestDetail((prev) => (prev ? { ...prev, status: "withdrawn" } : null));
      }
    } catch (err: unknown) {
      showError(err instanceof Error ? err.message : "Failed to withdraw request.");
    } finally {
      setWithdrawing(false);
    }
  };

  // Submit comment inside drawer
  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentText.trim() && !commentFiles.length) return;
    if (!requestDetail) return;

    setSubmittingComment(true);
    try {
      const formData = new FormData();
      formData.append("body", commentText.trim());
      for (const file of commentFiles) {
        formData.append("attachments", file);
      }

      const res = await fetch(`/api/org/my-requests/${requestDetail.id}/comments`, {
        method: "POST",
        headers: authHeaders(),
        body: formData,
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || "Failed to post comment.");
      }

      setCommentText("");
      setCommentFiles([]);
      showSuccess("Comment added.");
      // Reload detail
      const updated = await api<{ success: true; data: EmployeeRequestDetail }>(
        `/api/org/my-requests/${requestDetail.id}`,
      );
      setRequestDetail(updated.data);
      void fetchRequests();
    } catch (err: unknown) {
      showError(err instanceof Error ? err.message : "Failed to post comment.");
    } finally {
      setSubmittingComment(false);
    }
  };

  // Handle re-upload of rejected document
  const handleReuploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!documentToReupload || !reuploadFile) return;

    setReuploading(true);
    try {
      const formData = new FormData();
      formData.append("file", reuploadFile);

      const res = await fetch(`/api/org/my-requests/documents/${documentToReupload.id}/reupload`, {
        method: "POST",
        headers: authHeaders(),
        body: formData,
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || "Failed to re-upload document.");
      }

      showSuccess("Document re-uploaded and submitted for review.");
      setIsReuploadModalOpen(false);
      setDocumentToReupload(null);
      setReuploadFile(null);
      void fetchRequests();
    } catch (err: unknown) {
      showError(err instanceof Error ? err.message : "Failed to re-upload document.");
    } finally {
      setReuploading(false);
    }
  };

  const STATUS_EMPTY_LABELS: Record<string, string> = {
    open: "pending",
    approved: "approved",
    rejected: "rejected",
    withdrawn: "withdrawn",
  };

  const hasActiveFilters =
    statusTab !== "all" ||
    categoryFilter !== "all" ||
    Boolean(searchQuery.trim()) ||
    Boolean(dateFrom) ||
    Boolean(dateTo);

  const resetFilters = () => {
    setStatusTab("all");
    setCategoryFilter("all");
    setSearchQuery("");
    setDateFrom("");
    setDateTo("");
    setPage(1);
  };

  const emptyStateCopy = useMemo(() => {
    if (!hasActiveFilters) {
      return {
        title: "No requests yet",
        description: 'You haven\'t raised any requests yet. Click "New Request" to get started.',
      };
    }

    const statusLabel = statusTab !== "all" ? (STATUS_EMPTY_LABELS[statusTab] ?? statusTab) : null;
    const categoryLabel =
      categoryFilter !== "all" ? (CATEGORY_NAMES[categoryFilter] ?? categoryFilter) : null;
    const trimmedSearch = searchQuery.trim();
    const hasDateFilter = Boolean(dateFrom || dateTo);
    const hasSecondaryFilter = Boolean(categoryLabel || trimmedSearch || hasDateFilter);

    const activeParts: string[] = [];
    if (categoryLabel) activeParts.push(`category "${categoryLabel}"`);
    if (trimmedSearch) activeParts.push(`search "${trimmedSearch}"`);
    if (dateFrom && dateTo) activeParts.push(`dates ${dateFrom} to ${dateTo}`);
    else if (dateFrom) activeParts.push(`from ${dateFrom}`);
    else if (dateTo) activeParts.push(`until ${dateTo}`);

    if (statusLabel && !hasSecondaryFilter) {
      return {
        title: `No ${statusLabel} requests`,
        description: `You don't have any ${statusLabel} requests right now.`,
      };
    }
    if (statusLabel && hasSecondaryFilter) {
      return {
        title: `No ${statusLabel} requests found`,
        description: `No ${statusLabel} requests match ${activeParts.join(", ")}.`,
      };
    }
    if (categoryLabel && !trimmedSearch && !hasDateFilter) {
      return {
        title: `No ${categoryLabel} requests`,
        description: `You don't have any requests under ${categoryLabel} right now.`,
      };
    }
    return {
      title: "No matching requests",
      description: `No requests match ${activeParts.join(", ")}.`,
    };
  }, [hasActiveFilters, statusTab, categoryFilter, searchQuery, dateFrom, dateTo]);

  const closeLocalFilePreview = useCallback(() => {
    setPreviewFile((prev) => {
      if (prev?.url) URL.revokeObjectURL(prev.url);
      return null;
    });
    setPreviewError(null);
  }, []);

  const openLocalFilePreview = useCallback((file: File) => {
    const mime = (file.type || "").toLowerCase();
    const lowerName = file.name.toLowerCase();
    const isImage = mime.startsWith("image/") || /\.(png|jpe?g|gif|webp|bmp|svg)$/.test(lowerName);
    const isPdf = mime === "application/pdf" || lowerName.endsWith(".pdf");
    const kind: "image" | "pdf" | "unsupported" = isImage ? "image" : isPdf ? "pdf" : "unsupported";
    try {
      const url = URL.createObjectURL(file);
      setPreviewError(null);
      setPreviewFile((prev) => {
        if (prev?.url) URL.revokeObjectURL(prev.url);
        return { file, url, kind };
      });
    } catch {
      setPreviewFile({ file, url: "", kind: "unsupported" });
      setPreviewError("Could not generate a preview for this file.");
    }
  }, []);

  useEffect(() => {
    return () => {
      if (previewFile?.url) URL.revokeObjectURL(previewFile.url);
    };
  }, [previewFile]);

  useEffect(() => {
    if (!previewFile) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeLocalFilePreview();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [previewFile, closeLocalFilePreview]);

  // Selected request type object in New Request Modal
  const selectedType = useMemo(
    () => catalog.find((t) => t.id === selectedTypeId),
    [catalog, selectedTypeId],
  );

  // Filter catalog for current category
  const typesForCategory = useMemo(
    () => catalog.filter((t) => t.category === newCategory),
    [catalog, newCategory],
  );

  // When changing category in modal, default to first type
  const handleCategoryChange = (cat: "hr_admin" | "finance" | "forms" | "other") => {
    setNewCategory(cat);
    setDuplicateOpenError(null);
    setForm16PublishedId(null);
    const first = catalog.find((t) => t.category === cat);
    if (first) setSelectedTypeId(first.id);
  };

  // Submit new request
  const handleCreateRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedType) return;

    setSubmitting(true);
    setDuplicateOpenError(null);
    setForm16PublishedId(null);

    try {
      const formData = new FormData();
      formData.append("requestTypeId", selectedType.id);
      formData.append("details", detailsText.trim());
      if (selectedType.needsAddressedTo && addressedToText.trim()) {
        formData.append("addressedTo", addressedToText.trim());
      }
      if (selectedType.needsRequiredBy && requiredByDate) {
        formData.append("requiredBy", requiredByDate);
      }
      if (selectedType.needsFinancialYear && financialYearVal) {
        formData.append("financialYear", financialYearVal);
      }
      for (const file of filesToUpload) {
        formData.append("attachments", file);
      }

      const res = await fetch("/api/org/my-requests", {
        method: "POST",
        headers: authHeaders(),
        body: formData,
      });
      const data = await res.json();

      if (!res.ok || !data.success) {
        if (res.status === 409 && data.existingReference) {
          setDuplicateOpenError({
            message: data.message,
            existingId: data.existingId,
            existingReference: data.existingReference,
          });
          return;
        }
        if (res.status === 409 && data.documentId) {
          setForm16PublishedId(data.documentId);
          return;
        }
        throw new Error(data.message || "Failed to submit request.");
      }

      showSuccess(data.message || "Request submitted successfully.");
      setIsNewModalOpen(false);
      setDetailsText("");
      setAddressedToText("");
      setRequiredByDate("");
      setFilesToUpload([]);
      void fetchRequests();

      // Open detail of created request
      if (data.data?.id) {
        handleOpenDetail({
          id: data.data.id,
          sourceType: "service_request",
          sourceId: data.data.id,
          reference: data.data.reference,
          category: selectedType.category,
          categoryLabel: CATEGORY_NAMES[selectedType.category] || "Other",
          requestTypeLabel: selectedType.name,
          commonStatus: "pending",
          nativeStatus: "pending",
          displayStatus: "Pending",
          submittedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          canWithdraw: true,
          hasResponseDocument: false,
        });
      }
    } catch (err: unknown) {
      showError(err instanceof Error ? err.message : "Failed to submit request.");
    } finally {
      setSubmitting(false);
    }
  };

  // Helper for normalized status label
  const getSimpleStatusLabel = (commonStatus: string) => {
    switch (commonStatus) {
      case "approved":
        return "Approved";
      case "rejected":
        return "Rejected";
      case "withdrawn":
        return "Withdrawn";
      default:
        return "Pending";
    }
  };

  // Professional icon for request type in detail popup
  const getRequestIcon = (item: UnifiedMyRequestItem) => {
    const label = item.requestTypeLabel.toLowerCase();
    if (label.includes("sick") || label.includes("medical")) return <Stethoscope size={19} />;
    if (item.category === "leave" || item.category === "comp_off")
      return <CalendarDays size={19} />;
    if (item.category === "reimbursement" || item.category === "finance")
      return <Receipt size={19} />;
    if (item.category === "document_review" || item.category === "forms")
      return <FileText size={19} />;
    if (item.category === "profile_change") return <User size={19} />;
    if (item.category === "resignation") return <LogOut size={19} />;
    return <ClipboardList size={19} />;
  };

  // Helper for status badge class
  const getStatusClass = (status: string) => {
    switch (status) {
      case "approved":
        return "is-approved";
      case "rejected":
        return "is-rejected";
      case "withdrawn":
        return "is-withdrawn";
      default:
        return "is-pending";
    }
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case "approved":
        return <CheckCircle2 size={13} aria-hidden />;
      case "under_review":
        return <Clock size={13} aria-hidden />;
      case "rejected":
        return <XCircle size={13} aria-hidden />;
      case "withdrawn":
        return <RotateCcw size={13} aria-hidden />;
      default:
        return <Clock size={13} aria-hidden />;
    }
  };

  return (
    <div className="org-stack mr-page">
      {/* Page Header */}
      <header className="mr-page-head">
        <div>
          <h1 className="mr-title">My Requests</h1>
          <p className="mr-subtitle">
            Raise and track letters, certificates, finance inquiries, forms, and approvals.
          </p>
        </div>
        <div className="mr-head-actions">
          <button
            type="button"
            className="btn-primary mr-new-btn"
            onClick={() => {
              setDuplicateOpenError(null);
              setForm16PublishedId(null);
              setIsNewModalOpen(true);
            }}
          >
            <Plus size={16} aria-hidden />
            <span>New Request</span>
          </button>
        </div>
      </header>

      {/* Summary KPI Count Cards */}
      <div className="mr-stats-grid" role="region" aria-label="Request statistics">
        <button
          type="button"
          className={`mr-stat-card${statusTab === "all" ? " is-active" : ""}`}
          onClick={() => {
            setStatusTab("all");
            setPage(1);
          }}
        >
          <span className="mr-stat-label">All Requests</span>
          <strong className="mr-stat-value">{counts.all}</strong>
        </button>
        <button
          type="button"
          className={`mr-stat-card is-open${statusTab === "open" ? " is-active" : ""}`}
          onClick={() => {
            setStatusTab("open");
            setPage(1);
          }}
        >
          <span className="mr-stat-label">Pending</span>
          <strong className="mr-stat-value">{counts.open}</strong>
        </button>
        <button
          type="button"
          className={`mr-stat-card is-approved${statusTab === "approved" ? " is-active" : ""}`}
          onClick={() => {
            setStatusTab("approved");
            setPage(1);
          }}
        >
          <span className="mr-stat-label">Approved</span>
          <strong className="mr-stat-value">{counts.approved}</strong>
        </button>
        <button
          type="button"
          className={`mr-stat-card is-rejected${statusTab === "rejected" ? " is-active" : ""}`}
          onClick={() => {
            setStatusTab("rejected");
            setPage(1);
          }}
        >
          <span className="mr-stat-label">Rejected</span>
          <strong className="mr-stat-value">{counts.rejected}</strong>
        </button>
        <button
          type="button"
          className={`mr-stat-card is-withdrawn${statusTab === "withdrawn" ? " is-active" : ""}`}
          onClick={() => {
            setStatusTab("withdrawn");
            setPage(1);
          }}
        >
          <span className="mr-stat-label">Withdrawn</span>
          <strong className="mr-stat-value">{counts.withdrawn}</strong>
        </button>
      </div>

      {/* Filters Bar */}
      <div className="mr-filters-bar">
        {/* Search */}
        <div className="mr-search-wrap">
          <Search size={15} className="mr-search-icon" aria-hidden />
          <input
            type="search"
            placeholder="Search by category..."
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setPage(1);
            }}
            className="mr-search-input"
          />
        </div>

        {/* Category Dropdown */}
        <div className="mr-filter-group">
          <Select
            id="mr-category-filter"
            matchTrigger
            className="mr-category-select"
            aria-label="Filter by category"
            value={categoryFilter}
            onChange={(val) => {
              setCategoryFilter(val);
              setPage(1);
            }}
            options={[
              { value: "all", label: "All Categories" },
              { value: "hr_admin", label: "HR Administration" },
              { value: "finance", label: "Finance" },
              { value: "forms", label: "Forms (Form 16, etc.)" },
              { value: "document_review", label: "Document Review" },
              { value: "leave", label: "Leave" },
              { value: "comp_off", label: "Comp Off" },
              { value: "regularization", label: "Attendance Regularization" },
              { value: "reimbursement", label: "Reimbursement" },
              { value: "profile_change", label: "Profile Change" },
              { value: "resignation", label: "Resignation" },
              { value: "other", label: "Other" },
            ]}
          />
        </div>

        {/* Date Filters: Separate From Date and To Date */}
        <div className="mr-filter-group">
          <div className="mr-date-field-wrap">
            <input
              id="mr-date-from"
              type="date"
              value={dateFrom}
              max={dateTo || undefined}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setPage(1);
              }}
              className="mr-date-input-single"
              aria-label="From Date"
              title="From Date"
            />
          </div>
        </div>
        <div className="mr-filter-group">
          <div className="mr-date-field-wrap">
            <input
              id="mr-date-to"
              type="date"
              value={dateTo}
              min={dateFrom || undefined}
              onChange={(e) => {
                setDateTo(e.target.value);
                setPage(1);
              }}
              className="mr-date-input-single"
              aria-label="To Date"
              title="To Date"
            />
          </div>
        </div>

        {hasActiveFilters ? (
          <button type="button" className="mr-clear-btn" onClick={resetFilters}>
            <RotateCcw size={14} aria-hidden />
            <span>Clear filters</span>
          </button>
        ) : null}
      </div>

      {/* Main Request Table / Cards */}
      <div
        ref={tableContainerRef}
        className={`mr-requests-table-stage${pageSizeSettled ? "" : " is-measuring"}`}
      >
        {loading && (!items.length || pageSizeSettled) ? (
          <LoadingMark label="Loading your requests..." />
        ) : items.length ? (
          <>
            {!pageSizeSettled ? <LoadingMark label="Loading your requests..." /> : null}
            <div
              className={`mr-table-container${pageSizeSettled ? "" : " is-measuring"}`}
              aria-hidden={!pageSizeSettled}
            >
              <div className="data-table-wrap">
                <table className="data-table mr-table">
                  <thead>
                    <tr>
                      <th>Request</th>
                      <th>Category</th>
                      <th>Submitted</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((row) => (
                      <tr key={row.id} className="mr-row">
                        <td className="mr-cell-type">
                          <button
                            type="button"
                            className="mr-request-title-btn"
                            onClick={() => handleOpenDetail(row)}
                          >
                            {row.requestTypeLabel}
                          </button>
                        </td>
                        <td className="mr-cell-category">
                          <span className="mr-cat-tag">{row.categoryLabel}</span>
                        </td>
                        <td className="mr-cell-date">{formatDmy(row.submittedAt)}</td>
                        <td className="mr-cell-status">
                          <span className={`mr-status-pill ${getStatusClass(row.commonStatus)}`}>
                            <span className="mr-status-dot" aria-hidden />
                            <span>{getSimpleStatusLabel(row.commonStatus)}</span>
                          </span>
                        </td>
                        <td className="mr-cell-actions">
                          <div className="mr-row-actions">
                            <button
                              type="button"
                              className="mr-action-link"
                              onClick={() => handleOpenDetail(row)}
                            >
                              View
                            </button>
                            {row.canWithdraw ? (
                              <>
                                <span className="mr-action-sep" aria-hidden />
                                <button
                                  type="button"
                                  className="mr-action-link is-danger"
                                  onClick={() => handleWithdraw(row.sourceId, row.sourceType)}
                                >
                                  Withdraw
                                </button>
                              </>
                            ) : null}
                            {row.canReupload ? (
                              <>
                                <span className="mr-action-sep" aria-hidden />
                                <button
                                  type="button"
                                  className="mr-action-link"
                                  onClick={() => {
                                    setDocumentToReupload({
                                      id: row.sourceId,
                                      title: row.requestTypeLabel,
                                      reason: row.decisionReason,
                                    });
                                    setIsReuploadModalOpen(true);
                                  }}
                                >
                                  Re-upload
                                </button>
                              </>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Pagination Controls */}
              <TablePagination
                page={page}
                pageSize={limit}
                totalItems={totalCount}
                totalPages={totalPages}
                onPageChange={setPage}
                className="mr-table-foot"
                itemLabel="requests"
              />
            </div>
          </>
        ) : loading ? (
          <LoadingMark label="Loading your requests..." />
        ) : (
          <div className="mr-empty-card">
            <FileText size={44} className="mr-empty-icon" aria-hidden />
            <h3>{emptyStateCopy.title}</h3>
            <p className="muted">{emptyStateCopy.description}</p>
            <div className="mr-empty-actions">
              {hasActiveFilters ? (
                <button type="button" className="btn-secondary" onClick={resetFilters}>
                  <RotateCcw size={15} aria-hidden />
                  <span>Clear filters</span>
                </button>
              ) : null}
              <button
                type="button"
                className="btn-primary"
                onClick={() => {
                  setDuplicateOpenError(null);
                  setForm16PublishedId(null);
                  setIsNewModalOpen(true);
                }}
              >
                <Plus size={16} aria-hidden />
                <span>New Request</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Request Detail Slide-Over Drawer */}
      {selectedRequestId && (
        <div className="mr-drawer-backdrop" onClick={handleCloseDetail}>
          <div
            className="mr-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Request details"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mr-drawer-header">
              <div className="mr-drawer-title-group">
                <span className="mr-drawer-ref">
                  {requestDetail?.reference || selectedRequestId}
                </span>
                <h2 className="mr-drawer-title">
                  {requestDetail?.requestType?.name || "Request Details"}
                </h2>
                {requestDetail ? (
                  <span className={`mr-status-pill ${getStatusClass(requestDetail.status)}`}>
                    {getStatusIcon(requestDetail.status)}
                    <span>
                      {requestDetail.status.charAt(0).toUpperCase() +
                        requestDetail.status.slice(1).replace("_", " ")}
                    </span>
                  </span>
                ) : null}
              </div>
              <button
                type="button"
                className="mr-drawer-close"
                onClick={handleCloseDetail}
                aria-label="Close"
              >
                <X size={20} aria-hidden />
              </button>
            </div>

            <div className="mr-drawer-body">
              {detailLoading ? (
                <LoadingMark label="Loading details..." />
              ) : requestDetail ? (
                <>
                  {/* Rejection Banner */}
                  {requestDetail.status === "rejected" && requestDetail.decisionReason ? (
                    <div className="mr-rejection-callout" role="alert">
                      <AlertCircle size={18} className="mr-callout-icon" aria-hidden />
                      <div>
                        <strong>Rejection Reason</strong>
                        <p>{requestDetail.decisionReason}</p>
                      </div>
                    </div>
                  ) : null}

                  {/* Response Document Card if issued and approved */}
                  {requestDetail.attachments.some((a) => a.kind === "response") ? (
                    <div className="mr-response-doc-card">
                      <FileCheck2 size={24} className="mr-response-icon" aria-hidden />
                      <div className="mr-response-info">
                        <strong>Issued Response Document</strong>
                        <p>HR / Finance has issued your requested document.</p>
                        {requestDetail.attachments
                          .filter((a) => a.kind === "response")
                          .map((att) => (
                            <button
                              type="button"
                              key={att.id}
                              className="btn-primary mr-download-btn"
                              onClick={() =>
                                downloadAttachment(
                                  `/api/org/my-requests/attachments/${att.id}/download`,
                                  att.fileName,
                                )
                              }
                            >
                              <Download size={15} aria-hidden />
                              <span>Download {att.fileName}</span>
                            </button>
                          ))}
                      </div>
                    </div>
                  ) : null}

                  {/* Submission Details Section */}
                  <section className="mr-section">
                    <h3 className="mr-section-title">Request Information</h3>
                    <div className="mr-field-grid">
                      <div className="mr-field">
                        <label>Category</label>
                        <span>{CATEGORY_NAMES[requestDetail.requestType.category] || "Other"}</span>
                      </div>
                      <div className="mr-field">
                        <label>Submitted On</label>
                        <span>{formatDmy(requestDetail.createdAt)}</span>
                      </div>
                      {requestDetail.addressedTo ? (
                        <div className="mr-field">
                          <label>Addressed To</label>
                          <span>{requestDetail.addressedTo}</span>
                        </div>
                      ) : null}
                      {requestDetail.requiredBy ? (
                        <div className="mr-field">
                          <label>Required By</label>
                          <span>{formatDmy(requestDetail.requiredBy)}</span>
                        </div>
                      ) : null}
                      {requestDetail.financialYear ? (
                        <div className="mr-field">
                          <label>Financial Year</label>
                          <span>FY {requestDetail.financialYear}</span>
                        </div>
                      ) : null}
                      <div className="mr-field">
                        <label>Assigned Reviewer</label>
                        <span>
                          {requestDetail.assignedTo
                            ? `${requestDetail.assignedTo.user.firstName} ${requestDetail.assignedTo.user.lastName}`
                            : "Unassigned (Awaiting reviewer)"}
                        </span>
                      </div>
                    </div>

                    <div className="mr-field mr-full-width">
                      <label>Details / Purpose</label>
                      <p className="mr-purpose-text">{requestDetail.details}</p>
                    </div>

                    {/* Submission Attachments */}
                    {requestDetail.attachments.filter((a) => a.kind === "submission").length ? (
                      <div className="mr-field mr-full-width">
                        <label>Submitted Attachments</label>
                        <div className="mr-attachments-list">
                          {requestDetail.attachments
                            .filter((a) => a.kind === "submission")
                            .map((att) => (
                              <button
                                type="button"
                                key={att.id}
                                className="mr-attachment-chip"
                                onClick={() =>
                                  downloadAttachment(
                                    `/api/org/my-requests/attachments/${att.id}/download`,
                                    att.fileName,
                                  )
                                }
                              >
                                <Paperclip size={14} aria-hidden />
                                <span>{att.fileName}</span>
                                <Download size={13} aria-hidden />
                              </button>
                            ))}
                        </div>
                      </div>
                    ) : null}
                  </section>

                  {/* Timeline Events (ascending chronological order) */}
                  <section className="mr-section">
                    <h3 className="mr-section-title">Request Timeline</h3>
                    <div className="mr-timeline">
                      {[...requestDetail.events]
                        .sort(
                          (a, b) =>
                            new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
                        )
                        .map((evt) => {
                          const actionLabel =
                            evt.action.charAt(0).toUpperCase() +
                            evt.action.slice(1).replaceAll("_", " ");
                          const isRejectedEvent = evt.action.toLowerCase().includes("reject");
                          return (
                            <div key={evt.id} className="mr-timeline-step">
                              <div
                                className={`mr-timeline-marker${isRejectedEvent ? " is-rejected" : ""}`}
                              />
                              <div className="mr-timeline-content">
                                <div className="mr-timeline-head">
                                  <strong className={isRejectedEvent ? "mr-text-rejected" : ""}>
                                    {actionLabel}
                                  </strong>
                                  <time>{formatDmy(evt.createdAt)}</time>
                                </div>
                                <span className="mr-timeline-actor">
                                  by {evt.actor.firstName} {evt.actor.lastName}
                                </span>
                              </div>
                            </div>
                          );
                        })}
                    </div>
                  </section>

                  {/* Comments Thread */}
                  <section className="mr-section">
                    <h3 className="mr-section-title">
                      Comments & Communication ({requestDetail.comments.length})
                    </h3>
                    <div className="mr-comments-list">
                      {requestDetail.comments.length ? (
                        requestDetail.comments.map((comm) => (
                          <div key={comm.id} className="mr-comment-bubble">
                            <div className="mr-comment-meta">
                              <strong>
                                {comm.author.firstName} {comm.author.lastName}
                              </strong>
                              <time>{formatDmy(comm.createdAt)}</time>
                            </div>
                            <p className="mr-comment-text">{comm.body}</p>
                            {comm.attachments?.length ? (
                              <div className="mr-comment-attachments">
                                {comm.attachments.map((att) => (
                                  <button
                                    type="button"
                                    key={att.id}
                                    className="mr-attachment-chip"
                                    onClick={() =>
                                      downloadAttachment(
                                        `/api/org/my-requests/attachments/${att.id}/download`,
                                        att.fileName,
                                      )
                                    }
                                  >
                                    <Paperclip size={13} aria-hidden />
                                    <span>{att.fileName}</span>
                                    <Download size={13} aria-hidden />
                                  </button>
                                ))}
                              </div>
                            ) : null}
                          </div>
                        ))
                      ) : (
                        <p className="mr-empty-comments muted">No comments posted yet.</p>
                      )}
                    </div>

                    {/* Add Comment Input (Active while pending or under_review) */}
                    {["pending", "under_review"].includes(requestDetail.status) ? (
                      <form onSubmit={handleAddComment} className="mr-comment-form">
                        <textarea
                          placeholder="Write a message to the reviewer..."
                          value={commentText}
                          onChange={(e) => setCommentText(e.target.value)}
                          className="mr-comment-input"
                          rows={3}
                        />
                        <div className="mr-comment-form-bar">
                          <label className="mr-attach-label" title="Attach files">
                            <Paperclip size={16} aria-hidden />
                            <span>Attach ({commentFiles.length})</span>
                            <input
                              type="file"
                              multiple
                              className="sr-only"
                              onChange={(e) => {
                                if (e.target.files) {
                                  setCommentFiles(Array.from(e.target.files));
                                }
                              }}
                            />
                          </label>
                          <button
                            type="submit"
                            className="btn-primary mr-comment-send"
                            disabled={
                              submittingComment || (!commentText.trim() && !commentFiles.length)
                            }
                          >
                            <Send size={15} aria-hidden />
                            <span>{submittingComment ? "Sending..." : "Send"}</span>
                          </button>
                        </div>
                      </form>
                    ) : (
                      <p className="mr-closed-notice muted">
                        This request is closed. Comments are disabled.
                      </p>
                    )}
                  </section>
                </>
              ) : null}
            </div>

            {/* Drawer Footer Actions */}
            {requestDetail ? (
              <div className="mr-drawer-footer">
                {requestDetail.status === "pending" ? (
                  <button
                    type="button"
                    className="btn-secondary is-danger mr-withdraw-action"
                    disabled={withdrawing}
                    onClick={() =>
                      handleWithdraw(
                        requestDetail.id,
                        (requestDetail as { category?: string }).category ||
                          requestDetail.requestType?.category ||
                          "service_request",
                      )
                    }
                  >
                    <RotateCcw size={15} aria-hidden />
                    <span>{withdrawing ? "Withdrawing..." : "Withdraw Request"}</span>
                  </button>
                ) : null}
                <button type="button" className="btn-secondary" onClick={handleCloseDetail}>
                  Close
                </button>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {/* Request Detail Popup Modal (for Leave, Comp Off, Reimbursement, Documents, etc.) */}
      {selectedSummaryItem && (
        <div className="mr-modal-backdrop" onClick={() => setSelectedSummaryItem(null)}>
          <div
            className="mr-modal mr-summary-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="mr-summary-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mr-summary-head">
              <div className="mr-summary-modal-title-wrap">
                <span className="mr-summary-emoji" aria-hidden>
                  {getRequestIcon(selectedSummaryItem)}
                </span>
                <div>
                  <h2 id="mr-summary-modal-title" className="mr-summary-title">
                    {selectedSummaryItem.requestTypeLabel}
                  </h2>
                  <span className="mr-summary-sub">
                    {selectedSummaryItem.reference} · {selectedSummaryItem.categoryLabel}
                  </span>
                </div>
              </div>
              <button
                type="button"
                className="mr-summary-close-btn"
                aria-label="Close"
                onClick={() => setSelectedSummaryItem(null)}
              >
                <X size={18} aria-hidden />
              </button>
            </div>

            <div className="mr-summary-body">
              <div className="mr-summary-meta-grid">
                <div>
                  <span className="mr-summary-meta-label">Status</span>
                  <span
                    className={`mr-status-pill ${getStatusClass(selectedSummaryItem.commonStatus)}`}
                  >
                    <span className="mr-status-dot" aria-hidden />
                    <span>{getSimpleStatusLabel(selectedSummaryItem.commonStatus)}</span>
                  </span>
                </div>
                <div>
                  <span className="mr-summary-meta-label">Submitted on</span>
                  <strong className="mr-summary-meta-value">
                    {formatDmy(selectedSummaryItem.submittedAt)}
                  </strong>
                </div>
              </div>

              {selectedSummaryItem.details ? (
                <div className="mr-summary-box">
                  <span className="mr-summary-meta-label">Reason / Details</span>
                  <p>{selectedSummaryItem.details}</p>
                </div>
              ) : null}

              {selectedSummaryItem.commonStatus === "rejected" &&
              selectedSummaryItem.decisionReason ? (
                <div className="mr-summary-box is-rejected">
                  <span className="mr-summary-meta-label mr-text-rejected">
                    Reason for Rejection
                  </span>
                  <p>{selectedSummaryItem.decisionReason}</p>
                </div>
              ) : null}
            </div>

            {selectedSummaryItem.canWithdraw ? (
              <div className="mr-summary-foot">
                <button
                  type="button"
                  className="btn-secondary is-danger"
                  onClick={() => {
                    const target = selectedSummaryItem;
                    setSelectedSummaryItem(null);
                    handleWithdraw(target.sourceId, target.sourceType);
                  }}
                >
                  Withdraw
                </button>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {/* Withdraw Confirmation Modal */}
      {withdrawTarget && (
        <div
          className="mr-modal-backdrop"
          onClick={() => {
            if (!withdrawing) setWithdrawTarget(null);
          }}
        >
          <div
            className="mr-modal mr-withdraw-confirm-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="mr-withdraw-confirm-title"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="mr-withdraw-confirm-close"
              aria-label="Close"
              disabled={withdrawing}
              onClick={() => setWithdrawTarget(null)}
            >
              <X size={20} aria-hidden />
            </button>
            <div className="mr-withdraw-confirm-icon" aria-hidden>
              <RotateCw size={28} />
            </div>
            <h2 id="mr-withdraw-confirm-title" className="mr-withdraw-confirm-title">
              Withdraw Request?
            </h2>
            <p className="mr-withdraw-confirm-text">
              Once withdrawn, it will no longer be processed.
            </p>
            <div className="mr-withdraw-confirm-actions">
              <button
                type="button"
                className="mr-withdraw-cancel-btn"
                disabled={withdrawing}
                onClick={() => setWithdrawTarget(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="mr-withdraw-submit-btn"
                disabled={withdrawing}
                onClick={() => void confirmWithdraw()}
              >
                {withdrawing ? "Withdrawing…" : "Withdraw"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* New Request Modal */}
      {isNewModalOpen && (
        <div className="mr-modal-backdrop" onClick={() => setIsNewModalOpen(false)}>
          <div
            className="mr-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Raise a new request"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mr-modal-header">
              <h2>Raise a Request</h2>
              <button
                type="button"
                className="mr-modal-close"
                onClick={() => setIsNewModalOpen(false)}
                aria-label="Close"
              >
                <X size={20} aria-hidden />
              </button>
            </div>

            <form onSubmit={handleCreateRequest} className="mr-modal-form">
              {/* Category Pills */}
              <div className="mr-form-group">
                <label>Category</label>
                <div className="mr-cat-selector">
                  {(["hr_admin", "finance", "forms", "other"] as const).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      className={`mr-cat-btn${newCategory === cat ? " is-active" : ""}`}
                      onClick={() => handleCategoryChange(cat)}
                    >
                      {CATEGORY_NAMES[cat]}
                    </button>
                  ))}
                </div>
              </div>

              {/* Request Type Select */}
              <div className="mr-form-group">
                <label htmlFor="req-type-select">Request Type *</label>
                <select
                  id="req-type-select"
                  value={selectedTypeId}
                  onChange={(e) => {
                    setSelectedTypeId(e.target.value);
                    setDuplicateOpenError(null);
                    setForm16PublishedId(null);
                  }}
                  className="mr-form-input"
                  required
                >
                  {typesForCategory.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
                {selectedType?.description ? (
                  <p className="mr-field-desc">{selectedType.description}</p>
                ) : null}
              </div>

              {/* Duplicate Open Request Banner */}
              {duplicateOpenError ? (
                <div className="mr-callout-warning" role="alert">
                  <AlertCircle size={18} aria-hidden />
                  <div>
                    <p>{duplicateOpenError.message}</p>
                    <button
                      type="button"
                      className="mr-link-btn"
                      onClick={() => {
                        setIsNewModalOpen(false);
                        handleOpenDetail({
                          id: duplicateOpenError.existingId,
                          sourceType: "service_request",
                          sourceId: duplicateOpenError.existingId,
                          reference: duplicateOpenError.existingReference,
                          category: selectedType?.category || "other",
                          categoryLabel: CATEGORY_NAMES[selectedType?.category || "other"],
                          requestTypeLabel: selectedType?.name || "Service Request",
                          commonStatus: "pending",
                          nativeStatus: "pending",
                          displayStatus: "Pending",
                          submittedAt: new Date().toISOString(),
                          updatedAt: new Date().toISOString(),
                          canWithdraw: true,
                          hasResponseDocument: false,
                        });
                      }}
                    >
                      View existing request ({duplicateOpenError.existingReference}) →
                    </button>
                  </div>
                </div>
              ) : null}

              {/* Form 16 Already Published Banner */}
              {form16PublishedId ? (
                <div className="mr-callout-info" role="alert">
                  <CheckCircle2 size={18} aria-hidden />
                  <div>
                    <p>
                      Form 16 for FY {financialYearVal} is already published! You don't need to
                      raise a request.
                    </p>
                    <button
                      type="button"
                      className="btn-primary mr-download-btn-small"
                      onClick={() =>
                        downloadAttachment(
                          `/api/org/payroll/me/form16/${form16PublishedId}/download`,
                          `Form16-${financialYearVal}.pdf`,
                        )
                      }
                    >
                      <Download size={14} aria-hidden />
                      <span>Download Form 16</span>
                    </button>
                  </div>
                </div>
              ) : null}

              {/* Dynamic Addressed To */}
              {selectedType?.needsAddressedTo ? (
                <div className="mr-form-group">
                  <label htmlFor="req-addressed-to">Addressed To *</label>
                  <input
                    id="req-addressed-to"
                    type="text"
                    placeholder="e.g. HDFC Bank Ltd., Embassy of Germany, etc."
                    value={addressedToText}
                    onChange={(e) => setAddressedToText(e.target.value)}
                    className="mr-form-input"
                    required
                  />
                  <small className="muted">
                    Specify the entity or bank this letter should be addressed to.
                  </small>
                </div>
              ) : null}

              {/* Dynamic Required By Date */}
              {selectedType?.needsRequiredBy ? (
                <div className="mr-form-group">
                  <label htmlFor="req-required-by">Required By Date *</label>
                  <input
                    id="req-required-by"
                    type="date"
                    min={new Date().toISOString().slice(0, 10)}
                    value={requiredByDate}
                    onChange={(e) => setRequiredByDate(e.target.value)}
                    className="mr-form-input"
                    required
                  />
                </div>
              ) : null}

              {/* Dynamic Financial Year */}
              {selectedType?.needsFinancialYear ? (
                <div className="mr-form-group">
                  <label htmlFor="req-fy">Financial Year *</label>
                  <select
                    id="req-fy"
                    value={financialYearVal}
                    onChange={(e) => setFinancialYearVal(e.target.value)}
                    className="mr-form-input"
                    required
                  >
                    {FY_OPTIONS.map((fy) => (
                      <option key={fy} value={fy}>
                        FY {fy}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}

              {/* Purpose / Details (Always Required) */}
              <div className="mr-form-group">
                <div className="mr-label-row">
                  <label htmlFor="req-details">Details / Purpose *</label>
                  <span className="mr-char-count">{detailsText.length} / 2000</span>
                </div>
                <textarea
                  id="req-details"
                  rows={4}
                  maxLength={2000}
                  placeholder="Explain why you need this request and include any specific notes for the reviewer..."
                  value={detailsText}
                  onChange={(e) => setDetailsText(e.target.value)}
                  className="mr-form-textarea"
                  required
                />
              </div>

              {/* Attachments Section */}
              <div className="mr-form-group mr-attachments-group">
                <button
                  type="button"
                  className="mr-attachments-toggle"
                  aria-expanded={attachmentsExpanded}
                  onClick={() => setAttachmentsExpanded((prev) => !prev)}
                >
                  <span className="mr-attachments-toggle-title">
                    <span>Attachments {selectedType?.attachmentRequired ? "*" : "(Optional)"}</span>
                    {filesToUpload.length > 0 ? (
                      <span className="mr-attachments-count">{filesToUpload.length}</span>
                    ) : null}
                  </span>
                  {attachmentsExpanded ? (
                    <ChevronUp size={16} aria-hidden />
                  ) : (
                    <ChevronDown size={16} aria-hidden />
                  )}
                </button>

                {attachmentsExpanded ? (
                  <div className="mr-attachments-body">
                    <div className="mr-file-dropzone">
                      <FileUp size={22} className="mr-dropzone-icon" aria-hidden />
                      <p>
                        {filesToUpload.length > 0 ? (
                          <strong>Upload another file</strong>
                        ) : (
                          <>
                            Drop files here or <strong>browse</strong>
                          </>
                        )}
                      </p>
                      <small className="muted">
                        PDF, DOCX, JPG, PNG up to 10 MB each ({filesToUpload.length}/5 files)
                      </small>
                      <input
                        type="file"
                        multiple
                        accept=".pdf,.docx,.jpg,.jpeg,.png"
                        disabled={filesToUpload.length >= 5}
                        onChange={(e) => {
                          if (e.target.files) {
                            const newFiles = Array.from(e.target.files);
                            setFilesToUpload((prev) => [...prev, ...newFiles].slice(0, 5));
                          }
                          e.target.value = "";
                        }}
                        className="mr-dropzone-input"
                        aria-label={
                          filesToUpload.length > 0 ? "Upload another file" : "Upload attachments"
                        }
                      />
                    </div>

                    {filesToUpload.length ? (
                      <ul className="mr-uploaded-file-list">
                        {filesToUpload.map((f, i) => (
                          <li key={`${f.name}-${f.size}-${i}`}>
                            <Paperclip size={14} aria-hidden />
                            <span title={f.name}>{f.name}</span>
                            <small>({Math.max(1, Math.round(f.size / 1024))} KB)</small>
                            <div className="mr-file-row-actions">
                              <button
                                type="button"
                                className="mr-preview-file-btn"
                                onClick={() => openLocalFilePreview(f)}
                                aria-label={`Preview ${f.name}`}
                                title="Preview file"
                              >
                                <Eye size={14} aria-hidden />
                              </button>
                              <button
                                type="button"
                                className="mr-remove-file-btn"
                                onClick={() => {
                                  if (previewFile?.file === f) closeLocalFilePreview();
                                  setFilesToUpload((prev) => prev.filter((_, idx) => idx !== i));
                                }}
                                aria-label={`Remove ${f.name}`}
                                title="Remove file"
                              >
                                <Trash2 size={14} aria-hidden />
                              </button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                ) : null}
              </div>

              <div className="mr-modal-footer">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setIsNewModalOpen(false)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={submitting || form16PublishedId !== null}
                >
                  {submitting ? "Submitting..." : "Submit Request"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Attachment Preview Modal */}
      {previewFile ? (
        <div className="mr-modal-backdrop mr-preview-backdrop" onClick={closeLocalFilePreview}>
          <div
            className="mr-modal mr-preview-modal"
            role="dialog"
            aria-modal="true"
            aria-label={`Preview ${previewFile.file.name}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mr-modal-header">
              <div className="mr-preview-title">
                <h2 title={previewFile.file.name}>{previewFile.file.name}</h2>
                <small className="muted">
                  {Math.max(1, Math.round(previewFile.file.size / 1024))} KB
                </small>
              </div>
              <button
                type="button"
                className="mr-modal-close"
                onClick={closeLocalFilePreview}
                aria-label="Close preview"
              >
                <X size={20} aria-hidden />
              </button>
            </div>
            <div className="mr-preview-body">
              {previewError || previewFile.kind === "unsupported" || !previewFile.url ? (
                <div className="mr-preview-fallback">
                  <FileText size={36} aria-hidden />
                  <p>
                    {previewError ||
                      "Preview is not available for this file type. You can download it to view."}
                  </p>
                </div>
              ) : previewFile.kind === "image" ? (
                <img
                  src={previewFile.url}
                  alt={previewFile.file.name}
                  className="mr-preview-image"
                  onError={() => setPreviewError("Could not load a preview for this image file.")}
                />
              ) : (
                <iframe
                  src={previewFile.url}
                  title={previewFile.file.name}
                  className="mr-preview-frame"
                />
              )}
            </div>
            <div className="mr-modal-footer mr-preview-footer">
              {previewFile.url ? (
                <a
                  href={previewFile.url}
                  download={previewFile.file.name}
                  className="btn-secondary"
                >
                  <Download size={15} aria-hidden />
                  <span>Download</span>
                </a>
              ) : null}
              <button type="button" className="btn-primary" onClick={closeLocalFilePreview}>
                Close
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Document Re-upload Modal */}
      {isReuploadModalOpen && documentToReupload && (
        <div className="mr-modal-backdrop" onClick={() => setIsReuploadModalOpen(false)}>
          <div
            className="mr-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Re-upload Document"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mr-modal-header">
              <h2>Re-upload Document</h2>
              <button
                type="button"
                className="mr-modal-close"
                onClick={() => setIsReuploadModalOpen(false)}
                aria-label="Close"
              >
                <X size={20} aria-hidden />
              </button>
            </div>

            <form onSubmit={handleReuploadSubmit} className="mr-modal-form">
              <div className="mr-reupload-info">
                <strong>{documentToReupload.title}</strong>
                {documentToReupload.reason ? (
                  <p className="mr-rejection-note">
                    <strong>Reviewer note:</strong> {documentToReupload.reason}
                  </p>
                ) : null}
              </div>

              <div className="mr-form-group">
                <label>Replacement Document File *</label>
                <input
                  type="file"
                  accept=".pdf,.docx,.jpg,.jpeg,.png"
                  onChange={(e) => {
                    if (e.target.files?.[0]) {
                      setReuploadFile(e.target.files[0]);
                    }
                  }}
                  className="mr-form-input"
                  required
                />
                <small className="muted">
                  Upload a clear, updated copy (PDF, JPG, PNG, DOCX up to 10 MB).
                </small>
              </div>

              <div className="mr-modal-footer">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setIsReuploadModalOpen(false)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={reuploading || !reuploadFile}
                >
                  {reuploading ? "Uploading..." : "Re-upload & Submit"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
