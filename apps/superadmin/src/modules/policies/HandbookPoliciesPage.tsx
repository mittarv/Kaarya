import { useEffect, useState, type FormEvent } from "react";
import { api, getToken } from "../../lib/api";
import Button from "../../ui/Button";
import AdminModal from "../../ui/AdminModal";
import AdminPageHeader from "../admin/AdminPageHeader";
import { IconInfo } from "../admin/icons";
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

const emptyForm = () => ({
  title: "",
  category: "HR Policies",
  body: "",
  externalUrl: "",
  effectiveOn: "",
  requiresAcknowledgement: true,
  publish: true,
  file: null as File | null,
});

const emptyVersionForm = () => ({
  body: "",
  externalUrl: "",
  effectiveOn: "",
  versionLabel: "",
  requiresAcknowledgement: true,
  publish: true,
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
    publish: boolean;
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
  form.append("publish", String(values.publish));
  if (values.file) form.append("file", values.file, values.file.name);
};

export default function HandbookPoliciesPage() {
  const { setNotice, setError } = usePlatform();
  const [rows, setRows] = useState<HandbookPolicy[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [detail, setDetail] = useState<HandbookPolicy | null>(null);
  const [showVersion, setShowVersion] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [versionForm, setVersionForm] = useState(emptyVersionForm);
  const [documentPreview, setDocumentPreview] = useState<PolicyDocumentPreview | null>(null);

  const load = async () => {
    setLoading(true);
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
    if (form.publish && !form.file && !form.body.trim() && !form.externalUrl.trim()) {
      setError("Add a file, a link, or body text before publishing.");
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
        publish: form.publish,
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
    if (
      versionForm.publish &&
      !versionForm.file &&
      !versionForm.body.trim() &&
      !versionForm.externalUrl.trim()
    ) {
      setError("Add a file, a link, or body text before publishing.");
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
        publish: versionForm.publish,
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
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update status.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (row: HandbookPolicy) => {
    if (!window.confirm(`Delete “${row.title}”? This cannot be undone.`)) {
      return;
    }
    setBusy(true);
    try {
      await api(`/api/platform/handbook-policies/${row.id}`, { method: "DELETE" });
      setNotice("Policy deleted.");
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
    <div className="admin-panel handbook-policies-page">
      <AdminPageHeader
        title="POLICIES"
        description={
          <>
            Configure and manage policies across all entities.
            <span className="admin-info-tip">
              <button
                type="button"
                className="admin-info-tip-btn"
                aria-label="How policies apply to entities"
              >
                <IconInfo width={14} height={14} />
              </button>
              <span className="admin-info-tip-bubble admin-info-tip-bubble--below" role="tooltip">
                Policies configured here apply to all entities by default. Entity administrators can
                add or override policies at the entity level based on their specific requirements.
              </span>
            </span>
          </>
        }
        actions={
          <Button type="button" className="admin-btn-primary" onClick={() => setShowCreate(true)}>
            Add policy
          </Button>
        }
      />

      {loading ? <p className="admin-loading">Loading policies…</p> : null}

      {!loading && rows.length === 0 ? (
        <div className="admin-empty">
          <h3>No policies yet</h3>
          <p>Add Code of Conduct, POSH, or handbook defaults. They will appear on every entity.</p>
          <Button type="button" className="admin-btn-primary" onClick={() => setShowCreate(true)}>
            Add first policy
          </Button>
        </div>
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
                {rows.map((row) => {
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
                      onClick={() => void openDetail(row)}
                    >
                      <td>
                        <button
                          type="button"
                          className="handbook-title-btn"
                          onClick={(event) => {
                            event.stopPropagation();
                            void openDetail(row);
                          }}
                        >
                          {row.title}
                        </button>
                      </td>
                      <td>{row.category}</td>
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
                            disabled={busy}
                            onClick={() => void toggleStatus(row)}
                          >
                            {row.status === "active" ? "Deactivate" : "Activate"}
                          </button>
                          <button
                            type="button"
                            className="is-danger"
                            disabled={busy}
                            onClick={() => void remove(row)}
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

          {detail ? (
            <aside className="handbook-detail-card">
              <div className="handbook-detail-head">
                <div>
                  <h3>{detail.title}</h3>
                  <p className="hint">
                    {detail.category}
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
                  <Button type="button" variant="ghost" onClick={() => setDetail(null)}>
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
                      <a href={detail.currentVersion.externalUrl} target="_blank" rel="noreferrer">
                        Open linked document
                      </a>
                    </p>
                  ) : null}
                  {detail.currentVersion?.body ? (
                    <pre className="handbook-body">{detail.currentVersion.body}</pre>
                  ) : !detail.currentVersion?.hasFile && !detail.currentVersion?.externalUrl ? (
                    <p className="hint">No body text, file, or link on the current version.</p>
                  ) : null}
                </section>

                {detail.versions?.length ? (
                  <section className="handbook-detail-section">
                    <h4>Version history</h4>
                    <ul className="handbook-version-list">
                      {detail.versions.map((version) => (
                        <li key={version.id}>
                          <span>
                            v{version.versionLabel} · {version.status}
                            {version.effectiveOn ? ` · ${version.effectiveOn}` : ""}
                            {version.hasFile ? " · File" : ""}
                            {version.hasLink ? " · Link" : ""}
                          </span>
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
          ) : (
            <p className="handbook-select-hint hint">
              Select a policy row to preview content, download files, or publish a new version.
            </p>
          )}
        </div>
      ) : null}

      {showCreate ? (
        <AdminModal
          title="Add organization policy"
          subtitle="Publishes to every active entity. Entities can customize later for local rules only."
          size="lg"
          onClose={() => !busy && setShowCreate(false)}
          footer={
            <>
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => setShowCreate(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                form="handbook-create-form"
                className="admin-btn-primary"
                disabled={busy}
              >
                {busy ? "Saving…" : form.publish ? "Publish to all entities" : "Save draft"}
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
                    placeholder="Code of Conduct"
                    autoFocus
                  />
                </label>
                <label className="admin-field is-required">
                  <span>Category</span>
                  <input
                    value={form.category}
                    onChange={(event) => setForm({ ...form, category: event.target.value })}
                    required
                    maxLength={120}
                    placeholder="HR Policies"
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
              <p className="hint">Upload a file, paste a link, add body text, or combine them.</p>
              <label className="admin-field">
                <span>Upload file</span>
                <input
                  type="file"
                  accept=".pdf,.docx,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                  onChange={(event) => setForm({ ...form, file: event.target.files?.[0] ?? null })}
                />
                {form.file ? <small>{form.file.name}</small> : null}
              </label>
              <label className="admin-field">
                <span>Body</span>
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
                <small>Optional. Can be used with or instead of body text.</small>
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
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={form.publish}
                    onChange={(event) => setForm({ ...form, publish: event.target.checked })}
                  />
                  <span>
                    <strong>Publish now</strong>
                    <em>Apply to every active entity immediately.</em>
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
          onClose={() => !busy && setShowVersion(false)}
          footer={
            <>
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => setShowVersion(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                form="handbook-version-form"
                className="admin-btn-primary"
                disabled={busy}
              >
                {busy ? "Saving…" : versionForm.publish ? "Publish version" : "Save draft"}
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
              <p className="hint">Upload a file, paste a link, add body text, or combine them.</p>
              <label className="admin-field">
                <span>Upload file</span>
                <input
                  type="file"
                  accept=".pdf,.docx,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                  onChange={(event) =>
                    setVersionForm({
                      ...versionForm,
                      file: event.target.files?.[0] ?? null,
                    })
                  }
                />
                {versionForm.file ? <small>{versionForm.file.name}</small> : null}
              </label>
              <label className="admin-field">
                <span>Body</span>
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
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={versionForm.publish}
                    onChange={(event) =>
                      setVersionForm({ ...versionForm, publish: event.target.checked })
                    }
                  />
                  <span>
                    <strong>Publish to Organization defaults</strong>
                    <em>
                      Entity-specific settings remain unchanged when organization-level settings are
                      updated.
                    </em>
                  </span>
                </label>
              </div>
            </div>
          </form>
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
