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
  IconGitFork,
  IconPlus,
  IconPower,
  IconSearch,
  IconTrash,
  IconX,
} from "../admin/icons";
import { usePlatform } from "../admin/PlatformContext";

export type InstanceLevel = {
  id: string;
  name: string;
  code: string;
  sortOrder: number;
  description: string | null;
  status: string;
  createdAt?: string;
  updatedAt?: string;
};

type SortField = "name" | "status" | "code" | "sortOrder";
type SortDirection = "asc" | "desc";
type StatusFilter = "all" | "active" | "inactive";

type ToastState = {
  type: "success" | "error";
  title: string;
  subtitle?: string;
};

export default function LevelsSettingsPage({
  _embedded = false,
}: {
  _embedded?: boolean;
  embedded?: boolean;
}) {
  const { setError: setPlatformError } = usePlatform();
  const [rows, setRows] = useState<InstanceLevel[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [sortField, setSortField] = useState<SortField>("sortOrder");
  const [sortDir, setSortDir] = useState<SortDirection>("asc");
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 8;

  // Active kebab action popover menu id
  const [activeMenuId, setActiveMenuId] = useState<string | null>(null);

  // Add Level Modal state
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addName, setAddName] = useState("");
  const [addCode, setAddCode] = useState("");
  const [addRank, setAddRank] = useState("1");
  const [addDescription, setAddDescription] = useState("");
  const [addStatus, setAddStatus] = useState<"active" | "inactive">("active");
  const [savingAdd, setSavingAdd] = useState(false);
  const [addError, setAddError] = useState("");

  // Edit Level Modal state
  const [editRow, setEditRow] = useState<InstanceLevel | null>(null);
  const [editName, setEditName] = useState("");
  const [editCode, setEditCode] = useState("");
  const [editRank, setEditRank] = useState("1");
  const [editDescription, setEditDescription] = useState("");
  const [editStatus, setEditStatus] = useState<"active" | "inactive">("active");
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState("");

  // Deactivate / Activate Modal state
  const [deactivateRow, setDeactivateRow] = useState<InstanceLevel | null>(null);
  const [statusUpdating, setStatusUpdating] = useState(false);

  // Delete Modal state
  const [deleteRow, setDeleteRow] = useState<InstanceLevel | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [blockedDelete, setBlockedDelete] = useState<{ name: string; message: string } | null>(
    null,
  );

  // Toast Notification state
  const [toast, setToast] = useState<ToastState | null>(null);

  // Auto-dismiss toast after 4 seconds
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  // Outside click listener for action kebab popover
  useEffect(() => {
    if (!activeMenuId) return;
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest(".levels-action-cell") && !target?.closest(".dept-action-cell")) {
        setActiveMenuId(null);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [activeMenuId]);

  // Fetch Levels from authentic backend API
  const reload = useCallback(async () => {
    setLoading(true);
    setPlatformError("");
    try {
      const res = await api<{ success: true; data: InstanceLevel[] }>(
        "/api/platform/structure/levels",
      );
      setRows(res.data || []);
    } catch (err) {
      setRows([]);
      setPlatformError(err instanceof Error ? err.message : "Could not load levels.");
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
      const matchStatus =
        statusFilter === "all" || item.status.toLowerCase() === statusFilter.toLowerCase();
      if (!matchStatus) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.code.toLowerCase().includes(q) ||
        String(item.sortOrder).includes(q) ||
        (item.description && item.description.toLowerCase().includes(q))
      );
    });
  }, [rows, search, statusFilter]);

  // Sorted rows
  const sortedRows = useMemo(() => {
    return filteredRows.toSorted((a, b) => {
      let cmp = 0;
      if (sortField === "name") {
        cmp = a.name.localeCompare(b.name);
      } else if (sortField === "status") {
        cmp = a.status.localeCompare(b.status);
      } else if (sortField === "code") {
        cmp = a.code.localeCompare(b.code);
      } else if (sortField === "sortOrder") {
        cmp = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
      }
      return sortDir === "asc" ? cmp : -cmp;
    });
  }, [filteredRows, sortField, sortDir]);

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
    // Default rank is next available or 1
    const maxRank = rows.reduce((max, r) => Math.max(max, r.sortOrder ?? 0), 0);
    setAddRank(String(maxRank + 1));
    setAddDescription("");
    setAddStatus("active");
    setAddError("");
    setAddModalOpen(true);
  };

  // Submit Add Level
  const handleAddSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedName = addName.trim();
    const trimmedCode = addCode.trim();
    if (trimmedName.length < 2) {
      setAddError("Level name must be at least 2 characters.");
      return;
    }
    if (!trimmedCode) {
      setAddError("Level code is required.");
      return;
    }

    setSavingAdd(true);
    setAddError("");
    try {
      await api<{ success: true; message?: string; data: InstanceLevel }>(
        "/api/platform/structure/levels",
        {
          method: "POST",
          body: JSON.stringify({
            name: trimmedName,
            code: trimmedCode,
            sortOrder: Number(addRank) || 0,
            description: addDescription.trim() || undefined,
            status: addStatus,
          }),
        },
      );

      setAddModalOpen(false);
      await reload();
      setToast({
        type: "success",
        title: "Level added successfully",
        subtitle: `The ${trimmedName} level has been created on every entity.`,
      });
    } catch (err) {
      setAddError(err instanceof Error ? err.message : "Failed to add level.");
    } finally {
      setSavingAdd(false);
    }
  };

  // Open Edit Modal
  const openEditModal = (row: InstanceLevel) => {
    setActiveMenuId(null);
    setEditRow(row);
    setEditName(row.name);
    setEditCode(row.code);
    setEditRank(String(row.sortOrder ?? 0));
    setEditDescription(row.description || "");
    setEditStatus(row.status.toLowerCase() === "inactive" ? "inactive" : "active");
    setEditError("");
  };

  // Submit Edit Level
  const handleEditSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editRow) return;
    const trimmedName = editName.trim();
    const trimmedCode = editCode.trim();
    if (trimmedName.length < 2) {
      setEditError("Level name must be at least 2 characters.");
      return;
    }
    if (!trimmedCode) {
      setEditError("Level code is required.");
      return;
    }

    setSavingEdit(true);
    setEditError("");
    try {
      await api<{ success: true; message?: string; data: InstanceLevel }>(
        `/api/platform/structure/levels/${editRow.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            name: trimmedName,
            code: trimmedCode,
            sortOrder: Number(editRank) || 0,
            description: editDescription.trim() || undefined,
            status: editStatus,
          }),
        },
      );

      setEditRow(null);
      await reload();
      setToast({
        type: "success",
        title: "Level updated successfully",
        subtitle: `The level has been updated to "${trimmedName}".`,
      });
    } catch (err) {
      setEditError(err instanceof Error ? err.message : "Failed to update level.");
    } finally {
      setSavingEdit(false);
    }
  };

  // Toggle Status (Deactivate / Activate)
  const handleConfirmToggleStatus = async () => {
    if (!deactivateRow) return;
    const isCurrentlyActive = deactivateRow.status.toLowerCase() === "active";
    const nextStatus = isCurrentlyActive ? "inactive" : "active";
    const levelName = deactivateRow.name;

    setStatusUpdating(true);
    try {
      await api<{ success: true; message?: string }>(
        `/api/platform/structure/levels/${deactivateRow.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            name: deactivateRow.name,
            code: deactivateRow.code,
            sortOrder: deactivateRow.sortOrder,
            description: deactivateRow.description,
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
          title: "Level Deactivated successfully",
          subtitle: `The ${levelName} level has been deactivated.`,
        });
      } else {
        setToast({
          type: "success",
          title: "Level Activated successfully",
          subtitle: `The ${levelName} level is now active.`,
        });
      }
    } catch (err) {
      setToast({
        type: "error",
        title: "Status update failed",
        subtitle: err instanceof Error ? err.message : "Could not update level status.",
      });
    } finally {
      setStatusUpdating(false);
    }
  };

  // Delete Level
  const handleConfirmDelete = async () => {
    if (!deleteRow) return;
    const levelName = deleteRow.name;
    const levelId = deleteRow.id;

    setDeleting(true);
    try {
      await api<{ success: true; message?: string }>(`/api/platform/structure/levels/${levelId}`, {
        method: "DELETE",
      });

      setRows((prev) => prev.filter((item) => item.id !== levelId));
      setDeleteRow(null);
      setToast({
        type: "success",
        title: "Level deleted successfully",
        subtitle: `The ${levelName} level has been permanently removed.`,
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setBlockedDelete({
          name: levelName,
          message:
            err.message || "Employees still use this level. Reassign them before deleting it.",
        });
        setDeleteRow(null);
      } else {
        setToast({
          type: "error",
          title: "Failed to delete level",
          subtitle: err instanceof Error ? err.message : "Could not delete level.",
        });
      }
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="org-structure-container">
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

      {/* Toolbar: Search, Status Filter & Add Action (Node 2429:11332) */}
      <div className="org-structure-toolbar">
        <div className="org-structure-search">
          <IconSearch width={16} height={16} className="org-structure-search-icon" />
          <input
            type="text"
            className="org-structure-search-input"
            role="searchbox"
            aria-label="Search levels"
            placeholder="Search levels..."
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
          <span>Add Levels</span>
        </button>
      </div>

      {/* Main Table: 5 columns from Figma Node 2429:11332 (Name, Status, Code, Rank, Actions) */}
      <div className="org-structure-table-container">
        {loading ? (
          <div className="departments-skeleton" aria-busy="true" aria-label="Loading levels">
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
            <IconGitFork width={32} height={32} aria-hidden />
            <h3>{rows.length === 0 ? "No levels yet" : "No matching levels"}</h3>
            <p>
              {rows.length === 0
                ? "Create a level to define employee hierarchy and rank across the organization."
                : "Try a different search term or clear the search input."}
            </p>
            {rows.length === 0 ? (
              <button type="button" className="org-structure-add-btn" onClick={openAddModal}>
                <IconPlus width={16} height={16} />
                <span>Add Levels</span>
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
                    <span>Name</span>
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
                    onClick={() => handleSort("sortOrder")}
                  >
                    <span>Rank</span>
                    <IconArrowUpDown width={12} height={12} />
                  </button>
                </th>
                <th scope="col" className="text-right">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {pagedRows.map((row) => {
                const isActive = row.status.toLowerCase() === "active";
                const isMenuOpen = activeMenuId === row.id;

                return (
                  <tr key={row.id}>
                    {/* 1. Name */}
                    <td>{row.name}</td>

                    {/* 2. Status Badge (Matching 94x28 pill with circular dot) */}
                    <td>
                      <span
                        className={`figma-status-badge ${isActive ? "is-active" : "is-inactive"}`}
                      >
                        <span className="figma-badge-dot" />
                        <span>{isActive ? "Active" : "Inactive"}</span>
                      </span>
                    </td>

                    {/* 3. Code */}
                    <td>{row.code}</td>

                    {/* 4. Rank */}
                    <td>{row.sortOrder ?? "—"}</td>

                    {/* 5. Actions (Clean single Edit in Actions menu) */}
                    <td className="dept-action-cell">
                      <div className="dept-action-wrap">
                        <button
                          type="button"
                          className="dept-kebab-btn"
                          aria-label={`Actions for ${row.name}`}
                          aria-expanded={isMenuOpen}
                          onClick={() =>
                            setActiveMenuId((prev) => (prev === row.id ? null : row.id))
                          }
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
                      </div>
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
              levels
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
          Add Levels Modal (Node 2429:11502 styling with complete form fields)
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
            aria-labelledby="add-levels-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="figma-modal-header">
              <div className="figma-modal-header-copy">
                <h2 id="add-levels-modal-title">Add Levels</h2>
                <p>Define employee levels and hierarchy within the organization.</p>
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

              {/* 1. Level Name */}
              <label className="figma-modal-field">
                <span>Level</span>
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
                  required
                  placeholder="e.g. SE-A1"
                  value={addCode}
                  onChange={(e) => setAddCode(e.target.value)}
                  disabled={savingAdd}
                />
              </label>

              {/* 3. Rank */}
              <label className="figma-modal-field">
                <span>Rank</span>
                <input
                  type="number"
                  min="0"
                  placeholder="e.g. 1"
                  value={addRank}
                  onChange={(e) => setAddRank(e.target.value)}
                  disabled={savingAdd}
                />
              </label>

              {/* 4. Description */}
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

              {/* 5. Status */}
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
                  disabled={savingAdd || !addName.trim() || !addCode.trim()}
                >
                  {savingAdd ? "Adding…" : "Add Level"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* ===================================================================
          Edit Level Modal (Matching Figma styling with complete form fields)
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
            aria-labelledby="edit-level-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="figma-modal-header">
              <div className="figma-modal-header-copy">
                <h2 id="edit-level-modal-title">Edit Level</h2>
                <p>Update the level details, hierarchy rank, and code across the organization.</p>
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

              {/* 1. Level Name */}
              <label className="figma-modal-field">
                <span>Level</span>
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
                  required
                  placeholder="e.g. SE-A1"
                  value={editCode}
                  onChange={(e) => setEditCode(e.target.value)}
                  disabled={savingEdit}
                />
              </label>

              {/* 3. Rank */}
              <label className="figma-modal-field">
                <span>Rank</span>
                <input
                  type="number"
                  min="0"
                  placeholder="e.g. 1"
                  value={editRank}
                  onChange={(e) => setEditRank(e.target.value)}
                  disabled={savingEdit}
                />
              </label>

              {/* 4. Description */}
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

              {/* 5. Status */}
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
                  disabled={savingEdit || !editName.trim() || !editCode.trim()}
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
                  ? "Deactivate Level"
                  : "Activate Level"}
              </h3>
              <p className="uam-modal-desc">
                {deactivateRow.status.toLowerCase() === "active"
                  ? `Are you sure you want to deactivate "${deactivateRow.name}" level? Users assigned to this level may lose associated permissions.`
                  : `Are you sure you want to activate "${deactivateRow.name}" level?`}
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
            aria-labelledby="delete-level-title"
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
              <h3 id="delete-level-title" className="uam-modal-title">
                Delete Level
              </h3>
              <p className="uam-modal-desc">
                Are you sure you want to delete "{deleteRow.name}" level? This action cannot be
                undone.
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
          Blocked Delete Modal (When Employees Still Use This Level)
          =================================================================== */}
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
                Cannot Delete Level
              </h3>
              <p className="uam-modal-desc">
                {blockedDelete.message ||
                  `Employees are still assigned to the "${blockedDelete.name}" level. Reassign them before deleting this level.`}
              </p>
            </div>

            <div className="uam-modal-actions">
              <button
                type="button"
                className="uam-modal-btn-cancel"
                style={{ width: "100%" }}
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
