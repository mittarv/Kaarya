import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { api, ApiError } from "../../lib/api";
import {
  IconArrowUpDown,
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconDepartments,
  IconDotsVertical,
  IconFigmaEdit,
  IconFigmaTrash,
  IconPlus,
  IconPower,
  IconSearch,
  IconTrash,
  IconX,
} from "../admin/icons";
import { usePlatform } from "../admin/PlatformContext";

export type InstanceJobTitle = {
  id: string;
  name: string;
  description: string | null;
  status: string;
  instanceDepartmentId: string;
  departmentName: string;
  createdAt?: string;
};

type DepartmentOption = {
  id: string;
  name: string;
};

type SortField = "name" | "departmentName" | "status" | "createdAt";
type SortDirection = "asc" | "desc";
type StatusFilter = "all" | "active" | "inactive";

type ToastState = {
  type: "success" | "error";
  title: string;
  subtitle?: string;
};

function formatCreatedDate(isoString?: string): string {
  if (!isoString) return "—";
  const date = new Date(isoString);
  if (isNaN(date.getTime())) return isoString;
  const day = String(date.getDate()).padStart(2, "0");
  const monthNames = [
    "Jan",
    "Feb",
    "March",
    "April",
    "May",
    "June",
    "July",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  const month = monthNames[date.getMonth()];
  const year = date.getFullYear();
  return `${day} ${month} ${year}`;
}

export default function JobTitlesSettingsPage({
  _embedded = false,
}: {
  _embedded?: boolean;
  embedded?: boolean;
}) {
  const { setError: setPlatformError } = usePlatform();
  const [rows, setRows] = useState<InstanceJobTitle[]>([]);
  const [departments, setDepartments] = useState<DepartmentOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [sortField, setSortField] = useState<SortField>("name");
  const [sortDir, setSortDir] = useState<SortDirection>("asc");
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 8;

  // Active kebab action popover menu id
  const [activeMenuId, setActiveMenuId] = useState<string | null>(null);

  // Add Job Title Modal state
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addName, setAddName] = useState("");
  const [addDepartmentId, setAddDepartmentId] = useState("");
  const [addDescription, setAddDescription] = useState("");
  const [addStatus, setAddStatus] = useState<"active" | "inactive">("active");
  const [savingAdd, setSavingAdd] = useState(false);
  const [addError, setAddError] = useState("");

  // Edit Job Title Modal state
  const [editRow, setEditRow] = useState<InstanceJobTitle | null>(null);
  const [editName, setEditName] = useState("");
  const [editDepartmentId, setEditDepartmentId] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editStatus, setEditStatus] = useState<"active" | "inactive">("active");
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState("");

  // Deactivate / Activate Modal state
  const [deactivateRow, setDeactivateRow] = useState<InstanceJobTitle | null>(null);
  const [statusUpdating, setStatusUpdating] = useState(false);

  // Delete Modal state
  const [deleteRow, setDeleteRow] = useState<InstanceJobTitle | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [blockedDelete, setBlockedDelete] = useState<{ name: string; message: string } | null>(
    null,
  );

  // Toast Notification state
  const [toast, setToast] = useState<ToastState | null>(null);

  // Fetch Job Titles and Departments from authentic backend APIs
  const reload = useCallback(async () => {
    try {
      const [titlesRes, deptsRes] = await Promise.all([
        api<{ success: true; data: InstanceJobTitle[] }>("/api/platform/structure/job-titles"),
        api<{ success: true; data: DepartmentOption[] }>("/api/platform/departments"),
      ]);
      setRows(titlesRes.data);
      setDepartments(deptsRes.data);
    } catch (err) {
      setPlatformError(err instanceof Error ? err.message : "Could not load job titles.");
    } finally {
      setLoading(false);
    }
  }, [setPlatformError]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // Auto-dismiss floating toast after 5s
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  // Click outside to close action menu popover
  useEffect(() => {
    if (!activeMenuId) return;
    const handleDocumentClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest(".dept-action-cell")) {
        setActiveMenuId(null);
      }
    };
    window.addEventListener("mousedown", handleDocumentClick);
    return () => window.removeEventListener("mousedown", handleDocumentClick);
  }, [activeMenuId]);

  // Sort handler
  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortDir("asc");
    }
  };

  // Filtered & sorted records
  const filteredRows = useMemo(() => {
    let result = rows;
    const q = search.trim().toLowerCase();
    if (q) {
      result = result.filter(
        (r) =>
          r.name.toLowerCase().includes(q) ||
          r.departmentName.toLowerCase().includes(q) ||
          (r.description && r.description.toLowerCase().includes(q)),
      );
    }

    if (statusFilter !== "all") {
      result = result.filter((r) => r.status.toLowerCase() === statusFilter);
    }

    return [...result].toSorted((a, b) => {
      let comparison = 0;
      if (sortField === "name") {
        comparison = a.name.localeCompare(b.name);
      } else if (sortField === "departmentName") {
        comparison = a.departmentName.localeCompare(b.departmentName);
      } else if (sortField === "status") {
        comparison = a.status.localeCompare(b.status);
      } else if (sortField === "createdAt") {
        const da = a.createdAt ? new Date(a.createdAt).getTime() : 0;
        const db = b.createdAt ? new Date(b.createdAt).getTime() : 0;
        comparison = da - db;
      }
      return sortDir === "asc" ? comparison : -comparison;
    });
  }, [rows, search, statusFilter, sortField, sortDir]);

  // Pagination
  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const paginatedRows = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredRows.slice(start, start + pageSize);
  }, [filteredRows, currentPage, pageSize]);

  // Open Add Modal
  const openAddModal = () => {
    setAddName("");
    setAddDepartmentId(departments[0]?.id || "");
    setAddDescription("");
    setAddStatus("active");
    setAddError("");
    setAddModalOpen(true);
  };

  // Submit Add Job Title
  const handleAddSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = addName.trim();
    if (trimmed.length < 2) {
      setAddError("Job title name must be at least 2 characters.");
      return;
    }
    if (!addDepartmentId) {
      setAddError("Please select a department.");
      return;
    }

    setSavingAdd(true);
    setAddError("");
    try {
      await api<{ success: true; message?: string; data: InstanceJobTitle }>(
        "/api/platform/structure/job-titles",
        {
          method: "POST",
          body: JSON.stringify({
            name: trimmed,
            instanceDepartmentId: addDepartmentId,
            description: addDescription.trim() || undefined,
            status: addStatus,
          }),
        },
      );

      setAddModalOpen(false);
      await reload();
      setToast({
        type: "success",
        title: "Job title added successfully",
        subtitle: `The ${trimmed} job title has been created.`,
      });
    } catch (err) {
      setAddError(err instanceof Error ? err.message : "Failed to add job title.");
    } finally {
      setSavingAdd(false);
    }
  };

  // Open Edit Modal
  const openEditModal = (row: InstanceJobTitle) => {
    setActiveMenuId(null);
    setEditRow(row);
    setEditName(row.name);
    setEditDepartmentId(row.instanceDepartmentId);
    setEditDescription(row.description || "");
    setEditStatus(row.status.toLowerCase() === "inactive" ? "inactive" : "active");
    setEditError("");
  };

  // Submit Edit Job Title
  const handleEditSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editRow) return;
    const trimmed = editName.trim();
    if (trimmed.length < 2) {
      setEditError("Job title name must be at least 2 characters.");
      return;
    }
    if (!editDepartmentId) {
      setEditError("Please select a department.");
      return;
    }

    setSavingEdit(true);
    setEditError("");
    try {
      await api<{ success: true; message?: string; data: InstanceJobTitle }>(
        `/api/platform/structure/job-titles/${editRow.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            name: trimmed,
            instanceDepartmentId: editDepartmentId,
            description: editDescription.trim() || undefined,
            status: editStatus,
          }),
        },
      );

      setEditRow(null);
      await reload();
      setToast({
        type: "success",
        title: "Job title updated successfully",
        subtitle: `The job title has been updated to "${trimmed}".`,
      });
    } catch (err) {
      setEditError(err instanceof Error ? err.message : "Failed to update job title.");
    } finally {
      setSavingEdit(false);
    }
  };

  // Toggle Status (Deactivate / Activate)
  const handleConfirmToggleStatus = async () => {
    if (!deactivateRow) return;
    const isCurrentlyActive = deactivateRow.status.toLowerCase() === "active";
    const nextStatus = isCurrentlyActive ? "inactive" : "active";
    const titleName = deactivateRow.name;

    setStatusUpdating(true);
    try {
      await api<{ success: true; message?: string }>(
        `/api/platform/structure/job-titles/${deactivateRow.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            name: deactivateRow.name,
            instanceDepartmentId: deactivateRow.instanceDepartmentId,
            status: nextStatus,
          }),
        },
      );

      setRows((prev) =>
        prev.map((item) => (item.id === deactivateRow.id ? { ...item, status: nextStatus } : item)),
      );
      setDeactivateRow(null);

      if (nextStatus === "inactive") {
        setToast({
          type: "success",
          title: "Job title Deactivated successfully",
          subtitle: `The ${titleName} job title has been deactivated .`,
        });
      } else {
        setToast({
          type: "success",
          title: "Job title Activated successfully",
          subtitle: `The ${titleName} job title has been activated .`,
        });
      }
      await reload();
    } catch (err) {
      setToast({
        type: "error",
        title: "Action failed",
        subtitle: err instanceof Error ? err.message : "Could not update job title status.",
      });
      setDeactivateRow(null);
    } finally {
      setStatusUpdating(false);
    }
  };

  // Delete Confirmation
  const handleConfirmDelete = async () => {
    if (!deleteRow || deleting) return;
    const titleId = deleteRow.id;
    const titleName = deleteRow.name;

    setDeleting(true);
    try {
      await api<{ success: true; message?: string }>(
        `/api/platform/structure/job-titles/${titleId}`,
        {
          method: "DELETE",
        },
      );

      setRows((prev) => prev.filter((item) => item.id !== titleId));
      setDeleteRow(null);
      setToast({
        type: "success",
        title: "Job title deleted successfully",
        subtitle: `The ${titleName} job title has been permanently removed .`,
      });
      await reload();
    } catch (err) {
      setDeleteRow(null);
      const is409 =
        (err instanceof ApiError && err.status === 409) ||
        (typeof err === "object" &&
          err !== null &&
          "status" in err &&
          (err as { status: number }).status === 409);
      if (is409) {
        setBlockedDelete({
          name: titleName,
          message:
            (err as Error).message ||
            "Employees still use this job title. Reassign them before deleting it.",
        });
      } else {
        setToast({
          type: "error",
          title: "Deletion failed",
          subtitle: err instanceof Error ? err.message : "Could not delete job title.",
        });
      }
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="org-structure-departments-root">
      {/* Toast Notification Banner (Node 2429:10862 / 2429:9739) */}
      {toast ? (
        <div
          className={`figma-toast-banner ${toast.type === "error" ? "is-error" : ""}`}
          role="status"
          aria-live="polite"
        >
          <div className="figma-toast-icon-wrap" aria-hidden="true">
            {toast.type === "success" ? (
              <IconCheck width={16} height={16} />
            ) : (
              <IconX width={16} height={16} />
            )}
          </div>
          <div className="figma-toast-copy">
            <div
              className="figma-toast-title"
              style={{
                fontFamily: "'Inter', sans-serif",
                fontWeight: 600,
                fontSize: "14px",
                lineHeight: "100%",
                letterSpacing: "0%",
              }}
            >
              {toast.title}
            </div>
            {toast.subtitle ? (
              <div
                className="figma-toast-subtext"
                style={{
                  fontFamily: "'Inter', sans-serif",
                  fontWeight: 500,
                  fontSize: "14px",
                  lineHeight: "24px",
                  letterSpacing: "0.5%",
                }}
              >
                {toast.subtitle}
              </div>
            ) : null}
          </div>
          <button
            type="button"
            className="figma-toast-close"
            onClick={() => setToast(null)}
            aria-label="Dismiss notification"
          >
            <IconX width={16} height={16} />
          </button>
        </div>
      ) : null}

      {/* Toolbar: Search, Status Filter & Add Action (Node 2429:8540 / 2429:10953) */}
      <div className="org-structure-toolbar">
        <div className="org-structure-search">
          <IconSearch width={16} height={16} className="org-structure-search-icon" />
          <input
            type="text"
            className="org-structure-search-input"
            role="searchbox"
            aria-label="Search job titles"
            placeholder="Search job titles..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setCurrentPage(1);
            }}
          />
          {search ? (
            <button
              type="button"
              className="org-structure-search-clear"
              onClick={() => {
                setSearch("");
                setCurrentPage(1);
              }}
              aria-label="Clear search"
            >
              <IconX width={14} height={14} />
            </button>
          ) : null}
        </div>

        {/* Status Filter */}
        <div className="org-structure-filter-wrap">
          <select
            className="org-structure-status-select"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as StatusFilter);
              setCurrentPage(1);
            }}
            aria-label="Filter by status"
          >
            <option value="all">All statuses</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
        </div>

        <button type="button" className="org-structure-add-btn" onClick={openAddModal}>
          <IconPlus width={16} height={16} />
          <span>Add Job Titles</span>
        </button>
      </div>

      {/* Main Table: 5 agreed columns (Node 2429:10953) */}
      <div className="org-structure-table-container">
        {loading ? (
          <div className="departments-skeleton" aria-busy="true" aria-label="Loading job titles">
            {Array.from({ length: 4 }, (_, idx) => (
              <div key={idx} className="departments-skeleton-row">
                <span className="departments-skeleton-bar" style={{ width: "38%" }} />
                <span className="departments-skeleton-bar" style={{ width: "5.5rem" }} />
                <span className="departments-skeleton-bar" style={{ width: "8rem" }} />
              </div>
            ))}
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="departments-empty">
            <IconDepartments width={32} height={32} aria-hidden />
            <h3>{rows.length === 0 ? "No job titles yet" : "No matching job titles"}</h3>
            <p>
              {rows.length === 0
                ? "Create a job title to define employee roles and responsibilities."
                : "Try a different search term or clear the search input."}
            </p>
            {rows.length === 0 ? (
              <button type="button" className="org-structure-add-btn" onClick={openAddModal}>
                <IconPlus width={16} height={16} />
                <span>Add Job Titles</span>
              </button>
            ) : (
              <button
                type="button"
                className="figma-btn figma-btn-outline"
                onClick={() => {
                  setSearch("");
                  setStatusFilter("all");
                  setCurrentPage(1);
                }}
              >
                Clear search
              </button>
            )}
          </div>
        ) : (
          <table className="org-structure-table">
            <thead>
              <tr>
                <th scope="col">
                  <button
                    type="button"
                    className="table-sort-btn"
                    onClick={() => handleSort("name")}
                  >
                    <span>Job Title</span>
                    <IconArrowUpDown width={12} height={12} />
                  </button>
                </th>
                <th scope="col">
                  <button
                    type="button"
                    className="table-sort-btn"
                    onClick={() => handleSort("departmentName")}
                  >
                    <span>Department</span>
                    <IconArrowUpDown width={12} height={12} />
                  </button>
                </th>
                <th scope="col">
                  <button
                    type="button"
                    className="table-sort-btn"
                    onClick={() => handleSort("status")}
                  >
                    <span>Status</span>
                    <IconArrowUpDown width={12} height={12} />
                  </button>
                </th>
                <th scope="col">
                  <button
                    type="button"
                    className="table-sort-btn"
                    onClick={() => handleSort("createdAt")}
                  >
                    <span>Created On</span>
                    <IconArrowUpDown width={12} height={12} />
                  </button>
                </th>
                <th scope="col" className="text-right">
                  <span>Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {paginatedRows.map((row) => {
                const isActive = (row.status || "active").toLowerCase() === "active";
                const isMenuOpen = activeMenuId === row.id;

                return (
                  <tr key={row.id}>
                    <td className="font-medium text-slate-900">{row.name}</td>
                    <td className="text-slate-600">{row.departmentName}</td>
                    <td>
                      <span
                        className={`figma-status-badge ${isActive ? "is-active" : "is-inactive"}`}
                      >
                        <span className="figma-badge-dot" />
                        <span>{isActive ? "Active" : "Inactive"}</span>
                      </span>
                    </td>
                    <td className="text-slate-600">{formatCreatedDate(row.createdAt)}</td>
                    <td className="dept-action-cell">
                      <button
                        type="button"
                        className={`dept-kebab-btn ${isMenuOpen ? "is-open" : ""}`}
                        aria-label={`Actions for ${row.name}`}
                        aria-haspopup="menu"
                        aria-expanded={isMenuOpen}
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveMenuId(isMenuOpen ? null : row.id);
                        }}
                      >
                        <IconDotsVertical width={18} height={18} />
                      </button>

                      {/* Dropdown Action Menu */}
                      {isMenuOpen ? (
                        <div
                          className="dept-action-popover"
                          role="menu"
                          aria-label={`Actions for ${row.name}`}
                          onClick={(e) => e.stopPropagation()}
                          onMouseDown={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            className="dept-popover-item"
                            role="menuitem"
                            onClick={() => openEditModal(row)}
                          >
                            <IconFigmaEdit width={16} height={16} />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            className="dept-popover-item"
                            role="menuitem"
                            onClick={() => {
                              setActiveMenuId(null);
                              setDeactivateRow(row);
                            }}
                          >
                            <IconPower width={16} height={16} />
                            <span>{isActive ? "Deactivate" : "Activate"}</span>
                          </button>
                          <button
                            type="button"
                            className="dept-popover-item is-danger"
                            role="menuitem"
                            onClick={() => {
                              setActiveMenuId(null);
                              setDeleteRow(row);
                            }}
                          >
                            <IconFigmaTrash width={16} height={16} />
                            <span>Delete</span>
                          </button>
                        </div>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Pagination Controls */}
      {!loading && totalPages > 1 ? (
        <div className="org-structure-pagination">
          <button
            type="button"
            className="pagination-nav-btn"
            disabled={currentPage <= 1}
            onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
            aria-label="Previous page"
          >
            <IconChevronLeft width={14} height={14} />
          </button>
          {Array.from({ length: totalPages }, (_, i) => i + 1).map((page) => (
            <button
              key={page}
              type="button"
              className={`pagination-page-btn ${page === currentPage ? "is-active" : ""}`}
              onClick={() => setCurrentPage(page)}
              aria-current={page === currentPage ? "page" : undefined}
            >
              {page}
            </button>
          ))}
          <button
            type="button"
            className="pagination-nav-btn"
            disabled={currentPage >= totalPages}
            onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
            aria-label="Next page"
          >
            <IconChevronRight width={14} height={14} />
          </button>
        </div>
      ) : null}

      {/* ===================================================================
          Add Job Title Modal (Figma Node 2429:11122 with 4 functional fields)
          =================================================================== */}
      {addModalOpen ? (
        <div
          className="figma-modal-overlay"
          onClick={() => !savingAdd && setAddModalOpen(false)}
          role="presentation"
        >
          <div
            className="figma-modal figma-modal-form"
            role="dialog"
            aria-modal="true"
            aria-labelledby="add-job-title-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="figma-modal-header">
              <div className="figma-modal-header-copy">
                <h2 id="add-job-title-modal-title">Add Job title</h2>
                <p>
                  Establish clear job titles to define employee roles and responsibilities across
                  the organization.
                </p>
              </div>
              <button
                type="button"
                className="figma-modal-close"
                disabled={savingAdd}
                onClick={() => setAddModalOpen(false)}
                aria-label="Close modal"
              >
                <IconX width={16} height={16} />
              </button>
            </div>

            <form onSubmit={handleAddSubmit} className="figma-modal-body">
              {addError ? <div className="figma-form-error">{addError}</div> : null}

              {/* 1. Job Title Name */}
              <label className="figma-modal-field">
                <span>Job Title</span>
                <input
                  type="text"
                  required
                  autoFocus
                  placeholder="e.g. Software Engineer"
                  value={addName}
                  onChange={(e) => setAddName(e.target.value)}
                  disabled={savingAdd}
                />
              </label>

              {/* 2. Department Selector */}
              <label className="figma-modal-field">
                <span>Department</span>
                <select
                  required
                  value={addDepartmentId}
                  onChange={(e) => setAddDepartmentId(e.target.value)}
                  disabled={savingAdd}
                >
                  <option value="">Select a department</option>
                  {departments.map((dept) => (
                    <option key={dept.id} value={dept.id}>
                      {dept.name}
                    </option>
                  ))}
                </select>
              </label>

              {/* 3. Description */}
              <label className="figma-modal-field">
                <span>Description</span>
                <input
                  type="text"
                  placeholder="Optional notes or role overview"
                  value={addDescription}
                  onChange={(e) => setAddDescription(e.target.value)}
                  disabled={savingAdd}
                />
              </label>

              {/* 4. Status */}
              <label className="figma-modal-field">
                <span>Status</span>
                <select
                  value={addStatus}
                  onChange={(e) => setAddStatus(e.target.value as "active" | "inactive")}
                  disabled={savingAdd}
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </label>

              <div className="figma-modal-footer">
                <button
                  type="button"
                  className="figma-btn figma-btn-outline"
                  disabled={savingAdd}
                  onClick={() => setAddModalOpen(false)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="figma-btn figma-btn-primary"
                  disabled={savingAdd || !addName.trim() || !addDepartmentId}
                >
                  {savingAdd ? "Adding…" : "Add Job Title"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* ===================================================================
          Edit Job Title Modal (Matching Figma styling with 4 functional fields)
          =================================================================== */}
      {editRow ? (
        <div
          className="figma-modal-overlay"
          onClick={() => !savingEdit && setEditRow(null)}
          role="presentation"
        >
          <div
            className="figma-modal figma-modal-form"
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-job-title-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="figma-modal-header">
              <div className="figma-modal-header-copy">
                <h2 id="edit-job-title-modal-title">Edit Job Title</h2>
                <p>
                  Update the job title details. Changes will reflect across all assigned entities.
                </p>
              </div>
              <button
                type="button"
                className="figma-modal-close"
                disabled={savingEdit}
                onClick={() => setEditRow(null)}
                aria-label="Close modal"
              >
                <IconX width={16} height={16} />
              </button>
            </div>

            <form onSubmit={handleEditSubmit} className="figma-modal-body">
              {editError ? <div className="figma-form-error">{editError}</div> : null}

              {/* 1. Job Title Name */}
              <label className="figma-modal-field">
                <span>Job Title</span>
                <input
                  type="text"
                  required
                  autoFocus
                  placeholder="e.g. Software Engineer"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  disabled={savingEdit}
                />
              </label>

              {/* 2. Department Selector */}
              <label className="figma-modal-field">
                <span>Department</span>
                <select
                  required
                  value={editDepartmentId}
                  onChange={(e) => setEditDepartmentId(e.target.value)}
                  disabled={savingEdit}
                >
                  <option value="">Select a department</option>
                  {departments.map((dept) => (
                    <option key={dept.id} value={dept.id}>
                      {dept.name}
                    </option>
                  ))}
                </select>
              </label>

              {/* 3. Description */}
              <label className="figma-modal-field">
                <span>Description</span>
                <input
                  type="text"
                  placeholder="Optional notes or role overview"
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  disabled={savingEdit}
                />
              </label>

              {/* 4. Status */}
              <label className="figma-modal-field">
                <span>Status</span>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as "active" | "inactive")}
                  disabled={savingEdit}
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </label>

              <div className="figma-modal-footer">
                <button
                  type="button"
                  className="figma-btn figma-btn-outline"
                  disabled={savingEdit}
                  onClick={() => setEditRow(null)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="figma-btn figma-btn-primary"
                  disabled={savingEdit || !editName.trim() || !editDepartmentId}
                >
                  {savingEdit ? "Saving…" : "Save Changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* ===================================================================
          Deactivate / Activate Confirmation Modal (Consistent UAM/Figma style)
          =================================================================== */}
      {deactivateRow ? (
        <div
          className="uam-modal-overlay"
          onClick={() => !statusUpdating && setDeactivateRow(null)}
          role="presentation"
        >
          <div
            className="uam-modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="status-toggle-title"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="uam-modal-close-btn"
              disabled={statusUpdating}
              onClick={() => setDeactivateRow(null)}
              aria-label="Close modal"
            >
              <IconX width={20} height={20} />
            </button>

            {deactivateRow.status.toLowerCase() !== "active" ? (
              <div
                className="uam-modal-badge"
                style={{
                  background: "#dcfce7",
                  borderColor: "#86efac",
                }}
                aria-hidden="true"
              >
                <IconPower
                  width={28}
                  height={28}
                  style={{
                    color: "#15803d",
                  }}
                />
              </div>
            ) : (
              <div className="uam-modal-badge" aria-hidden="true">
                <svg
                  width="33"
                  height="36"
                  viewBox="0 0 33 36"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                  className="uam-modal-trash-icon"
                >
                  <path
                    d="M28.75 7.08203L27.7172 23.7905L27.717 23.7928C27.4531 28.0601 27.3211 30.1941 26.2513 31.7285C25.7222 32.4872 25.0412 33.1275 24.2512 33.6087C22.6535 34.582 20.515 34.582 16.2378 34.582C11.9552 34.582 9.81383 34.582 8.21508 33.6069C7.42467 33.1249 6.74333 32.4834 6.21447 31.7234C5.1448 30.1864 5.01575 28.0489 4.75768 23.774L3.75 7.08203"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    stroke="#B63E45"
                  />
                  <path
                    d="M1.25 7.08333H9.67153M9.67153 7.08333H23.0095M9.67153 7.08333L10.681 4.86877C11.4177 3.25258 11.7861 2.4445 12.4455 1.93862C12.5916 1.8265 12.7468 1.72668 12.9095 1.6402C13.6433 1.25 14.5313 1.25 16.3075 1.25C18.0402 1.25 18.9065 1.25 19.6283 1.6245C19.7885 1.70757 19.9417 1.8035 20.0862 1.91135C20.738 2.39753 21.116 3.1771 21.8718 4.73622L23.0095 7.08333M23.0095 7.08333H31.25"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    stroke="#B63E45"
                  />
                  <path
                    d="M12.082 25.416V15.416"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    stroke="#B63E45"
                  />
                  <path
                    d="M20.418 25.416V15.416"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    stroke="#B63E45"
                  />
                </svg>
              </div>
            )}

            <div className="uam-modal-content">
              <h3 id="status-toggle-title" className="uam-modal-title">
                {deactivateRow.status.toLowerCase() === "active"
                  ? "Deactivate Job Title"
                  : "Activate Job Title"}
              </h3>
              <p className="uam-modal-desc">
                {deactivateRow.status.toLowerCase() === "active"
                  ? `Are you sure you want to deactivate "${deactivateRow.name}" job title? Users assigned to this title may lose associated permissions.`
                  : `Are you sure you want to activate "${deactivateRow.name}" job title?`}
              </p>
            </div>

            <div className="uam-modal-actions">
              <button
                type="button"
                className="uam-modal-btn-cancel"
                disabled={statusUpdating}
                onClick={() => setDeactivateRow(null)}
              >
                <span className="uam-modal-btn-label">Cancel</span>
              </button>
              <button
                type="button"
                className="uam-modal-btn-delete"
                style={{
                  background:
                    deactivateRow.status.toLowerCase() === "active" ? "#b63e45" : "#16a34a",
                }}
                disabled={statusUpdating}
                onClick={() => void handleConfirmToggleStatus()}
              >
                <span className="uam-modal-btn-label">
                  {statusUpdating
                    ? "Updating…"
                    : deactivateRow.status.toLowerCase() === "active"
                      ? "Deactivate"
                      : "Activate"}
                </span>
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* ===================================================================
          Delete Confirmation Modal (UAM style with exact trash icon)
          =================================================================== */}
      {deleteRow ? (
        <div
          className="uam-modal-overlay"
          onClick={() => !deleting && setDeleteRow(null)}
          role="presentation"
        >
          <div
            className="uam-modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-job-title-title"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="uam-modal-close-btn"
              disabled={deleting}
              onClick={() => setDeleteRow(null)}
              aria-label="Close modal"
            >
              <IconX width={20} height={20} />
            </button>

            <div className="uam-modal-badge" aria-hidden="true">
              <svg
                width="33"
                height="36"
                viewBox="0 0 33 36"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
                className="uam-modal-trash-icon"
              >
                <path
                  d="M28.75 7.08203L27.7172 23.7905L27.717 23.7928C27.4531 28.0601 27.3211 30.1941 26.2513 31.7285C25.7222 32.4872 25.0412 33.1275 24.2512 33.6087C22.6535 34.582 20.515 34.582 16.2378 34.582C11.9552 34.582 9.81383 34.582 8.21508 33.6069C7.42467 33.1249 6.74333 32.4834 6.21447 31.7234C5.1448 30.1864 5.01575 28.0489 4.75768 23.774L3.75 7.08203"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  stroke="#B63E45"
                />
                <path
                  d="M1.25 7.08333H9.67153M9.67153 7.08333H23.0095M9.67153 7.08333L10.681 4.86877C11.4177 3.25258 11.7861 2.4445 12.4455 1.93862C12.5916 1.8265 12.7468 1.72668 12.9095 1.6402C13.6433 1.25 14.5313 1.25 16.3075 1.25C18.0402 1.25 18.9065 1.25 19.6283 1.6245C19.7885 1.70757 19.9417 1.8035 20.0862 1.91135C20.738 2.39753 21.116 3.1771 21.8718 4.73622L23.0095 7.08333M23.0095 7.08333H31.25"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  stroke="#B63E45"
                />
                <path
                  d="M12.082 25.416V15.416"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  stroke="#B63E45"
                />
                <path
                  d="M20.418 25.416V15.416"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  stroke="#B63E45"
                />
              </svg>
            </div>

            <div className="uam-modal-content">
              <h3 id="delete-job-title-title" className="uam-modal-title">
                Delete Job Title
              </h3>
              <p className="uam-modal-desc">
                Are you sure you want to delete &quot;{deleteRow.name}&quot; job title?
              </p>
            </div>

            <div className="uam-modal-actions">
              <button
                type="button"
                className="uam-modal-btn-cancel"
                disabled={deleting}
                onClick={() => setDeleteRow(null)}
              >
                <span className="uam-modal-btn-label">Cancel</span>
              </button>
              <button
                type="button"
                className="uam-modal-btn-delete"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
              >
                <span className="uam-modal-btn-label">{deleting ? "Deleting…" : "Delete"}</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* ===================================================================
          Blocked Delete Modal (409 Conflict: employees still use this title)
          =================================================================== */}
      {blockedDelete ? (
        <div
          className="figma-modal-overlay"
          onClick={() => setBlockedDelete(null)}
          role="presentation"
        >
          <div
            className="figma-modal figma-modal-confirm"
            role="dialog"
            aria-modal="true"
            aria-labelledby="blocked-delete-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="figma-confirm-icon-wrap" aria-hidden="true">
              <IconTrash width={28} height={28} />
            </div>
            <h2 id="blocked-delete-title" className="figma-confirm-title">
              Cannot delete job title
            </h2>
            <p className="figma-confirm-text">{blockedDelete.message}</p>
            <div className="figma-confirm-actions">
              <button
                type="button"
                className="figma-btn figma-btn-primary"
                onClick={() => setBlockedDelete(null)}
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
