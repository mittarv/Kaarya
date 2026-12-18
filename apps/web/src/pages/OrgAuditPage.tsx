import { useEffect, useRef, useState } from "react";
import { Download, X } from "lucide-react";
import { api, ApiError, getToken } from "../lib/api";
import { formatDmy } from "../lib/dates";
import { readUser } from "../lib/auth";
import { readRequestOrganizationId } from "../lib/org-routes";
import { useAppSnackbar } from "../lib/app-snackbar";
import CsvExportDialog from "../ui/CsvExportDialog";
import { shortDisplayName } from "../lib/display-name";
import type { AuditEvent, AuditListResponse, AuditOptions } from "../lib/types";
import LoadingMark from "../ui/LoadingMark";
import SearchField from "../ui/SearchField";
import Select from "../ui/Select";
import Button from "../ui/Button";
import TablePagination from "../ui/TablePagination";
import {
  formatAuditTimestamp,
  formatAuditValue,
  labelAuditAction,
  labelAuditEntity,
  labelAuditFeature,
  labelAuditField,
  labelAuditModule,
} from "../lib/audit-labels";

const mapError = (err: unknown, fallback: string) =>
  err instanceof ApiError ? err.message || fallback : fallback;

const actorLabel = (name?: string | null) =>
  shortDisplayName(name, readUser()?.memberships?.[0]?.organization.name, name || "User");

const actorDisplay = (value?: string | null) => {
  const suffix = " (as Organization Superadmin)";
  if (value?.endsWith(suffix)) {
    return { name: actorLabel(value.slice(0, -suffix.length)), role: "as Organization Superadmin" };
  }
  return { name: actorLabel(value), role: null };
};

const getAvatarInitials = (name?: string | null) => {
  if (!name) return "U";
  const trimmed = name.trim();
  const words = trimmed.split(/\s+/);
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  if (trimmed.length <= 2) {
    return trimmed.toUpperCase();
  }
  return trimmed.slice(0, 2).toUpperCase();
};

const formatAuditDateTime = (isoDate: string) => {
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) {
    return { dateStr: formatDmy(isoDate), timeStr: "" };
  }
  const timeStr = d.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });
  return { dateStr: formatDmy(d), timeStr };
};

function AuditDropdownFilter({
  label,
  value,
  onChange,
  allLabel,
  options,
}: {
  label: string;
  value: string;
  onChange: (val: string) => void;
  allLabel: string;
  options: Array<{ value: string; label: string }>;
}) {
  return (
    <div className="audit-dropdown-field">
      <span className="audit-dropdown-label">{label}</span>
      <Select
        compact
        aria-label={label}
        value={value}
        onChange={onChange}
        options={[{ value: "", label: allLabel }, ...options]}
      />
    </div>
  );
}

