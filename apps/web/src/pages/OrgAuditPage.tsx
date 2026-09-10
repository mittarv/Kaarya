import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { api, ApiError, getToken } from "../lib/api";
import { readUser } from "../lib/auth";
import { useAppSnackbar } from "../lib/app-snackbar";
import { shortDisplayName } from "../lib/display-name";
import type { AuditEvent, AuditListResponse, AuditOptions } from "../lib/types";
import Button from "../ui/Button";
import LoadingMark from "../ui/LoadingMark";
import Select from "../ui/Select";
import {
  formatAuditChange,
  labelAuditAction,
  labelAuditEntity,
  labelAuditFeature,
  labelAuditField,
  labelAuditModule,
  labelAuditStatus,
} from "../lib/audit-labels";

const mapError = (err: unknown, fallback: string) =>
  err instanceof ApiError ? err.message || fallback : fallback;

const actorLabel = (name?: string | null) =>
  shortDisplayName(name, readUser()?.memberships?.[0]?.organization.name, name || "User");

export default function OrgAuditPage({ permissions }: { permissions: string[] }) {
  const { showError, showSuccess } = useAppSnackbar();
  const canView = permissions.includes("audit.view");
  const canExport = permissions.includes("audit.export");
  const canManage = permissions.includes("audit.manage");
  const [options, setOptions] = useState<AuditOptions | null>(null);
  const [list, setList] = useState<AuditListResponse | null>(null);
  const [selected, setSelected] = useState<AuditEvent | null>(null);
  const [search, setSearch] = useState("");
  const [module, setModule] = useState("");
  const [feature, setFeature] = useState("");
  const [action, setAction] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [retentionYears, setRetentionYears] = useState(1);
  const [loading, setLoading] = useState(true);

  const query = () => {
    const params = new URLSearchParams({ page: String(page), pageSize: "25" });
    if (search.trim()) params.set("search", search.trim());
    if (module) params.set("module", module);
    if (feature) params.set("feature", feature);
    if (action) params.set("action", action);
    if (status) params.set("status", status);
    return params.toString();
  };

  const load = async () => {
    if (!canView) {
      return;
    }
    setLoading(true);
    try {
      const [opts, body] = await Promise.all([
        api<{ success: true; data: AuditOptions }>("/api/org/audit-logs/options"),
        api<{ success: true; data: AuditListResponse }>(`/api/org/audit-logs?${query()}`),
      ]);
      setOptions(opts.data);
      setList(body.data);
      setRetentionYears(body.data.retentionYears);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load().catch((err) => showError(mapError(err, "Could not load audit trail.")));
  }, [canView, page, module, feature, action, status, showError]);

  if (!canView) {
    return <p className="error">You don't have permission to view the audit trail.</p>;
  }

  const onSearch = async () => {
    setPage(1);
    try {
      await load();
    } catch (err) {
      showError(mapError(err, "Could not search audit trail."));
    }
  };

  const onExport = async () => {
    try {
      const token = getToken();
      const org = localStorage.getItem("hrms_org");
      const response = await fetch(`/api/org/audit-logs/export?${query()}`, {
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(org ? { "x-organization-id": org } : {}),
        },
      });
      if (!response.ok) {
        throw new Error("Export failed.");
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `audit-trail-${new Date().toISOString().slice(0, 10)}.csv`;
      link.click();
      URL.revokeObjectURL(url);
      showSuccess("Audit export downloaded. The export itself was logged.");
    } catch (err) {
      showError(mapError(err, "Could not export audit logs."));
    }
  };

  const onSaveRetention = async () => {
    try {
      const body = await api<{ success: true; message: string; data: { retentionYears: number } }>(
        "/api/org/audit-logs/settings",
        {
          method: "PATCH",
          body: JSON.stringify({ retentionYears }),
        },
      );
      showSuccess(body.message);
      await load();
    } catch (err) {
      showError(mapError(err, "Could not update retention."));
    }
  };

  return (
    <div className="org-stack org-stack-compact">
      <header className="app-hero">
        <h1>Audit Trail</h1>
        <p className="lede is-single-line">
          Shared history of who changed what across the organization. Features write here through
          one audit service — not their own private logs.
        </p>
      </header>

      {canManage ? (
        <section className="card card-compact">
          <div className="section-head section-head-tight">
            <div className="section-head-copy">
              <h2>Retention</h2>
              <p className="hint">Changing retention is itself audited.</p>
            </div>
          </div>
          <div className="audit-retention-field">
            <label>
              Keep audit logs for
              <Select
                value={String(retentionYears)}
                onChange={(next) => setRetentionYears(Number(next))}
                options={(options?.retentionYears || [1, 2, 3]).map((years) => ({
                  value: String(years),
                  label: `${years} year${years === 1 ? "" : "s"}`,
                }))}
              />
            </label>
            <Button type="button" onClick={() => void onSaveRetention()}>
              Save retention
            </Button>
          </div>
        </section>
      ) : null}

      <section className="card">
        <div className="section-head">
          <div className="section-head-copy">
            <h2>Events</h2>
            <p className="hint">Filter, search, open a row for before/after detail.</p>
          </div>
          <div className="section-head-actions">
            <Button type="button" onClick={() => void onSearch()}>
              Apply filters
            </Button>
            {canExport ? (
              <Button variant="ghost" type="button" onClick={() => void onExport()}>
                Export CSV
              </Button>
            ) : null}
          </div>
        </div>
        <div className="audit-filters">
          <label>
            Search
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="User, entity, description…"
            />
          </label>
          <label>
            Module
            <Select
              value={module}
              onChange={setModule}
              options={[
                { value: "", label: "All modules" },
                ...(options?.modules || []).map((row) => ({
                  value: row,
                  label: labelAuditModule(row),
                })),
              ]}
            />
          </label>
          <label>
            Feature
            <Select
              value={feature}
              onChange={setFeature}
              options={[
                { value: "", label: "All features" },
                ...(options?.features || []).map((row) => ({
                  value: row,
                  label: labelAuditFeature(row),
                })),
              ]}
            />
          </label>
          <label>
            Action
            <Select
              value={action}
              onChange={setAction}
              options={[
                { value: "", label: "All actions" },
                ...(options?.actions || []).map((row) => ({
                  value: row,
                  label: labelAuditAction(row),
                })),
              ]}
            />
          </label>
          <label>
            Status
            <Select
              value={status}
              onChange={setStatus}
              options={[
                { value: "", label: "All statuses" },
                ...(options?.statuses || []).map((row) => ({
                  value: row,
                  label: labelAuditStatus(row),
                })),
              ]}
            />
          </label>
        </div>

        {loading && !list ? <LoadingMark label="Loading activity" /> : null}
        {list && !list.items.length ? <p className="hint">No recent activity.</p> : null}
        {list?.items.length ? (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Date & time</th>
                  <th>User</th>
                  <th>Area</th>
                  <th>Action</th>
                  <th>Description</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {list.items.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <button type="button" className="linkish" onClick={() => setSelected(row)}>
                        {new Date(row.createdAt).toLocaleString()}
                      </button>
                    </td>
                    <td>{actorLabel(row.actorName)}</td>
                    <td>{labelAuditFeature(row.feature)}</td>
                    <td>{labelAuditAction(row.action)}</td>
                    <td>{row.description}</td>
                    <td>{labelAuditStatus(row.status)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        {list && list.total > list.pageSize ? (
          <div className="people-pagination">
            <Button
              variant="ghost"
              type="button"
              className="people-pagination-arrow"
              disabled={page <= 1}
              aria-label="Previous page"
              onClick={() => setPage((current) => Math.max(1, current - 1))}
            >
              <ChevronLeft size={18} strokeWidth={2.2} aria-hidden />
            </Button>
            <span>
              Page {list.page}
            </span>
            <Button
              variant="ghost"
              type="button"
              className="people-pagination-arrow"
              disabled={page * list.pageSize >= list.total}
              aria-label="Next page"
              onClick={() => setPage((current) => current + 1)}
            >
              <ChevronRight size={18} strokeWidth={2.2} aria-hidden />
            </Button>
          </div>
        ) : null}
      </section>

      {selected ? (
        <div
          className="guide-overlay"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setSelected(null);
            }
          }}
        >
          <div
            className="guide-modal audit-event-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="audit-event-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="guide-modal-head">
              <h2 id="audit-event-title">Activity details</h2>
              <button
                type="button"
                className="guide-modal-close"
                aria-label="Close"
                onClick={() => setSelected(null)}
              >
                <X size={16} />
              </button>
            </div>
            <dl className="audit-event-meta">
              <div>
                <dt>When</dt>
                <dd>{new Date(selected.createdAt).toLocaleString()}</dd>
              </div>
              <div>
                <dt>Performed by</dt>
                <dd>{actorLabel(selected.actorName)}</dd>
              </div>
              <div>
                <dt>Area</dt>
                <dd>
                  <span>{labelAuditModule(selected.module)}</span>
                  <small>{labelAuditFeature(selected.feature)}</small>
                </dd>
              </div>
              <div>
                <dt>Action</dt>
                <dd>{labelAuditAction(selected.action)}</dd>
              </div>
              <div>
                <dt>Record</dt>
                <dd>
                  <span>{labelAuditEntity(selected.entityType)}</span>
                </dd>
              </div>
              <div>
                <dt>Status</dt>
                <dd>{labelAuditStatus(selected.status)}</dd>
              </div>
            </dl>
            {selected.description ? (
              <p className="audit-event-copy">{selected.description}</p>
            ) : null}
            {selected.changedFields.length ? (
              <ul className="audit-event-changes">
                {selected.changedFields.map((field) => (
                  <li key={field}>
                    <strong>{labelAuditField(field)}</strong>
                    <span>
                      {formatAuditChange(
                        selected.previousValues[field],
                        selected.updatedValues[field],
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
            <div className="row-actions">
              <Button type="button" onClick={() => setSelected(null)}>
                Close
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
