import { useEffect, useState } from "react";
import { api, ApiError, getToken } from "../lib/api";
import { readUser } from "../lib/auth";
import { shortDisplayName } from "../lib/display-name";
import type { AuditEvent, AuditListResponse, AuditOptions } from "../lib/types";
import Button from "../ui/Button";
import LoadingMark from "../ui/LoadingMark";

const mapError = (err: unknown, fallback: string) =>
  err instanceof ApiError ? err.message || fallback : fallback;

const actorLabel = (name?: string | null) =>
  shortDisplayName(name, readUser()?.memberships?.[0]?.organization.name, name || "User");

export default function OrgAuditPage({
  permissions,
  onError,
}: {
  permissions: string[];
  onError: (value: string) => void;
}) {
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
  const [notice, setNotice] = useState("");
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
    void load().catch((err) => onError(mapError(err, "Could not load audit trail.")));
  }, [canView, page, module, feature, action, status]);

  if (!canView) {
    return <p className="error">You don't have permission to view the audit trail.</p>;
  }

  const onSearch = async () => {
    setPage(1);
    try {
      await load();
    } catch (err) {
      onError(mapError(err, "Could not search audit trail."));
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
      setNotice("Audit export downloaded. The export itself was logged.");
    } catch (err) {
      onError(mapError(err, "Could not export audit logs."));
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
      setNotice(body.message);
      await load();
    } catch (err) {
      onError(mapError(err, "Could not update retention."));
    }
  };

  return (
    <div className="org-stack">
      <header className="app-hero">
        <p className="eyebrow">Administration</p>
        <h1>Audit Trail</h1>
        <p className="lede">
          Shared history of who changed what across the organization. Features write here through
          one audit service — not their own private logs.
        </p>
      </header>

      {notice ? <p className="notice">{notice}</p> : null}

      {canManage ? (
        <section className="card">
          <div className="god-section-head">
            <h2>Retention</h2>
            <p className="hint">Changing retention is itself audited.</p>
          </div>
          <label>
            Keep audit logs for
            <select
              value={retentionYears}
              onChange={(e) => setRetentionYears(Number(e.target.value))}
            >
              {(options?.retentionYears || [1, 2, 3]).map((years) => (
                <option key={years} value={years}>
                  {years} year{years === 1 ? "" : "s"}
                </option>
              ))}
            </select>
          </label>
          <Button type="button" onClick={() => void onSaveRetention()}>
            Save retention
          </Button>
        </section>
      ) : null}

      <section className="card">
        <div className="god-section-head">
          <h2>Events</h2>
          <p className="hint">Filter, search, open a row for before/after detail.</p>
        </div>
        <div className="grid-2">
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
            <select value={module} onChange={(e) => setModule(e.target.value)}>
              <option value="">All modules</option>
              {(options?.modules || []).map((row) => (
                <option key={row} value={row}>
                  {row}
                </option>
              ))}
            </select>
          </label>
          <label>
            Feature
            <select value={feature} onChange={(e) => setFeature(e.target.value)}>
              <option value="">All features</option>
              {(options?.features || []).map((row) => (
                <option key={row} value={row}>
                  {row}
                </option>
              ))}
            </select>
          </label>
          <label>
            Action
            <select value={action} onChange={(e) => setAction(e.target.value)}>
              <option value="">All actions</option>
              {(options?.actions || []).map((row) => (
                <option key={row} value={row}>
                  {row}
                </option>
              ))}
            </select>
          </label>
          <label>
            Status
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All statuses</option>
              {(options?.statuses || []).map((row) => (
                <option key={row} value={row}>
                  {row}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="row-actions">
          <Button type="button" onClick={() => void onSearch()}>
            Apply filters
          </Button>
          {canExport ? (
            <Button variant="ghost" type="button" onClick={() => void onExport()}>
              Export CSV
            </Button>
          ) : null}
        </div>

        {loading && !list ? <LoadingMark label="Loading audit events" /> : null}
        {list && !list.items.length ? <p className="hint">No recent activity.</p> : null}
        {list?.items.length ? (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Date & time</th>
                  <th>User</th>
                  <th>Feature</th>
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
                    <td>{row.feature}</td>
                    <td>{row.action}</td>
                    <td>{row.description}</td>
                    <td>{row.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        {list && list.total > list.pageSize ? (
          <div className="row-actions">
            <Button
              variant="ghost"
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
            >
              Previous
            </Button>
            <span className="hint">
              Page {list.page} · {list.total} events
            </span>
            <Button
              variant="ghost"
              type="button"
              disabled={page * list.pageSize >= list.total}
              onClick={() => setPage((current) => current + 1)}
            >
              Next
            </Button>
          </div>
        ) : null}
      </section>

      {selected ? (
        <div className="guide-overlay" role="presentation">
          <div className="guide-modal" role="dialog" aria-modal="true">
            <div className="guide-modal-head">
              <h2>Audit event</h2>
            </div>
            <dl className="god-stats">
              <div>
                <dt>When</dt>
                <dd>{new Date(selected.createdAt).toLocaleString()}</dd>
              </div>
              <div>
                <dt>Performed by</dt>
                <dd>{actorLabel(selected.actorName)}</dd>
              </div>
              <div>
                <dt>Module / feature</dt>
                <dd>
                  {selected.module} · {selected.feature}
                </dd>
              </div>
              <div>
                <dt>Action</dt>
                <dd>{selected.action}</dd>
              </div>
              <div>
                <dt>Entity</dt>
                <dd>
                  {selected.entityType} — {selected.entityId}
                </dd>
              </div>
              <div>
                <dt>Status</dt>
                <dd>{selected.status}</dd>
              </div>
            </dl>
            <p>{selected.description}</p>
            {selected.changedFields.length ? (
              <ul className="org-list">
                {selected.changedFields.map((field) => (
                  <li key={field}>
                    <strong>{field}</strong>
                    <span>
                      {JSON.stringify(selected.previousValues[field] ?? null)} →{" "}
                      {JSON.stringify(selected.updatedValues[field] ?? null)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
            <Button type="button" onClick={() => setSelected(null)}>
              Close
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
