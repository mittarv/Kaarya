import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { api, getToken } from "../../lib/api";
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
import PolicyDocumentModal, { type PolicyDocumentPreview } from "./PolicyDocumentModal";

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

type VersionContentType = "file" | "link" | "text";

const emptyForm = () => ({
  title: "",
  category: "",
  customCategory: "",
  contentType: "file" as VersionContentType,
  body: "",
  externalUrl: "",
  effectiveOn: "",
  requiresAcknowledgement: true,
  changeSummary: "",
  file: null as File | null,
});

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
  const { setError } = usePlatform();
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
  const [versionError, setVersionError] = useState("");
  const [createError, setCreateError] = useState("");
  const createSubmittingRef = useRef(false);
  const versionSubmittingRef = useRef(false);
  const [createDragging, setCreateDragging] = useState(false);
  const createFileInputRef = useRef<HTMLInputElement>(null);
  const [versionDragging, setVersionDragging] = useState(false);
  const versionFileInputRef = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState(emptyForm);
  const [versionForm, setVersionForm] = useState(() => emptyVersionForm());
  const [documentPreview, setDocumentPreview] = useState<PolicyDocumentPreview | null>(null);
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
    if (busy || createSubmittingRef.current) return;
    setCreateError("");
    const resolvedTitle = form.title.trim();
    const resolvedCategory =
      form.category === "__custom__" ? form.customCategory.trim() : form.category.trim();
    if (!resolvedTitle) {
      const msg = "Policy title is required.";
      setCreateError(msg);
      setError(msg);
      return;
    }
    if (!resolvedCategory) {
      const msg = "Category is required.";
      setCreateError(msg);
      setError(msg);
      return;
    }
    if (!form.effectiveOn) {
      const msg = "Effective date is required.";
      setCreateError(msg);
      setError(msg);
      return;
    }
    const activeBody = form.contentType === "text" ? form.body : "";
    const activeUrl = form.contentType === "link" ? form.externalUrl : "";
    const activeFile = form.contentType === "file" ? form.file : null;
    if (!activeFile && !activeBody.trim() && !activeUrl.trim()) {
      const msg = "Add a file, a link, or a description before publishing.";
      setCreateError(msg);
      setError(msg);
      return;
    }
    if (!fileWithinRange(activeFile)) {
      const msg = `File must be ${POLICY_FILE_RANGE}.`;
      setCreateError(msg);
      setError(msg);
      return;
    }
    createSubmittingRef.current = true;
    setBusy(true);
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 60_000);
    try {
      const payload = new FormData();
      appendPolicyFields(payload, {
        title: resolvedTitle,
        category: resolvedCategory,
        body: activeBody,
        externalUrl: activeUrl,
        effectiveOn: form.effectiveOn,
        requiresAcknowledgement: form.requiresAcknowledgement,
        file: activeFile,
      });
      await api<{ success: true; message: string }>(
        "/api/platform/handbook-policies",
        { method: "POST", body: payload, signal: controller.signal },
      );
    } catch (err) {
      const msg =
        err instanceof DOMException && err.name === "AbortError"
          ? "Publishing timed out. Please refresh or check the policies list before retrying."
          : err instanceof Error
            ? err.message
            : "Could not create organization policy.";
      setCreateError(msg);
      setError(msg);
      createSubmittingRef.current = false;
      setBusy(false);
      return;
    } finally {
      window.clearTimeout(timeoutId);
    }

    setShowCreate(false);
    setForm(emptyForm());
    setCreateError("");
    setCreateDragging(false);
    if (createFileInputRef.current) createFileInputRef.current.value = "";
    createSubmittingRef.current = false;
    setBusy(false);

    setStatusToast({
      title: "Policy published successfully",
      description: `${resolvedTitle} is now active.`,
    });

    try {
      await load();
    } catch (err) {
      setError(
        err instanceof Error
          ? `Policy published, but could not refresh list: ${err.message}`
          : "Policy published, but could not refresh list.",
      );
    }
  };

  const openVersionModal = (policy: HandbookPolicy) => {
    closeDetail();
    setVersionError("");
    setVersionTarget(policy);
    setVersionForm(
      emptyVersionForm(policy.currentVersion?.requiresAcknowledgement ?? true),
    );
    setVersionDragging(false);
    if (versionFileInputRef.current) versionFileInputRef.current.value = "";
    setShowVersion(true);
  };

  const onAddVersion = async (event: FormEvent) => {
    event.preventDefault();
    if (!versionTarget || busy || versionSubmittingRef.current) return;
    setVersionError("");
    if (!versionForm.effectiveOn) {
      const msg = "Effective date is required.";
      setVersionError(msg);
      setError(msg);
      return;
    }
    const activeBody = versionForm.contentType === "text" ? versionForm.body : "";
    const activeUrl = versionForm.contentType === "link" ? versionForm.externalUrl : "";
    const activeFile = versionForm.contentType === "file" ? versionForm.file : null;
    if (!activeFile && !activeBody.trim() && !activeUrl.trim()) {
      const msg = "Add a file, a link, or a description before publishing.";
      setVersionError(msg);
      setError(msg);
      return;
    }
    if (!fileWithinRange(activeFile)) {
      const msg = `File must be ${POLICY_FILE_RANGE}.`;
      setVersionError(msg);
      setError(msg);
      return;
    }
    versionSubmittingRef.current = true;
    setBusy(true);
    const targetId = versionTarget.id;
    const targetTitle = versionTarget.title;
    let createdVersion: HandbookVersion | null = null;
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 60_000);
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
      const body = await api<{ success: true; message: string; data: HandbookVersion }>(
        `/api/platform/handbook-policies/${targetId}/versions`,
        { method: "POST", body: payload, signal: controller.signal },
      );
      createdVersion = body.data;
    } catch (err) {
      const msg =
        err instanceof DOMException && err.name === "AbortError"
          ? "Publishing timed out. Please refresh or check the policies list before retrying."
          : err instanceof Error
            ? err.message
            : "Could not publish new version.";
      setVersionError(msg);
      setError(msg);
      versionSubmittingRef.current = false;
      setBusy(false);
      return;
    } finally {
      window.clearTimeout(timeoutId);
    }

    // Version creation succeeded — close modal and show success immediately.
    setShowVersion(false);
    setVersionTarget(null);
    setVersionForm(emptyVersionForm());
    setVersionError("");
    setVersionDragging(false);
    if (versionFileInputRef.current) versionFileInputRef.current.value = "";
    versionSubmittingRef.current = false;
    setBusy(false);

    setStatusToast({
      title: "New policy version published successfully.",
      description: `${targetTitle} is now on v${createdVersion.versionLabel}.`,
    });

    try {
      await load();
      if (detail?.id === targetId) {
        const refreshed = await api<{ success: true; data: HandbookPolicy }>(
          `/api/platform/handbook-policies/${targetId}`,
        );
        setDetail(refreshed.data);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? `Version published, but could not refresh list: ${err.message}`
          : "Version published, but could not refresh list.",
      );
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

  const closeDocumentPreview = () => {
    setDocumentPreview((current) => {
      if (current?.blobUrl) URL.revokeObjectURL(current.blobUrl);
      return null;
    });
  };

  const downloadPreviewFile = () => {
    if (!documentPreview?.blobUrl) return;
    const link = document.createElement("a");
    link.href = documentPreview.blobUrl;
    link.download = documentPreview.fileName || "policy";
    link.click();
  };

  const openVersionDocument = async (policy: HandbookPolicy, version: HandbookVersion) => {
    try {
      if (version.externalUrl && !version.hasFile) {
        setDocumentPreview({
          title: `${policy.title} (v${version.versionLabel})`,
          fileName: null,
          mimeType: null,
          blobUrl: null,
          externalUrl: version.externalUrl,
          bodyText: null,
        });
        return;
      }
      if (version.body && !version.hasFile && !version.externalUrl) {
        setDocumentPreview({
          title: `${policy.title} (v${version.versionLabel})`,
          fileName: null,
          mimeType: "text/plain",
          blobUrl: null,
          externalUrl: null,
          bodyText: version.body,
        });
        return;
      }

      const token = getToken();
      const res = await fetch(
        `/api/platform/handbook-policies/${policy.id}/versions/${version.id}/download`,
        {
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        },
      );
      const contentType = res.headers.get("content-type") || "";
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { message?: string } | null;
        throw new Error(body?.message || "Could not open policy document.");
      }
      if (contentType.includes("application/json")) {
        const body = (await res.json()) as { data?: { kind?: string; url?: string } };
        if (body.data?.url) {
          setDocumentPreview({
            title: `${policy.title} (v${version.versionLabel})`,
            fileName: null,
            mimeType: null,
            blobUrl: null,
            externalUrl: body.data.url,
            bodyText: null,
          });
          return;
        }
        throw new Error("No downloadable file for this policy.");
      }
      const blob = await res.blob();
      const disposition = res.headers.get("content-disposition") || "";
      const matched = /filename="([^"]+)"/.exec(disposition);
      const fileName = matched?.[1] || version.fileName || "policy";
      const blobUrl = URL.createObjectURL(blob);
      setDocumentPreview((current) => {
        if (current?.blobUrl) URL.revokeObjectURL(current.blobUrl);
        return {
          title: `${policy.title} (v${version.versionLabel})`,
          fileName,
          mimeType: version.mimeType || contentType || blob.type || null,
          blobUrl,
          externalUrl: null,
          bodyText: null,
        };
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open policy document.");
    }
  };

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

                    {detail.currentVersion ? (
                      <section className="handbook-drawer-card" aria-label="Current document">
                        <h3 className="handbook-drawer-card-title">Current document</h3>
                        {detail.currentVersion.hasFile || detail.currentVersion.fileName ? (
                          <div className="handbook-file-row">
                            <span>{detail.currentVersion.fileName || "Uploaded file"}</span>
                            <Button
                              type="button"
                              variant="ghost"
                              onClick={() =>
                                detail.currentVersion &&
                                void openVersionDocument(detail, detail.currentVersion)
                              }
                            >
                              Preview / download
                            </Button>
                          </div>
                        ) : detail.currentVersion.externalUrl ? (
                          <div className="handbook-file-row">
                            <span>{detail.currentVersion.externalUrl}</span>
                            <Button
                              type="button"
                              variant="ghost"
                              onClick={() =>
                                detail.currentVersion &&
                                void openVersionDocument(detail, detail.currentVersion)
                              }
                            >
                              Open link
                            </Button>
                          </div>
                        ) : detail.currentVersion.body ? (
                          <div className="handbook-file-row">
                            <span>Text policy</span>
                            <Button
                              type="button"
                              variant="ghost"
                              onClick={() =>
                                detail.currentVersion &&
                                void openVersionDocument(detail, detail.currentVersion)
                              }
                            >
                              View text
                            </Button>
                          </div>
                        ) : (
                          <p className="hint">No document attached to this version.</p>
                        )}
                      </section>
                    ) : null}

                    {detail.versions?.length ? (
                      <section className="handbook-drawer-card" aria-label="Version history">
                        <h3 className="handbook-drawer-card-title">Version history</h3>
                        <ul className="handbook-drawer-version-list">
                          {detail.versions.map((version) => (
                            <li key={version.id} className="handbook-drawer-version-item">
                              <div className="handbook-drawer-version-meta">
                                <strong>v{version.versionLabel}</strong>
                                <span>
                                  {version.status}
                                  {version.effectiveOn ? ` · ${version.effectiveOn}` : ""}
                                  {version.hasFile
                                    ? ` · ${version.fileName || "File"}`
                                    : version.hasLink
                                      ? " · Link"
                                      : version.body
                                        ? " · Text"
                                        : ""}
                                </span>
                              </div>
                              {version.hasFile || version.hasLink || version.body ? (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  onClick={() => void openVersionDocument(detail, version)}
                                >
                                  Preview / download
                                </Button>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      </section>
                    ) : null}
                  </>
                );
              })()
            ) : null}
          </div>
        </Drawer>
      ) : null}

      {showCreate ? (
        <AdminModal
          title="Add Policy"
          subtitle="Save as a draft, or publish the policy for the selected entities."
          size="lg"
          onClose={() => {
            if (!busy) {
              setError("");
              setCreateDragging(false);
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
                  setCreateDragging(false);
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
                {busy ? "Publishing…" : "Publish Policy"}
              </Button>
            </>
          }
        >
          <form
            id="handbook-create-form"
            className="handbook-version-form"
            noValidate
            onSubmit={(event) => void onCreate(event)}
          >
            {createError ? (
              <div className="handbook-modal-error" role="alert">
                {createError}
              </div>
            ) : null}
            <section className="handbook-version-card">
              <h3 className="handbook-version-card-title">Policy details</h3>
              <div className="handbook-version-field">
                <label className="handbook-version-label" htmlFor="create-policy-title">
                  Policy title <span className="handbook-version-req">*</span>
                </label>
                <input
                  id="create-policy-title"
                  type="text"
                  className="handbook-version-input"
                  value={form.title}
                  onChange={(event) => setForm({ ...form, title: event.target.value })}
                  required
                  maxLength={191}
                  placeholder="Enter policy title"
                  autoFocus
                />
              </div>
              <div className="handbook-version-row-2">
                <div className="handbook-version-field">
                  <label
                    className="handbook-version-label"
                    htmlFor={
                      form.category === "__custom__"
                        ? "create-custom-category"
                        : "create-policy-category"
                    }
                  >
                    Category <span className="handbook-version-req">*</span>
                  </label>
                  {form.category === "__custom__" ? (
                    <div className="handbook-category-custom-wrap">
                      <input
                        id="create-custom-category"
                        type="text"
                        className="handbook-version-input"
                        required
                        autoFocus
                        maxLength={120}
                        value={form.customCategory}
                        onChange={(event) =>
                          setForm({ ...form, customCategory: event.target.value })
                        }
                        placeholder="Enter new category"
                      />
                      <button
                        type="button"
                        className="handbook-category-custom-clear"
                        aria-label="Choose existing category"
                        title="Choose existing category"
                        onClick={() =>
                          setForm({ ...form, category: "", customCategory: "" })
                        }
                      >
                        <IconX width={14} height={14} />
                      </button>
                    </div>
                  ) : (
                    <div className="handbook-filter-select">
                      <select
                        id="create-policy-category"
                        className="handbook-filter-native-select"
                        required
                        value={form.category}
                        onChange={(event) =>
                          setForm({ ...form, category: event.target.value })
                        }
                      >
                        <option value="">Select category</option>
                        {categoryOptions
                          .filter((opt) => opt.value !== "all")
                          .map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        <option value="__custom__">+ New category…</option>
                      </select>
                      <IconChevronDown
                        width={16}
                        height={16}
                        className="handbook-filter-chevron"
                        aria-hidden
                      />
                    </div>
                  )}
                </div>
                <div className="handbook-version-field">
                  <label className="handbook-version-label" htmlFor="create-effective-date">
                    Effective date <span className="handbook-version-req">*</span>
                  </label>
                  <input
                    id="create-effective-date"
                    type="date"
                    className="handbook-version-input"
                    required
                    value={form.effectiveOn}
                    onChange={(event) =>
                      setForm({ ...form, effectiveOn: event.target.value })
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
                      aria-selected={form.contentType === tab.id}
                      className={`handbook-content-tab${
                        form.contentType === tab.id ? " is-active" : ""
                      }`}
                      onClick={() => setForm({ ...form, contentType: tab.id })}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              {form.contentType === "file" ? (
                <div
                  className={`handbook-dropzone${createDragging ? " is-dragging" : ""}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => createFileInputRef.current?.click()}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      createFileInputRef.current?.click();
                    }
                  }}
                  onDragOver={(event) => {
                    event.preventDefault();
                    setCreateDragging(true);
                  }}
                  onDragLeave={() => setCreateDragging(false)}
                  onDrop={(event) => {
                    event.preventDefault();
                    setCreateDragging(false);
                    const dropped = event.dataTransfer.files?.[0] ?? null;
                    if (dropped) setForm({ ...form, file: dropped });
                  }}
                >
                  <input
                    ref={createFileInputRef}
                    className="handbook-dropzone-input"
                    type="file"
                    accept=".pdf,.docx,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                    onChange={(event) =>
                      setForm({
                        ...form,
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
                  {form.file ? (
                    <span className="handbook-dropzone-file">
                      <span className="handbook-dropzone-file-name" title={form.file.name}>
                        {form.file.name}
                      </span>
                      <button
                        type="button"
                        className="handbook-dropzone-remove"
                        onClick={(event) => {
                          event.stopPropagation();
                          if (createFileInputRef.current) createFileInputRef.current.value = "";
                          setCreateError("");
                          setError("");
                          setForm({ ...form, file: null });
                        }}
                      >
                        Remove
                      </button>
                    </span>
                  ) : null}
                </div>
              ) : null}

              {form.contentType === "link" ? (
                <div className="handbook-version-field">
                  <label className="handbook-version-label" htmlFor="create-external-link">
                    External link
                  </label>
                  <input
                    id="create-external-link"
                    type="url"
                    className="handbook-version-input"
                    value={form.externalUrl}
                    onChange={(event) =>
                      setForm({ ...form, externalUrl: event.target.value })
                    }
                    placeholder="https://…"
                    maxLength={2000}
                  />
                </div>
              ) : null}

              {form.contentType === "text" ? (
                <div className="handbook-version-field">
                  <label className="handbook-version-label" htmlFor="create-policy-body">
                    Policy text
                  </label>
                  <textarea
                    id="create-policy-body"
                    className="handbook-version-textarea"
                    rows={5}
                    value={form.body}
                    onChange={(event) => setForm({ ...form, body: event.target.value })}
                    placeholder="Paste the policy text employees should read…"
                  />
                </div>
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
                      form.requiresAcknowledgement ? " is-selected" : ""
                    }`}
                    onClick={() =>
                      setForm({ ...form, requiresAcknowledgement: true })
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
                      !form.requiresAcknowledgement ? " is-selected" : ""
                    }`}
                    onClick={() =>
                      setForm({ ...form, requiresAcknowledgement: false })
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
                  checked={form.requiresAcknowledgement}
                  onChange={(event) =>
                    setForm({
                      ...form,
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
                <label className="handbook-version-label" htmlFor="create-change-summary">
                  Change summary
                </label>
                <div className="handbook-summary-wrap">
                  <textarea
                    id="create-change-summary"
                    className="handbook-version-textarea has-counter"
                    maxLength={300}
                    value={form.changeSummary}
                    onChange={(event) =>
                      setForm({ ...form, changeSummary: event.target.value })
                    }
                    placeholder="Describe what's updated in this version."
                  />
                  <span className="handbook-summary-count">
                    {form.changeSummary.length} / 300
                  </span>
                </div>
              </div>
            </section>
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
            noValidate
            onSubmit={(event) => void onAddVersion(event)}
          >
            {versionError ? (
              <div className="handbook-modal-error" role="alert">
                {versionError}
              </div>
            ) : null}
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
                    <span className="handbook-dropzone-file">
                      <span
                        className="handbook-dropzone-file-name"
                        title={versionForm.file.name}
                      >
                        {versionForm.file.name}
                      </span>
                      <button
                        type="button"
                        className="handbook-dropzone-remove"
                        onClick={(event) => {
                          event.stopPropagation();
                          if (versionFileInputRef.current) versionFileInputRef.current.value = "";
                          setVersionError("");
                          setError("");
                          setVersionForm({ ...versionForm, file: null });
                        }}
                      >
                        Remove
                      </button>
                    </span>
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

      {documentPreview ? (
        <PolicyDocumentModal
          document={documentPreview}
          onClose={closeDocumentPreview}
          onDownload={downloadPreviewFile}
        />
      ) : null}
    </div>
  );
}
