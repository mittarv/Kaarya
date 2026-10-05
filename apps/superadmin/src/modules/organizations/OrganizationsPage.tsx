import { usePlatform } from "../admin/PlatformContext";
import AdminPageHeader from "../admin/AdminPageHeader";
import Button from "../../ui/Button";
import { IconArrowUpRight } from "../admin/icons";
import { initials, orgStatusLabel, uniqueEntityAdmins, type OrgRow } from "../admin/utils";
import OnboardOrgModal from "./OnboardOrgModal";
import EditOrganizationModal from "./EditOrganizationModal";
import GuideModal from "../../ui/GuideModal";
import { api } from "../../lib/api";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";

const calendarLabel = (org: OrgRow) =>
  (org.holidayCalendars ?? []).map((row) => row.name || `${row.country} ${row.year}`).join(", ") ||
  "None attached";

export default function OrganizationsPage() {
  const {
    orgs,
    modules,
    redirectUri,
    instanceRedirectUri,
    instanceGoogleConfigured,
    smtp,
    loading,
    reloadOrgs,
    setNotice,
    setError,
  } = usePlatform();
  const [onboardOpen, setOnboardOpen] = useState(false);
  const [editing, setEditing] = useState<OrgRow | null>(null);
  const [confirmStop, setConfirmStop] = useState<OrgRow | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<OrgRow | null>(null);
  const [deletePhrase, setDeletePhrase] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [enteringOrgId, setEnteringOrgId] = useState<string | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const smtpReady = Boolean(smtp.passwordSet);
  const smtpBlock =
    "Save SMTP on the Email panel before onboarding an entity. Invites and one-time codes need mail.";

  const openEntityAsOrganizationSuperadmin = async (org: OrgRow) => {
    setEnteringOrgId(org.id);
    setError("");
    try {
      const body = await api<{
        success: true;
        data: { enterUrl: string };
      }>(`/api/platform/organizations/${org.id}/enter`, { method: "POST" });
      window.open(body.data.enterUrl, "_blank", "noopener,noreferrer");
    } catch (err) {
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
    const next = new URLSearchParams(searchParams);
    next.delete("add");
    setSearchParams(next, { replace: true });
  }, [searchParams, loading, smtpReady, setSearchParams]);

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
        {confirmStop ? (
          <GuideModal
            title="Suspend entity"
            onClose={() => setConfirmStop(null)}
            confirmLabel={null}
          >
            <p>
              All members of {confirmStop.name} will be blocked from signing in. Their data is kept,
              and you can reactivate the entity at any time.
            </p>
            <div className="admin-form-actions">
              <Button type="button" variant="ghost" onClick={() => setConfirmStop(null)}>
                Cancel
              </Button>
              <Button
                type="button"
                className="admin-btn-danger"
                disabled={actionBusy}
                onClick={() => void onStopOrg()}
              >
                {actionBusy ? "Suspending…" : "Suspend entity"}
              </Button>
            </div>
          </GuideModal>
        ) : null}
        {confirmDelete ? (
          <GuideModal
            title={`Delete ${confirmDelete.name}?`}
            onClose={() => {
              setConfirmDelete(null);
              setDeletePhrase("");
            }}
            confirmLabel={null}
          >
            <p>This permanently removes the entity and its data. This can't be undone.</p>
            <label className="admin-field">
              <span>
                Type <strong>{confirmDelete.name}</strong> to confirm
              </span>
              <input
                value={deletePhrase}
                autoComplete="off"
                onChange={(event) => setDeletePhrase(event.target.value)}
              />
            </label>
            <div className="admin-form-actions">
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setConfirmDelete(null);
                  setDeletePhrase("");
                }}
              >
                Cancel
              </Button>
              <Button
                type="button"
                className="admin-btn-danger"
                disabled={actionBusy || deletePhrase !== confirmDelete.name}
                onClick={() => void onDeleteOrg()}
              >
                {actionBusy ? "Deleting…" : "Delete entity"}
              </Button>
            </div>
          </GuideModal>
        ) : null}
      </>
    );
  }

  return (
    <>
      <div className="sa-page">
        <AdminPageHeader
          title="Entities"
          actions={
            <Button
              type="button"
              className="admin-btn-primary"
              disabled={!smtpReady || loading}
              title={!smtpReady ? smtpBlock : undefined}
              onClick={() => setOnboardOpen(true)}
            >
              Add entity
            </Button>
          }
        />

        <div className="admin-page-body">
          {!smtpReady ? (
            <p className="admin-inline-note">
              Save SMTP on the Email panel before onboarding an entity. Invites and one-time codes
              need mail.
            </p>
          ) : null}
          {loading ? <p className="admin-loading">Loading entities…</p> : null}

          {!loading && orgs.length === 0 ? (
            <div className="admin-card admin-empty">
              {/* <h3>No organizations yet</h3> */}
              <h3>No entities yet</h3>
              <p>Onboard the first entity to assign an administrator and start setup.</p>
              <Button
                type="button"
                className="admin-btn-primary"
                disabled={!smtpReady}
                title={!smtpReady ? smtpBlock : undefined}
                onClick={() => setOnboardOpen(true)}
              >
                {/* Onboard organization */}
                Onboard entity
              </Button>
            </div>
          ) : null}

          {!loading && orgs.length > 0 ? (
            <div className="admin-card sa-table-wrap">
              <table className="sa-table">
                <thead>
                  <tr>
                    <th>Entity</th>
                    <th>Administrator</th>
                    <th>Holiday calendars</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {orgs.map((org) => {
                    const admin = org.memberships?.[0]?.user;
                    const pending = org.invites?.[0];
                    const adminName = admin
                      ? `${admin.firstName} ${admin.lastName}`.trim() || admin.email
                      : pending
                        ? "Invite pending"
                        : "No administrator";
                    return (
                      <tr key={org.id} className="is-clickable" onClick={() => openEditing(org)}>
                        <td>
                          <div className="sa-person">
                            <span className="sa-avatar">{initials(org.name)}</span>
                            <span>{org.name}</span>
                            <button
                              type="button"
                              className="org-table-open"
                              disabled={enteringOrgId === org.id || org.status !== "ACTIVE"}
                              title={
                                org.status !== "ACTIVE"
                                  ? "This entity is not active"
                                  : `Direct sign-in to ${org.name}`
                              }
                              aria-label={`Direct sign-in to ${org.name}`}
                              onClick={(event) => {
                                event.stopPropagation();
                                void openEntityAsOrganizationSuperadmin(org);
                              }}
                            >
                              <IconArrowUpRight width={14} height={14} />
                            </button>
                          </div>
                        </td>
                        <td>
                          {adminName}
                          <small>{admin?.email || pending?.email || ""}</small>
                        </td>
                        <td>{calendarLabel(org)}</td>
                        <td>
                          <span className={`sa-pill${org.status === "ACTIVE" ? "" : " is-danger"}`}>
                            {orgStatusLabel(org.status)}
                          </span>
                        </td>
                        <td style={{ textAlign: "right" }}>
                          <Button
                            type="button"
                            className="sa-btn-sm"
                            onClick={(event) => {
                              event.stopPropagation();
                              openEditing(org);
                            }}
                          >
                            Manage
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}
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
