import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../../lib/api";
import { getPaginationBounds } from "../../lib/pagination-utils";
import Button from "../../ui/Button";
import Drawer from "../../ui/Drawer";
import KebabMenu from "../../ui/KebabMenu";
import TablePagination from "../../ui/TablePagination";
import AdminModal from "../../ui/AdminModal";
import AdminPageHeader from "../admin/AdminPageHeader";
import {
  IconArrowUpRight,
  IconChevronDown,
  IconEye,
  IconFigmaTrash,
  IconPolicies,
  IconPower,
  IconSearch,
  IconX,
} from "../admin/icons";
import { usePlatform } from "../admin/PlatformContext";

type HandbookVersion = {
  id: string;
  versionLabel: string;
  status: string;
  effectiveOn: string | null;
  requiresAcknowledgement: boolean;
  body: string | null;
  externalUrl: string | null;
  fileName: string | null;
  mimeType?: string | null;
  hasFile: boolean;
  hasLink: boolean;
};

type HandbookPolicy = {
  id: string;
  title: string;
  category: string;
  status: string;
  currentVersion: HandbookVersion | null;
  versions?: HandbookVersion[];
  attachedEntityCount: number;
  acknowledgedCount?: number;
  targetEmployeeCount?: number;
  acknowledgedPercent?: number;
};

const POLICY_FILE_RANGE = "1 KB – 10 MB";

const fileWithinRange = (file: File | null) => {
  if (!file) return true;
  return file.size >= 1024 && file.size <= 10 * 1024 * 1024;
};

const emptyForm = () => ({
  title: "",
  category: "",
  body: "",
  externalUrl: "",
  effectiveOn: "",
  requiresAcknowledgement: true,
  file: null as File | null,
});

type VersionContentType = "file" | "link" | "text";

const emptyVersionForm = (requiresAcknowledgement = true) => ({
  contentType: "file" as VersionContentType,
  body: "",
  externalUrl: "",
  effectiveOn: "",
  versionLabel: "",
  requiresAcknowledgement,
  changeSummary: "",
  file: null as File | null,
});

const appendPolicyFields = (
  form: FormData,
  values: {
    title?: string;
    category?: string;
    body: string;
    externalUrl: string;
    effectiveOn: string;
    versionLabel?: string;
    requiresAcknowledgement: boolean;
    file: File | null;
  },
) => {
  if (values.title !== undefined) form.append("title", values.title);
  if (values.category !== undefined) form.append("category", values.category);
  if (values.versionLabel) form.append("versionLabel", values.versionLabel);
  if (values.effectiveOn) form.append("effectiveOn", values.effectiveOn);
  if (values.body.trim()) form.append("body", values.body.trim());
  if (values.externalUrl.trim()) form.append("externalUrl", values.externalUrl.trim());
  form.append("requiresAcknowledgement", String(values.requiresAcknowledgement));
  form.append("publish", "true");
  if (values.file) form.append("file", values.file, values.file.name);
};

