import { useCallback, useEffect, useState } from "react";
import {
  Building2,
  CalendarDays,
  ClipboardList,
  Fingerprint,
  Gauge,
  Info,
  LayoutDashboard,
  Settings,
  Shield,
  UserRound,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { api } from "../lib/api";
import { orgSlugFromUser, readUser } from "../lib/auth";
import { rewriteNavRoute } from "../lib/org-routes";
import { ORG_DATA_EVENT } from "../lib/org-events";
import type { MeAccess, OrgSetupProgress, PeopleOptions, Workspace } from "../lib/types";
import Callout from "../ui/Callout";
import OrgSetupChecklist from "../ui/OrgSetupChecklist";
import LoadingMark from "../ui/LoadingMark";
import Button from "../ui/Button";
import Select from "../ui/Select";

const SHORT_NAMES: Record<string, string> = {
  access_permissions: "UAM",
  people_directory: "Employee Management",
  org_structure: "Entity structure",
  leave_management: "Leaves and Attendance",
  knowledge_base: "Policies",
  team_attendance: "Attendance",
  payroll_admin: "Payroll",
  company_profile: "Entity",
  audit_trail: "Audit",
  org_settings: "Settings",
  admin_overview: "Overview",
  my_profile: "Profile",
};

const SHORTCUT_ICONS: Record<string, LucideIcon> = {
  access_permissions: Shield,
  people_directory: Users,
  org_structure: ClipboardList,
  leave_management: CalendarDays,
  knowledge_base: LayoutDashboard,
  team_attendance: CalendarDays,
  payroll_admin: LayoutDashboard,
  company_profile: Building2,
  audit_trail: Fingerprint,
  org_settings: Settings,
  admin_overview: Gauge,
  my_profile: UserRound,
};

export default function OrgMySpacePage({
  workspace,
  onEmploymentChange,
}: {
  workspace: Workspace;
  onEmploymentChange?: () => void;
}) {
  const location = useLocation();
  const slug = workspace.organization.slug || orgSlugFromUser(readUser()) || "";
  const access: MeAccess | undefined = workspace.access;
  const permissions = workspace.permissions || [];
  const isOrgAdmin = workspace.role === "org_admin";
  const isEmployed = workspace.isEmployed !== false;
  const operatorOnly = isOrgAdmin && !isEmployed;
  // Setup alerts belong on Admin Overview only — never on employee My Space.
  const seesSetup = false;
  const [setup, setSetup] = useState<OrgSetupProgress | null>(null);
  const [setupLoaded, setSetupLoaded] = useState(!seesSetup);
  const [adminNoteOpen, setAdminNoteOpen] = useState(true);
  const [options, setOptions] = useState<PeopleOptions | null>(null);
  const [departmentId, setDepartmentId] = useState("");
  const [designationId, setDesignationId] = useState("");
  const [onboarding, setOnboarding] = useState(false);
  const [onboardError, setOnboardError] = useState<string | null>(null);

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

  useEffect(() => {
    const refresh = () => void loadSetup();
    window.addEventListener(ORG_DATA_EVENT, refresh);
    return () => window.removeEventListener(ORG_DATA_EVENT, refresh);
  }, [loadSetup]);

  useEffect(() => {
    if (!operatorOnly) return;
    let cancelled = false;
    void api<{ success: true; data: PeopleOptions }>("/api/org/employees/options")
      .then((body) => {
        if (cancelled) return;
        setOptions(body.data);
        const firstDept = body.data.departments[0]?.id || "";
        setDepartmentId(firstDept);
        const firstRole = body.data.designations.find((row) => row.departmentId === firstDept);
        setDesignationId(firstRole?.id || "");
      })
      .catch(() => {
        if (!cancelled) setOptions(null);
      });
    return () => {
      cancelled = true;
    };
  }, [operatorOnly]);

  const shortcuts =
    access?.navigation.flatMap((item) =>
      item.id === "my_space"
        ? (item.children ?? [])
        : item.children?.length
          ? item.children
          : [{ id: item.id, name: item.name, to: item.to }],
    ) ?? [];
  const staff = permissions.some(
    (permission) => permission !== "space.view" && !permission.startsWith("space."),
  );
  const setupPending = seesSetup && !setupLoaded;
  const setupInProgress = seesSetup && setupLoaded && Boolean(setup && !setup.complete);
  const rolesForDepartment = (options?.designations || []).filter(
    (row) => !departmentId || row.departmentId === departmentId,
  );

  const onboardAsEmployee = async () => {
    if (!designationId) {
      setOnboardError("Select a job title to join the employee roster.");
      return;
    }
    setOnboarding(true);
    setOnboardError(null);
    try {
      await api("/api/org/me/employment", {
        method: "POST",
        body: JSON.stringify({
          departmentId: departmentId || null,
          designationId,
        }),
      });
      onEmploymentChange?.();
      window.dispatchEvent(new Event(ORG_DATA_EVENT));
    } catch (err) {
      setOnboardError(err instanceof Error ? err.message : "Could not complete onboarding.");
    } finally {
      setOnboarding(false);
    }
  };

  if (setupPending) {
    return <LoadingMark label="Loading Mitt Arv…" fullPage showText />;
  }

  return (
    <div className="myspace">
      <header className="myspace-head">
        <div>
          <h1>
            {setupInProgress
              ? "Getting started"
              : operatorOnly
                ? "Organization admin"
                : "Welcome back"}
          </h1>
          {operatorOnly ? (
            <p className="hint">
              You can run this entity with full admin access. You are not on the employee roster
              until you onboard as an employee.
            </p>
          ) : null}
        </div>
      </header>

      {isOrgAdmin && isEmployed && adminNoteOpen ? (
        <p className="myspace-admin-note">
          <Info size={18} strokeWidth={2.2} aria-hidden />
          <span>
            Entity setup and admin tasks live on{" "}
            <Link className="text-btn" to={rewriteNavRoute(slug, "/app/overview")}>
              Admin Overview
            </Link>
            . My Space is your personal profile and shortcuts.
          </span>
          <button
            type="button"
            className="myspace-admin-note-close"
            aria-label="Dismiss"
            onClick={() => setAdminNoteOpen(false)}
          >
            <X size={14} strokeWidth={2.2} aria-hidden />
          </button>
        </p>
      ) : null}

      {operatorOnly ? (
        <section className="myspace-onboard" aria-label="Employee onboarding">
          <Callout title="Onboard as an employee" tone="info" dismissible={false}>
            Keep your admin access, and join the people directory so personal HR features (profile,
            resignation, and self-service) become available.
          </Callout>
          {options && (options.departments.length || options.designations.length) ? (
            <div className="myspace-onboard-form">
              <label>
                <span>Department</span>
                <Select
                  value={departmentId}
                  onChange={(value) => {
                    setDepartmentId(value);
                    const nextRole = (options.designations || []).find(
                      (row) => row.departmentId === value,
                    );
                    setDesignationId(nextRole?.id || "");
                  }}
                  options={[
                    { value: "", label: "Select department" },
                    ...options.departments.map((row) => ({ value: row.id, label: row.name })),
                  ]}
                />
              </label>
              <label>
                <span>Job title</span>
                <Select
                  value={designationId}
                  onChange={setDesignationId}
                  options={[
                    { value: "", label: "Select job title" },
                    ...rolesForDepartment.map((row) => ({ value: row.id, label: row.name })),
                  ]}
                />
              </label>
              {onboardError ? <p className="field-error">{onboardError}</p> : null}
              <Button type="button" onClick={() => void onboardAsEmployee()} disabled={onboarding}>
                {onboarding ? "Onboarding…" : "Onboard as employee"}
              </Button>
            </div>
          ) : (
            <p className="hint">
              Add a department and job title under{" "}
              <Link className="text-btn" to={rewriteNavRoute(slug, "/app/structure")}>
                Entity structure
              </Link>{" "}
              first, then return here to join the roster.
            </p>
          )}
        </section>
      ) : null}

      {!operatorOnly &&
      workspace.personalProfileComplete === false &&
      workspace.missingProfileFields?.length ? (
        <Callout
          title="Complete your profile"
          action={{
            label: "Open Profile",
            to: rewriteNavRoute(slug, "/app/profile"),
          }}
        >
          A few required details are still empty.
        </Callout>
      ) : null}

      {isEmployed && !permissions.includes("exit.view") ? (
        <Callout
          title="Resignation & Exit"
          action={{
            label: "Open",
            to: rewriteNavRoute(slug, "/app/exit"),
          }}
        >
          Submit or track your resignation and exit status.
        </Callout>
      ) : null}

      {setup && seesSetup ? (
        <OrgSetupChecklist
          orgSlug={slug}
          progress={setup}
          visibleSteps={setup.steps.filter((step) => !step.complete)}
          onDismissStep={() => undefined}
        />
      ) : null}

      {!setupInProgress && staff && workspace.stats ? (
        <section className="myspace-stats" aria-label="Entity snapshot">
          <article>
            <span className="myspace-stat-icon" aria-hidden>
              <Users size={20} strokeWidth={2.1} />
            </span>
            <div>
              <span>People</span>
              <strong>{workspace.stats.people}</strong>
            </div>
          </article>
          <article>
            <span className="myspace-stat-icon" aria-hidden>
              <Building2 size={20} strokeWidth={2.1} />
            </span>
            <div>
              <span>Departments</span>
              <strong>{workspace.stats.departments}</strong>
            </div>
          </article>
          <article>
            <span className="myspace-stat-icon" aria-hidden>
              <ClipboardList size={20} strokeWidth={2.1} />
            </span>
            <div>
              <span>Job titles</span>
              <strong>{workspace.stats.designations}</strong>
            </div>
          </article>
        </section>
      ) : null}

      {!setupInProgress ? (
        <section className="myspace-access">
          <div className="myspace-access-head">
            <h2>Quick access</h2>
            <p>
              {operatorOnly
                ? "Admin and operations shortcuts. Personal employee tools appear after you onboard."
                : "Shortcuts from your system access role — not job titles."}
            </p>
          </div>
          {shortcuts.length ? (
            <ul className="myspace-grid">
              {shortcuts.map((item) => {
                const Icon = SHORTCUT_ICONS[item.id] || LayoutDashboard;
                return (
                  <li key={item.id}>
                    <Link className="myspace-link" to={rewriteNavRoute(slug, item.to)}>
                      <span className="myspace-link-icon" aria-hidden>
                        <Icon size={18} strokeWidth={2.1} />
                      </span>
                      <span className="myspace-link-label">
                        {SHORT_NAMES[item.id] || item.name}
                      </span>
                      <span className="myspace-link-arrow" aria-hidden>
                        →
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="hint">Ask an administrator if you need access to more features.</p>
          )}
        </section>
      ) : null}
    </div>
  );
}
