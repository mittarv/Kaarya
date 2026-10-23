import { useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Download,
  Search,
  X,
} from "lucide-react";
import { api, ApiError, getToken } from "../lib/api";
import { formatDmy } from "../lib/dates";
import { readUser } from "../lib/auth";
import { readStoredOrganizationId } from "../lib/org-routes";
import { useAppSnackbar } from "../lib/app-snackbar";
import CsvExportDialog from "../ui/CsvExportDialog";
import { shortDisplayName } from "../lib/display-name";
import type { AuditEvent, AuditListResponse, AuditOptions } from "../lib/types";
import LoadingMark from "../ui/LoadingMark";
import Select from "../ui/Select";
import Button from "../ui/Button";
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
  const dateStr = `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
  const timeStr = d.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });
  return { dateStr, timeStr };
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
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", onClick);
    return () => window.removeEventListener("mousedown", onClick);
  }, [open]);

  const selectedItem = options.find((o) => o.value === value);
  const displayText = selectedItem ? selectedItem.label : "All";

  return (
    <div className="audit-dropdown-field" ref={ref}>
      <span className="audit-dropdown-label">{label}</span>
      <button
        type="button"
        className="audit-dropdown-btn"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
      >
        <span>{displayText}</span>
        <ChevronDown size={14} aria-hidden />
      </button>
      {open ? (
        <div className="audit-dropdown-menu">
          <button
            type="button"
            className={`audit-dropdown-item${value === "" ? " is-selected" : ""}`}
            onClick={() => {
              onChange("");
              setOpen(false);
            }}
          >
            {allLabel}
          </button>
          {options.map((opt) => (
            <button
              key={opt.value}
              type="button"
              className={`audit-dropdown-item${value === opt.value ? " is-selected" : ""}`}
              onClick={() => {
                onChange(opt.value);
                setOpen(false);
              }}
            >
              {opt.label}
            </button>
          ))}
        </div>
      ) : null}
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
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [retentionYears, setRetentionYears] = useState(1);
  const [retentionBanner, setRetentionBanner] = useState<{
    years: number;
    updatedAt: string;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const activeRequestIdRef = useRef(0);

  const query = (targetPage = page) => {
    const params = new URLSearchParams({ page: String(targetPage), pageSize: "10" });
    if (search.trim()) params.set("search", search.trim());
    if (module) params.set("module", module);
    if (feature) params.set("feature", feature);
    if (action) params.set("action", action);
    if (status) params.set("status", status);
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
  }, [canView, page, module, feature, action, status, showError]);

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
      const org = readStoredOrganizationId();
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

  const onSaveRetention = async () => {
    try {
      const body = await api<{ success: true; message: string; data: { retentionYears: number } }>(
        "/api/org/audit-logs/settings",
        {
          method: "PATCH",
          body: JSON.stringify({ retentionYears }),
        },
      );
      const now = new Date();
      const dateFormatted = formatDmy(now);
      const timeFormatted = now.toLocaleTimeString("en-US", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      });
      setRetentionBanner({
        years: retentionYears,
        updatedAt: `${dateFormatted}, ${timeFormatted}`,
      });
      showSuccess(body.message);
      await load();
    } catch (err) {
      showError(mapError(err, "Could not update retention."));
    }
  };

  const totalPages = list ? Math.ceil(list.total / list.pageSize) : 1;
  const paginationRange = () => {
    const pages: number[] = [];
    const maxButtons = 5;
    let start = Math.max(1, page - 2);
    let end = Math.min(totalPages, start + maxButtons - 1);
    if (end - start < maxButtons - 1) {
      start = Math.max(1, end - maxButtons + 1);
    }
    for (let i = start; i <= end; i++) {
      pages.push(i);
    }
    return pages;
  };

  return (
    <div className="org-stack org-stack-compact">
      <header className="audit-page-head">
        <h1>Activity Log</h1>
        <p className="audit-page-subtitle">
          Track entity-wide changes through a centralized audit service, providing a shared history
          of who changed what.
        </p>
      </header>

      {retentionBanner ? (
        <div className="audit-banner-success" role="alert">
          <CheckCircle2 size={18} className="audit-banner-icon" aria-hidden />
          <div className="audit-banner-content">
            <strong>Retention Policy Updated</strong>
            <p>
              Audit logs will be retained for {retentionBanner.years} year
              {retentionBanner.years === 1 ? "" : "s"}. Last Updated: {retentionBanner.updatedAt}
            </p>
          </div>
          <button
            type="button"
            className="audit-banner-close"
            onClick={() => setRetentionBanner(null)}
            aria-label="Dismiss banner"
          >
            <X size={16} />
          </button>
        </div>
      ) : null}

      {canManage ? (
        <section className="card audit-retention-card">
          <h2 className="audit-retention-title">Retention</h2>
          <p className="audit-retention-desc">Keep audit logs for</p>
          <div className="audit-retention-form">
            <div className="audit-retention-select-wrap">
              <Select
                value={String(retentionYears)}
                onChange={(next) => setRetentionYears(Number(next))}
                options={(options?.retentionYears || [1, 2, 3]).map((years) => ({
                  value: String(years),
                  label: `${years} Year${years === 1 ? "" : "s"}`,
                }))}
              />
            </div>
            <Button type="button" onClick={() => void onSaveRetention()}>
              Save retention
            </Button>
          </div>
        </section>
      ) : null}

      <section className="card audit-events-card">
        <div className="audit-events-head">
          <h2 className="audit-events-title">Events</h2>
          {canExport ? (
            <Button type="button" onClick={() => setCsvOpen(true)}>
              <Download size={14} aria-hidden />
              <span>Export CSV</span>
            </Button>
          ) : null}
        </div>

        <div className="audit-filter-bar">
          <div className="audit-search-field">
            <Search size={15} aria-hidden />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  void onSearch();
                }
              }}
              placeholder="Search User,entity,description"
            />
          </div>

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

          <AuditDropdownFilter
            label="STATUS"
            value={status}
            onChange={(val) => {
              setPage(1);
              setStatus(val);
            }}
            allLabel="All"
            options={(options?.statuses || []).map((row) => ({
              value: row,
              label: labelAuditStatus(row),
            }))}
          />
        </div>

        {loading && !list ? <LoadingMark label="Loading activity" /> : null}
        {list && !list.items.length && !loading ? (
          <p className="audit-empty-state">No recent activity matches your filter.</p>
        ) : null}

        {list?.items.length ? (
          <div className={`audit-table-wrap${loading ? " is-loading" : ""}`}>
            <table className="audit-table">
              <thead>
                <tr>
                  <th>Date & time</th>
                  <th>User</th>
                  <th>Module</th>
                  <th>Feature</th>
                  <th>Action</th>
                  <th>Description</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {list.items.map((row) => {
                  const { dateStr, timeStr } = formatAuditDateTime(row.createdAt);
                  const actor = actorDisplay(row.actorName);
                  const initials = getAvatarInitials(actor.name);
                  const isSuccess =
                    row.status?.toLowerCase() === "success" || row.status?.toLowerCase() === "ok";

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
                      <td>
                        <span
                          className={`audit-status-badge ${isSuccess ? "is-success" : "is-failed"}`}
                        >
                          <span className="audit-status-dot" aria-hidden />
                          <span>{labelAuditStatus(row.status)}</span>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}

        {list && list.total > 0 ? (
          <div className="audit-pagination-bar">
            <div className="audit-pagination-info">
              Showing {Math.min((page - 1) * list.pageSize + 1, list.total)}–
              {Math.min(page * list.pageSize, list.total)} of {list.total} results
            </div>
            <div className="audit-pagination-controls">
              <button
                type="button"
                className="audit-page-btn audit-page-arrow"
                disabled={page <= 1}
                onClick={() => setPage(1)}
                aria-label="First page"
                title="First page"
              >
                <ChevronsLeft size={14} />
              </button>
              <button
                type="button"
                className="audit-page-btn audit-page-arrow"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                aria-label="Previous page"
                title="Previous page"
              >
                <ChevronLeft size={14} />
              </button>
              {paginationRange().map((pageNum) => (
                <button
                  key={pageNum}
                  type="button"
                  className={`audit-page-btn${page === pageNum ? " is-active" : ""}`}
                  onClick={() => setPage(pageNum)}
                >
                  {pageNum}
                </button>
              ))}
              <button
                type="button"
                className="audit-page-btn audit-page-arrow"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                aria-label="Next page"
                title="Next page"
              >
                <ChevronRight size={14} />
              </button>
              <button
                type="button"
                className="audit-page-btn audit-page-arrow"
                disabled={page >= totalPages}
                onClick={() => setPage(totalPages)}
                aria-label="Last page"
                title="Last page"
              >
                <ChevronsRight size={14} />
              </button>
            </div>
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
                <dd className="audit-event-actor">
                  <strong>{actorDisplay(selected.actorName).name}</strong>
                  {actorDisplay(selected.actorName).role ? (
                    <small>{actorDisplay(selected.actorName).role}</small>
                  ) : null}
                </dd>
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
