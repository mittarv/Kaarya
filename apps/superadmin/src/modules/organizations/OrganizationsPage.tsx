import { usePlatform } from "../admin/PlatformContext";
import {
  IconArrowUpRight,
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconSearch,
  IconX,
} from "../admin/icons";
import { initials, orgStatusLabel, uniqueEntityAdmins, type OrgRow } from "../admin/utils";
import OnboardOrgModal from "./OnboardOrgModal";
import EditOrganizationModal from "./EditOrganizationModal";
import { api } from "../../lib/api";
import { readUser } from "../../lib/auth";
import { orgPath } from "../../lib/paths";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate, useSearchParams } from "react-router-dom";

const calendarLabel = (org: OrgRow) =>
  (org.holidayCalendars ?? []).map((row) => row.name || `${row.country} ${row.year}`).join(", ") ||
  "None attached";

const ENTITY_AVATAR_COLORS = [
  { bg: "#DBEAFE", color: "#1D4ED8" },
  { bg: "#EDE9FE", color: "#6D28D9" },
  { bg: "#D1FAE5", color: "#047857" },
  { bg: "#FEE2E2", color: "#B91C1C" },
  { bg: "#FEF3C7", color: "#B45309" },
  { bg: "#F3E8FF", color: "#7E22CE" },
];

function getEntityAvatarStyle(name: string) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  const index = Math.abs(hash) % ENTITY_AVATAR_COLORS.length;
  return ENTITY_AVATAR_COLORS[index]!;
}

