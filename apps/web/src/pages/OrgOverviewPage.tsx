import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Shield,
  UserPlus,
  Users,
} from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { formatDmy } from "../lib/dates";
import { orgSlugFromUser, readUser } from "../lib/auth";
import { useAppSnackbar } from "../lib/app-snackbar";
import { orgPath } from "../lib/paths";
import { ORG_DATA_EVENT } from "../lib/org-events";
import { rewriteNavRoute } from "../lib/org-routes";
import {
  accessModuleEnabled,
  attendanceModuleEnabled,
  employeesModuleEnabled,
  leaveModuleEnabled,
} from "../lib/module-access";
import type { AdminOverview, OrgSetupProgress, Workspace } from "../lib/types";
import GuideModal from "../ui/GuideModal";
import LoadingMark from "../ui/LoadingMark";
import OrgSetupChecklist from "../ui/OrgSetupChecklist";

const DEPT_COLORS = [
  "#3d4fbf",
  "#6d7fe0",
  "#9aa6e8",
  "#7d8aa8",
  "#5c6b8a",
  "#3ecfb2",
  "#8b7cf6",
  "#c4b5fd",
];

const AVATAR_TONES = ["blue", "amber", "green", "violet", "teal", "rose"] as const;

const canSeeSetup = (permissions: string[]) =>
  permissions.some((permission) =>
    ["company.manage", "structure.manage", "roles.manage", "people.invite"].includes(permission),
  );

const readDismissedReminders = (orgId: string): Set<string> => {
  try {
    const raw = localStorage.getItem(`hrms-overview-reminders:${orgId}`);
    if (!raw) {
      return new Set();
    }
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? new Set(parsed.filter((id) => typeof id === "string"))
      : new Set();
  } catch {
    return new Set();
  }
};

const writeDismissedReminders = (orgId: string, ids: Set<string>) => {
  try {
    localStorage.setItem(`hrms-overview-reminders:${orgId}`, JSON.stringify([...ids]));
  } catch {
    /* ignore quota / private mode */
  }
};

const initialsFromName = (name: string) => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
  }
  return (parts[0] || name).slice(0, 2).toUpperCase() || "•";
};

const avatarTone = (name: string) => {
  const code = [...name].reduce((sum, char) => sum + char.charCodeAt(0), 0);
  return AVATAR_TONES[code % AVATAR_TONES.length] ?? "blue";
};

const welcomeDate = (value: Date) =>
  value.toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });

