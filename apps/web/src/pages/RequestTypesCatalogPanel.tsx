import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, FileCheck2, Paperclip, Plus, Search, Settings, X } from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import LoadingMark from "../ui/LoadingMark";
import TablePagination from "../ui/TablePagination";

export type RequestTypeCatalogRow = {
  id: string;
  name: string;
  category: "hr_admin" | "finance" | "forms" | "other";
  categoryLabel: string;
  description?: string | null;
  reviewerPermission: "hr" | "finance";
  attachmentRequired: boolean;
  needsAddressedTo: boolean;
  needsRequiredBy: boolean;
  needsFinancialYear: boolean;
  responseDocumentRequired: boolean;
  allowMultipleOpen: boolean;
  status: "active" | "inactive";
  totalRequestsCount: number;
  createdAt: string;
  updatedAt: string;
};

const CATEGORY_NAMES: Record<string, string> = {
  hr_admin: "HR Administration",
  finance: "Finance",
  forms: "Forms",
  other: "Other",
};

export default function RequestTypesCatalogPanel({ onClose }: { onClose?: () => void }) {
  const { showSuccess, showError } = useAppSnackbar();

  const [loading, setLoading] = useState(true);
  const [types, setTypes] = useState<RequestTypeCatalogRow[]>([]);

  // Search & Filters
  const [searchQuery, setSearchQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");

  // Pagination
  const [page, setPage] = useState(1);
  const pageSize = 10;

  // Modal state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingType, setEditingType] = useState<RequestTypeCatalogRow | null>(null);
  const [saving, setSaving] = useState(false);

  // Form fields
  const [name, setName] = useState("");
  const [category, setCategory] = useState<"hr_admin" | "finance" | "forms" | "other">("hr_admin");
  const [reviewerPermission, setReviewerPermission] = useState<"hr" | "finance">("hr");
  const [description, setDescription] = useState("");
  const [attachmentRequired, setAttachmentRequired] = useState(false);
  const [needsAddressedTo, setNeedsAddressedTo] = useState(false);
  const [needsRequiredBy, setNeedsRequiredBy] = useState(false);
  const [needsFinancialYear, setNeedsFinancialYear] = useState(false);
  const [responseDocumentRequired, setResponseDocumentRequired] = useState(false);
  const [allowMultipleOpen, setAllowMultipleOpen] = useState(true);
  const [status, setStatus] = useState<"active" | "inactive">("active");

  const loadTypes = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api<{ success: true; data: RequestTypeCatalogRow[] }>(
        "/api/org/approvals/request-types",
      );
      setTypes(res.data || []);
    } catch (err: unknown) {
      showError(err instanceof Error ? err.message : "Failed to load request types.");
    } finally {
      setLoading(false);
    }
  }, [showError]);

  useEffect(() => {
    void loadTypes();
  }, [loadTypes]);

  // Client-side deduplication guard in case legacy duplicates exist
  const uniqueTypes = useMemo(() => {
    const seen = new Set<string>();
    return types.filter((t) => {
      const key = t.name.toLowerCase().trim();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [types]);

  // Filter types based on search and filters
  const filteredTypes = useMemo(() => {
    return uniqueTypes.filter((t) => {
      if (categoryFilter !== "all" && t.category !== categoryFilter) return false;
      if (statusFilter !== "all" && t.status !== statusFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchName = t.name.toLowerCase().includes(q);
        const matchDesc = t.description?.toLowerCase().includes(q);
        if (!matchName && !matchDesc) return false;
      }
      return true;
    });
  }, [uniqueTypes, categoryFilter, statusFilter, searchQuery]);

  // Reset to first page when filters change
  useEffect(() => {
    setPage(1);
  }, [searchQuery, categoryFilter, statusFilter]);

  // Paginated slice
  const totalPages = Math.max(1, Math.ceil(filteredTypes.length / pageSize));
  const paginatedTypes = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredTypes.slice(start, start + pageSize);
  }, [filteredTypes, page, pageSize]);

  const handleOpenCreate = () => {
    setEditingType(null);
    setName("");
    setCategory("hr_admin");
    setReviewerPermission("hr");
    setDescription("");
    setAttachmentRequired(false);
    setNeedsAddressedTo(false);
    setNeedsRequiredBy(false);
    setNeedsFinancialYear(false);
    setResponseDocumentRequired(false);
    setAllowMultipleOpen(true);
    setStatus("active");
    setIsModalOpen(true);
  };

  const handleOpenEdit = (t: RequestTypeCatalogRow) => {
    setEditingType(t);
    setName(t.name);
    setCategory(t.category);
    setReviewerPermission(t.reviewerPermission);
    setDescription(t.description || "");
    setAttachmentRequired(t.attachmentRequired);
    setNeedsAddressedTo(t.needsAddressedTo);
    setNeedsRequiredBy(t.needsRequiredBy);
    setNeedsFinancialYear(t.needsFinancialYear);
    setResponseDocumentRequired(t.responseDocumentRequired);
    setAllowMultipleOpen(t.allowMultipleOpen);
    setStatus(t.status);
    setIsModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      showError("Request type name is required.");
      return;
    }

    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        category,
        reviewerPermission,
        description: description.trim() || undefined,
        attachmentRequired,
        needsAddressedTo,
        needsRequiredBy,
        needsFinancialYear,
        responseDocumentRequired,
        allowMultipleOpen,
        status,
      };

      if (editingType) {
        await api(`/api/org/approvals/request-types/${editingType.id}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
        showSuccess("Request type updated.");
      } else {
        await api("/api/org/approvals/request-types", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        showSuccess("Request type created.");
      }

      setIsModalOpen(false);
      void loadTypes();
    } catch (err: unknown) {
      showError(err instanceof Error ? err.message : "Failed to save request type.");
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (t: RequestTypeCatalogRow) => {
    const nextStatus = t.status === "active" ? "inactive" : "active";
    try {
      await api(`/api/org/approvals/request-types/${t.id}`, {
        method: "PUT",
        body: JSON.stringify({ status: nextStatus }),
      });
      showSuccess(`Request type marked as ${nextStatus}.`);
      void loadTypes();
    } catch (err: unknown) {
      showError(err instanceof Error ? err.message : "Failed to update status.");
    }
  };

  return (
    <div className="rtc-container">
      {/* Header */}
      <div className="rtc-head">
        <div>
          <div className="rtc-title-row">
            {onClose && (
              <button
                type="button"
                className="btn-secondary rtc-back-btn"
                onClick={onClose}
                title="Back to approvals"
              >
                <ArrowLeft size={16} aria-hidden />
                <span>Back</span>
              </button>
            )}
            <h2 className="rtc-title">Request Types Catalog</h2>
          </div>
          <p className="muted rtc-subtitle">
            Configure request types, required fields, and reviewer routing for employee service
            requests.
          </p>
        </div>

        <button type="button" className="btn-primary rtc-add-btn" onClick={handleOpenCreate}>
          <Plus size={16} aria-hidden />
          <span>Add Request Type</span>
        </button>
      </div>

      {/* Filter Bar */}
      <div className="la-filterbar rtc-filterbar">
        <div className="la-search-wrap">
          <Search size={15} className="la-search-icon" aria-hidden />
          <input
            type="search"
            className="la-search-input"
            placeholder="Search request types..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>
        <select
          className="la-filter-select"
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
        >
          <option value="all">All Categories</option>
          <option value="hr_admin">HR Administration</option>
          <option value="finance">Finance</option>
          <option value="forms">Forms</option>
          <option value="other">Other</option>
        </select>
        <select
          className="la-filter-select"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
        >
          <option value="all">All Statuses</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </select>
      </div>

      {/* Table */}
      {loading ? (
        <LoadingMark label="Loading request types..." />
      ) : paginatedTypes.length ? (
        <div className="data-table-wrap rtc-table-wrap">
          <table className="data-table la-table rtc-table">
            <thead>
              <tr>
                <th>Request Type</th>
                <th>Category</th>
                <th>Reviewer</th>
                <th>Submission Requirements</th>
                <th>Multiple Open</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {paginatedTypes.map((t) => (
                <tr key={t.id} className={t.status === "inactive" ? "is-inactive-row" : ""}>
                  <td>
                    <div className="rtc-type-cell">
                      <strong className="rtc-type-name">{t.name}</strong>
                      {t.description ? (
                        <span className="muted rtc-type-desc">{t.description}</span>
                      ) : null}
                    </div>
                  </td>
                  <td>
                    <span className="mr-cat-tag">{CATEGORY_NAMES[t.category] || t.category}</span>
                  </td>
                  <td>
                    <span className="rtc-reviewer-tag">
                      {t.reviewerPermission === "finance" ? "Finance Reviewers" : "HR Reviewers"}
                    </span>
                  </td>
                  <td>
                    <div className="rtc-badges-group">
                      {t.attachmentRequired && (
                        <span className="rtc-badge" title="Employee must upload a file">
                          <Paperclip size={11} aria-hidden /> Attachment
                        </span>
                      )}
                      {t.responseDocumentRequired && (
                        <span
                          className="rtc-badge"
                          title="Reviewer must issue a document on approval"
                        >
                          <FileCheck2 size={11} aria-hidden /> Response Doc
                        </span>
                      )}
                      {t.needsAddressedTo && (
                        <span className="rtc-badge" title="Addressed To required">
                          Addressed To
                        </span>
                      )}
                      {t.needsRequiredBy && (
                        <span className="rtc-badge" title="Required by date required">
                          Required By
                        </span>
                      )}
                      {t.needsFinancialYear && (
                        <span className="rtc-badge" title="Financial Year required">
                          Financial Year
                        </span>
                      )}
                    </div>
                  </td>
                  <td>
                    <span className="rtc-open-rule">
                      {t.allowMultipleOpen ? "Allowed" : "1 Open Only"}
                    </span>
                  </td>
                  <td>
                    <span
                      className={`la-status-badge ${t.status === "active" ? "is-approved" : "is-cancelled"}`}
                    >
                      {t.status === "active" ? "Active" : "Inactive"}
                    </span>
                  </td>
                  <td>
                    <div className="la-action-buttons">
                      <button
                        type="button"
                        className="la-view-link"
                        onClick={() => handleOpenEdit(t)}
                        title="Edit request type"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="la-view-link"
                        style={{ color: t.status === "active" ? "#64748b" : "#0284c7" }}
                        onClick={() => handleToggleStatus(t)}
                        title={t.status === "active" ? "Deactivate type" : "Activate type"}
                      >
                        {t.status === "active" ? "Deactivate" : "Activate"}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {/* Standard Karya Table Pagination */}
          <TablePagination
            page={page}
            pageSize={pageSize}
            totalItems={filteredTypes.length}
            totalPages={totalPages}
            onPageChange={setPage}
            itemLabel="request types"
          />
        </div>
      ) : (
        <div className="la-empty-state">
          <Settings size={42} className="muted" aria-hidden />
          <strong className="la-empty-title">
            {searchQuery || categoryFilter !== "all" || statusFilter !== "all"
              ? "No matching request types"
              : "No request types configured"}
          </strong>
          <p className="la-empty-message">
            {searchQuery || categoryFilter !== "all" || statusFilter !== "all"
              ? "Try adjusting your search query or filters to find what you are looking for."
              : 'Click "Add Request Type" above to create custom request types for your organization.'}
          </p>
        </div>
      )}

      {/* Create / Edit Modal */}
      {isModalOpen && (
        <div className="mr-modal-backdrop" onClick={() => setIsModalOpen(false)}>
          <div
            className="mr-modal rtc-modal"
            role="dialog"
            aria-modal="true"
            aria-label={editingType ? "Edit request type" : "Add request type"}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mr-modal-header">
              <h2>{editingType ? "Edit Request Type" : "Add New Request Type"}</h2>
              <button
                type="button"
                className="mr-modal-close"
                onClick={() => setIsModalOpen(false)}
                aria-label="Close"
              >
                <X size={20} aria-hidden />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="mr-modal-form rtc-modal-form">
              <div className="mr-form-group">
                <label htmlFor="rtc-type-name">Type Name *</label>
                <input
                  id="rtc-type-name"
                  type="text"
                  className="mr-form-input"
                  placeholder="e.g. Employment Verification Letter, PF Form Request..."
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </div>

              <div className="rtc-form-grid">
                <div className="mr-form-group">
                  <label htmlFor="rtc-category">Category *</label>
                  <select
                    id="rtc-category"
                    value={category}
                    onChange={(e) => {
                      const cat = e.target.value as "hr_admin" | "finance" | "forms" | "other";
                      setCategory(cat);
                      if (cat === "finance") setReviewerPermission("finance");
                      else if (cat === "hr_admin" || cat === "other") setReviewerPermission("hr");
                    }}
                    className="mr-form-input"
                  >
                    <option value="hr_admin">HR Administration</option>
                    <option value="finance">Finance</option>
                    <option value="forms">Forms</option>
                    <option value="other">Other</option>
                  </select>
                </div>

                <div className="mr-form-group">
                  <label htmlFor="rtc-reviewer">Routed Reviewer *</label>
                  <select
                    id="rtc-reviewer"
                    value={reviewerPermission}
                    onChange={(e) => setReviewerPermission(e.target.value as "hr" | "finance")}
                    className="mr-form-input"
                  >
                    <option value="hr">HR Reviewers</option>
                    <option value="finance">Finance Reviewers</option>
                  </select>
                </div>
              </div>

              <div className="mr-form-group">
                <label htmlFor="rtc-desc">Description / Instructions for Employees</label>
                <textarea
                  id="rtc-desc"
                  className="mr-form-textarea"
                  placeholder="Shown to employees when selecting this request type..."
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  rows={2}
                />
              </div>

              {/* Requirement Checkboxes */}
              <div className="rtc-checkboxes-section">
                <span className="rtc-checkboxes-title">Form Requirements & Routing Rules</span>

                <label className="rtc-checkbox-label">
                  <input
                    type="checkbox"
                    checked={responseDocumentRequired}
                    onChange={(e) => setResponseDocumentRequired(e.target.checked)}
                  />
                  <span>
                    <strong>Response Document Required on Approval</strong>
                    <small className="muted">
                      Reviewer must attach an issued document (letter, certificate) when approving.
                    </small>
                  </span>
                </label>

                <label className="rtc-checkbox-label">
                  <input
                    type="checkbox"
                    checked={attachmentRequired}
                    onChange={(e) => setAttachmentRequired(e.target.checked)}
                  />
                  <span>
                    <strong>Attachment Required from Employee</strong>
                    <small className="muted">
                      Employee must upload at least one supporting document to submit.
                    </small>
                  </span>
                </label>

                <label className="rtc-checkbox-label">
                  <input
                    type="checkbox"
                    checked={needsAddressedTo}
                    onChange={(e) => setNeedsAddressedTo(e.target.checked)}
                  />
                  <span>
                    <strong>Needs &quot;Addressed To&quot; field</strong>
                    <small className="muted">
                      Shows an &quot;Addressed To&quot; input (for banks, visa authorities, etc.).
                    </small>
                  </span>
                </label>

                <label className="rtc-checkbox-label">
                  <input
                    type="checkbox"
                    checked={needsRequiredBy}
                    onChange={(e) => setNeedsRequiredBy(e.target.checked)}
                  />
                  <span>
                    <strong>Needs &quot;Required By&quot; date</strong>
                    <small className="muted">
                      Shows a date picker for the employee to specify when the document is needed.
                    </small>
                  </span>
                </label>

                <label className="rtc-checkbox-label">
                  <input
                    type="checkbox"
                    checked={needsFinancialYear}
                    onChange={(e) => setNeedsFinancialYear(e.target.checked)}
                  />
                  <span>
                    <strong>Needs Financial Year</strong>
                    <small className="muted">
                      Shows a FY selector (e.g. for Form 16, salary breakup requests).
                    </small>
                  </span>
                </label>

                <label className="rtc-checkbox-label">
                  <input
                    type="checkbox"
                    checked={allowMultipleOpen}
                    onChange={(e) => setAllowMultipleOpen(e.target.checked)}
                  />
                  <span>
                    <strong>Allow multiple open requests</strong>
                    <small className="muted">
                      If unchecked, employees can only have one open request of this type at a time.
                    </small>
                  </span>
                </label>

                <label className="rtc-checkbox-label">
                  <input
                    type="checkbox"
                    checked={status === "active"}
                    onChange={(e) => setStatus(e.target.checked ? "active" : "inactive")}
                  />
                  <span>
                    <strong>Active status</strong>
                    <small className="muted">
                      Only active request types appear in the employee &quot;New Request&quot;
                      catalog.
                    </small>
                  </span>
                </label>
              </div>

              <div className="mr-modal-actions">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setIsModalOpen(false)}
                  disabled={saving}
                >
                  Cancel
                </button>
                <button type="submit" className="btn-primary" disabled={saving || !name.trim()}>
                  {saving
                    ? "Saving..."
                    : editingType
                      ? "Update Request Type"
                      : "Create Request Type"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
