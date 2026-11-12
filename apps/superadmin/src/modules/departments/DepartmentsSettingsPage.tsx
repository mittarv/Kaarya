import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { api, ApiError } from "../../lib/api";
import {
  IconArrowUpDown,
  IconCalendar,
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

type InstanceDepartment = {
  id: string;
  name: string;
  status: string;
  createdAt: string;
  updatedAt: string;
};

type SortField = "name" | "status" | "createdAt";
type SortDirection = "asc" | "desc";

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

function getTodayFormatted(): string {
  const now = new Date();
  const day = String(now.getDate()).padStart(2, "0");
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const year = now.getFullYear();
  return `${day}-${month}-${year}`;
}

export default function DepartmentsSettingsPage({
  _embedded = false,
}: {
  _embedded?: boolean;
  embedded?: boolean;
}) {
  const { setError: setPlatformError } = usePlatform();
  const [rows, setRows] = useState<InstanceDepartment[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [sortField, setSortField] = useState<SortField>("name");
  const [sortDir, setSortDir] = useState<SortDirection>("asc");
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 8;

  // Active popover action menu row id
  const [activeMenuId, setActiveMenuId] = useState<string | null>(null);

  // Modals
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addName, setAddName] = useState("");
  const [addDate, setAddDate] = useState("");
  const [savingAdd, setSavingAdd] = useState(false);
  const [addError, setAddError] = useState("");

  const [editRow, setEditRow] = useState<InstanceDepartment | null>(null);
  const [editName, setEditName] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState("");

  const [deactivateRow, setDeactivateRow] = useState<InstanceDepartment | null>(null);
  const [statusUpdating, setStatusUpdating] = useState(false);

  const [deleteRow, setDeleteRow] = useState<InstanceDepartment | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [blockedDelete, setBlockedDelete] = useState<{ name: string; message: string } | null>(
    null,
  );

  // Floating Toast notification
  const [toast, setToast] = useState<ToastState | null>(null);

  const reload = useCallback(async () => {
    try {
      const body = await api<{ success: true; data: InstanceDepartment[] }>(
        "/api/platform/departments",
      );
      setRows(body.data);
    } catch (err) {
      setRows([]);
      setPlatformError(err instanceof Error ? err.message : "Could not load departments.");
    } finally {
      setLoading(false);
    }
  }, [setPlatformError]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // Close 3-dots action menu on click outside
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

  // Auto-dismiss toast after 5 seconds
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  // Sorting handler
  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortDir("asc");
    }
    setCurrentPage(1);
  };

  // Filtered and sorted rows
  const sortedRows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const filtered = needle ? rows.filter((row) => row.name.toLowerCase().includes(needle)) : rows;

    return filtered.toSorted((a, b) => {
      let comparison = 0;
      if (sortField === "name") {
        comparison = a.name.localeCompare(b.name);
      } else if (sortField === "status") {
        const aStatus = (a.status || "active").toLowerCase();
        const bStatus = (b.status || "active").toLowerCase();
        comparison = aStatus.localeCompare(bStatus);
      } else if (sortField === "createdAt") {
        const aTime = new Date(a.createdAt || 0).getTime();
        const bTime = new Date(b.createdAt || 0).getTime();
        comparison = aTime - bTime;
      }
      return sortDir === "asc" ? comparison : -comparison;
    });
  }, [rows, search, sortField, sortDir]);

  // Pagination calculation
  const totalPages = Math.max(1, Math.ceil(sortedRows.length / pageSize));
  const currentPageSafe = Math.min(currentPage, totalPages);
  const paginatedRows = useMemo(() => {
    const start = (currentPageSafe - 1) * pageSize;
    return sortedRows.slice(start, start + pageSize);
  }, [sortedRows, currentPageSafe, pageSize]);

  // Modal open helpers
  const openAddModal = () => {
    setAddName("");
    setAddDate(getTodayFormatted());
    setAddError("");
    setActiveMenuId(null);
    setAddModalOpen(true);
  };

  const openEditModal = (row: InstanceDepartment) => {
    setEditRow(row);
    setEditName(row.name);
    setEditError("");
    setActiveMenuId(null);
  };

  // Add Department Submission
  const handleAddSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = addName.trim();
    if (!trimmed || savingAdd) return;

    setSavingAdd(true);
    setAddError("");
    try {
      const res = await api<{ success: true; message: string; data: InstanceDepartment }>(
        "/api/platform/departments",
        {
          method: "POST",
          body: JSON.stringify({ name: trimmed, status: "active" }),
        },
      );
      setRows((prev) => [...prev, res.data].toSorted((a, b) => a.name.localeCompare(b.name)));
      setAddModalOpen(false);
      setToast({
        type: "success",
        title: "Department added successfully",
        subtitle: `The ${res.data.name} department has been created.`,
      });
    } catch (err) {
      setAddError(err instanceof Error ? err.message : "Could not create department.");
    } finally {
      setSavingAdd(false);
    }
  };

  // Edit / Rename Department Submission
  const handleEditSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editRow || savingEdit) return;
    const trimmed = editName.trim();
    if (!trimmed) return;

    setSavingEdit(true);
    setEditError("");
    try {
      const res = await api<{ success: true; message: string; data: InstanceDepartment }>(
        `/api/platform/departments/${editRow.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({ name: trimmed, status: editRow.status }),
        },
      );
      setRows((prev) =>
        prev
          .map((item) => (item.id === editRow.id ? res.data : item))
          .toSorted((a, b) => a.name.localeCompare(b.name)),
      );
      setEditRow(null);
      setToast({
        type: "success",
        title: "Department updated successfully",
        subtitle: `The department has been renamed to "${res.data.name}".`,
      });
    } catch (err) {
      setEditError(err instanceof Error ? err.message : "Could not rename department.");
    } finally {
      setSavingEdit(false);
    }
  };

  // Deactivate / Activate Department Confirmation
  const handleConfirmStatus = async () => {
    if (!deactivateRow || statusUpdating) return;
    const currentStatus = (deactivateRow.status || "active").toLowerCase();
    const nextStatus = currentStatus === "active" ? "inactive" : "active";

    setStatusUpdating(true);
    try {
      const res = await api<{ success: true; message: string; data: InstanceDepartment }>(
        `/api/platform/departments/${deactivateRow.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({ name: deactivateRow.name, status: nextStatus }),
        },
      );
      setRows((prev) => prev.map((item) => (item.id === deactivateRow.id ? res.data : item)));
      const depName = deactivateRow.name;
      setDeactivateRow(null);

      if (nextStatus === "inactive") {
        setToast({
          type: "success",
          title: "Department Deactivated successfully",
          subtitle: `The ${depName} department has been deactivated .`,
        });
      } else {
        setToast({
          type: "success",
          title: "Department Activated successfully",
          subtitle: `The ${depName} department has been activated .`,
        });
      }
    } catch (err) {
      setToast({
        type: "error",
        title: "Action failed",
        subtitle: err instanceof Error ? err.message : "Could not update department status.",
      });
      setDeactivateRow(null);
    } finally {
      setStatusUpdating(false);
    }
  };

  // Delete Department Confirmation
  const handleConfirmDelete = async () => {
    if (!deleteRow || deleting) return;
    const depId = deleteRow.id;
    const depName = deleteRow.name;

    setDeleting(true);
    try {
      await api<{ success: true; message: string }>(`/api/platform/departments/${depId}`, {
        method: "DELETE",
      });
      setRows((prev) => prev.filter((item) => item.id !== depId));
      setDeleteRow(null);
      setToast({
        type: "success",
        title: "Department deleted successfully",
        subtitle: `The ${depName} department has been permanently removed .`,
      });
    } catch (err) {
      setDeleteRow(null);
      if (err instanceof ApiError && err.code === "department_in_use") {
        setBlockedDelete({
          name: depName,
          message: err.message,
        });
      } else {
        setToast({
          type: "error",
          title: "Deletion failed",
          subtitle: err instanceof Error ? err.message : "Could not delete department.",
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

      {/* Toolbar: Search & Action Bar (Node 2429:8540) */}
      <div className="org-structure-toolbar">
        <div className="org-structure-search">
          <IconSearch width={16} height={16} className="org-structure-search-icon" />
          <input
            type="text"
            className="org-structure-search-input"
            role="searchbox"
            aria-label="Search departments"
            placeholder="Search departments..."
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

        <button type="button" className="org-structure-add-btn" onClick={openAddModal}>
          <IconPlus width={16} height={16} />
          <span>Add Departments</span>
        </button>
      </div>

      {/* Main Table Container (Node 2429:8570) */}
      <div className="org-structure-table-container">
        {loading ? (
          <div className="departments-skeleton" aria-busy="true" aria-label="Loading departments">
            {Array.from({ length: 4 }, (_, idx) => (
              <div key={idx} className="departments-skeleton-row">
                <span className="departments-skeleton-bar" style={{ width: "38%" }} />
                <span className="departments-skeleton-bar" style={{ width: "5.5rem" }} />
                <span className="departments-skeleton-bar" style={{ width: "8rem" }} />
              </div>
            ))}
          </div>
        ) : sortedRows.length === 0 ? (
          <div className="departments-empty">
            <IconDepartments width={32} height={32} aria-hidden />
            <h3>{rows.length === 0 ? "No departments yet" : "No matching departments"}</h3>
            <p>
              {rows.length === 0
                ? "Add a department to organize employees and manage organizational structure."
                : "Try a different search term or clear the search input."}
            </p>
            {rows.length === 0 ? (
              <button type="button" className="org-structure-add-btn" onClick={openAddModal}>
                <IconPlus width={16} height={16} />
                <span>Add Departments</span>
              </button>
            ) : (
              <button
                type="button"
                className="figma-btn figma-btn-outline"
                onClick={() => {
                  setSearch("");
                  setCurrentPage(1);
                }}
              >
                Clear search
              </button>
            )}
          </div>
        ) : (
          <>
            <table className="org-structure-table">
              <thead>
                <tr>
                  <th scope="col">
                    <button
                      type="button"
                      className="table-sort-btn"
                      onClick={() => handleSort("name")}
                    >
                      <span>Departments</span>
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
                          onClick={() => setActiveMenuId(isMenuOpen ? null : row.id)}
                        >
                          <IconDotsVertical width={18} height={18} />
                        </button>

                        {/* Action Popover Menu (Node 2429:8861) */}
                        {isMenuOpen ? (
                          <div
                            className="dept-action-popover"
                            role="menu"
                            aria-label={`Actions for ${row.name}`}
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

            {/* Pagination Controls (Node 2429:8570) */}
            {totalPages > 1 ? (
              <div className="org-structure-pagination">
                <button
                  type="button"
                  className="pagination-nav-btn"
                  disabled={currentPageSafe <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  aria-label="Previous page"
                >
                  <IconChevronLeft width={14} height={14} />
                </button>
                {Array.from({ length: totalPages }, (_, i) => i + 1).map((page) => (
                  <button
                    key={page}
                    type="button"
                    className={`pagination-page-btn ${page === currentPageSafe ? "is-active" : ""}`}
                    onClick={() => setCurrentPage(page)}
                    aria-current={page === currentPageSafe ? "page" : undefined}
                  >
                    {page}
                  </button>
                ))}
                <button
                  type="button"
                  className="pagination-nav-btn"
                  disabled={currentPageSafe >= totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  aria-label="Next page"
                >
                  <IconChevronRight width={14} height={14} />
                </button>
              </div>
            ) : null}
          </>
        )}
      </div>

      {/* Add Department Modal (Node 2429:10084, 8.png) */}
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
            aria-labelledby="add-dept-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="figma-modal-header">
              <div className="figma-modal-header-copy">
                <h2 id="add-dept-title">Add Department</h2>
                <p>
                  Define a new department to organize employees and manage organizational structure.
                </p>
              </div>
              <button
                type="button"
                className="figma-modal-close"
                onClick={() => !savingAdd && setAddModalOpen(false)}
                aria-label="Close"
              >
                <IconX width={18} height={18} />
              </button>
            </div>

            <form onSubmit={handleAddSubmit} className="figma-modal-body">
              <label className="figma-modal-field">
                <span>Department Name</span>
                <input
                  type="text"
                  required
                  autoFocus
                  placeholder="e.g. Independence Day"
                  value={addName}
                  onChange={(e) => {
                    setAddName(e.target.value);
                    setAddError("");
                  }}
                />
              </label>

              <label className="figma-modal-field">
                <span>Date</span>
                <div className="figma-input-with-icon">
                  <input
                    type="text"
                    placeholder="dd-mm-yyyy"
                    value={addDate}
                    onChange={(e) => setAddDate(e.target.value)}
                  />
                  <IconCalendar width={18} height={18} className="figma-field-icon" />
                </div>
              </label>

              {addError ? <p className="figma-form-error">{addError}</p> : null}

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
                  disabled={savingAdd || !addName.trim()}
                >
                  {savingAdd ? "Saving…" : "Add Department"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Edit Department Modal (Node 2429:9250, 3.png) */}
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
            aria-labelledby="edit-dept-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="figma-modal-header">
              <div className="figma-modal-header-copy">
                <h2 id="edit-dept-title">Edit Department</h2>
                <p>Upload the department name. This change will reflect across the system.</p>
              </div>
              <button
                type="button"
                className="figma-modal-close"
                onClick={() => !savingEdit && setEditRow(null)}
                aria-label="Close"
              >
                <IconX width={18} height={18} />
              </button>
            </div>

            <form onSubmit={handleEditSubmit} className="figma-modal-body">
              <label className="figma-modal-field">
                <span>Department Name</span>
                <input
                  type="text"
                  required
                  autoFocus
                  placeholder="Department Name"
                  value={editName}
                  onChange={(e) => {
                    setEditName(e.target.value);
                    setEditError("");
                  }}
                />
              </label>

              {editError ? <p className="figma-form-error">{editError}</p> : null}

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
                  disabled={savingEdit || !editName.trim()}
                >
                  {savingEdit ? "Saving…" : "Rename"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Deactivate Department Confirmation Modal (same style as UAM access & permissions pop up) */}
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
            aria-labelledby="deactivate-dept-title"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="uam-modal-close-btn"
              onClick={() => !statusUpdating && setDeactivateRow(null)}
              aria-label="Close"
            >
              <IconX width={16} height={16} aria-hidden="true" />
            </button>

            {(deactivateRow.status || "active").toLowerCase() === "inactive" ? (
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
              <h3 id="deactivate-dept-title" className="uam-modal-title">
                {(deactivateRow.status || "active").toLowerCase() === "inactive"
                  ? "Activate Department"
                  : "Deactivate Department"}
              </h3>
              <p className="uam-modal-desc">
                {(deactivateRow.status || "active").toLowerCase() === "inactive"
                  ? `Are you sure you want to activate "${deactivateRow.name}" department?`
                  : `Are you sure you want to deactivate "${deactivateRow.name}" department? Users assigned to this department may lose associated permissions.`}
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
                    (deactivateRow.status || "active").toLowerCase() === "inactive"
                      ? "#16a34a"
                      : "#b63e45",
                }}
                disabled={statusUpdating}
                onClick={() => void handleConfirmStatus()}
              >
                <span className="uam-modal-btn-label">
                  {statusUpdating
                    ? "Working…"
                    : (deactivateRow.status || "active").toLowerCase() === "inactive"
                      ? "Activate"
                      : "Deactivate"}
                </span>
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Delete Department Confirmation Modal (same style as UAM access & permissions pop up) */}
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
            aria-labelledby="delete-dept-title"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="uam-modal-close-btn"
              onClick={() => !deleting && setDeleteRow(null)}
              aria-label="Close"
            >
              <IconX width={16} height={16} aria-hidden="true" />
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
              <h3 id="delete-dept-title" className="uam-modal-title">
                Delete Department
              </h3>
              <p className="uam-modal-desc">
                Are you sure you want to delete &quot;{deleteRow.name}&quot; department?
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

      {/* Blocked Delete Modal (Active Dependency) */}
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
              Cannot delete department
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
