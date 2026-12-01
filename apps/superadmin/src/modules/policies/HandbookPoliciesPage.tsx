import { useEffect, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { api, getToken } from "../../lib/api";
import { getPaginationBounds } from "../../lib/pagination-utils";
import Button from "../../ui/Button";
import TablePagination from "../../ui/TablePagination";
import AdminModal from "../../ui/AdminModal";
import ConfirmModal from "../../ui/ConfirmModal";
import AdminPageHeader from "../admin/AdminPageHeader";
import { IconPolicies } from "../admin/icons";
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

const emptyVersionForm = () => ({
  body: "",
  externalUrl: "",
  effectiveOn: "",
  versionLabel: "",
  requiresAcknowledgement: true,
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
  const [searchParams, setSearchParams] = useSearchParams();
  const [rows, setRows] = useState<HandbookPolicy[]>([]);
  const [policyPage, setPolicyPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [showCreate, setShowCreate] = useState(searchParams.get("create") === "1");
  const [detail, setDetail] = useState<HandbookPolicy | null>(null);
  const [showVersion, setShowVersion] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [versionForm, setVersionForm] = useState(emptyVersionForm);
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

  const onAddVersion = async (event: FormEvent) => {
    event.preventDefault();
    if (!detail) return;
    if (!versionForm.file && !versionForm.body.trim() && !versionForm.externalUrl.trim()) {
      setError("Add a file, a link, or a description before publishing.");
      return;
    }
    if (!fileWithinRange(versionForm.file)) {
      setError(`File must be ${POLICY_FILE_RANGE}.`);
      return;
    }
    setBusy(true);
    try {
      const payload = new FormData();
      appendPolicyFields(payload, {
        body: versionForm.body,
        externalUrl: versionForm.externalUrl,
        effectiveOn: versionForm.effectiveOn,
        versionLabel: versionForm.versionLabel.trim() || undefined,
        requiresAcknowledgement: versionForm.requiresAcknowledgement,
        file: versionForm.file,
      });
      const body = await api<{ success: true; message: string }>(
        `/api/platform/handbook-policies/${detail.id}/versions`,
        { method: "POST", body: payload },
      );
      setShowVersion(false);
      setVersionForm(emptyVersionForm());
      setNotice(body.message);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add version.");
    } finally {
      setBusy(false);
    }
  };

  const toggleStatus = async (row: HandbookPolicy) => {
    setBusy(true);
    try {
      const body = await api<{ success: true; message: string }>(
        `/api/platform/handbook-policies/${row.id}/status`,
        {
          method: "PATCH",
          body: JSON.stringify({ status: row.status === "active" ? "inactive" : "active" }),
        },
      );
      setNotice(body.message);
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
      setNotice("Policy deleted.");
      setPendingDelete(null);
      if (detail?.id === row.id) setDetail(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete policy.");
    } finally {
      setBusy(false);
    }
  };

  const openDetail = async (row: HandbookPolicy) => {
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

  const toggleDetail = (row: HandbookPolicy) => {
    if (detail?.id === row.id) {
      closeDetail();
      return;
    }
    void openDetail(row);
  };

  useEffect(() => {
    if (!detail || showCreate || showVersion || documentPreview) return;

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest("[role='dialog']")) return;
      if (target.closest(".handbook-detail-card")) return;
      if (target.closest(".handbook-policies-table")) return;
      closeDetail();
    };

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeDetail();
    };

    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [detail, showCreate, showVersion, documentPreview]);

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

  const policyBounds = getPaginationBounds(rows.length, policyPage, 10);
  const pagedPolicies = rows.slice(policyBounds.startIndex, policyBounds.endIndex);

  return (
    <div className="admin-panel handbook-policies-page">
      <AdminPageHeader
        title="Policies"
        actions={
          !loading && rows.length > 0 ? (
            <Button type="button" className="admin-btn-primary" onClick={() => setShowCreate(true)}>
              Add policy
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
              <table className="calendar-table handbook-policies-table">
                <thead>
                  <tr>
                    <th>Title</th>
                    <th>Category</th>
                    <th>Current version</th>
                    <th>Content</th>
                    <th>Status</th>
                    <th>Entities</th>
                    <th className="is-actions">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedPolicies.map((row) => {
                    const selected = detail?.id === row.id;
                    const contentBits = [
                      row.currentVersion?.hasFile ? "File" : null,
                      row.currentVersion?.hasLink ? "Link" : null,
                      row.currentVersion?.body ? "Text" : null,
                    ].filter(Boolean);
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
                        <td>{row.category.trim() || "—"}</td>
                        <td>
                          {row.currentVersion
                            ? `v${row.currentVersion.versionLabel} · ${row.currentVersion.status}`
                            : "—"}
                        </td>
                        <td>{contentBits.length ? contentBits.join(" · ") : "—"}</td>
                        <td>
                          <span
                            className={`status-pill${row.status === "active" ? " is-active" : " is-inactive"}`}
                          >
                            {row.status === "active" ? "Active" : "Inactive"}
                          </span>
                        </td>
                        <td>{row.attachedEntityCount}</td>
                        <td className="is-actions" onClick={(event) => event.stopPropagation()}>
                          <div
                            className="org-action-group"
                            role="group"
                            aria-label={`${row.title} actions`}
                          >
                            <button
                              type="button"
                              aria-expanded={selected}
                              onClick={() => toggleDetail(row)}
                            >
                              {selected ? "Close" : "View"}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setPendingStatus(row)}
                            >
                              {row.status === "active" ? "Deactivate" : "Activate"}
                            </button>
                            <button
                              type="button"
                              className="is-danger"
                              disabled={busy}
                              onClick={() => setPendingDelete(row)}
                            >
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <TablePagination
              page={policyBounds.safePage}
              pageSize={policyBounds.pageSize}
              totalItems={rows.length}
              totalPages={policyBounds.totalPages}
              onPageChange={setPolicyPage}
              itemLabel="policies"
            />

            {detail ? (
              <aside className="handbook-detail-card" aria-label={`${detail.title} preview`}>
                <div className="handbook-detail-head">
                  <div>
                    <h3>{detail.title}</h3>
                    <p className="hint">
                      {detail.category.trim() || "—"}
                      {detail.currentVersion
                        ? ` · v${detail.currentVersion.versionLabel} · ${detail.currentVersion.status}`
                        : ""}
                      {` · ${detail.attachedEntityCount} entit${detail.attachedEntityCount === 1 ? "y" : "ies"}`}
                    </p>
                  </div>
                  <div className="handbook-detail-head-actions">
                    <Button
                      type="button"
                      className="admin-btn-primary"
                      onClick={() => {
                        setVersionForm(emptyVersionForm());
                        setShowVersion(true);
                      }}
                    >
                      Publish new version
                    </Button>
                    <Button type="button" variant="ghost" onClick={closeDetail}>
                      Close
                    </Button>
                  </div>
                </div>

                <div className="handbook-detail-grid">
                  <section className="handbook-detail-section">
                    <h4>Current content</h4>
                    {detail.currentVersion?.fileName || detail.currentVersion?.hasFile ? (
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
                    ) : null}
                    {detail.currentVersion?.externalUrl ? (
                      <p className="handbook-link-row">
                        <a
                          href={detail.currentVersion.externalUrl}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Open linked document
                        </a>
                      </p>
                    ) : null}
                    {detail.currentVersion?.body ? (
                      <pre className="handbook-body">{detail.currentVersion.body}</pre>
                    ) : !detail.currentVersion?.hasFile && !detail.currentVersion?.externalUrl ? (
                      <p className="hint">No description, file, or link on the current version.</p>
                    ) : null}
                  </section>

                  {detail.versions?.length ? (
                    <section className="handbook-detail-section">
                      <h4>Version history</h4>
                      <ul className="handbook-version-list">
                        {detail.versions.map((version) => (
                          <li key={version.id}>
                            <div className="handbook-version-copy">
                              <strong>v{version.versionLabel}</strong>
                              <span>
                                {version.status}
                                {version.effectiveOn ? ` · ${version.effectiveOn}` : ""}
                                {version.hasFile ? " · File" : ""}
                                {version.hasLink ? " · Link" : ""}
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
                </div>
              </aside>
            ) : null}
          </div>
        ) : null}
      </div>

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

      {showVersion && detail ? (
        <AdminModal
          title="Publish new version"
          subtitle={`${detail.title} · updates entities still on Organization default; overrides stay local.`}
          size="lg"
          onClose={() => {
            if (!busy) {
              setError("");
              setShowVersion(false);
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
                {busy ? "Publishing…" : "Publish"}
              </Button>
            </>
          }
        >
          <form
            id="handbook-version-form"
            className="handbook-modal-form"
            onSubmit={(event) => void onAddVersion(event)}
          >
            <div className="handbook-modal-section">
              <h3 className="handbook-modal-section-title">Version</h3>
              <div className="admin-field-grid">
                <label className="admin-field">
                  <span>Version label</span>
                  <input
                    value={versionForm.versionLabel}
                    onChange={(event) =>
                      setVersionForm({ ...versionForm, versionLabel: event.target.value })
                    }
                    placeholder="2.0"
                    maxLength={40}
                  />
                </label>
                <label className="admin-field">
                  <span>Effective date</span>
                  <input
                    type="date"
                    value={versionForm.effectiveOn}
                    onChange={(event) =>
                      setVersionForm({ ...versionForm, effectiveOn: event.target.value })
                    }
                  />
                </label>
              </div>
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
                  onChange={(event) =>
                    setVersionForm({
                      ...versionForm,
                      file: event.target.files?.[0] ?? null,
                    })
                  }
                />
                <small>Minimum 1 KB. Maximum 10 MB.</small>
                {versionForm.file ? <small>{versionForm.file.name}</small> : null}
              </div>
              <label className="admin-field">
                <span>Description</span>
                <textarea
                  value={versionForm.body}
                  onChange={(event) => setVersionForm({ ...versionForm, body: event.target.value })}
                  rows={7}
                  placeholder="Updated policy text…"
                />
              </label>
              <label className="admin-field">
                <span>External link</span>
                <input
                  type="url"
                  value={versionForm.externalUrl}
                  onChange={(event) =>
                    setVersionForm({ ...versionForm, externalUrl: event.target.value })
                  }
                  placeholder="https://…"
                  maxLength={2000}
                />
              </label>
            </div>

            <div className="handbook-modal-section">
              <h3 className="handbook-modal-section-title">Publishing</h3>
              <div className="handbook-modal-toggles">
                <label className="checkbox-row">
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

      {pendingStatus ? (
        <ConfirmModal
          title={
            pendingStatus.status === "active"
              ? `Deactivate ${pendingStatus.title}?`
              : `Activate ${pendingStatus.title}?`
          }
          description={
            pendingStatus.status === "active"
              ? "Employees will no longer see this policy as active."
              : "This policy will be active for entities again."
          }
          confirmLabel={pendingStatus.status === "active" ? "Deactivate" : "Activate"}
          danger={pendingStatus.status === "active"}
          busy={busy}
          onClose={() => !busy && setPendingStatus(null)}
          onConfirm={() => void toggleStatus(pendingStatus)}
        />
      ) : null}

      {pendingDelete ? (
        <ConfirmModal
          title={`Delete ${pendingDelete.title}?`}
          description="This cannot be undone."
          confirmLabel="Delete policy"
          danger
          busy={busy}
          onClose={() => !busy && setPendingDelete(null)}
          onConfirm={() => void remove(pendingDelete)}
        />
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
