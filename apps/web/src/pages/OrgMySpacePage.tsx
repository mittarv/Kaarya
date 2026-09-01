import { useCallback, useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { api } from "../lib/api";
import { orgSlugFromUser, readUser } from "../lib/auth";
import { rewriteNavRoute } from "../lib/org-routes";
import type { MeAccess, OrgSetupProgress, Workspace } from "../lib/types";
import OrgSetupChecklist from "../ui/OrgSetupChecklist";
import LoadingMark from "../ui/LoadingMark";
import { useAppSnackbar } from "../lib/app-snackbar";

const SHORT_NAMES: Record<string, string> = {
  access_permissions: "Access",
  people_directory: "People",
  org_structure: "Structure",
  leave_management: "Leave",
  knowledge_base: "Policies",
  team_attendance: "Attendance",
  payroll_admin: "Payroll",
  company_profile: "Company",
  audit_trail: "Audit",
  org_settings: "Settings",
  my_profile: "Profile",
};

const canSeeSetup = (permissions: string[]) =>
  permissions.some((permission) =>
    [
      "company.manage",
      "company.read",
      "structure.manage",
      "roles.manage",
      "people.invite",
      "people.read",
    ].includes(permission),
  );

export default function OrgMySpacePage({ workspace }: { workspace: Workspace }) {
  const location = useLocation();
  const { showError, showSuccess } = useAppSnackbar();
  const slug = workspace.organization.slug || orgSlugFromUser(readUser()) || "";
  const access: MeAccess | undefined = workspace.access;
  const permissions = workspace.permissions || [];
  const isOrgAdmin = workspace.role === "org_admin";
  const seesSetup = canSeeSetup(permissions) && !isOrgAdmin;
  const [setup, setSetup] = useState<OrgSetupProgress | null>(null);
  const [setupLoaded, setSetupLoaded] = useState(!seesSetup);
  const [accessReviewBusy, setAccessReviewBusy] = useState(false);

  const loadSetup = useCallback(async () => {
    if (!seesSetup) {
      setSetupLoaded(true);
      return;
    }
    try {
      const body = await api<{ success: true; data: OrgSetupProgress }>("/api/org/setup-progress");
      setSetup(body.data);
    } catch {
      setSetup(null);
    } finally {
      setSetupLoaded(true);
    }
  }, [seesSetup]);

  useEffect(() => {
    void loadSetup();
  }, [loadSetup, location.pathname]);

  const markAccessReviewed = async () => {
    if (!permissions.includes("roles.manage")) {
      return;
    }
    setAccessReviewBusy(true);
    try {
      const body = await api<{ success: true; message: string; data: OrgSetupProgress }>(
        "/api/org/setup-progress/access-reviewed",
        { method: "POST" },
      );
      setSetup(body.data);
      showSuccess(body.message);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not save.");
    } finally {
      setAccessReviewBusy(false);
    }
  };

  const shortcuts =
    access?.navigation.flatMap((item) =>
      item.id === "my_space"
        ? (item.children ?? []).filter((child) => child.id !== "my_profile")
        : item.children?.length
          ? item.children
          : [{ id: item.id, name: item.name, to: item.to }],
    ) ?? [];
  const roleName = access?.roleDetail.name || workspace.role;
  const staff = permissions.some(
    (permission) => permission !== "space.view" && !permission.startsWith("space."),
  );
  const setupPending = seesSetup && !setupLoaded;
  const setupInProgress = seesSetup && setupLoaded && Boolean(setup && !setup.complete);

  if (setupPending) {
    return <LoadingMark label="Loading Mitt Arv…" fullPage showText />;
  }

  return (
    <div className="myspace">
      <header className="myspace-head">
        <div>
          <p className="eyebrow">My Space</p>
          <h1>{setupInProgress ? "Getting started" : "Welcome back"}</h1>
        </div>
        {!setupInProgress ? (
          <p className="myspace-role">
            System access role <strong>{roleName}</strong>
          </p>
        ) : null}
      </header>

      {isOrgAdmin ? (
        <p className="myspace-admin-note">
          Organization setup and admin tasks live on{" "}
          <Link className="text-btn" to={rewriteNavRoute(slug, "/app/overview")}>
            Admin Overview
          </Link>
          . My Space is your personal profile and shortcuts.
        </p>
      ) : null}

      {workspace.personalProfileComplete === false && workspace.missingProfileFields?.length ? (
        <p className="myspace-profile-missing">
          Some required profile fields haven&apos;t been entered:{" "}
          <span className="setup-missing-analytics">
            {workspace.missingProfileFields.join(" · ")}
          </span>
          .{" "}
          <Link className="text-btn" to={rewriteNavRoute(slug, "/app/profile")}>
            Enter them on Profile
          </Link>
        </p>
      ) : null}

      {setup && seesSetup ? (
        <OrgSetupChecklist
          orgSlug={slug}
          progress={setup}
          onMarkAccessReviewed={
            permissions.includes("roles.manage") ? () => void markAccessReviewed() : undefined
          }
          accessReviewBusy={accessReviewBusy}
        />
      ) : null}

      {!setupInProgress && staff && workspace.stats ? (
        <section className="myspace-stats" aria-label="Organization snapshot">
          <div>
            <span>People</span>
            <strong>{workspace.stats.people}</strong>
          </div>
          <div>
            <span>Departments</span>
            <strong>{workspace.stats.departments}</strong>
          </div>
          <div>
            <span>Job roles</span>
            <strong>{workspace.stats.designations}</strong>
          </div>
        </section>
      ) : null}

      {!setupInProgress ? (
        <section className="myspace-access">
          <div className="myspace-access-head">
            <h2>Quick access</h2>
            <p>Shortcuts from your system access role — not job titles.</p>
          </div>
          {shortcuts.length ? (
            <ul className="myspace-grid">
              {shortcuts.map((item) => (
                <li key={item.id}>
                  <Link className="myspace-link" to={rewriteNavRoute(slug, item.to)}>
                    {SHORT_NAMES[item.id] || item.name}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="hint">Ask an administrator if you need access to more features.</p>
          )}
        </section>
      ) : null}
    </div>
  );
}