export default function HandbookPoliciesPage() {
  const { setNotice, setError } = usePlatform();
  const [statusToast, setStatusToast] = useState<{ title: string; description: string } | null>(
    null,
  );
  const [searchParams, setSearchParams] = useSearchParams();
  const [rows, setRows] = useState<HandbookPolicy[]>([]);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [policyPage, setPolicyPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [showCreate, setShowCreate] = useState(searchParams.get("create") === "1");
  const [drawerSummary, setDrawerSummary] = useState<HandbookPolicy | null>(null);
  const [detail, setDetail] = useState<HandbookPolicy | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const detailSeqRef = useRef(0);
  const [versionTarget, setVersionTarget] = useState<HandbookPolicy | null>(null);
  const [showVersion, setShowVersion] = useState(false);
  const [versionDragging, setVersionDragging] = useState(false);
  const versionFileInputRef = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState(emptyForm);
  const [versionForm, setVersionForm] = useState(() => emptyVersionForm());
  const [pendingDelete, setPendingDelete] = useState<HandbookPolicy | null>(null);
  const [pendingStatus, setPendingStatus] = useState<HandbookPolicy | null>(null);

  useEffect(() => {
    if (searchParams.get("create") !== "1") return;
    setShowCreate(true);
    const next = new URLSearchParams(searchParams);
    next.delete("create");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const load = async () => {
    try {
      const body = await api<{ success: true; data: HandbookPolicy[] }>(
        "/api/platform/handbook-policies",
      );
      setRows(body.data);
      if (detail) {
        const next = body.data.find((row) => row.id === detail.id) ?? null;
        setDetail(next);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load organization policies.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- initial load only
  }, []);

  const onCreate = async (event: FormEvent) => {
    event.preventDefault();
    if (!form.file && !form.body.trim() && !form.externalUrl.trim()) {
      setError("Add a file, a link, or a description before publishing.");
      return;
    }
    if (!fileWithinRange(form.file)) {
      setError(`File must be ${POLICY_FILE_RANGE}.`);
      return;
    }
    setBusy(true);
    try {
      const payload = new FormData();
      appendPolicyFields(payload, {
        title: form.title.trim(),
        category: form.category.trim(),
        body: form.body,
        externalUrl: form.externalUrl,
        effectiveOn: form.effectiveOn,
        requiresAcknowledgement: form.requiresAcknowledgement,
        file: form.file,
      });
      const body = await api<{ success: true; message: string }>(
        "/api/platform/handbook-policies",
        { method: "POST", body: payload },
      );
      setShowCreate(false);
      setForm(emptyForm());
      setNotice(body.message);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create organization policy.");
    } finally {
      setBusy(false);
    }
  };

  const openVersionModal = (policy: HandbookPolicy) => {
    closeDetail();
    setVersionTarget(policy);
    setVersionForm(
      emptyVersionForm(policy.currentVersion?.requiresAcknowledgement ?? true),
    );
    setVersionDragging(false);
    setShowVersion(true);
  };

  const onAddVersion = async (event: FormEvent) => {
    event.preventDefault();
    if (!versionTarget) return;
    if (!versionForm.effectiveOn) {
      setError("Effective date is required.");
      return;
    }
    const activeBody = versionForm.contentType === "text" ? versionForm.body : "";
    const activeUrl = versionForm.contentType === "link" ? versionForm.externalUrl : "";
    const activeFile = versionForm.contentType === "file" ? versionForm.file : null;
    if (!activeFile && !activeBody.trim() && !activeUrl.trim()) {
      setError("Add a file, a link, or a description before publishing.");
      return;
    }
    if (!fileWithinRange(activeFile)) {
      setError(`File must be ${POLICY_FILE_RANGE}.`);
      return;
    }
    setBusy(true);
    try {
      const payload = new FormData();
      appendPolicyFields(payload, {
        body: activeBody,
        externalUrl: activeUrl,
        effectiveOn: versionForm.effectiveOn,
        versionLabel: versionForm.versionLabel.trim() || undefined,
        requiresAcknowledgement: versionForm.requiresAcknowledgement,
        file: activeFile,
      });
      const targetId = versionTarget.id;
      const body = await api<{ success: true; message: string }>(
        `/api/platform/handbook-policies/${targetId}/versions`,
        { method: "POST", body: payload },
      );
      setShowVersion(false);
      setVersionTarget(null);
      setVersionForm(emptyVersionForm());
      setNotice(body.message);
      await load();
      if (detail?.id === targetId) {
        const refreshed = await api<{ success: true; data: HandbookPolicy }>(
          `/api/platform/handbook-policies/${targetId}`,
        );
        setDetail(refreshed.data);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add version.");
    } finally {
      setBusy(false);
    }
  };

  const toggleStatus = async (row: HandbookPolicy) => {
    setBusy(true);
    const nextStatus = row.status === "active" ? "inactive" : "active";
    try {
      await api<{ success: true; message: string }>(
        `/api/platform/handbook-policies/${row.id}/status`,
        {
          method: "PATCH",
          body: JSON.stringify({ status: nextStatus }),
        },
      );
      if (nextStatus === "inactive") {
        setStatusToast({
          title: "Policy deactivated successfully",
          description: `${row.title} is now inactive.`,
        });
      } else {
        setStatusToast({
          title: "Policy activated successfully",
          description: `${row.title} is now active.`,
        });
      }
      setPendingStatus(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update status.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (row: HandbookPolicy) => {
    setBusy(true);
    try {
      await api(`/api/platform/handbook-policies/${row.id}`, { method: "DELETE" });
      setStatusToast({
        title: "Policy deleted successfully",
        description: `${row.title} has been deleted.`,
      });
      setPendingDelete(null);
      if (detail?.id === row.id || drawerSummary?.id === row.id) closeDetail();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete policy.");
    } finally {
      setBusy(false);
    }
  };

  const openDetail = async (row: HandbookPolicy) => {
    const seq = ++detailSeqRef.current;
    setDrawerSummary(row);
    setDetail(null);
    setDetailError(null);
    setDetailLoading(true);
    try {
      const body = await api<{ success: true; data: HandbookPolicy }>(
        `/api/platform/handbook-policies/${row.id}`,
      );
      if (seq !== detailSeqRef.current) return;
      setDetail({
        ...body.data,
        acknowledgedCount: body.data.acknowledgedCount ?? row.acknowledgedCount ?? 0,
        targetEmployeeCount: body.data.targetEmployeeCount ?? row.targetEmployeeCount ?? 0,
        acknowledgedPercent: body.data.acknowledgedPercent ?? row.acknowledgedPercent ?? 0,
      });
    } catch (err) {
      if (seq !== detailSeqRef.current) return;
      const msg = err instanceof Error ? err.message : "Could not open policy.";
      setDetailError(msg);
      setError(msg);
    } finally {
      if (seq === detailSeqRef.current) {
        setDetailLoading(false);
      }
    }
  };

  const closeDetail = () => {
    detailSeqRef.current += 1;
    setDrawerSummary(null);
    setDetail(null);
    setDetailError(null);
    setDetailLoading(false);
  };

  const toggleDetail = (row: HandbookPolicy) => {
    if ((detail?.id === row.id || drawerSummary?.id === row.id) && !detailError) {
      closeDetail();
      return;
    }
    void openDetail(row);
  };

  useEffect(() => {
    if (!statusToast) return;
    const timer = window.setTimeout(() => setStatusToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [statusToast]);

  const drawerOpen = Boolean(drawerSummary || detail || detailLoading || detailError);

  useEffect(() => {
    if (!drawerOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [drawerOpen]);

  const categoryOptions = useMemo(() => {
    const unique = Array.from(
      new Set(rows.map((row) => row.category.trim()).filter(Boolean)),
    ).toSorted((a, b) => a.localeCompare(b));
    return [
      { value: "all", label: "All Categories" },
      ...unique.map((cat) => ({ value: cat, label: cat })),
    ];
  }, [rows]);

  const statusOptions = useMemo(
    () => [
      { value: "all", label: "All Status" },
      { value: "active", label: "Active" },
      { value: "inactive", label: "Inactive" },
    ],
    [],
  );

  const filteredPolicies = useMemo(() => {
    const query = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (categoryFilter !== "all" && row.category.trim() !== categoryFilter) return false;
      const normalizedStatus = row.status === "active" ? "active" : "inactive";
      if (statusFilter !== "all" && normalizedStatus !== statusFilter) return false;
      if (query) {
        const titleMatch = row.title.toLowerCase().includes(query);
        const categoryMatch = row.category.toLowerCase().includes(query);
        if (!titleMatch && !categoryMatch) return false;
      }
      return true;
    });
  }, [rows, search, categoryFilter, statusFilter]);

  const hasActiveFilters =
    search.trim().length > 0 || categoryFilter !== "all" || statusFilter !== "all";

  const policyBounds = getPaginationBounds(filteredPolicies.length, policyPage, 10);
  const pagedPolicies = filteredPolicies.slice(policyBounds.startIndex, policyBounds.endIndex);

  return (
    <div className="admin-panel handbook-policies-page">
      {statusToast ? (
        <div className="handbook-top-toast" role="status" aria-live="polite">
          <div className="handbook-top-toast-main">
            <span className="handbook-top-toast-icon" aria-hidden>
              <svg viewBox="0 0 24 24" width="14" height="14">
                <path
                  d="M5 13l4 4L19 7"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <div className="handbook-top-toast-copy">
              <span className="handbook-top-toast-title">{statusToast.title}</span>
              <span className="handbook-top-toast-desc">{statusToast.description}</span>
            </div>
          </div>
          <button
            type="button"
            className="handbook-top-toast-close"
            aria-label="Dismiss notification"
            onClick={() => setStatusToast(null)}
          >
            <IconX width={14} height={14} />
          </button>
        </div>
      ) : null}

      <AdminPageHeader
        title="Policies"
        description="Publish policies to entities and track employee acknowledgements."
        actions={
          !loading && rows.length > 0 ? (
            <Button type="button" className="admin-btn-primary" onClick={() => setShowCreate(true)}>
              Add Policy
            </Button>
          ) : undefined
        }
      />

      <div className="admin-page-body">
        {loading ? <p className="admin-loading admin-loading-center">Loading policies…</p> : null}

        {!loading && rows.length === 0 ? (
          <section className="admin-card departments-panel" aria-label="Policies">
            <div className="departments-empty">
              <IconPolicies width={28} height={28} aria-hidden />
              <h3>No policies yet</h3>
              <p>Add a policy once. It can be published to every entity.</p>
              <Button
                type="button"
                className="admin-btn-primary"
                onClick={() => setShowCreate(true)}
              >
                Add first policy
              </Button>
            </div>
          </section>
        ) : null}

        {!loading && rows.length > 0 ? (
          <div className="handbook-policies-stack">
            <div className="handbook-table-card">
              <div className="handbook-filter-bar">
                <div className="org-structure-search handbook-filter-search">
                  <IconSearch width={16} height={16} className="org-structure-search-icon" />
                  <input
                    type="text"
                    className="org-structure-search-input"
                    role="searchbox"
                    aria-label="Search policies by title or type"
                    placeholder="Search by title or type..."
                    value={search}
                    onChange={(event) => {
                      setSearch(event.target.value);
                      setPolicyPage(1);
                    }}
                  />
                  {search ? (
                    <button
                      type="button"
                      className="org-structure-search-clear"
                      aria-label="Clear search"
                      onClick={() => {
                        setSearch("");
                        setPolicyPage(1);
                      }}
                    >
                      <IconX width={14} height={14} />
                    </button>
                  ) : null}
                </div>

                <div className="handbook-filter-controls">
                  <div className="handbook-filter-group">
                    <label className="handbook-filter-label" htmlFor="handbook-category-filter">
                      Categories
                    </label>
                    <div className="handbook-filter-select is-categories">
                      <select
                        id="handbook-category-filter"
                        className="handbook-filter-native-select"
                        value={categoryFilter}
                        onChange={(event) => {
                          setCategoryFilter(event.target.value || "all");
                          setPolicyPage(1);
                        }}
                      >
                        {categoryOptions.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                      <IconChevronDown
                        width={16}
                        height={16}
                        className="handbook-filter-chevron"
                        aria-hidden
                      />
                    </div>
                  </div>

                  <div className="handbook-filter-group">
                    <label className="handbook-filter-label" htmlFor="handbook-status-filter">
                      Status
                    </label>
                    <div className="handbook-filter-select">
                      <select
                        id="handbook-status-filter"
                        className="handbook-filter-native-select"
                        value={statusFilter}
                        onChange={(event) => {
                          setStatusFilter(event.target.value || "all");
                          setPolicyPage(1);
                        }}
                      >
                        {statusOptions.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                      <IconChevronDown
                        width={16}
                        height={16}
                        className="handbook-filter-chevron"
                        aria-hidden
                      />
                    </div>
                  </div>
                </div>
              </div>

              {filteredPolicies.length === 0 ? (
                <div className="departments-empty">
                  <IconPolicies width={28} height={28} aria-hidden />
                  <h3>No matching policies</h3>
                  <p>Try a different search term or clear the active filters.</p>
                  {hasActiveFilters ? (
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => {
                        setSearch("");
                        setCategoryFilter("all");
                        setStatusFilter("all");
                        setPolicyPage(1);
                      }}
                    >
                      Clear filters
                    </Button>
                  ) : null}
                </div>
              ) : (
                <table className="calendar-table handbook-policies-table">
                  <thead>
                    <tr>
                      <th>Policy</th>
                      <th>Category</th>
                      <th>Version</th>
                      <th>Acknowledged</th>
                      <th>Status</th>
                      <th className="is-actions">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedPolicies.map((row) => {
                      const selected = detail?.id === row.id;
                      const isActive = row.status === "active";
                      const ackPercent = Math.max(
                        0,
                        Math.min(100, row.acknowledgedPercent ?? 0),
                      );
                      return (
                        <tr
                          key={row.id}
                          className={selected ? "is-selected" : undefined}
                          onClick={() => toggleDetail(row)}
                        >
                          <td>
                            <button
                              type="button"
                              className="handbook-title-btn"
                              aria-expanded={selected}
                              onClick={(event) => {
                                event.stopPropagation();
                                toggleDetail(row);
                              }}
                            >
                              {row.title}
                            </button>
                          </td>
                          <td className="handbook-category-cell">
                            {row.category.trim() || "—"}
                          </td>
                          <td>
                            {row.currentVersion ? `V${row.currentVersion.versionLabel}` : "—"}
                          </td>
                          <td>
                            <div className="handbook-ack-cell">
                              <span className="handbook-ack-value">{ackPercent}%</span>
                              <div
                                className="handbook-ack-track"
                                role="progressbar"
                                aria-valuenow={ackPercent}
                                aria-valuemin={0}
                                aria-valuemax={100}
                                aria-label={`${row.title} acknowledged ${ackPercent}%`}
                              >
                                <div
                                  className="handbook-ack-fill"
                                  style={{ width: `${ackPercent}%` }}
                                />
                              </div>
                            </div>
                          </td>
                          <td>
                            <span
                              className={`figma-status-badge ${isActive ? "is-active" : "is-inactive"}`}
                            >
                              <span className="figma-badge-dot" />
                              <span>{isActive ? "Active" : "Inactive"}</span>
                            </span>
                          </td>
                          <td className="is-actions" onClick={(event) => event.stopPropagation()}>
                            <KebabMenu
                              label={`Actions for ${row.title}`}
                              items={[
                                {
                                  label: "View",
                                  icon: <IconEye width={15} height={15} />,
                                  onClick: () => void openDetail(row),
                                },
                                {
                                  label: "Publish New Version",
                                  icon: <IconArrowUpRight width={15} height={15} />,
                                  disabled: busy,
                                  onClick: () => openVersionModal(row),
                                },
                                {
                                  label: isActive ? "Deactivate" : "Activate",
                                  icon: <IconPower width={15} height={15} />,
                                  disabled: busy,
                                  onClick: () => setPendingStatus(row),
                                },
                                { kind: "sep" },
                                {
                                  label: "Delete",
                                  icon: <IconFigmaTrash width={15} height={15} />,
                                  danger: true,
                                  disabled: busy,
                                  onClick: () => setPendingDelete(row),
                                },
                              ]}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
            <TablePagination
              page={policyBounds.safePage}
              pageSize={policyBounds.pageSize}
              totalItems={filteredPolicies.length}
              totalPages={policyBounds.totalPages}
              onPageChange={setPolicyPage}
              itemLabel="policies"
            />
          </div>
        ) : null}
      </div>

      {drawerOpen ? (
        <Drawer
          title={detail?.title ?? drawerSummary?.title ?? "Policy details"}
          subtitle={
            (detail?.category ?? drawerSummary?.category ?? "").trim() || "Uncategorized"
          }
          onClose={closeDetail}
          footer={
            <>
              <Button type="button" variant="ghost" onClick={closeDetail}>
                Cancel
              </Button>
              {detail ? (
                <Button
                  type="button"
                  className="admin-btn-primary"
                  disabled={busy}
                  onClick={() => openVersionModal(detail)}
                >
                  Publish New Version
                </Button>
              ) : null}
            </>
          }
        >
          <div className="handbook-drawer-body">
            {detailLoading ? (
              <p className="admin-loading">Loading policy details…</p>
            ) : detailError ? (
              <div className="handbook-drawer-error" role="alert">
                <p>{detailError}</p>
                {drawerSummary ? (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => void openDetail(drawerSummary)}
                  >
                    Retry
                  </Button>
                ) : null}
              </div>
            ) : detail ? (
              (() => {
                const isActive = detail.status === "active";
                const versionStatus = detail.currentVersion?.status;
                const statusLabel =
                  versionStatus === "published" && isActive
                    ? "Published"
                    : isActive
                      ? "Active"
                      : "Inactive";
                const versionLabel = detail.currentVersion
                  ? `v${detail.currentVersion.versionLabel}`
                  : "—";
                const isMandatory = Boolean(detail.currentVersion?.requiresAcknowledgement);
                const ackCount = detail.acknowledgedCount ?? 0;
                const targetCount = detail.targetEmployeeCount ?? 0;
                const ackPercent = Math.max(
                  0,
                  Math.min(100, detail.acknowledgedPercent ?? 0),
                );
                const entityCount = detail.attachedEntityCount;

                return (
                  <>
                    <div className="handbook-drawer-badges">
                      <span
                        className={`figma-status-badge ${isActive ? "is-active" : "is-inactive"}`}
                      >
                        <span className="figma-badge-dot" />
                        <span>{statusLabel}</span>
                      </span>
                      {detail.currentVersion ? (
                        <span className="handbook-pill is-version">
                          <span className="handbook-pill-dot" />
                          <span>{versionLabel}</span>
                        </span>
                      ) : null}
                      <span
                        className={`handbook-pill ${isMandatory ? "is-mandatory" : "is-optional"}`}
                      >
                        <span className="handbook-pill-dot" />
                        <span>{isMandatory ? "Mandatory" : "Optional"}</span>
                      </span>
                    </div>

                    <section className="handbook-drawer-card" aria-label="Acknowledgement">
                      <div className="handbook-drawer-ack-head">
                        <h3 className="handbook-drawer-card-title">Acknowledgement</h3>
                        <span className="handbook-drawer-ack-count">
                          {ackCount} of {targetCount} acknowledged
                        </span>
                      </div>
                      <div
                        className="handbook-ack-track"
                        role="progressbar"
                        aria-valuenow={ackPercent}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-label={`${ackPercent}% acknowledged`}
                      >
                        <div className="handbook-ack-fill" style={{ width: `${ackPercent}%` }} />
                      </div>
                      <p className="handbook-drawer-ack-sub">
                        {ackPercent}% acknowledgement across {entityCount} entit
                        {entityCount === 1 ? "y" : "ies"}
                      </p>
                    </section>

                    <section className="handbook-drawer-card" aria-label="Policy details">
                      <div className="handbook-drawer-details-head">
                        <h3 className="handbook-drawer-card-title">Policy details</h3>
                      </div>
                      <div className="handbook-drawer-rows">
                        <div className="handbook-drawer-row">
                          <span className="handbook-drawer-row-label">Category</span>
                          <span className="handbook-drawer-row-value">
                            {detail.category.trim() || "—"}
                          </span>
                        </div>
                        <div className="handbook-drawer-row">
                          <span className="handbook-drawer-row-label">Version</span>
                          <span className="handbook-drawer-row-value">{versionLabel}</span>
                        </div>
                        <div className="handbook-drawer-row">
                          <span className="handbook-drawer-row-label">Applicability</span>
                          <span className="handbook-drawer-row-value">
                            {isMandatory ? "Mandatory" : "Optional"}
                          </span>
                        </div>
                        <div className="handbook-drawer-row">
                          <span className="handbook-drawer-row-label">Assigned To</span>
                          <span className="handbook-drawer-row-value">
                            {entityCount} entit{entityCount === 1 ? "y" : "ies"}
                          </span>
                        </div>
                      </div>
                    </section>
                  </>
                );
              })()
            ) : null}
          </div>
        </Drawer>
      ) : null}

      {showCreate ? (
        <AdminModal
          title="Add organization policy"
          subtitle="Publishes to every active entity. Entities can customize later for local rules only."
          size="lg"
          onClose={() => {
            if (!busy) {
              setError("");
              setShowCreate(false);
            }
          }}
          footer={
            <>
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setError("");
                  setShowCreate(false);
                }}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                form="handbook-create-form"
                className="admin-btn-primary"
                disabled={busy}
              >
                {busy ? "Publishing…" : "Publish"}
              </Button>
            </>
          }
        >
          <form
            id="handbook-create-form"
            className="handbook-modal-form"
            onSubmit={(event) => void onCreate(event)}
          >
            <div className="handbook-modal-section">
              <h3 className="handbook-modal-section-title">Basics</h3>
              <div className="admin-field-grid">
                <label className="admin-field is-required">
                  <span>Title</span>
                  <input
                    value={form.title}
                    onChange={(event) => setForm({ ...form, title: event.target.value })}
                    required
                    maxLength={191}
                    placeholder="Policy title"
                    autoFocus
                  />
                </label>
                <label className="admin-field">
                  <span>Category</span>
                  <input
                    value={form.category}
                    onChange={(event) => setForm({ ...form, category: event.target.value })}
                    maxLength={120}
                    placeholder="Optional"
                  />
                </label>
              </div>
              <label className="admin-field">
                <span>Effective date</span>
                <input
                  type="date"
                  value={form.effectiveOn}
                  onChange={(event) => setForm({ ...form, effectiveOn: event.target.value })}
                />
              </label>
            </div>

            <div className="handbook-modal-section">
              <h3 className="handbook-modal-section-title">Content</h3>
              <p className="hint">
                Upload a file, paste a link, add a description, or combine them.
              </p>
              <div className="admin-field">
                <span>Upload file</span>
                <input
                  className="policy-file-input"
                  type="file"
                  accept=".pdf,.docx,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                  onChange={(event) => setForm({ ...form, file: event.target.files?.[0] ?? null })}
                />
                <small>Minimum 1 KB. Maximum 10 MB.</small>
                {form.file ? <small>{form.file.name}</small> : null}
              </div>
              <label className="admin-field">
                <span>Description</span>
                <textarea
                  value={form.body}
                  onChange={(event) => setForm({ ...form, body: event.target.value })}
                  rows={7}
                  placeholder="Paste the policy text employees should read…"
                />
              </label>
              <label className="admin-field">
                <span>External link</span>
                <input
                  type="url"
                  value={form.externalUrl}
                  onChange={(event) => setForm({ ...form, externalUrl: event.target.value })}
                  placeholder="https://docs.google.com/…"
                  maxLength={2000}
                />
                <small>Optional. Can be used with or instead of a description.</small>
              </label>
            </div>

            <div className="handbook-modal-section">
              <h3 className="handbook-modal-section-title">Publishing</h3>
              <div className="handbook-modal-toggles">
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={form.requiresAcknowledgement}
                    onChange={(event) =>
                      setForm({ ...form, requiresAcknowledgement: event.target.checked })
                    }
                  />
                  <span>
                    <strong>Requires acknowledgement</strong>
                    <em>Employees must acknowledge this policy.</em>
                  </span>
                </label>
              </div>
            </div>
          </form>
        </AdminModal>
      ) : null}

      {showVersion && versionTarget ? (
        <AdminModal
          title="Publish new version"
          subtitle={`Create a new version of “${versionTarget.title}”.${
            versionTarget.currentVersion
              ? ` The current version (v${versionTarget.currentVersion.versionLabel}) will remain active until you publish.`
              : ""
          }`}
          size="lg"
          onClose={() => {
            if (!busy) {
              setError("");
              setShowVersion(false);
              setVersionTarget(null);
            }
          }}
          footer={
            <>
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setError("");
                  setShowVersion(false);
                  setVersionTarget(null);
                }}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                form="handbook-version-form"
                className="admin-btn-primary"
                disabled={busy}
              >
                {busy ? "Publishing…" : "Publish New Version"}
              </Button>
            </>
          }
        >
          <form
            id="handbook-version-form"
            className="handbook-version-form"
            onSubmit={(event) => void onAddVersion(event)}
          >
            <section className="handbook-version-card">
              <h3 className="handbook-version-card-title">Policy details</h3>
              <div className="handbook-version-field">
                <label className="handbook-version-label" htmlFor="version-policy-title">
                  Policy title <span className="handbook-version-req">*</span>
                </label>
                <input
                  id="version-policy-title"
                  type="text"
                  className="handbook-version-input"
                  value={versionTarget.title}
                  readOnly
                />
              </div>
              <div className="handbook-version-row-2">
                <div className="handbook-version-field">
                  <label className="handbook-version-label" htmlFor="version-category-display">
                    Category <span className="handbook-version-req">*</span>
                  </label>
                  <div className="handbook-filter-select">
                    <select
                      id="version-category-display"
                      className="handbook-filter-native-select"
                      value={versionTarget.category.trim()}
                      disabled
                    >
                      <option value={versionTarget.category.trim()}>
                        {versionTarget.category.trim() || "Uncategorized"}
                      </option>
                    </select>
                    <IconChevronDown
                      width={16}
                      height={16}
                      className="handbook-filter-chevron"
                      aria-hidden
                    />
                  </div>
                </div>
                <div className="handbook-version-field">
                  <label className="handbook-version-label" htmlFor="version-effective-date">
                    Effective date <span className="handbook-version-req">*</span>
                  </label>
                  <input
                    id="version-effective-date"
                    type="date"
                    className="handbook-version-input"
                    required
                    value={versionForm.effectiveOn}
                    onChange={(event) =>
                      setVersionForm({ ...versionForm, effectiveOn: event.target.value })
                    }
                  />
                </div>
              </div>
            </section>

            <section className="handbook-version-card">
              <h3 className="handbook-version-card-title">Policy document</h3>
              <div className="handbook-version-field">
                <span className="handbook-version-label">
                  Content type <span className="handbook-version-req">*</span>
                </span>
                <div className="handbook-content-tabs" role="tablist" aria-label="Content type">
                  {(
                    [
                      { id: "file", label: "File" },
                      { id: "link", label: "Link" },
                      { id: "text", label: "Text" },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={versionForm.contentType === tab.id}
                      className={`handbook-content-tab${
                        versionForm.contentType === tab.id ? " is-active" : ""
                      }`}
                      onClick={() =>
                        setVersionForm({ ...versionForm, contentType: tab.id })
                      }
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              {versionForm.contentType === "file" ? (
                <div
                  className={`handbook-dropzone${versionDragging ? " is-dragging" : ""}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => versionFileInputRef.current?.click()}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      versionFileInputRef.current?.click();
                    }
                  }}
                  onDragOver={(event) => {
                    event.preventDefault();
                    setVersionDragging(true);
                  }}
                  onDragLeave={() => setVersionDragging(false)}
                  onDrop={(event) => {
                    event.preventDefault();
                    setVersionDragging(false);
                    const dropped = event.dataTransfer.files?.[0] ?? null;
                    if (dropped) setVersionForm({ ...versionForm, file: dropped });
                  }}
                >
                  <input
                    ref={versionFileInputRef}
                    className="handbook-dropzone-input"
                    type="file"
                    accept=".pdf,.docx,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                    onChange={(event) =>
                      setVersionForm({
                        ...versionForm,
                        file: event.target.files?.[0] ?? null,
                      })
                    }
                  />
                  <IconArrowUpRight width={20} height={20} aria-hidden />
                  <span className="handbook-dropzone-title">
                    Drag and drop a file here or browse
                  </span>
                  <span className="handbook-dropzone-sub">
                    Supports PDF, DOCX, PNG, JPG · {POLICY_FILE_RANGE}
                  </span>
                  {versionForm.file ? (
                    <span className="handbook-dropzone-file">{versionForm.file.name}</span>
                  ) : null}
                </div>
              ) : null}

              {versionForm.contentType === "link" ? (
                <label className="handbook-version-field">
                  <span className="handbook-version-label">External link</span>
                  <input
                    type="url"
                    className="handbook-version-input"
                    value={versionForm.externalUrl}
                    onChange={(event) =>
                      setVersionForm({ ...versionForm, externalUrl: event.target.value })
                    }
                    placeholder="https://…"
                    maxLength={2000}
                  />
                </label>
              ) : null}

              {versionForm.contentType === "text" ? (
                <label className="handbook-version-field">
                  <span className="handbook-version-label">Policy text</span>
                  <textarea
                    className="handbook-version-textarea"
                    rows={5}
                    value={versionForm.body}
                    onChange={(event) =>
                      setVersionForm({ ...versionForm, body: event.target.value })
                    }
                    placeholder="Updated policy text…"
                  />
                </label>
              ) : null}
            </section>

            <section className="handbook-version-card">
              <h3 className="handbook-version-card-title">Policy settings</h3>
              <div className="handbook-version-field">
                <span className="handbook-version-label">
                  Applicability <span className="handbook-version-req">*</span>
                </span>
                <div className="handbook-applicability-grid">
                  <button
                    type="button"
                    className={`handbook-radio-card${
                      versionForm.requiresAcknowledgement ? " is-selected" : ""
                    }`}
                    onClick={() =>
                      setVersionForm({ ...versionForm, requiresAcknowledgement: true })
                    }
                  >
                    <span className="handbook-radio-dot" aria-hidden />
                    <span className="handbook-radio-copy">
                      <span className="handbook-radio-title">Mandatory</span>
                      <span className="handbook-radio-desc">
                        Employees must acknowledge this policy.
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className={`handbook-radio-card${
                      !versionForm.requiresAcknowledgement ? " is-selected" : ""
                    }`}
                    onClick={() =>
                      setVersionForm({ ...versionForm, requiresAcknowledgement: false })
                    }
                  >
                    <span className="handbook-radio-dot" aria-hidden />
                    <span className="handbook-radio-copy">
                      <span className="handbook-radio-title">Optional</span>
                      <span className="handbook-radio-desc">
                        Employees can view without acknowledgement.
                      </span>
                    </span>
                  </button>
                </div>
              </div>

              <label className="handbook-ack-check">
                <input
                  type="checkbox"
                  checked={versionForm.requiresAcknowledgement}
                  onChange={(event) =>
                    setVersionForm({
                      ...versionForm,
                      requiresAcknowledgement: event.target.checked,
                    })
                  }
                />
                <span className="handbook-radio-copy">
                  <span className="handbook-radio-title">Require acknowledgement</span>
                  <span className="handbook-radio-desc">
                    Employees confirm they've read and understood the policy.
                  </span>
                </span>
              </label>

              <div className="handbook-version-field">
                <label className="handbook-version-label" htmlFor="version-change-summary">
                  Change summary
                </label>
                <div className="handbook-summary-wrap">
                  <textarea
                    id="version-change-summary"
                    className="handbook-version-textarea has-counter"
                    maxLength={300}
                    value={versionForm.changeSummary}
                    onChange={(event) =>
                      setVersionForm({ ...versionForm, changeSummary: event.target.value })
                    }
                    placeholder="Describe what's updated in this version."
                  />
                  <span className="handbook-summary-count">
                    {versionForm.changeSummary.length} / 300
                  </span>
                </div>
              </div>
            </section>
          </form>
        </AdminModal>
      ) : null}

      {pendingStatus ? (
        <AdminModal
          title={
            pendingStatus.status === "active"
              ? "Deactivate Policy?"
              : "Activate Policy?"
          }
          onClose={() => !busy && setPendingStatus(null)}
          footer={
            <>
              <button
                type="button"
                className="handbook-confirm-cancel"
                disabled={busy}
                onClick={() => setPendingStatus(null)}
              >
                Cancel
              </button>
              {pendingStatus.status === "active" ? (
                <button
                  type="button"
                  className="handbook-confirm-danger"
                  disabled={busy}
                  onClick={() => void toggleStatus(pendingStatus)}
                >
                  {busy ? "Deactivating…" : "Deactivate Policy"}
                </button>
              ) : (
                <Button
                  type="button"
                  className="admin-btn-primary"
                  disabled={busy}
                  onClick={() => void toggleStatus(pendingStatus)}
                >
                  {busy ? "Activating…" : "Activate Policy"}
                </Button>
              )}
            </>
          }
        >
          <div className="handbook-status-confirm">
            <div
              className={`handbook-status-confirm-icon${
                pendingStatus.status === "active" ? "" : " is-activate"
              }`}
              aria-hidden
            >
              <svg viewBox="0 0 24 24" width="28" height="28">
                <circle
                  cx="12"
                  cy="12"
                  r="9"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                />
                {pendingStatus.status === "active" ? (
                  <path
                    d="M5.64 5.64L18.36 18.36"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                ) : (
                  <path
                    d="M8.5 12.5l2.5 2.5 4.5-5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}
              </svg>
            </div>
            <h3 className="handbook-status-confirm-title">
              {pendingStatus.status === "active"
                ? "Deactivate Policy?"
                : "Activate Policy?"}
            </h3>
            <p className="handbook-status-confirm-desc">
              {pendingStatus.status === "active"
                ? `${pendingStatus.title} will be deactivated. It will no longer be visible or applicable to employees across entities.`
                : `${pendingStatus.title} will be activated. It will be visible and applicable to employees across entities again.`}
            </p>
          </div>
        </AdminModal>
      ) : null}

      {pendingDelete ? (
        <AdminModal
          title="Delete Policy?"
          onClose={() => !busy && setPendingDelete(null)}
          footer={
            <>
              <button
                type="button"
                className="handbook-confirm-cancel"
                disabled={busy}
                onClick={() => setPendingDelete(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="handbook-confirm-danger"
                disabled={busy}
                onClick={() => void remove(pendingDelete)}
              >
                {busy ? "Deleting…" : "Delete Policy"}
              </button>
            </>
          }
        >
          <div className="handbook-status-confirm">
            <div className="handbook-status-confirm-icon" aria-hidden>
              <IconFigmaTrash width={30} height={30} />
            </div>
            <h3 className="handbook-status-confirm-title">Delete Policy?</h3>
            <p className="handbook-status-confirm-desc">
              This will permanently delete “{pendingDelete.title}” and all its related data,
              including acknowledgement records. This action{" "}
              <span className="handbook-delete-warn">can't be undone.</span>
            </p>
          </div>
        </AdminModal>
      ) : null}
    </div>
  );
}
