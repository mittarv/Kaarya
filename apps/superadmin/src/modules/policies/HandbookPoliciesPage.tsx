import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api, getToken } from "../../lib/api";
import { IconCheck, IconDotsVertical, IconPolicies, IconSearch, IconX } from "../admin/icons";
import { usePlatform } from "../admin/PlatformContext";
import PolicyDocumentModal, { type PolicyDocumentPreview } from "./PolicyDocumentModal";
import PolicyActionsMenu from "./PolicyActionsMenu";
import PolicyViewDrawer, { type HandbookPolicy, type HandbookVersion } from "./PolicyViewDrawer";
import PolicyFilterDropdown, { type PolicyFilterOption } from "./PolicyFilterDropdown";
import PolicyAddModal from "./PolicyAddModal";
import PolicyVersionModal from "./PolicyVersionModal";
import PolicyDeleteModal from "./PolicyDeleteModal";
import PolicyDeactivateModal from "./PolicyDeactivateModal";

type ToastState = {
  type: "success" | "error";
  title: string;
  subtitle?: string;
};

export default function HandbookPoliciesPage() {
  const { setError } = usePlatform();
  const [toast, setToast] = useState<ToastState | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const [rows, setRows] = useState<HandbookPolicy[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [showCreate, setShowCreate] = useState(searchParams.get("create") === "1");
  const [detail, setDetail] = useState<HandbookPolicy | null>(null);
  const [versionPolicy, setVersionPolicy] = useState<HandbookPolicy | null>(null);
  const [documentPreview, setDocumentPreview] = useState<PolicyDocumentPreview | null>(null);
  const [pendingDelete, setPendingDelete] = useState<HandbookPolicy | null>(null);
  const [pendingStatus, setPendingStatus] = useState<HandbookPolicy | null>(null);

  // Filters & Actions Popover
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("all");
  const [selectedStatus, setSelectedStatus] = useState("all");
  const [activeMenuPolicyId, setActiveMenuPolicyId] = useState<string | null>(null);
  const [activeMenuAnchor, setActiveMenuAnchor] = useState<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (searchParams.get("create") !== "1") return;
    setShowCreate(true);
    const next = new URLSearchParams(searchParams);
    next.delete("create");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  // Auto-dismiss toast after 5 seconds (matching Organization Structure)
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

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
      if (versionPolicy) {
        const nextVersion = body.data.find((row) => row.id === versionPolicy.id) ?? null;
        setVersionPolicy(nextVersion);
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

  const categories = useMemo(() => {
    const list: string[] = [];
    for (const row of rows) {
      if (row.category?.trim() && !list.includes(row.category.trim())) {
        list.push(row.category.trim());
      }
    }
    return list.toSorted((a, b) => a.localeCompare(b));
  }, [rows]);

  const categoryOptions: PolicyFilterOption[] = useMemo(() => {
    return [
      { value: "all", label: "All Categories" },
      ...categories.map((cat) => ({ value: cat, label: cat })),
    ];
  }, [categories]);

  const statusOptions: PolicyFilterOption[] = useMemo(() => {
    return [
      { value: "all", label: "All Status" },
      { value: "active", label: "Active" },
      { value: "inactive", label: "Inactive" },
    ];
  }, []);

  const filteredRows = useMemo(() => {
    return rows.filter((row) => {
      if (selectedStatus !== "all" && row.status !== selectedStatus) {
        return false;
      }
      if (
        selectedCategory !== "all" &&
        row.category?.trim().toLowerCase() !== selectedCategory.toLowerCase()
      ) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchTitle = row.title.toLowerCase().includes(q);
        const matchCat = (row.category || "").toLowerCase().includes(q);
        if (!matchTitle && !matchCat) return false;
      }
      return true;
    });
  }, [rows, searchQuery, selectedCategory, selectedStatus]);

  const toggleStatus = async (row: HandbookPolicy) => {
    setBusy(true);
    const nextStatus = row.status === "active" ? "inactive" : "active";
    const policyTitle = row.title;
    try {
      await api<{ success: true; message: string }>(
        `/api/platform/handbook-policies/${row.id}/status`,
        {
          method: "PATCH",
          body: JSON.stringify({ status: nextStatus }),
        },
      );
      setPendingStatus(null);
      if (nextStatus === "inactive") {
        setToast({
          type: "success",
          title: "Policy Deactivated successfully",
          subtitle: `The ${policyTitle} policy has been deactivated .`,
        });
      } else {
        setToast({
          type: "success",
          title: "Policy Activated successfully",
          subtitle: `The ${policyTitle} policy has been activated .`,
        });
      }
      await load();
    } catch (err) {
      setToast({
        type: "error",
        title: "Action failed",
        subtitle: err instanceof Error ? err.message : "Could not update policy status.",
      });
    } finally {
      setBusy(false);
    }
  };

  const remove = async (row: HandbookPolicy) => {
    setBusy(true);
    const policyTitle = row.title;
    try {
      await api(`/api/platform/handbook-policies/${row.id}`, { method: "DELETE" });
      setPendingDelete(null);
      if (detail?.id === row.id) setDetail(null);
      if (versionPolicy?.id === row.id) setVersionPolicy(null);
      setToast({
        type: "success",
        title: "Policy deleted successfully",
        subtitle: `The ${policyTitle} policy has been permanently removed .`,
      });
      await load();
    } catch (err) {
      setToast({
        type: "error",
        title: "Deletion failed",
        subtitle: err instanceof Error ? err.message : "Could not delete policy.",
      });
    } finally {
      setBusy(false);
    }
  };

  const openDetail = async (row: HandbookPolicy) => {
    setVersionPolicy(null);
    try {
      const body = await api<{ success: true; data: HandbookPolicy }>(
        `/api/platform/handbook-policies/${row.id}`,
      );
      setDetail(body.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open policy.");
    }
  };

  const closeDetail = () => setDetail(null);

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
          title: policy.title,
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
          title: policy.title,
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
        const body = (await res.json()) as {
          data?: { kind?: string; url?: string };
        };
        if (body.data?.url) {
          setDocumentPreview({
            title: policy.title,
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
          title: policy.title,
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

  return (
    <div className="policies-page">
      {/* Toast Notification Banner (matching Organization Structure: Node 2429:10862 / 2429:9739 / 2429:15871) */}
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

      {/* Page Header (Figma 2429:14082) */}
      <div className="policies-page-header">
        <div className="policies-header-copy">
          <h1>Policies</h1>
          <p>Publish policies to entities and track employee acknowledgements.</p>
        </div>
        <button
          type="button"
          className="policies-add-btn"
          onClick={() => {
            setDetail(null);
            setVersionPolicy(null);
            setShowCreate(true);
          }}
        >
          Add Policy
        </button>
      </div>

      <div className="policies-page-body">
        {loading ? <p className="admin-loading admin-loading-center">Loading policies…</p> : null}

        {!loading && rows.length === 0 ? (
          <section className="policies-empty-card" aria-label="Policies">
            <div className="departments-empty">
              <IconPolicies width={32} height={32} aria-hidden />
              <h3>No policies yet</h3>
              <p>Add a policy once. It can be published to every entity.</p>
              <button
                type="button"
                className="policies-add-btn"
                onClick={() => {
                  setDetail(null);
                  setVersionPolicy(null);
                  setShowCreate(true);
                }}
              >
                Add Policy
              </button>
            </div>
          </section>
        ) : null}

        {!loading && rows.length > 0 ? (
          <div className="policies-table-container">
            {/* Filter and Search Bar Card */}
            <div className="policies-filter-bar">
              <div className="policies-search-wrap">
                <IconSearch width={16} height={16} className="policies-search-icon" aria-hidden />
                <input
                  type="text"
                  placeholder="Search by title or type..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="policies-search-input"
                />
              </div>

              <div className="policies-filter-controls">
                <div className="policies-filter-group policies-category-group">
                  <label className="policies-filter-label" htmlFor="policies-category-select">
                    Categories
                  </label>
                  <PolicyFilterDropdown
                    id="policies-category-select"
                    label="Categories"
                    value={selectedCategory}
                    options={categoryOptions}
                    onChange={setSelectedCategory}
                  />
                </div>

                <div className="policies-filter-group policies-status-group">
                  <label className="policies-filter-label" htmlFor="policies-status-select">
                    Status
                  </label>
                  <PolicyFilterDropdown
                    id="policies-status-select"
                    label="Status"
                    value={selectedStatus}
                    options={statusOptions}
                    onChange={setSelectedStatus}
                  />
                </div>
              </div>
            </div>

            {/* 6-Column Data Table */}
            <div className="policies-table-scroll">
              <table className="policies-table">
                <thead>
                  <tr>
                    <th className="policies-th-title">Policy</th>
                    <th className="policies-th-category">Category</th>
                    <th className="policies-th-version">Version</th>
                    <th className="policies-th-ack">Acknowledged</th>
                    <th className="policies-th-status">Status</th>
                    <th className="policies-th-actions">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRows.map((row) => {
                    const versionLabel = row.currentVersion?.versionLabel
                      ? `V${row.currentVersion.versionLabel}`
                      : "V1.0";
                    const isMandatory =
                      row.acknowledgement?.required ??
                      row.currentVersion?.requiresAcknowledgement ??
                      false;
                    const ackPercent = row.acknowledgement?.percentage ?? 0;
                    const isActive = row.status === "active";

                    return (
                      <tr
                        key={row.id}
                        className={detail?.id === row.id ? "is-active-row" : undefined}
                        onClick={() => void openDetail(row)}
                      >
                        <td className="policies-td-title">
                          <button
                            type="button"
                            className="policies-title-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              void openDetail(row);
                            }}
                          >
                            {row.title}
                          </button>
                        </td>
                        <td className="policies-td-category">{row.category || "—"}</td>
                        <td className="policies-td-version">{versionLabel}</td>
                        <td className="policies-td-ack">
                          <div className="policies-ack-cell">
                            <span className="policies-ack-percent">
                              {isMandatory ? `${ackPercent}%` : "Optional"}
                            </span>
                            <div className="policies-table-progress-track">
                              <div
                                className="policies-table-progress-fill"
                                style={{ width: `${Math.min(100, Math.max(0, ackPercent))}%` }}
                              />
                            </div>
                          </div>
                        </td>
                        <td className="policies-td-status">
                          <span
                            className={`policies-status-pill ${isActive ? "is-active" : "is-inactive"}`}
                          >
                            <span className="policies-status-dot" />
                            <span>{isActive ? "Active" : "Inactive"}</span>
                          </span>
                        </td>
                        <td className="policies-td-actions" onClick={(e) => e.stopPropagation()}>
                          <div className="policies-actions-wrap">
                            <button
                              type="button"
                              className={`policies-kebab-btn ${activeMenuPolicyId === row.id ? "is-active" : ""}`}
                              aria-label={`${row.title} actions`}
                              aria-expanded={activeMenuPolicyId === row.id}
                              onClick={(e) => {
                                e.stopPropagation();
                                const btn = e.currentTarget;
                                if (activeMenuPolicyId === row.id) {
                                  setActiveMenuPolicyId(null);
                                  setActiveMenuAnchor(null);
                                } else {
                                  setActiveMenuPolicyId(row.id);
                                  setActiveMenuAnchor(btn);
                                }
                              }}
                            >
                              <IconDotsVertical width={18} height={18} aria-hidden />
                            </button>

                            {activeMenuPolicyId === row.id ? (
                              <PolicyActionsMenu
                                anchorEl={activeMenuAnchor}
                                policyTitle={row.title}
                                policyStatus={row.status}
                                onView={() => {
                                  setActiveMenuPolicyId(null);
                                  setActiveMenuAnchor(null);
                                  void openDetail(row);
                                }}
                                onPublishNewVersion={() => {
                                  setActiveMenuPolicyId(null);
                                  setActiveMenuAnchor(null);
                                  setDetail(null);
                                  setVersionPolicy(row);
                                }}
                                onToggleStatus={() => {
                                  setActiveMenuPolicyId(null);
                                  setActiveMenuAnchor(null);
                                  setPendingStatus(row);
                                }}
                                onDelete={() => {
                                  setActiveMenuPolicyId(null);
                                  setActiveMenuAnchor(null);
                                  setPendingDelete(row);
                                }}
                                onClose={() => {
                                  setActiveMenuPolicyId(null);
                                  setActiveMenuAnchor(null);
                                }}
                              />
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              {filteredRows.length === 0 && (
                <div className="policies-no-results">
                  <p>No policies match your search or filter.</p>
                </div>
              )}
            </div>
          </div>
        ) : null}
      </div>

      {/* View Drawer (Figma 2429:14656) */}
      {detail ? (
        <PolicyViewDrawer
          policy={detail}
          onClose={closeDetail}
          onPublishNewVersion={() => {
            const current = detail;
            setDetail(null);
            setVersionPolicy(current);
          }}
          onPreviewDocument={openVersionDocument}
        />
      ) : null}

      {/* Create Policy Modal */}
      <PolicyAddModal
        isOpen={showCreate}
        onClose={() => setShowCreate(false)}
        categories={categories}
        onSuccess={(msg) => {
          setToast({
            type: "success",
            title: "Policy created successfully",
            subtitle: msg,
          });
        }}
        onError={(err) => {
          setToast({
            type: "error",
            title: "Action failed",
            subtitle: err,
          });
        }}
        onReload={load}
      />

      {/* Publish New Version Modal (Figma 2429:14736) */}
      <PolicyVersionModal
        isOpen={Boolean(versionPolicy)}
        policy={versionPolicy}
        onClose={() => setVersionPolicy(null)}
        categories={categories}
        onSuccess={(msg) => {
          setToast({
            type: "success",
            title: "Policy version published successfully",
            subtitle: msg,
          });
        }}
        onError={(err) => {
          setToast({
            type: "error",
            title: "Action failed",
            subtitle: err,
          });
        }}
        onReload={load}
      />

      {/* Confirm Deactivate/Activate Modal */}
      {pendingStatus ? (
        <PolicyDeactivateModal
          isOpen={Boolean(pendingStatus)}
          policy={pendingStatus}
          busy={busy}
          onClose={() => !busy && setPendingStatus(null)}
          onConfirm={() => void toggleStatus(pendingStatus)}
        />
      ) : null}

      {/* Confirm Delete Modal */}
      <PolicyDeleteModal
        isOpen={Boolean(pendingDelete)}
        policy={pendingDelete}
        busy={busy}
        onClose={() => !busy && setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) void remove(pendingDelete);
        }}
      />

      {/* Document Preview Modal */}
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