export default function OrgOverviewPage({ workspace }: { workspace: Workspace }) {
  const { showError } = useAppSnackbar();
  const slug = workspace.organization.slug || orgSlugFromUser(readUser()) || "";
  const permissions = workspace.permissions || [];
  const isOrgAdmin = workspace.role === "org_admin";
  const seesSetup = isOrgAdmin && canSeeSetup(permissions);
  const orgRoute = (href?: string) => (href && slug ? rewriteNavRoute(slug, href) : href);
  const [data, setData] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [setup, setSetup] = useState<OrgSetupProgress | null>(null);
  const [setupLoaded, setSetupLoaded] = useState(!seesSetup);
  const [setupOpen, setSetupOpen] = useState(true);
  const [dismissedReminders, setDismissedReminders] = useState(() =>
    readDismissedReminders(workspace.organization.id),
  );
  const [selectedDepartmentId, setSelectedDepartmentId] = useState<string | null>(null);
  const [joinersOpen, setJoinersOpen] = useState(false);
  const [visibleJoiners, setVisibleJoiners] = useState<number | null>(null);
  const joinersListRef = useRef<HTMLUListElement>(null);

  const load = useCallback(
    async ({ showLoader = true }: { showLoader?: boolean } = {}) => {
      if (showLoader) setLoading(true);
      setOverviewError(null);
      try {
        const body = await api<{ success: true; data: AdminOverview }>(
          "/api/org/dashboard/overview",
        );
        setData(body.data);
      } catch (err) {
        const message = err instanceof Error ? err.message : "Unable to load dashboard data.";
        setOverviewError(message);
        showError(message);
      } finally {
        if (showLoader) setLoading(false);
      }
    },
    [showError],
  );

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
    void load();
    void loadSetup();
  }, [load, loadSetup]);

  const joinerCount =
    data?.cards.newJoiners && data.cards.newJoiners.available
      ? data.cards.newJoiners.items.length
      : 0;
  useLayoutEffect(() => {
    const list = joinersListRef.current;
    if (!list || joinerCount === 0) {
      setVisibleJoiners(null);
      return;
    }
    const measure = () => {
      list.classList.add("is-measuring");
      const items = [...list.children] as HTMLElement[];
      const available = list.clientHeight;
      let used = 0;
      let fit = items.length;
      for (let index = 0; index < items.length; index += 1) {
        const height = items[index]?.offsetHeight ?? 0;
        if (used + height > available + 1) {
          fit = index;
          break;
        }
        used += height;
      }
      list.classList.remove("is-measuring");
      const next = fit < items.length ? Math.max(fit, 1) : null;
      setVisibleJoiners((current) => (current === next ? current : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    if (list.parentElement) observer.observe(list.parentElement);
    return () => observer.disconnect();
  }, [joinerCount, loading]);

  useEffect(() => {
    const refresh = () => {
      void load({ showLoader: false });
      void loadSetup();
    };
    window.addEventListener("focus", refresh);
    window.addEventListener(ORG_DATA_EVENT, refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener(ORG_DATA_EVENT, refresh);
    };
  }, [load, loadSetup]);

  const employeesOn = employeesModuleEnabled(workspace.modules);
  const leaveOn = leaveModuleEnabled(workspace.modules);
  const attendanceOn = attendanceModuleEnabled(workspace.modules);
  const accessOn = accessModuleEnabled(workspace.modules);

  const cards = data?.cards;
  const setupInProgress = seesSetup && setupLoaded && Boolean(setup && !setup.complete);
  const incompleteSteps = useMemo(
    () => (setup?.steps || []).filter((step) => !step.complete),
    [setup],
  );
  const visibleReminderSteps = useMemo(
    () =>
      incompleteSteps
        .filter((step) => {
          if (step.id === "access_reviewed" && !accessOn) return false;
          if (step.id === "non_admin_member" && !employeesOn) return false;
          return true;
        })
        .filter((step) => !dismissedReminders.has(step.id)),
    [incompleteSteps, dismissedReminders, accessOn, employeesOn],
  );
  const showSetupCard = setupInProgress && visibleReminderSteps.length > 0;
  const dismissReminder = (stepId: string) => {
    setDismissedReminders((current) => {
      const next = new Set(current);
      next.add(stepId);
      writeDismissedReminders(workspace.organization.id, next);
      return next;
    });
  };

  const users = cards?.totalUsers.available ? cards.totalUsers : null;
  const approvalsCard = cards?.pendingApprovals?.available ? cards.pendingApprovals : null;
  const leaveCard = cards?.onLeaveToday?.available ? cards.onLeaveToday : null;
  const joinersCard = cards?.newJoiners?.available ? cards.newJoiners : null;
  const departmentsCard = cards?.departments?.available ? cards.departments : null;

  const canSeeUsers = employeesOn && permissions.includes("people.read");
  const canSeeLeave = leaveOn && (canSeeUsers || permissions.includes("leave.approve"));
  const canSeeApprovals =
    (leaveOn && permissions.includes("leave.approve")) ||
    (attendanceOn && permissions.includes("attendance.approve")) ||
    (employeesOn && permissions.includes("documents.verify"));
  const showUsersCard = employeesOn && (Boolean(users) || canSeeUsers);
  const showLeaveCard = leaveOn && (Boolean(leaveCard) || canSeeLeave);
  const showApprovalsCard =
    (leaveOn || attendanceOn || (employeesOn && permissions.includes("documents.verify"))) &&
    (Boolean(approvalsCard) || canSeeApprovals);
  const showJoinersCard = employeesOn && (Boolean(joinersCard) || canSeeUsers);
  const showDepartments = employeesOn && (Boolean(departmentsCard) || canSeeUsers);

  const user = readUser();
  const fallbackName = [user?.firstName, user?.lastName]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(" ");
  const greeting = (data?.greetingName || "").trim();
  const welcomeName =
    (greeting.includes(" ") ? greeting : fallbackName || greeting || "there").trim() || "there";

  const quickActions = [
    employeesOn &&
    (permissions.includes("people.read") ||
      permissions.includes("people.invite") ||
      permissions.includes("people.edit"))
      ? {
          to: orgPath(slug, "people"),
          label: "People",
          icon: Users,
          tone: "blue" as const,
        }
      : null,
    (leaveOn || attendanceOn) &&
    ((leaveOn &&
      (permissions.includes("leave.approve") ||
        permissions.includes("leave.edit") ||
        permissions.includes("leave.adjust"))) ||
      (attendanceOn &&
        (permissions.includes("attendance.approve") ||
          permissions.includes("attendance.correct") ||
          permissions.includes("attendance.configure"))))
      ? {
          to: orgPath(slug, "leave"),
          label:
            attendanceOn && leaveOn ? "Leave & Attendance" : attendanceOn ? "Attendance" : "Leave",
          icon: CalendarDays,
          tone: "green" as const,
        }
      : null,
    accessOn && permissions.includes("roles.manage")
      ? {
          to: orgPath(slug, "access"),
          label: "Access & Permissions",
          icon: Shield,
          tone: "violet" as const,
        }
      : null,
    employeesOn && permissions.includes("people.invite")
      ? {
          to: `${orgPath(slug, "people")}?invite=1`,
          label: "Onboard Employee",
          icon: UserPlus,
          tone: "amber" as const,
        }
      : null,
  ].filter(
    (
      row,
    ): row is {
      to: string;
      label: string;
      icon: typeof Users;
      tone: "blue" | "green" | "violet" | "amber";
    } => Boolean(row),
  );

  const departmentItems = departmentsCard?.items ?? [];
  const selectedDepartment =
    departmentItems.find((item) => item.id === selectedDepartmentId) ?? null;

  return (
    <div className="overview-page">
      <header className="overview-page-head">
        <div className="overview-page-title-row">
          <div>
            <h1 className="dash-title">
              Welcome, <span className="dash-title-name">{welcomeName}</span>!
            </h1>
            <p className="overview-page-subtitle">
              Here&apos;s your workforce overview for today. Review employee activity, monitor
              pending approvals and get a quick view of your organisation.
            </p>
          </div>
          <p className="overview-page-date">{welcomeDate(new Date())}</p>
        </div>
      </header>

      {overviewError ? (
        <div className="overview-load-error" role="alert">
          <span>Overview data could not be loaded: {overviewError}</span>
          <button type="button" onClick={() => void load()}>
            Retry
          </button>
        </div>
      ) : null}

      {showSetupCard && setup ? (
        <section className={`overview-setup${setupOpen ? " is-open" : ""}`}>
          <div className="overview-setup-top">
            <button
              type="button"
              className="overview-setup-toggle"
              aria-expanded={setupOpen}
              onClick={() => setSetupOpen((open) => !open)}
            >
              <CheckCircle2 size={20} aria-hidden />
              <h2>Complete Entity setup</h2>
              <ChevronDown size={16} className="overview-setup-chevron" aria-hidden />
            </button>
          </div>
          <div className="overview-setup-body">
            <div className="overview-setup-body-inner">
              <OrgSetupChecklist
                orgSlug={slug}
                progress={setup}
                visibleSteps={visibleReminderSteps}
                onDismissStep={dismissReminder}
              />
            </div>
          </div>
        </section>
      ) : null}

      <section className="overview-metrics" aria-busy={loading}>
        {showUsersCard ? (
          <StatCard
            title="Total Employees"
            value={users?.total ?? null}
            loading={loading && !users}
            href={users?.href ? orgRoute(users.href) : orgPath(slug, "people")}
            tone="blue"
            icon={<Users size={16} />}
            support="Active employees"
          />
        ) : null}
        {showLeaveCard ? (
          <StatCard
            title="On Leave Today"
            value={leaveCard?.count ?? null}
            loading={loading && !leaveCard}
            href={leaveCard?.href ? orgRoute(leaveCard.href) : orgPath(slug, "leave")}
            tone="green"
            icon={<CalendarDays size={16} />}
            support="Employees on approved leave today"
          />
        ) : null}
        {showApprovalsCard ? (
          <StatCard
            title="Pending Approvals"
            value={approvalsCard?.count ?? null}
            loading={loading && !approvalsCard}
            href={approvalsCard?.href ? orgRoute(approvalsCard.href) : orgPath(slug, "approvals")}
            tone="amber"
            icon={<ClipboardList size={16} />}
            support="Requests awaiting review"
          />
        ) : null}
      </section>

      {quickActions.length ? (
        <section className="overview-split overview-quick-actions-row">
          {quickActions.length ? (
            <article className="overview-panel overview-quick-actions-panel">
              <div className="overview-panel-head">
                <h2>Quick Actions</h2>
              </div>
              <div className="overview-quick-grid">
                {quickActions.map((action) => {
                  const ActionIcon = action.icon;
                  return (
                    <Link key={action.label} className="overview-quick-link" to={action.to}>
                      <span className={`overview-quick-icon tone-${action.tone}`} aria-hidden>
                        <ActionIcon size={18} />
                      </span>
                      <span className="overview-quick-label">{action.label}</span>
                      <ChevronRight size={16} className="overview-quick-chevron" aria-hidden />
                    </Link>
                  );
                })}
              </div>
            </article>
          ) : null}
        </section>
      ) : null}

      {showJoinersCard || showDepartments ? (
        <section className="overview-split">
          {showJoinersCard ? (
            <article className="overview-panel overview-onboarding-panel">
              <div className="overview-panel-head">
                <div className="overview-panel-title">
                  <h2>New joiners this month</h2>
                  <span className="overview-count-badge">{joinersCard?.count ?? 0}</span>
                </div>
                {visibleJoiners !== null ? (
                  <button
                    type="button"
                    className="overview-view-all"
                    onClick={() => setJoinersOpen(true)}
                  >
                    View all <ArrowRight size={14} aria-hidden />
                  </button>
                ) : null}
              </div>
              {loading && !joinersCard ? (
                <LoadingMark label="Loading new joiners" />
              ) : joinersCard?.items.length ? (
                <ul
                  ref={joinersListRef}
                  className={`overview-onboard-list${visibleJoiners !== null ? " is-overflow" : ""}`}
                >
                  {joinersCard.items.map((person, index) => (
                    <JoinerRow
                      key={person.id}
                      person={person}
                      href={orgRoute(person.href)}
                      className={
                        visibleJoiners !== null && index >= visibleJoiners
                          ? "is-clipped"
                          : undefined
                      }
                    />
                  ))}
                </ul>
              ) : overviewError ? (
                <p className="hint">
                  New joiner records are unavailable until the overview data loads.
                </p>
              ) : (
                <div className="overview-joiners-empty">
                  <JoinersEmptyArt />
                  <h3>No new employees joined this month.</h3>
                  <p>When new employees join, they’ll appear here.</p>
                </div>
              )}
            </article>
          ) : null}

          {showDepartments ? (
            <article className="overview-panel overview-department-panel">
              <div className="overview-panel-head">
                <div>
                  <h2>Department Distribution</h2>
                  <p className="overview-panel-subtitle">Employee count by department</p>
                </div>
              </div>
              {loading && !departmentsCard ? (
                <LoadingMark label="Loading departments" />
              ) : departmentItems.length ? (
                <DepartmentChart
                  total={departmentsCard?.total ?? 0}
                  items={departmentItems}
                  selectedId={selectedDepartment?.id ?? null}
                  onSelect={(id) =>
                    setSelectedDepartmentId((current) => (current === id ? null : id))
                  }
                />
              ) : (
                <p className="hint">
                  {overviewError
                    ? "Department data could not be loaded."
                    : "No department data yet."}
                </p>
              )}
            </article>
          ) : null}
        </section>
      ) : null}

      {joinersOpen && joinersCard?.items.length ? (
        <GuideModal
          title="New joiners this month"
          className="overview-joiners-modal"
          confirmLabel={null}
          onClose={() => setJoinersOpen(false)}
        >
          <ul className="overview-onboard-list overview-joiners-modal-list">
            {joinersCard.items.map((person) => (
              <JoinerRow key={person.id} person={person} href={orgRoute(person.href)} />
            ))}
          </ul>
        </GuideModal>
      ) : null}
    </div>
  );
}

function JoinersEmptyArt() {
  return (
    <svg className="overview-joiners-art" viewBox="0 0 280 150" fill="none" aria-hidden="true">
      <ellipse cx="132" cy="88" rx="88" ry="56" fill="#EEF1FB" />
      <path d="M54 132h156" stroke="#E3E8F4" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M58 130c-1-18 12-24 20-12-9 1-16 7-20 12Z" fill="#C7CEE6" />
      <path d="M72 134c7-15 20-13 17 3-9-1-15 0-17-3Z" fill="#B4C0DC" />
      <path d="M188 126c3-20 18-22 22-6-11 0-18 4-22 6Z" fill="#C9D1E8" />
      <path d="M202 134c9-17 24-13 17 5-9-2-15 0-17-5Z" fill="#B7C3DE" />
      <rect x="98" y="40" width="70" height="92" rx="12" fill="#F8F9FE" stroke="#E3E8F6" />
      <rect x="123" y="30" width="20" height="16" rx="5" fill="#5C6FE0" />
      <circle cx="133" cy="34.5" r="2.6" fill="#EEF1FB" />
      <rect x="111" y="54" width="44" height="36" rx="8" fill="#EEF1FC" />
      <circle cx="133" cy="66" r="7" fill="#8D9BE6" />
      <path d="M117 88c2.2-10 8-14 16-14s13.8 4 16 14" fill="#8D9BE6" />
      <rect x="111" y="100" width="44" height="5" rx="2.5" fill="#E3E8F6" />
      <rect x="111" y="110" width="30" height="5" rx="2.5" fill="#E7EBF8" />
      <path d="M78 50l7-12" stroke="#D4DAEE" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M90 42l3-10" stroke="#D4DAEE" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M84 60l10-2" stroke="#D4DAEE" strokeWidth="2.2" strokeLinecap="round" />
      <path
        d="M170 50c20-10 32 10 52-8"
        stroke="#C9D0E6"
        strokeWidth="1.6"
        strokeDasharray="3 4"
        strokeLinecap="round"
      />
      <path d="M220 30l30-12-20 28 7-14Z" fill="#7E90E8" />
      <path d="M230 32l12 5" stroke="#F4F6FD" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function JoinerRow({
  person,
  href,
  className,
}: {
  person: { name: string; title: string; joinedOn: string; href: string };
  href?: string;
  className?: string;
}) {
  return (
    <li className={className}>
      <Link className="overview-onboard-row" to={href || person.href}>
        <span className={`overview-person-avatar tone-${avatarTone(person.name)}`} aria-hidden>
          {initialsFromName(person.name)}
        </span>
        <div className="overview-onboard-copy">
          <div className="overview-onboard-line">
            <p className="overview-person-name">{person.name}</p>
            <time dateTime={person.joinedOn}>{formatDmy(person.joinedOn)}</time>
          </div>
          {person.title ? <p className="overview-person-meta">{person.title}</p> : null}
        </div>
      </Link>
    </li>
  );
}

function StatCard({
  title,
  value,
  support,
  href,
  loading,
  tone,
  icon,
}: {
  title: string;
  value: number | null;
  support: string;
  href?: string;
  loading: boolean;
  tone: "blue" | "green" | "amber" | "violet";
  icon: React.ReactNode;
}) {
  const body = (
    <>
      <span className={`overview-stat-icon tone-${tone}`} aria-hidden>
        {icon}
      </span>
      <span className="overview-stat-copy">
        <span className="overview-stat-label">{title}</span>
        {loading ? (
          <span className="overview-skeleton" aria-hidden>
            <span />
          </span>
        ) : (
          <strong className="overview-stat-value">
            {value === null ? "—" : value.toLocaleString()}
          </strong>
        )}
        <span className="overview-stat-support">{support}</span>
      </span>
      {href ? <ArrowRight size={16} className="overview-stat-arrow" aria-hidden /> : null}
    </>
  );

  if (href) {
    return (
      <Link className="overview-stat-card" to={href}>
        {body}
      </Link>
    );
  }
  return <article className="overview-stat-card">{body}</article>;
}

function DepartmentChart({
  total,
  items,
  selectedId,
  onSelect,
}: {
  total: number;
  items: Array<{ id: string; name: string; count: number }>;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const radius = 42;
  const circumference = 2 * Math.PI * radius;
  const gap = items.length > 1 ? 4 : 0;
  let cursor = 0;
  const segments = items.map((item, index) => {
    const share = total > 0 ? (item.count / total) * circumference : 0;
    const length = Math.max(0, share - gap);
    const segment = {
      ...item,
      color: DEPT_COLORS[index % DEPT_COLORS.length] ?? DEPT_COLORS[0]!,
      length,
      offset: cursor,
    };
    cursor += share;
    return segment;
  });
  const selected = segments.find((item) => item.id === selectedId) ?? null;
  const centerValue = selected ? selected.count : total;
  const centerLabel = selected ? selected.name : "Employees";

  return (
    <div className="overview-dept">
      <div className="overview-donut-wrap">
        <svg
          className={`overview-donut${selectedId ? " is-filtered" : ""}`}
          viewBox="0 0 120 120"
          aria-hidden
        >
          <circle className="overview-donut-track" cx="60" cy="60" r={radius} />
          {segments.map((segment) => {
            const hidden = Boolean(selectedId) && selectedId !== segment.id;
            return (
              <circle
                key={segment.id}
                cx="60"
                cy="60"
                r={radius}
                stroke={hidden ? "transparent" : segment.color}
                strokeDasharray={`${segment.length} ${circumference}`}
                strokeDashoffset={-segment.offset}
              />
            );
          })}
        </svg>
        <div className="overview-donut-center">
          <strong>{centerValue.toLocaleString()}</strong>
          <span>{centerLabel}</span>
        </div>
      </div>
      <ul className="overview-dept-legend">
        {segments.map((segment) => {
          const active = selectedId === segment.id;
          const dimmed = Boolean(selectedId) && !active;
          return (
            <li key={segment.id}>
              <button
                type="button"
                className={`overview-dept-legend-btn${active ? " is-active" : ""}${dimmed ? " is-dimmed" : ""}`}
                aria-pressed={active}
                onClick={() => onSelect(segment.id)}
              >
                <span
                  className="overview-dept-swatch"
                  style={{ background: segment.color }}
                  aria-hidden
                />
                <span className="overview-dept-name">{segment.name}</span>
                <span className="overview-dept-count">{segment.count.toLocaleString()}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