export default function OrgAuditPage({ permissions }: { permissions: string[] }) {
  const { showError, showSuccess } = useAppSnackbar();
  const [csvOpen, setCsvOpen] = useState(false);
  const [csvBusy, setCsvBusy] = useState(false);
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
  const [page, setPage] = useState(1);
  const [retentionYears, setRetentionYears] = useState(1);
  const [loading, setLoading] = useState(true);
  const activeRequestIdRef = useRef(0);

  const query = (targetPage = page) => {
    const params = new URLSearchParams({ page: String(targetPage), pageSize: "10" });
    if (search.trim()) params.set("search", search.trim());
    if (module) params.set("module", module);
    if (feature) params.set("feature", feature);
    if (action) params.set("action", action);
    return params.toString();
  };

  useEffect(() => {
    if (!canView) return;
    void api<{ success: true; data: AuditOptions }>("/api/org/audit-logs/options")
      .then((opts) => setOptions(opts.data))
      .catch(() => {});
  }, [canView]);

  const load = async (targetPage = page) => {
    if (!canView) {
      return;
    }
    const requestId = ++activeRequestIdRef.current;
    setLoading(true);
    try {
      const body = await api<{ success: true; data: AuditListResponse }>(
        `/api/org/audit-logs?${query(targetPage)}`,
      );
      if (activeRequestIdRef.current !== requestId) {
        return;
      }
      setList(body.data);
      setRetentionYears(body.data.retentionYears);
    } finally {
      if (activeRequestIdRef.current === requestId) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    void load().catch((err) => showError(mapError(err, "Could not load audit trail.")));
  }, [canView, page, module, feature, action, showError]);

  useEffect(() => {
    if (!selected) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSelected(null);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [selected]);

  if (!canView) {
    return <p className="error">You don't have permission to view the audit trail.</p>;
  }

  const onSearch = async () => {
    setPage(1);
    try {
      await load(1);
    } catch (err) {
      showError(mapError(err, "Could not search audit trail."));
    }
  };

  const onExport = async (fileName: string) => {
    setCsvBusy(true);
    try {
      const token = getToken();
      const org = readRequestOrganizationId();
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
      link.download = fileName;
      link.click();
      URL.revokeObjectURL(url);
      showSuccess("Audit export downloaded. The export itself was logged.");
      setCsvOpen(false);
    } catch (err) {
      showError(mapError(err, "Could not export audit logs."));
    } finally {
      setCsvBusy(false);
    }
  };

  const onSaveRetention = async (nextYears: number) => {
    const previous = retentionYears;
    setRetentionYears(nextYears);
    try {
      const body = await api<{ success: true; message: string; data: { retentionYears: number } }>(
        "/api/org/audit-logs/settings",
        {
          method: "PATCH",
          body: JSON.stringify({ retentionYears: nextYears }),
        },
      );
      showSuccess("Retention policy updated", body.message);
      await load();
    } catch (err) {
      setRetentionYears(previous);
      showError(mapError(err, "Could not update retention."));
    }
  };

  // Reveal and read events list field names only; they never carry values.
  const hasChangeValues = Boolean(
    selected?.changedFields.some(
      (field) => field in selected.previousValues || field in selected.updatedValues,
    ),
  );

  const totalPages = list ? Math.ceil(list.total / list.pageSize) : 1;
  useEffect(() => {
    if (list && page > totalPages) setPage(Math.max(1, totalPages));
  }, [list, page, totalPages]);

  return (
    <div className="org-stack org-stack-compact">
      <header className="audit-page-head">
        <h1>Activity Log</h1>
        <p className="audit-page-subtitle">
          Track entity-wide changes through a centralized audit service, providing a shared history
          of who changed what.
        </p>
      </header>

      <section className="card audit-events-card">
        <div className="audit-events-head">
          <div>
            <h2 className="audit-events-title">Events</h2>
            <p className="audit-retention-desc">
              Kept for {retentionYears} year{retentionYears === 1 ? "" : "s"}, then removed
              automatically.
            </p>
          </div>
          <div className="audit-events-actions">
            {canManage ? (
              <label className="audit-retention-inline">
                <span>Keep for</span>
                <span className="audit-retention-select-wrap">
                  <Select
                    aria-label="Keep events for"
                    value={String(retentionYears)}
                    onChange={(next) => void onSaveRetention(Number(next))}
                    options={(options?.retentionYears || [1, 2, 3]).map((years) => ({
                      value: String(years),
                      label: `${years} Year${years === 1 ? "" : "s"}`,
                    }))}
                  />
                </span>
              </label>
            ) : null}
            {canExport ? (
              <Button type="button" onClick={() => setCsvOpen(true)}>
                <Download size={14} aria-hidden />
                <span>Export CSV</span>
              </Button>
            ) : null}
          </div>
        </div>

        <div className="audit-filter-bar">
          <SearchField
            aria-label="Search audit logs"
            placeholder="Search User,entity,description"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                void onSearch();
              }
            }}
          />

          <AuditDropdownFilter
            label="MODULE"
            value={module}
            onChange={(val) => {
              setPage(1);
              setModule(val);
            }}
            allLabel="All Module"
            options={(options?.modules || []).map((row) => ({
              value: row,
              label: labelAuditModule(row),
            }))}
          />

          <AuditDropdownFilter
            label="FEATURE"
            value={feature}
            onChange={(val) => {
              setPage(1);
              setFeature(val);
            }}
            allLabel="All Feature"
            options={(options?.features || []).map((row) => ({
              value: row,
              label: labelAuditFeature(row),
            }))}
          />

          <AuditDropdownFilter
            label="ACTION"
            value={action}
            onChange={(val) => {
              setPage(1);
              setAction(val);
            }}
            allLabel="All Actions"
            options={(options?.actions || []).map((row) => ({
              value: row,
              label: labelAuditAction(row),
            }))}
          />
        </div>

        {loading && !list ? <LoadingMark label="Loading activity" /> : null}
        {list && !list.items.length && !loading ? (
          <p className="audit-empty-state">No recent activity matches your filter.</p>
        ) : null}

        {list?.items.length ? (
          <div className={`audit-table-wrap${loading ? " is-loading" : ""}`} data-paginated-table>
            <table className="audit-table">
              <thead>
                <tr>
                  <th>Date & time</th>
                  <th>User</th>
                  <th>Module</th>
                  <th>Feature</th>
                  <th>Action</th>
                  <th>Description</th>
                </tr>
              </thead>
              <tbody>
                {list.items.map((row) => {
                  const { dateStr, timeStr } = formatAuditDateTime(row.createdAt);
                  const actor = actorDisplay(row.actorName);
                  const initials = getAvatarInitials(actor.name);
                  return (
                    <tr
                      key={row.id}
                      className="audit-table-row"
                      tabIndex={0}
                      onClick={() => setSelected(row)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setSelected(row);
                        }
                      }}
                    >
                      <td>
                        <div className="audit-cell-datetime">
                          <span className="audit-cell-date">{dateStr}</span>
                          <span className="audit-cell-time">{timeStr}</span>
                        </div>
                      </td>
                      <td>
                        <div className="audit-cell-user">
                          <span className="audit-avatar" aria-hidden>
                            {initials}
                          </span>
                          <span className="audit-cell-user-copy">
                            <strong>{actor.name}</strong>
                            {actor.role ? <small>{actor.role}</small> : null}
                          </span>
                        </div>
                      </td>
                      <td>{labelAuditModule(row.module)}</td>
                      <td>{labelAuditFeature(row.feature)}</td>
                      <td className="audit-cell-action">{labelAuditAction(row.action)}</td>
                      <td>{row.description}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}

        {list && list.total > 0 ? (
          <TablePagination
            page={list.page}
            pageSize={list.pageSize}
            totalItems={list.total}
            totalPages={totalPages}
            onPageChange={setPage}
            itemLabel="results"
          />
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
            aria-describedby="audit-event-summary"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="guide-modal-head">
              <h2 id="audit-event-title">
                {labelAuditAction(selected.action)}{" "}
                {labelAuditEntity(selected.entityType).toLowerCase()}
              </h2>
              <button
                type="button"
                className="guide-modal-close"
                aria-label="Close"
                onClick={() => setSelected(null)}
              >
                <X size={16} />
              </button>
            </div>
            <p id="audit-event-summary" className="audit-event-summary">
              {selected.description}
            </p>
            <dl className="audit-event-meta">
              <div>
                <dt>When</dt>
                <dd>{formatAuditTimestamp(selected.createdAt)}</dd>
              </div>
              <div>
                <dt>Performed by</dt>
                <dd className="audit-event-actor">
                  <strong>{actorDisplay(selected.actorName).name}</strong>
                  {actorDisplay(selected.actorName).role ? (
                    <small>{actorDisplay(selected.actorName).role}</small>
                  ) : null}
                </dd>
              </div>
              <div>
                <dt>Module</dt>
                <dd>{labelAuditModule(selected.module)}</dd>
              </div>
              <div>
                <dt>Feature</dt>
                <dd>{labelAuditFeature(selected.feature)}</dd>
              </div>
            </dl>
            <section className="audit-event-changes-section" aria-labelledby="audit-changes-title">
              <h3 id="audit-changes-title" className="audit-event-changes-title">
                {hasChangeValues ? "Changes" : "Fields"}
              </h3>
              {!selected.changedFields.length ? (
                <p className="audit-event-empty">No fields were recorded for this activity.</p>
              ) : !hasChangeValues ? (
                <ul className="audit-event-fields">
                  {selected.changedFields.map((field) => (
                    <li key={field}>{labelAuditField(field)}</li>
                  ))}
                </ul>
              ) : (
                <div className="audit-change-table-wrap">
                  <table className="audit-change-table">
                    <thead>
                      <tr>
                        <th scope="col">Field</th>
                        <th scope="col">Before</th>
                        <th scope="col">After</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selected.changedFields.map((field) => (
                        <tr key={field}>
                          <th scope="row">{labelAuditField(field)}</th>
                          <td>{formatAuditValue(selected.previousValues[field])}</td>
                          <td>{formatAuditValue(selected.updatedValues[field])}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="audit-event-note">Sensitive values stay masked in the activity log.</p>
            </section>
          </div>
        </div>
      ) : null}
      <CsvExportDialog
        open={csvOpen}
        defaultName={`audit-trail-${new Date().toISOString().slice(0, 10)}.csv`}
        busy={csvBusy}
        onClose={() => setCsvOpen(false)}
        onDownload={(fileName) => void onExport(fileName)}
      />
    </div>
  );
}
