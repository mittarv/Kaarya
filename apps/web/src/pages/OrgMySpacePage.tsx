import { useCallback, useEffect, useState } from "react";
import {
  Building2,
  CalendarDays,
  ClipboardList,
  Fingerprint,
  Gauge,
  LayoutDashboard,
  Settings,
  Shield,
  UserRound,
  Users,
  type LucideIcon,
} from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { orgSlugFromUser, readUser } from "../lib/auth";
import { rewriteNavRoute } from "../lib/org-routes";
import { ORG_DATA_EVENT } from "../lib/org-events";
import type { AttendanceRecord, MeAccess, OrgSetupProgress, PeopleOptions, Workspace } from "../lib/types";
import Callout from "../ui/Callout";
import OrgSetupChecklist from "../ui/OrgSetupChecklist";
import LoadingMark from "../ui/LoadingMark";
import Button from "../ui/Button";
import Select from "../ui/Select";

const SHORT_NAMES: Record<string, string> = {
  access_permissions: "Access & Permissions",
  people_directory: "People",
  org_structure: "Entity structure",
  leave_management: "Leave & Attendance",
  knowledge_base: "Entity Policies",
  announcements: "Announcements",
  team_attendance: "Attendance",
  payroll_admin: "Payroll",
  company_profile: "Entity",
  audit_trail: "Activity Log",
  org_settings: "Settings",
  admin_overview: "Dashboard",
  my_profile: "Profile",
};

const SHORTCUT_ICONS: Record<string, LucideIcon> = {
  access_permissions: Shield,
  people_directory: Users,
  org_structure: ClipboardList,
  leave_management: CalendarDays,
  knowledge_base: LayoutDashboard,
  announcements: ClipboardList,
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
    access?.navigation?.flatMap((item) =>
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
            {setupInProgress ? "Getting started" : operatorOnly ? "Entity admin" : "Welcome back"}
          </h1>
          {operatorOnly ? (
            <p className="hint">
              You can run this entity with full admin access. You are not on the employee roster
              until you onboard as an employee.
            </p>
          ) : null}
        </div>
      </header>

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

      {!operatorOnly && isEmployed ? <MySpaceAttendancePunchWidget /> : null}

      {!operatorOnly && isEmployed ? (
        <KnowledgeMySpaceAlerts slug={slug} permissions={permissions} />
      ) : null}

      {/* Exit / resignation entry points are temporarily hidden from My Space. */}
      {/* {isEmployed && !permissions.includes("exit.view") ? (
        <Callout
          title="Resignation & Exit"
          action={{
            label: "Open",
            to: rewriteNavRoute(slug, "/app/exit"),
          }}
        >
          Submit or track your resignation and exit status.
        </Callout>
      ) : null} */}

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

function KnowledgeMySpaceAlerts({ slug, permissions }: { slug: string; permissions: string[] }) {
  const canPolicies = permissions.includes("knowledge.view");
  const canAnnouncements = permissions.includes("announcements.view");
  const [pendingAcks, setPendingAcks] = useState(0);
  const [unread, setUnread] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        if (canPolicies) {
          const [list, mine] = await Promise.all([
            api<{
              success: true;
              data: Array<{
                currentVersionId: string | null;
                currentVersion?: { requiresAcknowledgement: boolean; status: string } | null;
                acknowledged?: boolean;
              }>;
            }>("/api/org/company-policies"),
            api<{
              success: true;
              data: Array<{ policyVersionId: string; status: string }>;
            }>("/api/org/company-policies/me/acknowledgements"),
          ]);
          if (cancelled) return;
          const acked = new Set(
            mine.data
              .filter((row) => row.status === "acknowledged")
              .map((row) => row.policyVersionId),
          );
          const pending = list.data.filter((policy) => {
            const version = policy.currentVersion;
            return (
              Boolean(policy.currentVersionId) &&
              version?.requiresAcknowledgement &&
              version.status === "published" &&
              !policy.acknowledged &&
              !acked.has(policy.currentVersionId!)
            );
          }).length;
          setPendingAcks(pending);
        }
        if (canAnnouncements) {
          const count = await api<{ success: true; data: { unread: number } }>(
            "/api/org/announcements/unread-count",
          );
          if (!cancelled) setUnread(count.data.unread);
        }
      } catch {
        /* My Space alerts are best-effort */
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [canPolicies, canAnnouncements]);

  if (!pendingAcks && !unread) return null;

  return (
    <section className="myspace-knowledge-alerts" aria-label="Company updates">
      {pendingAcks > 0 ? (
        <Callout
          title={`${pendingAcks} policy acknowledgement${pendingAcks === 1 ? "" : "s"} pending`}
          action={{
            label: "Review policies",
            to: rewriteNavRoute(slug, "/app/knowledge?tab=policies"),
          }}
        >
          Read each required policy and confirm you understand it.
        </Callout>
      ) : null}
      {unread > 0 ? (
        <Callout
          title={`${unread} unread announcement${unread === 1 ? "" : "s"}`}
          action={{
            label: "Open announcements",
            to: rewriteNavRoute(slug, "/app/announcements"),
          }}
        >
          Stay up to date with company notices targeted to you.
        </Callout>
      ) : null}
    </section>
  );
}

function MySpaceAttendancePunchWidget() {
  const { showError, showSuccess } = useAppSnackbar();
  const [busy, setBusy] = useState(false);
  const [todayRecord, setTodayRecord] = useState<AttendanceRecord | null>(null);

  const loadToday = useCallback(async () => {
    try {
      const todayIso = new Date().toISOString().slice(0, 10);
      const params = new URLSearchParams({
        perPage: "1",
        from: todayIso,
        to: todayIso,
      });
      const body = await api<{ success: true; data: AttendanceRecord[] }>(
        `/api/org/attendance/me?${params}`,
      );
      setTodayRecord(body.data[0] ?? null);
    } catch {
      /* best effort */
    }
  }, []);

  useEffect(() => {
    void loadToday();
  }, [loadToday]);

  const punch = async (action: "check_in" | "check_out") => {
    setBusy(true);
    try {
      const body = await api<{ success: true; data: AttendanceRecord }>(
        "/api/org/attendance/punch",
        {
          method: "POST",
          body: JSON.stringify({ action }),
        },
      );
      setTodayRecord(body.data);
      showSuccess(action === "check_out" ? "Checked out." : "Checked in.");
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not record attendance.");
    } finally {
      setBusy(false);
    }
  };

  const statusText = todayRecord?.checkOut
    ? `Checked in at ${new Date(todayRecord.checkIn!).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} · Checked out at ${new Date(todayRecord.checkOut).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`
    : todayRecord?.checkIn
      ? `Checked in at ${new Date(todayRecord.checkIn).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`
      : "Not checked in yet today.";

  return (
    <section className="card card-compact myspace-punch-card" aria-label="Daily attendance">
      <div className="section-head">
        <div className="section-head-copy">
          <h2>Daily attendance</h2>
          <p className="muted">{statusText}</p>
        </div>
        <div className="section-head-actions row-actions">
          <Button
            type="button"
            disabled={busy || Boolean(todayRecord?.checkIn)}
            onClick={() => void punch("check_in")}
          >
            {busy ? "Saving…" : "Check In"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={busy || !todayRecord?.checkIn || Boolean(todayRecord?.checkOut)}
            onClick={() => void punch("check_out")}
          >
            {busy ? "Saving…" : "Check Out"}
          </Button>
        </div>
      </div>
    </section>
  );
}