export default function OrganizationsPage() {
  const {
    orgs,
    modules,
    redirectUri,
    instanceRedirectUri,
    instanceGoogleConfigured,
    smtpConfigured,
    loading,
    reloadOrgs,
    setNotice,
    setError,
  } = usePlatform();
  const [onboardOpen, setOnboardOpen] = useState(false);
  const [editing, setEditing] = useState<OrgRow | null>(null);
  const sessionUser = readUser();
  const canEnterAsOrganizationSuperadmin = Boolean(
    sessionUser?.isInstanceOwner || sessionUser?.instancePanels?.includes("uam"),
  );
  const [confirmStop, setConfirmStop] = useState<OrgRow | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<OrgRow | null>(null);
  const [deletePhrase, setDeletePhrase] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [enteringOrgId, setEnteringOrgId] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [calendarFilter, setCalendarFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [searchParams, setSearchParams] = useSearchParams();

  const availableCalendars = useMemo(() => {
    const set = new Set<string>();
    for (const org of orgs) {
      if (org.holidayCalendars) {
        for (const c of org.holidayCalendars) {
          const label = c.name || `${c.country} ${c.year}`;
          if (label) set.add(label);
        }
      }
    }
    return Array.from(set);
  }, [orgs]);

  const filteredOrgs = useMemo(() => {
    return orgs.filter((org) => {
      if (searchTerm.trim()) {
        const query = searchTerm.toLowerCase();
        const admin = org.memberships?.[0]?.user;
        const adminName = admin ? `${admin.firstName} ${admin.lastName}`.toLowerCase() : "";
        const adminEmail = (admin?.email || org.invites?.[0]?.email || "").toLowerCase();
        const matchesName = org.name.toLowerCase().includes(query);
        const matchesAdmin = adminName.includes(query) || adminEmail.includes(query);
        if (!matchesName && !matchesAdmin) return false;
      }
      if (calendarFilter !== "all") {
        const orgCalendars = (org.holidayCalendars ?? []).map(
          (c) => c.name || `${c.country} ${c.year}`,
        );
        if (!orgCalendars.includes(calendarFilter)) return false;
      }
      if (statusFilter !== "all") {
        if (org.status !== statusFilter) return false;
      }
      return true;
    });
  }, [orgs, searchTerm, calendarFilter, statusFilter]);
  const [currentPage, setCurrentPage] = useState(1);
  const PAGE_SIZE = 5;

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, calendarFilter, statusFilter]);

  const totalCount = filteredOrgs.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);

  const paginatedOrgs = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredOrgs.slice(start, start + PAGE_SIZE);
  }, [filteredOrgs, safePage]);

  const navigate = useNavigate();
  const smtpReady = smtpConfigured;
  const canOpenEmailPanel = Boolean(
    sessionUser?.isInstanceOwner || sessionUser?.instancePanels?.includes("email"),
  );
  const smtpBlock = canOpenEmailPanel
    ? "Save SMTP on the Email panel before onboarding an entity. Invites and one-time codes need mail."
    : "Mail (SMTP) is not set up yet. Ask the instance owner to save it on the Email panel before onboarding an entity.";

  const onAddEntity = () => {
    if (loading) return;
    if (smtpReady) {
      setOnboardOpen(true);
      return;
    }
    setError(smtpBlock);
    if (canOpenEmailPanel) navigate("/platform/email");
  };

  const openEntityAsOrganizationSuperadmin = async (org: OrgRow, targetTab?: Window | null) => {
    setEnteringOrgId(org.id);
    setError("");
    const popup = targetTab !== undefined ? targetTab : window.open("about:blank", "_blank");
    if (popup) {
      try {
        popup.opener = null;
      } catch {
        // ignore cross-origin access restriction if any
      }
    }
    try {
      const body = await api<{
        success: true;
        data: { enterUrl: string };
      }>(`/api/platform/organizations/${org.id}/enter`, { method: "POST" });
      if (popup && !popup.closed) {
        popup.location.href = body.data.enterUrl;
      } else {
        window.open(body.data.enterUrl, "_blank", "noopener,noreferrer");
      }
    } catch (err) {
      if (popup && !popup.closed) {
        popup.close();
      }
      setError(err instanceof Error ? err.message : "Could not open entity.");
    } finally {
      setEnteringOrgId(null);
    }
  };

  useEffect(() => {
    setEditing((current) => {
      if (!current) return current;
      return orgs.find((row) => row.id === current.id) ?? current;
    });
  }, [orgs]);

  useEffect(() => {
    if (searchParams.get("add") !== "1" || loading) return;
    if (smtpReady) setOnboardOpen(true);
    else setError(smtpBlock);
    const next = new URLSearchParams(searchParams);
    next.delete("add");
    setSearchParams(next, { replace: true });
  }, [searchParams, loading, smtpReady, smtpBlock, setError, setSearchParams]);

  useEffect(() => {
    const entityId = searchParams.get("entity");
    if (!entityId || loading) return;
    const match = orgs.find((row) => row.id === entityId);
    if (match) setEditing(match);
  }, [searchParams, orgs, loading]);

  const closeEditing = () => {
    setEditing(null);
    if (searchParams.has("entity")) {
      const next = new URLSearchParams(searchParams);
      next.delete("entity");
      setSearchParams(next, { replace: true });
    }
  };

  const openEditing = (org: OrgRow) => {
    setEditing(org);
    const next = new URLSearchParams(searchParams);
    next.set("entity", org.id);
    setSearchParams(next, { replace: true });
  };

  const onStopOrg = async () => {
    if (!confirmStop) return;
    setActionBusy(true);
    setError("");
    try {
      const body = await api<{ success: true; message: string }>(
        `/api/platform/organizations/${confirmStop.id}/status`,
        { method: "PATCH", body: JSON.stringify({ status: "SUSPENDED" }) },
      );
      setNotice(body.message);
      setConfirmStop(null);
      await reloadOrgs();
    } catch (err) {
      // setError(err instanceof Error ? err.message : "Could not stop organization.");
      setError(err instanceof Error ? err.message : "Could not pause the access.");
    } finally {
      setActionBusy(false);
    }
  };

  const onEnableOrg = async (org: OrgRow) => {
    setActionBusy(true);
    setError("");
    try {
      const body = await api<{ success: true; message: string }>(
        `/api/platform/organizations/${org.id}/status`,
        { method: "PATCH", body: JSON.stringify({ status: "ACTIVE" }) },
      );
      setNotice(body.message);
      await reloadOrgs();
    } catch (err) {
      // setError(err instanceof Error ? err.message : "Could not re-enable organization.");
      setError(err instanceof Error ? err.message : "Could not restore entity access.");
    } finally {
      setActionBusy(false);
    }
  };

  const onDeleteOrg = async () => {
    if (!confirmDelete) return;
    setActionBusy(true);
    setError("");
    try {
      const body = await api<{ success: true; message: string }>(
        `/api/platform/organizations/${confirmDelete.id}`,
        { method: "DELETE" },
      );
      setNotice(body.message);
      setConfirmDelete(null);
      setDeletePhrase("");
      closeEditing();
      await reloadOrgs();
    } catch (err) {
      // setError(err instanceof Error ? err.message : "Could not delete organization.");
      setError(err instanceof Error ? err.message : "Could not delete entity.");
    } finally {
      setActionBusy(false);
    }
  };

  if (editing) {
    return (
      <>
        <EditOrganizationModal
          org={editing}
          orgs={orgs}
          modules={modules}
          actionBusy={actionBusy}
          instanceGoogleConfigured={instanceGoogleConfigured}
          redirectUri={redirectUri}
          instanceRedirectUri={instanceRedirectUri}
          onClose={closeEditing}
          onPauseAccess={() => setConfirmStop(editing)}
          onRestoreAccess={() => void onEnableOrg(editing)}
          onRequestDelete={() => {
            setDeletePhrase("");
            setConfirmDelete(editing);
          }}
          onSaved={async (message) => {
            setNotice(message);
            await reloadOrgs();
          }}
          onError={setError}
        />
        {confirmStop &&
          createPortal(
            <div
              className="admin-modal-overlay"
              role="presentation"
              onClick={() => setConfirmStop(null)}
              style={{
                position: "fixed",
                inset: 0,
                background: "rgba(15, 23, 42, 0.45)",
                backdropFilter: "blur(2px)",
                zIndex: 9999,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: "16px",
              }}
            >
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="suspend-org-title"
                onClick={(e) => e.stopPropagation()}
                style={{
                  background: "#ffffff",
                  borderRadius: "20px",
                  boxShadow:
                    "0 25px 50px -12px rgba(0, 0, 0, 0.15), 0 10px 10px -5px rgba(0, 0, 0, 0.04)",
                  width: "100%",
                  maxWidth: "640px",
                  padding: "26px 32px",
                  boxSizing: "border-box",
                  border: "1px solid #f1f5f9",
                  fontFamily: "inherit",
                }}
              >
                {/* Header */}
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    marginBottom: "10px",
                  }}
                >
                  <h3
                    id="suspend-org-title"
                    style={{
                      fontSize: "19px",
                      fontWeight: 700,
                      color: "#111729",
                      margin: 0,
                      lineHeight: 1.3,
                      letterSpacing: "-0.01em",
                    }}
                  >
                    Suspend {confirmStop.name}?
                  </h3>
                  <button
                    type="button"
                    onClick={() => setConfirmStop(null)}
                    aria-label="Close"
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      width: "32px",
                      height: "32px",
                      borderRadius: "8px",
                      border: "none",
                      background: "transparent",
                      color: "#64748b",
                      cursor: "pointer",
                      padding: 0,
                    }}
                  >
                    <IconX width={18} height={18} />
                  </button>
                </div>

                {/* Subtitle */}
                <p
                  style={{
                    fontSize: "14.5px",
                    color: "#334155",
                    lineHeight: 1.5,
                    margin: "0 0 28px 0",
                  }}
                >
                  All members of {confirmStop.name} will be blocked from signing in. Their data is
                  kept, and you can reactivate the entity at any time.
                </p>

                {/* Footer Buttons */}
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "flex-end",
                    gap: "12px",
                  }}
                >
                  <button
                    type="button"
                    onClick={() => setConfirmStop(null)}
                    style={{
                      height: "40px",
                      padding: "0 22px",
                      borderRadius: "8px",
                      border: "1px solid #cbd5e1",
                      background: "#ffffff",
                      color: "#1e293b",
                      fontSize: "14px",
                      fontWeight: 500,
                      cursor: "pointer",
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => void onStopOrg()}
                    style={{
                      height: "40px",
                      padding: "0 22px",
                      borderRadius: "8px",
                      border: "none",
                      background: "#9E261F",
                      color: "#ffffff",
                      fontSize: "14px",
                      fontWeight: 600,
                      cursor: actionBusy ? "not-allowed" : "pointer",
                      boxShadow: "0 1px 2px rgba(0, 0, 0, 0.05)",
                    }}
                  >
                    {actionBusy ? "Suspending…" : "Suspend entity"}
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )}
        {confirmDelete &&
          createPortal(
            <div
              className="admin-modal-overlay"
              role="presentation"
              onClick={() => {
                setConfirmDelete(null);
                setDeletePhrase("");
              }}
              style={{
                position: "fixed",
                inset: 0,
                background: "rgba(15, 23, 42, 0.45)",
                backdropFilter: "blur(2px)",
                zIndex: 9999,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: "16px",
              }}
            >
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="delete-org-title"
                onClick={(e) => e.stopPropagation()}
                style={{
                  background: "#ffffff",
                  borderRadius: "20px",
                  boxShadow:
                    "0 25px 50px -12px rgba(0, 0, 0, 0.15), 0 10px 10px -5px rgba(0, 0, 0, 0.04)",
                  width: "100%",
                  maxWidth: "640px",
                  padding: "26px 32px",
                  boxSizing: "border-box",
                  border: "1px solid #f1f5f9",
                  fontFamily: "inherit",
                }}
              >
                {/* Header */}
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    marginBottom: "10px",
                  }}
                >
                  <h3
                    id="delete-org-title"
                    style={{
                      fontSize: "19px",
                      fontWeight: 700,
                      color: "#111729",
                      margin: 0,
                      lineHeight: 1.3,
                      letterSpacing: "-0.01em",
                    }}
                  >
                    Delete {confirmDelete.name}?
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDelete(null);
                      setDeletePhrase("");
                    }}
                    aria-label="Close"
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      width: "32px",
                      height: "32px",
                      borderRadius: "8px",
                      border: "none",
                      background: "transparent",
                      color: "#64748b",
                      cursor: "pointer",
                      padding: 0,
                    }}
                  >
                    <IconX width={18} height={18} />
                  </button>
                </div>

                {/* Subtitle */}
                <p
                  style={{
                    fontSize: "14.5px",
                    color: "#334155",
                    lineHeight: 1.5,
                    margin: "0 0 20px 0",
                  }}
                >
                  This permanently removes the entity and its data. This can't be undone.
                </p>

                {/* Confirmation input */}
                <div style={{ marginBottom: "26px" }}>
                  <label
                    htmlFor="delete-confirm-input"
                    style={{
                      display: "block",
                      fontSize: "13.5px",
                      fontWeight: 500,
                      color: "#334155",
                      marginBottom: "8px",
                    }}
                  >
                    Type{" "}
                    <strong
                      style={{
                        color: "#111729",
                        background: "#f1f5f9",
                        padding: "2px 7px",
                        borderRadius: "5px",
                        border: "1px solid #e2e8f0",
                      }}
                    >
                      {confirmDelete.name}
                    </strong>{" "}
                    to confirm
                  </label>
                  <input
                    id="delete-confirm-input"
                    type="text"
                    value={deletePhrase}
                    autoComplete="off"
                    placeholder={`Type ${confirmDelete.name} to confirm`}
                    onChange={(event) => setDeletePhrase(event.target.value)}
                    style={{
                      width: "100%",
                      height: "42px",
                      padding: "0 14px",
                      borderRadius: "8px",
                      border:
                        deletePhrase === confirmDelete.name
                          ? "1.5px solid #9E261F"
                          : "1px solid #cbd5e1",
                      fontSize: "14px",
                      color: "#111729",
                      background: "#ffffff",
                      outline: "none",
                      boxSizing: "border-box",
                      transition: "border-color 0.15s, box-shadow 0.15s",
                    }}
                    onFocus={(e) => {
                      if (deletePhrase !== confirmDelete.name) {
                        e.currentTarget.style.borderColor = "var(--admin-primary, #4255CB)";
                        e.currentTarget.style.boxShadow =
                          "0 0 0 3px var(--admin-primary-light, rgba(66, 85, 203, 0.15))";
                      }
                    }}
                    onBlur={(e) => {
                      if (deletePhrase !== confirmDelete.name) {
                        e.currentTarget.style.borderColor = "#cbd5e1";
                        e.currentTarget.style.boxShadow = "none";
                      }
                    }}
                  />
                </div>

                {/* Footer Buttons */}
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "flex-end",
                    gap: "12px",
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDelete(null);
                      setDeletePhrase("");
                    }}
                    style={{
                      height: "40px",
                      padding: "0 22px",
                      borderRadius: "8px",
                      border: "1px solid #cbd5e1",
                      background: "#ffffff",
                      color: "#1e293b",
                      fontSize: "14px",
                      fontWeight: 500,
                      cursor: "pointer",
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={actionBusy || deletePhrase !== confirmDelete.name}
                    onClick={() => void onDeleteOrg()}
                    style={{
                      height: "40px",
                      padding: "0 22px",
                      borderRadius: "8px",
                      border: "none",
                      background:
                        deletePhrase === confirmDelete.name && !actionBusy ? "#9E261F" : "#f1f5f9",
                      color:
                        deletePhrase === confirmDelete.name && !actionBusy ? "#ffffff" : "#94a3b8",
                      fontSize: "14px",
                      fontWeight: 600,
                      cursor:
                        deletePhrase === confirmDelete.name && !actionBusy
                          ? "pointer"
                          : "not-allowed",
                      boxShadow:
                        deletePhrase === confirmDelete.name && !actionBusy
                          ? "0 1px 2px rgba(0, 0, 0, 0.05)"
                          : "none",
                      transition: "all 0.15s ease",
                    }}
                  >
                    {actionBusy ? "Deleting…" : "Delete entity"}
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )}
      </>
    );
  }

  return (
    <>
      <div className="orgs-page-container">
        {/* Page Heading */}
        <div className="figma-entities-header">
          <div className="figma-entities-titles">
            <h1>Entities</h1>
            <p>
              Each entity is a legal company with its own payroll, calendars and administrators.
            </p>
          </div>
          <button
            type="button"
            className="figma-btn-add-entity"
            disabled={loading}
            aria-disabled={!smtpReady || undefined}
            title={!smtpReady ? smtpBlock : undefined}
            onClick={onAddEntity}
          >
            Add Entity
          </button>
        </div>

        {!loading && !smtpReady ? (
          <p className="admin-inline-note" role="status">
            {canOpenEmailPanel ? (
              <>
                Save SMTP on the <Link to="/platform/email">Email panel</Link> before onboarding an
                entity. Invites and one-time codes need mail.
              </>
            ) : (
              smtpBlock
            )}
          </p>
        ) : null}

        {/* Main 1150px Container Card */}
        <div className="orgs-card">
          {/* Top Filter Bar */}
          <div className="orgs-filter-bar">
            {/* Search Input (~320px) */}
            <div className="orgs-search-box">
              <IconSearch className="orgs-search-icon" width={16} height={16} />
              <input
                type="text"
                placeholder="Search by title or type..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="orgs-search-input"
              />
            </div>

            {/* Right Dropdown Filters */}
            <div className="orgs-dropdown-group">
              {/* Holiday Calendars Filter */}
              <div className="orgs-filter-item">
                <span className="orgs-filter-label">Holiday Calendars</span>
                <div className="orgs-select-wrap">
                  <select
                    value={calendarFilter}
                    onChange={(e) => setCalendarFilter(e.target.value)}
                    className="orgs-filter-select"
                  >
                    <option value="all">All Holiday Calendars</option>
                    {availableCalendars.map((cal) => (
                      <option key={cal} value={cal}>
                        {cal}
                      </option>
                    ))}
                  </select>
                  <IconChevronDown className="orgs-select-chevron" width={14} height={14} />
                </div>
              </div>

              {/* Status Filter */}
              <div className="orgs-filter-item">
                <span className="orgs-filter-label">Status</span>
                <div className="orgs-select-wrap">
                  <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    className="orgs-filter-select"
                  >
                    <option value="all">All Status</option>
                    <option value="ACTIVE">Active</option>
                    <option value="SUSPENDED">Suspended</option>
                  </select>
                  <IconChevronDown className="orgs-select-chevron" width={14} height={14} />
                </div>
              </div>
            </div>
          </div>

          {/* Table Container */}
          {loading ? (
            <p className="admin-loading" style={{ padding: "40px 0", textAlign: "center" }}>
              Loading entities…
            </p>
          ) : filteredOrgs.length === 0 ? (
            <div className="orgs-empty-state">
              <h3>{orgs.length === 0 ? "No entities yet" : "No matching entities"}</h3>
              <p>
                {orgs.length === 0
                  ? "Onboard the first entity to assign an administrator and start setup."
                  : "Try adjusting your search or filter options."}
              </p>
              {orgs.length === 0 && (
                <button
                  type="button"
                  className="figma-btn-add-entity"
                  aria-disabled={!smtpReady || undefined}
                  title={!smtpReady ? smtpBlock : undefined}
                  onClick={onAddEntity}
                  style={{ marginTop: 12, marginInline: "auto" }}
                >
                  Add Entity
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="orgs-table-wrapper">
                <table className="orgs-data-table">
                  <thead>
                    <tr>
                      <th className="orgs-th-entity">Entity</th>
                      <th className="orgs-th-admin">Administrator</th>
                      <th className="orgs-th-calendars">Holiday calendars</th>
                      <th className="orgs-th-status">Status</th>
                      <th className="orgs-th-actions">
                        <span className="orgs-actions-th-wrap">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {paginatedOrgs.map((org) => {
                      const admin = org.memberships?.[0]?.user;
                      const pending = org.invites?.[0];
                      const adminName = admin
                        ? `${admin.firstName} ${admin.lastName}`.trim() || admin.email
                        : pending
                          ? "Invite pending"
                          : "No administrator";
                      const avatarStyle = getEntityAvatarStyle(org.name);

                      return (
                        <tr
                          key={org.id}
                          className="orgs-tr is-clickable"
                          onClick={() => openEditing(org)}
                        >
                          {/* Entity (27%) */}
                          <td className="orgs-td-entity">
                            <div className="orgs-entity-wrapper">
                              <div
                                className="orgs-avatar"
                                style={{
                                  backgroundColor: avatarStyle.bg,
                                  color: avatarStyle.color,
                                }}
                              >
                                {initials(org.name)}
                              </div>
                              <div
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: "6px",
                                  minWidth: 0,
                                }}
                              >
                                <span className="orgs-entity-title" title={org.name}>
                                  {org.name}
                                </span>
                                {canEnterAsOrganizationSuperadmin ? (
                                  <button
                                    type="button"
                                    className="org-table-open"
                                    disabled={enteringOrgId === org.id || org.status !== "ACTIVE"}
                                    title={
                                      enteringOrgId === org.id
                                        ? "Opening…"
                                        : org.status !== "ACTIVE"
                                          ? "This entity is not active"
                                          : `Open ${org.name} as Organization Superadmin`
                                    }
                                    aria-label={`Open ${org.name} as Organization Superadmin`}
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      const popup = window.open("about:blank", "_blank");
                                      if (popup) {
                                        try {
                                          popup.opener = null;
                                        } catch {
                                          // ignore cross-origin access restriction if any
                                        }
                                      }
                                      void openEntityAsOrganizationSuperadmin(org, popup);
                                    }}
                                  >
                                    <IconArrowUpRight width={14} height={14} />
                                  </button>
                                ) : org.status === "ACTIVE" ? (
                                  <a
                                    className="org-table-open"
                                    href={`${orgPath(org.slug || org.subdomain)}?signin=1`}
                                    target="_blank"
                                    rel="noreferrer"
                                    title={`Open ${org.name} entity sign-in`}
                                    aria-label={`Open ${org.name} entity sign-in`}
                                    onClick={(event) => event.stopPropagation()}
                                  >
                                    <IconArrowUpRight width={14} height={14} />
                                  </a>
                                ) : (
                                  <span
                                    className="org-table-open is-disabled"
                                    title="This entity is not active"
                                    aria-label="This entity is not active"
                                  >
                                    <IconArrowUpRight width={14} height={14} />
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>

                          {/* Administrator (26%) */}
                          <td className="orgs-td-admin">
                            <div className="orgs-admin-wrapper">
                              <span className="orgs-admin-name" title={adminName}>
                                {adminName}
                              </span>
                              <span
                                className="orgs-admin-email"
                                title={admin?.email || pending?.email || ""}
                              >
                                {admin?.email || pending?.email || ""}
                              </span>
                            </div>
                          </td>

                          {/* Holiday calendars (19%) */}
                          <td className="orgs-td-calendars">
                            <span className="orgs-calendars-text" title={calendarLabel(org)}>
                              {calendarLabel(org)}
                            </span>
                          </td>

                          {/* Status (12%) */}
                          <td className="orgs-td-status">
                            {org.status === "ACTIVE" ? (
                              <span className="orgs-status-badge is-active">
                                <span className="orgs-status-dot" />
                                Active
                              </span>
                            ) : (
                              <span className="orgs-status-badge is-inactive">
                                <span className="orgs-status-dot" />
                                {orgStatusLabel(org.status)}
                              </span>
                            )}
                          </td>

                          {/* Actions (16% right-aligned) */}
                          <td className="orgs-td-actions">
                            <button
                              type="button"
                              className="orgs-btn-manage"
                              onClick={(event) => {
                                event.stopPropagation();
                                openEditing(org);
                              }}
                            >
                              Manage
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {totalCount > 5 ? (
                <div className="orgs-table-footer">
                  <div
                    className="orgs-pagination"
                    role="navigation"
                    aria-label="Pagination Navigation"
                  >
                    <button
                      type="button"
                      className="orgs-page-btn"
                      disabled={safePage <= 1}
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      aria-label="Previous page"
                      title="Previous page"
                    >
                      <IconChevronLeft width={16} height={16} />
                    </button>

                    <button
                      type="button"
                      className="orgs-page-btn is-active"
                      aria-label={`Page ${safePage}`}
                      aria-current="page"
                    >
                      {safePage}
                    </button>

                    <button
                      type="button"
                      className="orgs-page-btn"
                      disabled={safePage >= totalPages}
                      onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                      aria-label="Next page"
                      title="Next page"
                    >
                      <IconChevronRight width={16} height={16} />
                    </button>
                  </div>
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>

      {onboardOpen ? (
        <OnboardOrgModal
          modules={modules}
          redirectUri={redirectUri}
          instanceRedirectUri={instanceRedirectUri}
          instanceGoogleConfigured={instanceGoogleConfigured}
          existingAdmins={uniqueEntityAdmins(orgs)}
          onClose={() => setOnboardOpen(false)}
          onCreated={async (message) => {
            setNotice(message);
            await reloadOrgs();
          }}
          onError={setError}
        />
      ) : null}
    </>
  );
}
