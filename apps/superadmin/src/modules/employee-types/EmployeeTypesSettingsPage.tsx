import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { api, ApiError } from "../../lib/api";
import {
  IconArrowUpDown,
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconDotsVertical,
  IconFigmaEdit,
  IconFigmaTrash,
  IconPlus,
  IconSearch,
  IconTrash,
  IconUsers,
  IconX,
} from "../admin/icons";
import { usePlatform } from "../admin/PlatformContext";

export type InstanceEmployeeType = {
  id: string;
  name: string;
  nameKey: string;
  code: string | null;
  description: string | null;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
  status?: string;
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
  const month = monthNames[date.getMonth()];
  const year = date.getFullYear();
  return `${day} ${month} ${year}`;
}

export default function EmployeeTypesSettingsPage({
  _embedded = false,
}: {
  _embedded?: boolean;
  embedded?: boolean;
}) {
  const { setError: setPlatformError } = usePlatform();
  const [rows, setRows] = useState<InstanceEmployeeType[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [sortField, setSortField] = useState<SortField>("name");
  const [sortDir, setSortDir] = useState<SortDirection>("asc");
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 8;

  // Active kebab action popover menu id
  const [activeMenuId, setActiveMenuId] = useState<string | null>(null);

  // Add Employee Type Modal state
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addName, setAddName] = useState("");
  const [addCode, setAddCode] = useState("");
  const [addDescription, setAddDescription] = useState("");
  const [savingAdd, setSavingAdd] = useState(false);
  const [addError, setAddError] = useState("");

  // Edit Employee Type Modal state
  const [editRow, setEditRow] = useState<InstanceEmployeeType | null>(null);
  const [editName, setEditName] = useState("");
  const [editCode, setEditCode] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState("");

  // Delete Modal state
  const [deleteRow, setDeleteRow] = useState<InstanceEmployeeType | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [blockedDelete, setBlockedDelete] = useState<{ name: string; message: string } | null>(
    null,
  );

  // Toast Notification state
  const [toast, setToast] = useState<ToastState | null>(null);

  // Auto-dismiss floating toast after 5s
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  // Outside click listener for action kebab popover
  useEffect(() => {
    if (!activeMenuId) return;
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest(".dept-action-cell")) {
        setActiveMenuId(null);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [activeMenuId]);

  // Fetch Employee Types from authentic backend API
  const reload = useCallback(async () => {
    setLoading(true);
    setPlatformError("");
    try {
      const res = await api<{ success: true; data: InstanceEmployeeType[] }>(
        "/api/platform/structure/employee-types",
      );
      setRows(res.data || []);
    } catch (err) {
      setRows([]);
      setPlatformError(err instanceof Error ? err.message : "Could not load employee types.");
    } finally {
      setLoading(false);
    }
  }, [setPlatformError]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // Sorting handler
  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortDir("asc");
    }
  };

  // Filter & Search logic
  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((item) => {
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        (item.code && item.code.toLowerCase().includes(q)) ||
        (item.description && item.description.toLowerCase().includes(q))
      );
    });
  }, [rows, search]);

  // Sorted rows
  const sortedRows = useMemo(() => {
    const copy = [...filteredRows];
    copy.sort((a, b) => {
      let cmp = 0;
      if (sortField === "name") {
        cmp = a.name.localeCompare(b.name);
      } else if (sortField === "status") {
        const aStatus = a.status || "active";
        const bStatus = b.status || "active";
        cmp = aStatus.localeCompare(bStatus);
      } else if (sortField === "createdAt") {
        const aTime = a.createdAt ? new Date(a.createdAt).getTime() : 0;
        const bTime = b.createdAt ? new Date(b.createdAt).getTime() : 0;
        cmp = aTime - bTime;
      }
      return sortDir === "asc" ? cmp : -cmp;
    });
    return copy;
  }, [filteredRows, sortField, sortDir]);

  // Reset pagination on filter change
  useEffect(() => {
    setCurrentPage(1);
  }, [search]);

  // Pagination calculation
  const totalPages = Math.max(1, Math.ceil(sortedRows.length / pageSize));
  const currentPageSafe = Math.min(currentPage, totalPages);
  const pagedRows = useMemo(() => {
    const start = (currentPageSafe - 1) * pageSize;
    return sortedRows.slice(start, start + pageSize);
  }, [sortedRows, currentPageSafe, pageSize]);

  // Open Add Modal
  const openAddModal = () => {
    setAddName("");
    setAddCode("");
    setAddDescription("");
    setAddError("");
    setAddModalOpen(true);
  };

  // Submit Add Employee Type
  const handleAddSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedName = addName.trim();
    if (trimmedName.length < 2) {
      setAddError("Employee type name must be at least 2 characters.");
      return;
    }

    setSavingAdd(true);
    setAddError("");
    try {
      await api<{ success: true; message?: string; data: InstanceEmployeeType }>(
        "/api/platform/structure/employee-types",
        {
          method: "POST",
          body: JSON.stringify({
            name: trimmedName,
            code: addCode.trim() || undefined,
            description: addDescription.trim() || undefined,
          }),
        },
      );

      setAddModalOpen(false);
      await reload();
      setToast({
        type: "success",
        title: "Employee type added successfully",
        subtitle: `The ${trimmedName} employee type has been created on every entity.`,
      });
    } catch (err) {
      setAddError(err instanceof Error ? err.message : "Failed to add employee type.");
    } finally {
      setSavingAdd(false);
    }
  };

  // Open Edit Modal
  const openEditModal = (row: InstanceEmployeeType) => {
    setActiveMenuId(null);
    setEditRow(row);
    setEditName(row.name);
    setEditCode(row.code || "");
    setEditDescription(row.description || "");
    setEditError("");
  };

  // Submit Edit Employee Type
  const handleEditSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editRow) return;
    const trimmedName = editName.trim();
    if (trimmedName.length < 2) {
      setEditError("Employee type name must be at least 2 characters.");
      return;
    }

    setSavingEdit(true);
    setEditError("");
    try {
      await api<{ success: true; message?: string; data: InstanceEmployeeType }>(
        `/api/platform/structure/employee-types/${editRow.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            name: trimmedName,
            code: editCode.trim() || undefined,
            description: editDescription.trim() || undefined,
          }),
        },
      );

      setEditRow(null);
      await reload();
      setToast({
        type: "success",
        title: "Employee type updated successfully",
        subtitle: `The employee type has been updated to "${trimmedName}".`,
      });
    } catch (err) {
      setEditError(err instanceof Error ? err.message : "Failed to update employee type.");
    } finally {
      setSavingEdit(false);
    }
  };

  // Delete Employee Type
  const handleConfirmDelete = async () => {
    if (!deleteRow) return;
    const typeName = deleteRow.name;
    const typeId = deleteRow.id;

    setDeleting(true);
    try {
      await api<{ success: true; message?: string }>(
        `/api/platform/structure/employee-types/${typeId}`,
        {
          method: "DELETE",
        },
      );

      setRows((prev) => prev.filter((item) => item.id !== typeId));
      setDeleteRow(null);
      setToast({
        type: "success",
        title: "Employee type deleted successfully",
        subtitle: `The ${typeName} employee type has been permanently removed.`,
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setBlockedDelete({
          name: typeName,
          message:
            err.message ||
            "Employees still use this employee type. Reassign them before deleting it.",
        });
        setDeleteRow(null);
      } else {
        setToast({
          type: "error",
          title: "Failed to delete employee type",
          subtitle: err instanceof Error ? err.message : "Could not delete employee type.",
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

      {/* Toolbar: Search & Add Action (Node 2429:11723) */}
      <div className="org-structure-toolbar">
        <div className="org-structure-search">
          <IconSearch width={16} height={16} className="org-structure-search-icon" />
          <input
            type="text"
            className="org-structure-search-input"
            placeholder="Search employee types..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search ? (
            <button
              type="button"
              className="org-structure-search-clear"
              onClick={() => setSearch("")}
              aria-label="Clear search"
            >
              <IconX width={14} height={14} />
            </button>
          ) : null}
        </div>

        <button type="button" className="org-structure-add-btn" onClick={openAddModal}>
          <IconPlus width={16} height={16} />
          <span>Add Employee Type</span>
        </button>
      </div>

      {/* Main Table Container (Node 2429:8570) */}
      <div className="org-structure-table-container">
        {loading ? (
          <div
            className="departments-skeleton"
            aria-busy="true"
            aria-label="Loading employee types"
          >
            {[...Array(4)].map((_, idx) => (
              <div key={idx} className="departments-skeleton-row">
                <span className="departments-skeleton-bar" style={{ width: "38%" }} />
                <span className="departments-skeleton-bar" style={{ width: "5.5rem" }} />
                <span className="departments-skeleton-bar" style={{ width: "8rem" }} />
              </div>
            ))}
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="departments-empty">
            <IconUsers width={32} height={32} />
            <p className="departments-empty-title">
              {rows.length === 0
                ? "No employee types configured yet"
                : "No matching employee types"}
            </p>
            <p className="departments-empty-desc">
              {rows.length === 0
                ? "Define employee types once. They are copied onto every entity, including entities you onboard later."
                : "Try a different search term or clear the search input."}
            </p>
            {rows.length === 0 ? (
              <button type="button" className="org-structure-add-btn" onClick={openAddModal}>
                <IconPlus width={16} height={16} />
                <span>Add Employee Type</span>
              </button>
            ) : (
              <button type="button" className="figma-btn-outline" onClick={() => setSearch("")}>
                Clear search
              </button>
            )}
          </div>
        ) : (
          <table className="org-structure-table">
            <thead>
              <tr>
                {/* 1. Name */}
                <th scope="col">
                  <button
                    type="button"
                    className="table-sort-btn"
                    onClick={() => handleSort("name")}
                  >
                    <span>Name</span>
                    <IconArrowUpDown width={12} height={12} />
                  </button>
                </th>

                {/* 2. Status */}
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

                {/* 3. Created On */}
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

                {/* 4. Actions */}
                <th scope="col" className="text-right">
                  <span>Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {pagedRows.map((row) => {
                const isMenuOpen = activeMenuId === row.id;

                return (
                  <tr key={row.id}>
                    {/* 1. Name */}
                    <td>{row.name}</td>

                    {/* 2. Status */}
                    <td>
                      <span className="figma-status-badge is-active">
                        <span className="figma-badge-dot" />
                        <span>Active</span>
                      </span>
                    </td>

                    {/* 3. Created On */}
                    <td>{formatCreatedDate(row.createdAt)}</td>

                    {/* 4. Actions */}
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

        {/* Pagination */}
        {!loading && sortedRows.length > pageSize ? (
          <div className="org-structure-pagination">
            <span className="org-structure-page-info">
              Showing {(currentPageSafe - 1) * pageSize + 1} to{" "}
              {Math.min(currentPageSafe * pageSize, sortedRows.length)} of {sortedRows.length}{" "}
              employee types
            </span>
            <div className="org-structure-pagination-controls">
              <button
                type="button"
                className="org-structure-pagination-btn"
                disabled={currentPageSafe <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                aria-label="Previous page"
              >
                <IconChevronLeft width={16} height={16} />
              </button>
              {Array.from({ length: totalPages }, (_, i) => i + 1).map((page) => (
                <button
                  key={page}
                  type="button"
                  className={`org-structure-pagination-btn ${
                    page === currentPageSafe ? "is-active" : ""
                  }`}
                  onClick={() => setCurrentPage(page)}
                >
                  {page}
                </button>
              ))}
              <button
                type="button"
                className="org-structure-pagination-btn"
                disabled={currentPageSafe >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                aria-label="Next page"
              >
                <IconChevronRight width={16} height={16} />
              </button>
            </div>
          </div>
        ) : null}
      </div>

      {/* ===================================================================
          Add Employee Type Modal (Node 2548:3425 styling with complete form fields)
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
            aria-labelledby="add-employee-type-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="figma-modal-header">
              <div className="figma-modal-header-copy">
                <h2 id="add-employee-type-modal-title">Add Employee type</h2>
                <p>Define employee categories based on their employment type.</p>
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

              {/* 1. Employee Type Name */}
              <label className="figma-modal-field">
                <span>
                  Employee Type <span style={{ color: "#e11d48" }}>*</span>
                </span>
                <input
                  type="text"
                  required
                  autoFocus
                  placeholder="e.g. Associate"
                  value={addName}
                  onChange={(e) => setAddName(e.target.value)}
                  disabled={savingAdd}
                />
              </label>

              {/* 2. Code */}
              <label className="figma-modal-field">
                <span>Code</span>
                <input
                  type="text"
                  placeholder="e.g. FT"
                  value={addCode}
                  onChange={(e) => setAddCode(e.target.value)}
                  disabled={savingAdd}
                />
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
                  {savingAdd ? "Adding…" : "Add Employee type"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* ===================================================================
          Edit Employee Type Modal (Matching Figma styling with complete form fields)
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
            aria-labelledby="edit-employee-type-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="figma-modal-header">
              <div className="figma-modal-header-copy">
                <h2 id="edit-employee-type-modal-title">Edit Employee type</h2>
                <p>Update employee category details.</p>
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

              {/* 1. Employee Type Name */}
              <label className="figma-modal-field">
                <span>
                  Employee Type <span style={{ color: "#e11d48" }}>*</span>
                </span>
                <input
                  type="text"
                  required
                  autoFocus
                  placeholder="e.g. Associate"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  disabled={savingEdit}
                />
              </label>

              {/* 2. Code */}
              <label className="figma-modal-field">
                <span>Code</span>
                <input
                  type="text"
                  placeholder="e.g. FT"
                  value={editCode}
                  onChange={(e) => setEditCode(e.target.value)}
                  disabled={savingEdit}
                />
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
                  {savingEdit ? "Saving…" : "Save Changes"}
                </button>
              </div>
            </form>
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
            aria-labelledby="delete-employee-type-title"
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
              <h3 id="delete-employee-type-title" className="uam-modal-title">
                Delete Employee Type
              </h3>
              <p className="uam-modal-desc">
                Are you sure you want to delete "{deleteRow.name}" employee type? This action cannot
                be undone.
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
          Blocked Delete Modal (When Employees Still Use This Employee Type)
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
              Cannot delete employee type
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
