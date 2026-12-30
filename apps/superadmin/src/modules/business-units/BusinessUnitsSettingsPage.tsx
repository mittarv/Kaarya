import { useAppSnackbar } from "@hrms/snackbar";
import Select from "@hrms/ui/select";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { api } from "../../lib/api";
import StructureActionPopover from "../../ui/StructureActionPopover";
import TablePagination from "../../ui/TablePagination";
import {
  IconArrowUpDown,
  IconBuilding,
  IconDotsVertical,
  IconFigmaEdit,
  IconPlus,
  IconPower,
  IconSearch,
  IconX,
} from "../admin/icons";
import { usePlatform } from "../admin/PlatformContext";

export type InstanceBusinessUnit = {
  id: string;
  name: string;
  status: string;
  entityCount?: number;
  createdAt?: string;
  updatedAt?: string;
};

type SortField = "name" | "entityCount" | "status";
type SortDirection = "asc" | "desc";

const normalizeNameKey = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();

export default function BusinessUnitsSettingsPage({
  _embedded = false,
}: {
  _embedded?: boolean;
  embedded?: boolean;
}) {
  const { setError: setPlatformError } = usePlatform();
  const [rows, setRows] = useState<InstanceBusinessUnit[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [search, setSearch] = useState("");
  const [sortField, setSortField] = useState<SortField>("name");
  const [sortDir, setSortDir] = useState<SortDirection>("asc");
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 10;

  const [activeMenuId, setActiveMenuId] = useState<string | null>(null);

  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addName, setAddName] = useState("");
  const [addStatus, setAddStatus] = useState<"active" | "inactive">("active");
  const [savingAdd, setSavingAdd] = useState(false);
  const [addError, setAddError] = useState("");

  const [editRow, setEditRow] = useState<InstanceBusinessUnit | null>(null);
  const [editName, setEditName] = useState("");
  const [editStatus, setEditStatus] = useState<"active" | "inactive">("active");
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState("");

  const [deactivateRow, setDeactivateRow] = useState<InstanceBusinessUnit | null>(null);
  const [statusUpdating, setStatusUpdating] = useState(false);

  const { showSuccess, showError } = useAppSnackbar();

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

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (!savingAdd && addModalOpen) setAddModalOpen(false);
        if (!savingEdit && editRow) setEditRow(null);
        if (!statusUpdating && deactivateRow) setDeactivateRow(null);
        if (activeMenuId) setActiveMenuId(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [addModalOpen, editRow, deactivateRow, activeMenuId, savingAdd, savingEdit, statusUpdating]);

  const reload = useCallback(async () => {
    setLoadError("");
    try {
      const res = await api<{ success: true; data: InstanceBusinessUnit[] }>(
        "/api/platform/structure/business-units",
      );
      setRows(res.data);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not load business units.";
      setLoadError(message);
      setPlatformError(message);
    } finally {
      setLoading(false);
    }
  }, [setPlatformError]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortDir("asc");
    }
  };

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        String(item.entityCount ?? "").includes(q) ||
        item.status.toLowerCase().includes(q),
    );
  }, [rows, search]);

  const sortedRows = useMemo(() => {
    return filteredRows.toSorted((a, b) => {
      let cmp = 0;
      if (sortField === "name") {
        cmp = a.name.localeCompare(b.name);
      } else if (sortField === "entityCount") {
        cmp = (a.entityCount ?? 0) - (b.entityCount ?? 0);
      } else if (sortField === "status") {
        cmp = a.status.localeCompare(b.status);
      }
      return sortDir === "asc" ? cmp : -cmp;
    });
  }, [filteredRows, sortField, sortDir]);

  const totalPages = Math.max(1, Math.ceil(sortedRows.length / pageSize));
  const currentPageSafe = Math.min(currentPage, totalPages);
  const pagedRows = useMemo(() => {
    const start = (currentPageSafe - 1) * pageSize;
    return sortedRows.slice(start, start + pageSize);
  }, [sortedRows, currentPageSafe, pageSize]);

  const openAddModal = () => {
    setAddName("");
    setAddStatus("active");
    setAddError("");
    setAddModalOpen(true);
  };

  const openEditModal = (row: InstanceBusinessUnit) => {
    setActiveMenuId(null);
    setEditRow(row);
    setEditName(row.name);
    setEditStatus((row.status || "active").toLowerCase() === "inactive" ? "inactive" : "active");
    setEditError("");
  };

  const handleAddSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedName = addName.trim();
    if (trimmedName.length < 2 || trimmedName.length > 191) {
      setAddError("Business unit name must be between 2 and 191 characters.");
      return;
    }
    const key = normalizeNameKey(trimmedName);
    if (rows.some((r) => normalizeNameKey(r.name) === key)) {
      setAddError("A business unit with that name already exists.");
      return;
    }

    setSavingAdd(true);
    setAddError("");
    try {
      await api<{ success: true; message?: string; data: InstanceBusinessUnit }>(
        "/api/platform/structure/business-units",
        {
          method: "POST",
          body: JSON.stringify({ name: trimmedName, status: addStatus }),
        },
      );
      setAddModalOpen(false);
      await reload();
      showSuccess(
        "Business unit added successfully",
        `The ${trimmedName} business unit has been created on every entity.`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not add business unit.";
      setAddError(message);
      showError("Failed to add business unit", message);
    } finally {
      setSavingAdd(false);
    }
  };

  const handleEditSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editRow) return;
    const trimmedName = editName.trim();
    if (trimmedName.length < 2 || trimmedName.length > 191) {
      setEditError("Business unit name must be between 2 and 191 characters.");
      return;
    }
    const key = normalizeNameKey(trimmedName);
    if (rows.some((r) => r.id !== editRow.id && normalizeNameKey(r.name) === key)) {
      setEditError("A business unit with that name already exists.");
      return;
    }

    setSavingEdit(true);
    setEditError("");
    try {
      await api<{ success: true; message?: string; data: InstanceBusinessUnit }>(
        `/api/platform/structure/business-units/${editRow.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({ name: trimmedName, status: editStatus }),
        },
      );
      setEditRow(null);
      await reload();
      showSuccess(
        "Business unit updated successfully",
        `The ${trimmedName} business unit has been updated on every entity.`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not update business unit.";
      setEditError(message);
      showError("Failed to update business unit", message);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleConfirmToggleStatus = async () => {
    if (!deactivateRow) return;
    const isCurrentlyActive = deactivateRow.status.toLowerCase() === "active";
    const nextStatus = isCurrentlyActive ? "inactive" : "active";
    const unitName = deactivateRow.name;

    setStatusUpdating(true);
    try {
      await api<{ success: true; message?: string }>(
        `/api/platform/structure/business-units/${deactivateRow.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({ status: nextStatus }),
        },
      );
      setDeactivateRow(null);
      await reload();
      showSuccess(
        isCurrentlyActive
          ? "Business unit deactivated successfully"
          : "Business unit activated successfully",
        `The ${unitName} business unit has been ${isCurrentlyActive ? "deactivated" : "activated"}.`,
      );
    } catch (err) {
      showError(
        "Status update failed",
        err instanceof Error ? err.message : "Could not update status.",
      );
      setDeactivateRow(null);
    } finally {
      setStatusUpdating(false);
    }
  };

  return (
    <div className="org-structure-departments-root">
      <div className="org-structure-toolbar">
        <div className="org-structure-search">
          <IconSearch width={16} height={16} className="org-structure-search-icon" />
          <input
            type="text"
            className="org-structure-search-input"
            aria-label="Search business units"
            placeholder="Search business units..."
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
          <span>Add Business Unit</span>
        </button>
      </div>

      <div className="org-structure-table-container">
        {loading ? (
          <div
            className="departments-skeleton"
            aria-busy="true"
            aria-label="Loading business units"
          >
            {Array.from({ length: 4 }, (_, idx) => (
              <div key={idx} className="departments-skeleton-row">
                <span className="departments-skeleton-bar" style={{ width: "38%" }} />
                <span className="departments-skeleton-bar" style={{ width: "5.5rem" }} />
                <span className="departments-skeleton-bar" style={{ width: "8rem" }} />
              </div>
            ))}
          </div>
        ) : loadError && rows.length === 0 ? (
          <div className="departments-empty">
            <IconBuilding width={32} height={32} aria-hidden />
            <h3>Could not load business units</h3>
            <p>{loadError}</p>
            <button
              type="button"
              className="figma-btn figma-btn-outline"
              onClick={() => {
                setLoading(true);
                void reload();
              }}
            >
              Retry
            </button>
          </div>
        ) : sortedRows.length === 0 ? (
          <div className="departments-empty">
            <IconBuilding width={32} height={32} aria-hidden />
            <h3>{rows.length === 0 ? "No business units yet" : "No matching business units"}</h3>
            <p>
              {rows.length === 0
                ? "Add a business unit. It is created on every entity."
                : "Try a different search term or clear the search input."}
            </p>
            {rows.length === 0 ? (
              <button type="button" className="org-structure-add-btn" onClick={openAddModal}>
                <IconPlus width={16} height={16} />
                <span>Add Business Unit</span>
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
                    <span>Business Unit</span>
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
                        <StructureActionPopover label={`Actions for ${row.name}`}>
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
                        </StructureActionPopover>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      {!loading && sortedRows.length > 0 ? (
        <TablePagination
          page={currentPageSafe}
          pageSize={pageSize}
          totalItems={sortedRows.length}
          totalPages={totalPages}
          onPageChange={setCurrentPage}
          itemLabel="business units"
        />
      ) : null}

      {addModalOpen ? (
        <div
          className="figma-modal-overlay"
          onClick={() => !savingAdd && setAddModalOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-business-unit-title"
        >
          <div className="figma-modal figma-modal-form" onClick={(e) => e.stopPropagation()}>
            <div className="figma-modal-header">
              <div className="figma-modal-header-copy">
                <h2 id="add-business-unit-title">Add Business Unit</h2>
                <p>This business unit will be added to every entity.</p>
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
                <span>Business Unit</span>
                <input
                  type="text"
                  placeholder="Enter business unit name"
                  value={addName}
                  onChange={(e) => setAddName(e.target.value)}
                  disabled={savingAdd}
                  autoFocus
                  required
                />
              </label>

              <label className="figma-modal-field">
                <span>Status</span>
                <Select
                  value={addStatus}
                  onChange={(value) => setAddStatus(value as "active" | "inactive")}
                  options={[
                    { value: "active", label: "Active" },
                    { value: "inactive", label: "Inactive" },
                  ]}
                  disabled={savingAdd}
                />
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
                  disabled={savingAdd || !addName.trim()}
                >
                  {savingAdd ? "Adding..." : "Add Business Unit"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {editRow ? (
        <div
          className="figma-modal-overlay"
          onClick={() => !savingEdit && setEditRow(null)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-business-unit-title"
        >
          <div className="figma-modal figma-modal-form" onClick={(e) => e.stopPropagation()}>
            <div className="figma-modal-header">
              <div className="figma-modal-header-copy">
                <h2 id="edit-business-unit-title">Edit Business Unit</h2>
                <p>This business unit will be updated on every entity.</p>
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
                <span>Business Unit</span>
                <input
                  type="text"
                  placeholder="Enter business unit name"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  disabled={savingEdit}
                  autoFocus
                  required
                />
              </label>

              <label className="figma-modal-field">
                <span>Status</span>
                <Select
                  value={editStatus}
                  onChange={(value) => setEditStatus(value as "active" | "inactive")}
                  options={[
                    { value: "active", label: "Active" },
                    { value: "inactive", label: "Inactive" },
                  ]}
                  disabled={savingEdit}
                />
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
                  disabled={savingEdit || !editName.trim()}
                >
                  {savingEdit ? "Saving..." : "Save Changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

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
            aria-labelledby="business-unit-status-toggle-title"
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

            <div
              className="uam-modal-badge"
              style={
                deactivateRow.status.toLowerCase() !== "active"
                  ? { background: "#dcfce7", borderColor: "#86efac" }
                  : undefined
              }
              aria-hidden="true"
            >
              <IconPower
                width={28}
                height={28}
                style={{
                  color: deactivateRow.status.toLowerCase() !== "active" ? "#15803d" : "#b63e45",
                }}
              />
            </div>

            <div className="uam-modal-content">
              <h3 id="business-unit-status-toggle-title" className="uam-modal-title">
                {deactivateRow.status.toLowerCase() === "active"
                  ? "Deactivate Business Unit"
                  : "Activate Business Unit"}
              </h3>
              <p className="uam-modal-desc">
                {deactivateRow.status.toLowerCase() === "active"
                  ? `Are you sure you want to deactivate "${deactivateRow.name}" business unit?`
                  : `Are you sure you want to activate "${deactivateRow.name}" business unit?`}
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
                onClick={handleConfirmToggleStatus}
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
    </div>
  );
}
