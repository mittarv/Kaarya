import { usePlatform } from "../admin/PlatformContext";
import AdminPageHeader from "../admin/AdminPageHeader";
import { IconArrowUpRight, IconPencil, IconTrash } from "../admin/icons";
import Button from "../../ui/Button";
import {
  adminLine,
  initials,
  orgStatusLabel,
  uniqueEntityAdmins,
  type OrgRow,
} from "../admin/utils";
import OnboardOrgModal from "./OnboardOrgModal";
import EditOrganizationModal from "./EditOrganizationModal";
import GuideModal from "../../ui/GuideModal";
import { api } from "../../lib/api";
import { readUser } from "../../lib/auth";
import { orgPath } from "../../lib/paths";
import { useEffect, useState } from "react";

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
  const sessionUser = readUser();
  const canEnterAsOrganizationSuperadmin = Boolean(
    sessionUser?.isInstanceOwner || sessionUser?.instancePanels?.includes("uam"),
  );
  const [onboardOpen, setOnboardOpen] = useState(false);
  const [editing, setEditing] = useState<OrgRow | null>(null);
  const [confirmStop, setConfirmStop] = useState<OrgRow | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<OrgRow | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [enteringOrgId, setEnteringOrgId] = useState<string | null>(null);
  const smtpReady = Boolean(smtp.passwordSet);
  const smtpBlock =
    "Save SMTP on the Email panel before onboarding an entity. Invites and one-time codes need mail.";

  useEffect(() => {
    setEditing((current) => {
      if (!current) return current;
      return orgs.find((row) => row.id === current.id) ?? current;
    });
  }, [orgs]);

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
      await reloadOrgs();
    } catch (err) {
      // setError(err instanceof Error ? err.message : "Could not delete organization.");
      setError(err instanceof Error ? err.message : "Could not delete entity.");
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <>
      <AdminPageHeader
        title="Entities"
        actions={
          !loading && orgs.length > 0 ? (
            <Button
              type="button"
              className="admin-btn-primary"
              disabled={!smtpReady}
              title={!smtpReady ? smtpBlock : undefined}
              onClick={() => setOnboardOpen(true)}
            >
              Onboard entity
            </Button>
          ) : undefined
        }
        showStats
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
          <div className="admin-card">
            <ul className="org-table">
              {orgs.map((org) => {
                const admins = (org.memberships ?? []).map((row) => row.user).filter(Boolean);
                const pendingInvites = org.invites ?? [];
                const canOpenEntity = canEnterAsOrganizationSuperadmin || admins.length > 0;
                const entitySignInHref = `${orgPath(org.slug || org.subdomain)}?signin=1`;
                const openTitle = canEnterAsOrganizationSuperadmin
                  ? `Open ${org.name} as Organization Superadmin`
                  : `Open ${org.name} entity sign-in`;
                const enabled = new Set(
                  org.modules?.filter((item) => item.enabled).map((item) => item.moduleId),
                );
                const moduleNames = modules
                  .filter((module) => enabled.has(module.id))
                  .map((module) => module.name);
                void moduleNames;

                return (
                  <li key={org.id} className="org-table-row">
                    <div className="org-table-main">
                      <div className="org-table-mark" style={{ background: "var(--primary)" }}>
                        {initials(org.name)}
                      </div>
                      <div className="org-table-copy">
                        <div className="org-table-title">
                          <strong>{org.name}</strong>
                          <span
                            className={`admin-badge${org.status !== "ACTIVE" ? " is-warning" : " is-success"}`}
                          >
                            {orgStatusLabel(org.status)}
                          </span>
                          {canOpenEntity ? (
                            canEnterAsOrganizationSuperadmin ? (
                              <button
                                type="button"
                                className="org-table-open"
                                disabled={enteringOrgId === org.id || org.status !== "ACTIVE"}
                                title={
                                  org.status !== "ACTIVE" ? "This entity is not active" : openTitle
                                }
                                aria-label={openTitle}
                                onClick={() => void openEntityAsOrganizationSuperadmin(org)}
                              >
                                <IconArrowUpRight width={14} height={14} />
                              </button>
                            ) : (
                              <a
                                className="org-table-open"
                                href={entitySignInHref}
                                target="_blank"
                                rel="noreferrer"
                                title={openTitle}
                                aria-label={openTitle}
                              >
                                <IconArrowUpRight width={14} height={14} />
                              </a>
                            )
                          ) : (
                            <span
                              className="org-table-open is-disabled"
                              title={
                                pendingInvites.length
                                  ? "Entity sign-in unlocks after the administrator accepts their invitation"
                                  : "Assign an administrator before opening this entity"
                              }
                              aria-disabled="true"
                            >
                              <IconArrowUpRight width={14} height={14} />
                            </span>
                          )}
                          {/* Duplicate name/slug — keep slug commented
                          <span className="org-table-slug">{org.subdomain}</span>
                          */}
                        </div>
                        {admins.length ? (
                          admins.map((item) => (
                            <p key={item.id || item.email} className="org-table-meta">
                              {adminLine(item)}
                            </p>
                          ))
                        ) : pendingInvites.length ? null : (
                          <p className="org-table-meta">No administrator assigned</p>
                        )}
                        {pendingInvites.map((invite) => (
                          <p key={invite.email} className="org-table-meta">
                            Admin invitation pending · {invite.email}
                          </p>
                        ))}
                        {/* Modules in catalog — commented, do not delete
                        {moduleNames.length ? (
                          <p className="org-table-modules">{moduleNames.join(" · ")}</p>
                        ) : null}
                        */}
                      </div>
                    </div>
                    <div
                      className="org-action-group"
                      role="group"
                      aria-label={`${org.name} actions`}
                    >
                      <button type="button" onClick={() => setEditing(org)}>
                        <IconPencil width={15} height={15} />
                        Manage
                      </button>
                      <button
                        type="button"
                        className="is-danger"
                        disabled={actionBusy}
                        onClick={() => setConfirmDelete(org)}
                      >
                        <IconTrash width={15} height={15} />
                        Delete
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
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

      {editing ? (
        <EditOrganizationModal
          org={editing}
          orgs={orgs}
          modules={modules}
          actionBusy={actionBusy}
          instanceGoogleConfigured={instanceGoogleConfigured}
          redirectUri={redirectUri}
          instanceRedirectUri={instanceRedirectUri}
          onClose={() => setEditing(null)}
          onPauseAccess={() => {
            setConfirmStop(editing);
            setEditing(null);
          }}
          onRestoreAccess={() => {
            const current = editing;
            setEditing(null);
            void onEnableOrg(current);
          }}
          onSaved={async (message) => {
            setNotice(message);
            await reloadOrgs();
          }}
          onError={setError}
        />
      ) : null}

      {confirmStop ? (
        <GuideModal
          // title={`Stop ${confirmStop.name}?`}
          // title={`Pause Entity`}
          title="Pause access"
          onClose={() => setConfirmStop(null)}
          confirmLabel={null}
        >
          <p>
            {/* Members will not be able to sign in or use this organization until you re-enable it.
            Data is kept on the instance. */}
            Members of {confirmStop.name} will not be able to sign in until you restore access.
            Their records stay in this entity.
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
              {/* {actionBusy ? "Stopping…" : "Stop organization"} */}
              {actionBusy ? "Pausing…" : "Pause access"}
            </Button>
          </div>
        </GuideModal>
      ) : null}

      {confirmDelete ? (
        <GuideModal
          title={`Delete ${confirmDelete.name}?`}
          onClose={() => setConfirmDelete(null)}
          confirmLabel={null}
        >
          <p>
            {/* This permanently removes the organization, all members, departments, and records. This
            cannot be undone. */}
            This permanently removes the entity, all members, departments, and records. This cannot
            be undone.
          </p>
          <div className="admin-form-actions">
            <Button type="button" variant="ghost" onClick={() => setConfirmDelete(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              className="admin-btn-danger"
              disabled={actionBusy}
              onClick={() => void onDeleteOrg()}
            >
              {actionBusy ? "Deleting…" : "Delete permanently"}
            </Button>
          </div>
        </GuideModal>
      ) : null}
    </>
  );
}
