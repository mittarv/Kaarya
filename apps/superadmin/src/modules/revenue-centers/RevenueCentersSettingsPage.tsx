import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { api, ApiError } from "../../lib/api";
import {
  IconArrowUpDown,
  IconBuilding,
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconDotsVertical,
  IconFigmaEdit,
  IconFigmaTrash,
  IconPlus,
  IconPower,
  IconSearch,
  IconX,
} from "../admin/icons";
import { usePlatform } from "../admin/PlatformContext";

export type InstanceRevenueCenter = {
  id: string;
  name: string;
  code: string;
  status: string;
  entityCount?: number;
  createdAt?: string;
  updatedAt?: string;
};

type SortField = "name" | "code" | "entityCount" | "status";
type SortDirection = "asc" | "desc";

type ToastState = {
  type: "success" | "error";
  title: string;
  subtitle?: string;
};

export default function RevenueCentersSettingsPage({
  _embedded = false,
}: {
  _embedded?: boolean;
  embedded?: boolean;
}) {
  const { setError: setPlatformError } = usePlatform();
  const [rows, setRows] = useState<InstanceRevenueCenter[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [sortField, setSortField] = useState<SortField>("name");
  const [sortDir, setSortDir] = useState<SortDirection>("asc");
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 8;

  // Active kebab action popover menu id
  const [activeMenuId, setActiveMenuId] = useState<string | null>(null);

  // Add Revenue Center Modal state
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addName, setAddName] = useState("");
  const [addCode, setAddCode] = useState("");
  const [addStatus, setAddStatus] = useState<"active" | "inactive">("active");
  const [savingAdd, setSavingAdd] = useState(false);
  const [addError, setAddError] = useState("");

  // Edit Revenue Center Modal state
  const [editRow, setEditRow] = useState<InstanceRevenueCenter | null>(null);
  const [editName, setEditName] = useState("");
  const [editCode, setEditCode] = useState("");
  const [editStatus, setEditStatus] = useState<"active" | "inactive">("active");
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState("");

  // Deactivate / Activate Modal state
  const [deactivateRow, setDeactivateRow] = useState<InstanceRevenueCenter | null>(null);
  const [statusUpdating, setStatusUpdating] = useState(false);

  // Delete Modal state
  const [deleteRow, setDeleteRow] = useState<InstanceRevenueCenter | null>(null);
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
    window.addEventListener("mousedown", handleClickOutside);
    return () => window.removeEventListener("mousedown", handleClickOutside);
  }, [activeMenuId]);

  // Close modals on Escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (!savingAdd && addModalOpen) setAddModalOpen(false);
        if (!savingEdit && editRow) setEditRow(null);
        if (!statusUpdating && deactivateRow) setDeactivateRow(null);
        if (!deleting && deleteRow) setDeleteRow(null);
        if (blockedDelete) setBlockedDelete(null);
        if (activeMenuId) setActiveMenuId(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    addModalOpen,
    editRow,
    deactivateRow,
    deleteRow,
    blockedDelete,
    activeMenuId,
    savingAdd,
    savingEdit,
    statusUpdating,
    deleting,
  ]);

  // Fetch Revenue Centers from backend API
  const reload = useCallback(async () => {
    try {
      const res = await api<{ success: true; data: InstanceRevenueCenter[] }>(
        "/api/platform/structure/revenue-centers",
      );
      setRows(res.data);
    } catch (err) {
      setPlatformError(err instanceof Error ? err.message : "Could not load revenue centers.");
    } finally {
      setLoading(false);
    }
  }, [setPlatformError]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // Sort handler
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
    if (!q) return rows;
    return rows.filter((item) => {
      return (
        item.name.toLowerCase().includes(q) ||
        item.code.toLowerCase().includes(q) ||
        String(item.entityCount ?? "").includes(q) ||
        item.status.toLowerCase().includes(q)
      );
    });
  }, [rows, search]);

  // Sorted rows
  const sortedRows = useMemo(() => {
    return filteredRows.toSorted((a, b) => {
      let cmp = 0;
      if (sortField === "name") {
        cmp = a.name.localeCompare(b.name);
      } else if (sortField === "code") {
        cmp = (a.code || "").localeCompare(b.code || "");
      } else if (sortField === "entityCount") {
        cmp = (a.entityCount ?? 0) - (b.entityCount ?? 0);
      } else if (sortField === "status") {
        cmp = a.status.localeCompare(b.status);
      }
      return sortDir === "asc" ? cmp : -cmp;
    });
  }, [filteredRows, sortField, sortDir]);

  // Pagination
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
    setAddStatus("active");
    setAddError("");
    setAddModalOpen(true);
  };

  // Open Edit Modal
  const openEditModal = (row: InstanceRevenueCenter) => {
    setActiveMenuId(null);
    setEditRow(row);
    setEditName(row.name);
    setEditCode(row.code || "");
    setEditStatus((row.status || "active").toLowerCase() === "inactive" ? "inactive" : "active");
    setEditError("");
  };

  // Submit Add Revenue Center
  const handleAddSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedName = addName.trim();
    const trimmedCode = addCode.trim();

    if (trimmedName.length < 2) {
      setAddError("Revenue center name must be at least 2 characters.");
      return;
    }
    if (!trimmedCode) {
      setAddError("Revenue center code is required.");
      return;
    }

    setSavingAdd(true);
    setAddError("");
    try {
      await api<{ success: true; message?: string; data: InstanceRevenueCenter }>(
        "/api/platform/structure/revenue-centers",
        {
          method: "POST",
          body: JSON.stringify({
            name: trimmedName,
            code: trimmedCode,
            status: addStatus,
          }),
        },
      );

      setAddModalOpen(false);
      await reload();
      setToast({
        type: "success",
        title: "Revenue center added successfully",
        subtitle: `The ${trimmedName} revenue center has been created on every entity.`,
      });
    } catch (err) {
      setAddError(err instanceof Error ? err.message : "Failed to add revenue center.");
    } finally {
      setSavingAdd(false);
    }
  };

  // Submit Edit Revenue Center
  const handleEditSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editRow) return;
    const trimmedName = editName.trim();
    const trimmedCode = editCode.trim();

    if (trimmedName.length < 2) {
      setEditError("Revenue center name must be at least 2 characters.");
      return;
    }
    if (!trimmedCode) {
      setEditError("Revenue center code is required.");
      return;
    }

    setSavingEdit(true);
    setEditError("");
    try {
      await api<{ success: true; message?: string; data: InstanceRevenueCenter }>(
        `/api/platform/structure/revenue-centers/${editRow.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            name: trimmedName,
            code: trimmedCode,
            status: editStatus,
          }),
        },
      );

      setEditRow(null);
      await reload();
      setToast({
        type: "success",
        title: "Revenue center updated successfully",
        subtitle: `The ${trimmedName} revenue center has been updated on every entity.`,
      });
    } catch (err) {
      setEditError(err instanceof Error ? err.message : "Failed to update revenue center.");
    } finally {
      setSavingEdit(false);
    }
  };

  // Toggle Status (Deactivate / Activate)
  const handleConfirmToggleStatus = async () => {
    if (!deactivateRow) return;
    const isCurrentlyActive = deactivateRow.status.toLowerCase() === "active";
    const nextStatus = isCurrentlyActive ? "inactive" : "active";
    const centerName = deactivateRow.name;

    setStatusUpdating(true);
    try {
      await api<{ success: true; message?: string }>(
        `/api/platform/structure/revenue-centers/${deactivateRow.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            name: deactivateRow.name,
            code: deactivateRow.code,
            status: nextStatus,
          }),
        },
      );

      setDeactivateRow(null);
      await reload();
      setToast({
        type: "success",
        title: isCurrentlyActive
          ? "Revenue center deactivated successfully"
          : "Revenue center activated successfully",
        subtitle: `The ${centerName} revenue center has been ${isCurrentlyActive ? "deactivated" : "activated"}.`,
      });
    } catch (err) {
      setToast({
        type: "error",
        title: "Status update failed",
        subtitle: err instanceof Error ? err.message : "Could not update status.",
      });
      setDeactivateRow(null);
    } finally {
      setStatusUpdating(false);
    }
  };

  // Delete Revenue Center
  const handleConfirmDelete = async () => {
    if (!deleteRow) return;
    const targetName = deleteRow.name;
    const targetId = deleteRow.id;

    setDeleting(true);
    try {
      await api<{ success: true; message?: string }>(
        `/api/platform/structure/revenue-centers/${targetId}`,
        { method: "DELETE" },
      );
      setDeleteRow(null);
      await reload();
      setToast({
        type: "success",
        title: "Revenue center deleted successfully",
        subtitle: `The ${targetName} revenue center has been removed from every entity.`,
      });
    } catch (err) {
      setDeleteRow(null);
      if (err instanceof ApiError && err.status === 409) {
        setBlockedDelete({
          name: targetName,
          message: err.message || "Employees are still assigned to this revenue center.",
        });
      } else {
        setToast({
          type: "error",
          title: "Delete failed",
          subtitle: err instanceof Error ? err.message : "Could not delete revenue center.",
        });
      }
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="org-structure-departments-root">
      {/* Toast Notification Banner */}
      {toast ? (
        <div
          className={`figma-toast-banner ${toast.type === "error" ? "is-error" : ""}`}
          role="status"
          aria-live="polite"
        >
          <div className="figma-toast-icon-wrap">
            <IconCheck width={14} height={14} />
          </div>
          <div className="figma-toast-content">
            <h4 className="figma-toast-title">{toast.title}</h4>
            {toast.subtitle ? <p className="figma-toast-subtext">{toast.subtitle}</p> : null}
          </div>
          <button
            type="button"
            className="figma-toast-close"
            onClick={() => setToast(null)}
            aria-label="Close notification"
          >
            <IconX width={16} height={16} />
          </button>
        </div>
      ) : null}

      {/* Toolbar: Search & Add Action */}
      <div className="org-structure-toolbar">
        <div className="org-structure-search">
          <IconSearch width={16} height={16} className="org-structure-search-icon" />
          <input
            type="text"
            className="org-structure-search-input"
            aria-label="Search revenue centers"
            placeholder="Search revenue centers..."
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
          <span>Add Revenue Centers</span>
        </button>
      </div>

      {/* Main Table: 5 columns (Revenue Center, Code, Entities, Status, Actions) */}
      <div className="org-structure-table-container">
        {loading ? (
          <div
            className="departments-skeleton"
            aria-busy="true"
            aria-label="Loading revenue centers"
          >
            {Array.from({ length: 4 }, (_, idx) => (
              <div key={idx} className="departments-skeleton-row">
                <span className="departments-skeleton-bar" style={{ width: "38%" }} />
                <span className="departments-skeleton-bar" style={{ width: "5.5rem" }} />
                <span className="departments-skeleton-bar" style={{ width: "4rem" }} />
                <span className="departments-skeleton-bar" style={{ width: "8rem" }} />
              </div>
            ))}
          </div>
        ) : sortedRows.length === 0 ? (
          <div className="departments-empty">
            <IconBuilding width={32} height={32} aria-hidden />
            <h3>{rows.length === 0 ? "No revenue centers yet" : "No matching revenue centers"}</h3>
            <p>
              {rows.length === 0
                ? "Add a revenue center with a name and code. It is created on every entity."
                : "Try a different search term or clear the search input."}
            </p>
            {rows.length === 0 ? (
              <button type="button" className="org-structure-add-btn" onClick={openAddModal}>
                <IconPlus width={16} height={16} />
                <span>Add Revenue Centers</span>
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
          <table className="org-structure-table">
            <thead>
              <tr>
                <th scope="col">
                  <button
                    type="button"
                    className="table-sort-btn"
                    onClick={() => handleSort("name")}
                  >
                    <span>Revenue center</span>
                    <IconArrowUpDown width={12} height={12} />
                  </button>
                </th>
                <th scope="col">
                  <button
                    type="button"
                    className="table-sort-btn"
                    onClick={() => handleSort("code")}
                  >
                    <span>Code</span>
                    <IconArrowUpDown width={12} height={12} />
                  </button>
                </th>
                <th scope="col">
                  <button
                    type="button"
                    className="table-sort-btn"
                    onClick={() => handleSort("entityCount")}
                  >
                    <span>Entities</span>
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
                <th scope="col" className="text-right">
                  <span>Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {pagedRows.map((row) => {
                const isActive = (row.status || "active").toLowerCase() === "active";
                const isMenuOpen = activeMenuId === row.id;

                return (
                  <tr key={row.id}>
                    <td>{row.name}</td>
                    <td>{row.code || "—"}</td>
                    <td>{row.entityCount ?? 0}</td>
                    <td>
                      <span
                        className={`figma-status-badge ${isActive ? "is-active" : "is-inactive"}`}
                      >
                        <span className="figma-badge-dot" />
                        <span>{isActive ? "Active" : "Inactive"}</span>
                      </span>
                    </td>
                    <td className="dept-action-cell">
                      <button
                        type="button"
                        className={`dept-kebab-btn ${isMenuOpen ? "is-open" : ""}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveMenuId((prev) => (prev === row.id ? null : row.id));
                        }}
                        aria-label={`Actions for ${row.name}`}
                        aria-haspopup="true"
                        aria-expanded={isMenuOpen}
                      >
                        <IconDotsVertical width={16} height={16} />
                      </button>

                      {isMenuOpen ? (
                        <div
                          className="dept-action-popover"
                          role="menu"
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

        {/* Pagination */}
        {!loading && sortedRows.length > pageSize ? (
          <div className="org-structure-pagination">
            <span className="org-structure-page-info">
              Showing {(currentPageSafe - 1) * pageSize + 1} to{" "}
              {Math.min(currentPageSafe * pageSize, sortedRows.length)} of {sortedRows.length}{" "}
              revenue centers
            </span>
            <div className="org-structure-pagination-controls">
              <button
                type="button"
                className="pagination-nav-btn"
                disabled={currentPageSafe <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                aria-label="Previous page"
              >
                <IconChevronLeft width={14} height={14} />
              </button>
              {Array.from({ length: totalPages }, (_, i) => i + 1).map((pageNum) => (
                <button
                  key={pageNum}
                  type="button"
                  className={`pagination-page-btn ${pageNum === currentPageSafe ? "is-active" : ""}`}
                  onClick={() => setCurrentPage(pageNum)}
                >
                  {pageNum}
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
          </div>
        ) : null}
      </div>

      {/* Add Revenue Center Modal (Figma Node 2554:869 with complete preserved fields) */}
      {addModalOpen ? (
        <div
          className="figma-modal-overlay"
          onClick={() => !savingAdd && setAddModalOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-revenue-center-title"
        >
          <div className="figma-modal figma-modal-form" onClick={(e) => e.stopPropagation()}>
            <div className="figma-modal-header">
              <div className="figma-modal-header-copy">
                <h2 id="add-revenue-center-title">Add Revenue Center</h2>
                <p>This revenue center will be added to every entity.</p>
              </div>
              <button
                type="button"
                className="figma-modal-close"
                onClick={() => setAddModalOpen(false)}
                disabled={savingAdd}
                aria-label="Close dialog"
              >
                <IconX width={20} height={20} />
              </button>
            </div>

            <form onSubmit={handleAddSubmit} className="figma-modal-body">
              {addError ? <div className="figma-form-error">{addError}</div> : null}

              <label className="figma-modal-field">
                <span>Revenue Center</span>
                <input
                  type="text"
                  placeholder="e.g. Enterprise Sales"
                  value={addName}
                  onChange={(e) => setAddName(e.target.value)}
                  disabled={savingAdd}
                  autoFocus
                  required
                />
              </label>

              <label className="figma-modal-field">
                <span>Code</span>
                <input
                  type="text"
                  placeholder="eg. L1"
                  value={addCode}
                  onChange={(e) => setAddCode(e.target.value)}
                  disabled={savingAdd}
                  required
                />
              </label>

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
                  className="figma-btn-outline"
                  onClick={() => setAddModalOpen(false)}
                  disabled={savingAdd}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="figma-btn-primary"
                  disabled={savingAdd || !addName.trim() || !addCode.trim()}
                >
                  {savingAdd ? "Adding..." : "Add Revenue Center"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Edit Revenue Center Modal (Complete preserved fields) */}
      {editRow ? (
        <div
          className="figma-modal-overlay"
          onClick={() => !savingEdit && setEditRow(null)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-revenue-center-title"
        >
          <div className="figma-modal figma-modal-form" onClick={(e) => e.stopPropagation()}>
            <div className="figma-modal-header">
              <div className="figma-modal-header-copy">
                <h2 id="edit-revenue-center-title">Edit Revenue Center</h2>
                <p>This revenue center will be updated on every entity.</p>
              </div>
              <button
                type="button"
                className="figma-modal-close"
                onClick={() => setEditRow(null)}
                disabled={savingEdit}
                aria-label="Close dialog"
              >
                <IconX width={20} height={20} />
              </button>
            </div>

            <form onSubmit={handleEditSubmit} className="figma-modal-body">
              {editError ? <div className="figma-form-error">{editError}</div> : null}

              <label className="figma-modal-field">
                <span>Revenue Center</span>
                <input
                  type="text"
                  placeholder="e.g. Enterprise Sales"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  disabled={savingEdit}
                  autoFocus
                  required
                />
              </label>

              <label className="figma-modal-field">
                <span>Code</span>
                <input
                  type="text"
                  placeholder="eg. L1"
                  value={editCode}
                  onChange={(e) => setEditCode(e.target.value)}
                  disabled={savingEdit}
                  required
                />
              </label>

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
                  className="figma-btn-outline"
                  onClick={() => setEditRow(null)}
                  disabled={savingEdit}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="figma-btn-primary"
                  disabled={savingEdit || !editName.trim() || !editCode.trim()}
                >
                  {savingEdit ? "Saving..." : "Save Changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Deactivate / Activate Confirmation Modal (Consistent UAM/Figma style) */}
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
                  ? "Deactivate Revenue Center"
                  : "Activate Revenue Center"}
              </h3>
              <p className="uam-modal-desc">
                {deactivateRow.status.toLowerCase() === "active"
                  ? `Are you sure you want to deactivate "${deactivateRow.name}" revenue center? Users assigned to this revenue center may lose associated permissions.`
                  : `Are you sure you want to activate "${deactivateRow.name}" revenue center?`}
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

      {/* Delete Confirmation Modal (UAM style with exact trash icon) */}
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
            aria-labelledby="delete-revenue-center-title"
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
              <h3 id="delete-revenue-center-title" className="uam-modal-title">
                Delete Revenue Center
              </h3>
              <p className="uam-modal-desc">
                Are you sure you want to delete &quot;{deleteRow.name}&quot; revenue center? This
                action cannot be undone.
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

      {/* Blocked Delete (409 Conflict) Modal */}
      {blockedDelete ? (
        <div
          className="uam-modal-overlay"
          onClick={() => setBlockedDelete(null)}
          role="presentation"
        >
          <div
            className="uam-modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="blocked-delete-title"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="uam-modal-close-btn"
              onClick={() => setBlockedDelete(null)}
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
              <h3 id="blocked-delete-title" className="uam-modal-title">
                Cannot delete {blockedDelete.name}
              </h3>
              <p className="uam-modal-desc">{blockedDelete.message}</p>
            </div>

            <div className="uam-modal-actions">
              <button
                type="button"
                className="uam-modal-btn-cancel"
                onClick={() => setBlockedDelete(null)}
              >
                <span className="uam-modal-btn-label">Understood</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
