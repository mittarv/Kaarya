import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { useSearchParams } from "react-router-dom";
import {
  Calendar,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Grid2X2,
  Info,
  List,
  Trophy,
  Vote,
  X,
} from "lucide-react";
import { createPortal } from "react-dom";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import {
  awardLabel,
  citationCheck,
  formatDate,
  formatDateTime,
  phaseSteps,
  timeLeft,
  type MyRewardsDashboard,
  type RewardBallot,
  type RewardCandidate,
  type RewardCycle,
  type RewardPerson,
  type RewardPhase,
} from "../lib/rewards";
import Button from "../ui/Button";
import PagedTable from "../ui/PagedTable";
import ConfirmDialog from "../ui/ConfirmDialog";
import FormModal from "../ui/FormModal";
import LoadingMark from "../ui/LoadingMark";
import { PersonAvatar } from "../ui/PersonAvatar";
import Select from "../ui/Select";
import { RewardStepMark } from "../ui/RewardMarks";
import AwardCategoryBadge from "../ui/AwardCategoryBadge";

type Tab = "winners" | "nominations" | "voting" | "awards" | "received";
type WinnersView = "grid" | "list";

export function WinnersTabIcon({ size = 18 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M5 3H15V8.5C15 11.26 12.76 13.5 10 13.5C7.24 13.5 5 11.26 5 8.5V3Z" />
      <path d="M5 5H3.5C2.67 5 2 5.67 2 6.5C2 7.88 3.12 9 4.5 9H5" />
      <path d="M15 5H16.5C17.33 5 18 5.67 18 6.5C18 7.88 16.88 9 15.5 9H15" />
      <path d="M10 13.5V16" />
      <path d="M7 16H13" />
    </svg>
  );
}

export function NominationsTabIcon({ size = 18 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}

export function VotingTabIcon({ size = 18 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <rect width="18" height="18" x="3" y="3" rx="3" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  );
}

function MyAwardTabIcon({ size = 18 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
    </svg>
  );
}

const TABS: Array<{
  id: Tab;
  label: string;
  icon: (props: {
    size?: number;
    className?: string;
    "aria-hidden"?: boolean;
  }) => React.JSX.Element;
}> = [
  { id: "winners", label: "Winners", icon: WinnersTabIcon },
  { id: "nominations", label: "Nominations", icon: NominationsTabIcon },
  { id: "voting", label: "Voting", icon: VotingTabIcon },
  { id: "awards", label: "My Award", icon: MyAwardTabIcon },
];

const isTab = (value: string | null): value is Tab =>
  TABS.some((tab) => tab.id === value) || value === "received";

const errorText = (err: unknown, fallback: string) =>
  err instanceof Error && err.message ? err.message : fallback;

export function RewardPersonChip({
  person,
  note,
  size = "sm",
}: {
  person: RewardPerson | null;
  note?: string | null;
  size?: "sm" | "md" | "lg";
}) {
  const [first, ...rest] = (person?.name ?? "Former member").split(" ");
  return (
    <span className="rr-person">
      <PersonAvatar
        firstName={first}
        lastName={rest.join(" ")}
        avatarUrl={person?.avatarUrl}
        size={size}
      />
      <span className="rr-person-text">
        <strong>{person?.name ?? "Former member"}</strong>
        {note !== null ? (
          <small>
            {note ?? ([person?.designation, person?.department].filter(Boolean).join(" · ") || "")}
          </small>
        ) : null}
      </span>
    </span>
  );
}

export function NoWinnersEmpty({ message, detail }: { message: string; detail?: string }) {
  return (
    <div className="rr-no-winners-empty" role="status">
      <img src="/rewards-no-winners.svg" alt="" width="239" height="121" />
      <p>{message}</p>
      {detail ? <p className="rr-empty-detail">{detail}</p> : null}
    </div>
  );
}

function RewardSpot({
  src,
  title,
  detail,
  action,
  className = "",
}: {
  src: string;
  title?: string;
  detail?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`rr-spot${action ? " has-action" : ""} ${className}`.trim()} role="status">
      <img src={src} alt="" width="280" height="161" />
      {title || detail ? (
        <div className="rr-spot-copy">
          {title ? <p className="rr-spot-title">{title}</p> : null}
          {detail ? <p className="rr-empty-detail">{detail}</p> : null}
        </div>
      ) : null}
      {action ? <div className="rr-spot-action">{action}</div> : null}
    </div>
  );
}

const nominationsEmptyCopy = (
  phase: RewardPhase | null,
): { title: string; description: string } => {
  if (phase === "nomination") {
    return {
      title: "You haven't nominated anyone yet.",
      description: "Take a moment to recognize a colleague who went above and beyond.",
    };
  }
  if (phase === "review") {
    return {
      title: "Nominations are under review.",
      description: "Submitted nominations are currently being reviewed.",
    };
  }
  if (phase === "voting" || phase === "closed") {
    return {
      title: "Nominations are closed.",
      description: "The nomination period has ended for this cycle.",
    };
  }
  return {
    title: "Nominations are not open.",
    description: "You can nominate a colleague once the next nomination phase begins.",
  };
};

function NominationsEmptyState({
  phase,
  canNominate,
  onNominate,
}: {
  phase: RewardPhase | null;
  canNominate: boolean;
  onNominate: () => void;
}) {
  const copy = nominationsEmptyCopy(phase);
  return (
    <div
      className={`rr-spot rr-nominations-empty-state${canNominate ? " has-action" : ""}`}
      role="status"
    >
      <img src="/rewards-nominate.png" alt="" width="280" height="161" />
      <div className="rr-spot-copy">
        <p className="rr-spot-title">{copy.title}</p>
        <p className="rr-empty-detail">{copy.description}</p>
      </div>
      {canNominate ? (
        <div className="rr-spot-action">
          <Button type="button" className="rr-nominate-btn" onClick={onNominate}>
            Nominate a colleague
          </Button>
        </div>
      ) : null}
    </div>
  );
}

const monthOf = (label: string) => label.replace(/\s+\d{4}$/, "") || label;

const countdownValue = (iso: string | null) => {
  const left = timeLeft(iso);
  if (!left || left === "closing now") return "Now";
  if (left.startsWith("closes in ")) return left.slice("closes in ".length);
  if (left.startsWith("closes ")) return left.slice("closes ".length);
  return left;
};

export function RewardStepper({
  cycle,
  compact = false,
  numbered = false,
}: {
  cycle: RewardCycle;
  compact?: boolean;
  numbered?: boolean;
}) {
  const steps = phaseSteps(cycle);
  const nomination = steps[0]!;
  const nominationState = cycle.phase === "review" ? "current" : nomination.state;
  const votingState =
    cycle.endedWithoutWinners && !cycle.votingClosedAt
      ? "skipped"
      : cycle.phase === "voting"
        ? "current"
        : (cycle.phase === "closed" || cycle.phase === "announced") && cycle.votingClosedAt
          ? "done"
          : "upcoming";
  const winnersState = cycle.endedWithoutWinners
    ? "skipped"
    : cycle.phase === "announced"
      ? "done"
      : cycle.phase === "closed"
        ? "current"
        : "upcoming";
  const milestones = [
    {
      label: "Nominations",
      state: nominationState,
      detail:
        nominationState === "current"
          ? cycle.phase === "review"
            ? "Under HR review"
            : `Open until ${formatDate(cycle.nominationClosesAt)}`
          : cycle.nominationClosedAt
            ? `Closed ${formatDate(cycle.nominationClosedAt)}`
            : `Opens ${formatDate(cycle.nominationOpenedAt)}`,
    },
    {
      label: "Voting",
      state: votingState,
      detail:
        votingState === "current"
          ? `Closes ${formatDate(cycle.votingClosesAt)}`
          : votingState === "done" && cycle.votingClosedAt
            ? `Closed ${formatDate(cycle.votingClosedAt)}`
            : votingState === "skipped"
              ? "No voting this month"
              : cycle.votingOpenedAt
                ? `Opened ${formatDate(cycle.votingOpenedAt)}`
                : cycle.phase === "review"
                  ? "After HR review"
                  : "After nominations",
    },
    {
      label: "Winners",
      state: winnersState,
      detail:
        winnersState === "done"
          ? `Announced ${formatDate(cycle.announcedAt)}`
          : winnersState === "current"
            ? "Ready to announce"
            : winnersState === "skipped"
              ? "No winners this month"
              : "After voting",
    },
  ];
  if (numbered) {
    const shown = milestones.map((step, index) =>
      index === milestones.length - 1 &&
      step.state === "done" &&
      cycle.phase === "announced" &&
      !cycle.endedWithoutWinners
        ? { ...step, state: "current" as const }
        : step,
    );
    return (
      <ol className="rr-stepper is-numbered" aria-label="Program progress">
        {shown.map((step, index) => (
          <li key={step.label} className={`rr-step is-${step.state}`}>
            <span className="rr-step-marker" aria-hidden>
              {step.state === "done" ? (
                <Check size={16} />
              ) : step.state === "current" ? null : (
                index + 1
              )}
            </span>
            <span className="rr-step-label">{step.label}</span>
          </li>
        ))}
      </ol>
    );
  }
  return (
    <ol className={`rr-stepper${compact ? " is-compact" : ""}`} aria-label="Program progress">
      {milestones.map((step, index) => (
        <li key={step.label} className={`rr-step is-${step.state}`}>
          <span className="rr-step-icon" aria-hidden>
            <RewardStepMark index={index} />
          </span>
          <span className="rr-step-text">
            <strong>{step.label}</strong>
            <small>{step.detail}</small>
          </span>
        </li>
      ))}
    </ol>
  );
}

function NominationsStageIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 20 20"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden
    >
      <path
        d="M5 16C5 13.7909 6.79086 12 9 12C11.2091 12 13 13.7909 13 16"
        stroke="#FFFFFF"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <circle cx="9" cy="7" r="3" stroke="#FFFFFF" strokeWidth="1.8" />
      <path
        d="M13.5 12.5C14.8 13 15.5 14.2 15.5 16"
        stroke="#FFFFFF"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <circle cx="14" cy="6.5" r="2.2" stroke="#FFFFFF" strokeWidth="1.6" />
    </svg>
  );
}

function VotingStageIcon() {
  return (
    <svg
      width="22"
      height="17"
      viewBox="0 0 22 17"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden
      style={{ width: "21.6px", height: "16.8px" }}
    >
      <rect x="0.8" y="0.8" width="20" height="15" rx="3" stroke="#FFFFFF" strokeWidth="1.6" />
      <path
        d="M6 8.5L9.5 11.5L15.5 5.5"
        stroke="#FFFFFF"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function WinnersStageIcon() {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden
    >
      <path
        d="M7 4H17V9.5C17 12.2614 14.7614 14.5 12 14.5C9.23858 14.5 7 12.2614 7 9.5V4Z"
        fill="#FFFFFF"
      />
      <path
        d="M7 5.5H4.5C3.67157 5.5 3 6.17157 3 7V8C3 9.65685 4.34315 11 6 11H7V5.5Z"
        fill="#FFFFFF"
      />
      <path
        d="M17 5.5H19.5C20.3284 5.5 21 6.17157 21 7V8C21 9.65685 19.6569 11 18 11H17V5.5Z"
        fill="#FFFFFF"
      />
      <path d="M10.5 14.5V17.5H8V19.5H16V17.5H13.5V14.5" fill="#FFFFFF" />
    </svg>
  );
}

export function RecognitionCycleProgress({
  nominationsStatus = "Completed",
  votingStatus = "Completed",
  winnersStatus = "Completed",
  cyclePhase,
}: {
  nominationsStatus?: string;
  votingStatus?: string;
  winnersStatus?: string;
  cyclePhase?: "nomination" | "review" | "voting" | "closed" | "announced";
}) {
  // Derive which stage is currently active based on the cycle phase
  const activeStage: "nominations" | "voting" | "winners" | null =
    cyclePhase === "nomination" || cyclePhase === "review"
      ? "nominations"
      : cyclePhase === "voting"
        ? "voting"
        : cyclePhase === "closed"
          ? "winners"
          : null; // "announced" or undefined → all done, none active

  const stageClass = (stage: "nominations" | "voting" | "winners") => {
    if (activeStage === stage) return " is-active";
    if (activeStage === null) return " is-completed"; // cycle fully done
    if (
      (stage === "nominations" && activeStage !== "nominations") ||
      (stage === "voting" && activeStage === "winners")
    )
      return " is-completed";
    return " is-upcoming";
  };

  return (
    <div
      className="rr-cycle-progress rr-recognition-cycle-progress"
      aria-label="Recognition cycle progress"
      data-figma="Recognition cycle progress"
    >
      {/* Nominations stage - Frame 427320126 */}
      <div
        className={`rr-cycle-stage rr-nominations-stage${stageClass("nominations")}`}
        aria-label="Nominations stage"
        data-figma="Nominations stage"
      >
        <div className="rr-stage-marker" data-figma="Stage marker">
          <NominationsStageIcon />
        </div>
        <div className="rr-stage-text rr-nominations-text" data-figma="Frame 427320126">
          <span className="rr-stage-name">Nominations</span>
          <span className="rr-stage-state">{nominationsStatus}</span>
        </div>
      </div>

      {/* Stage connector */}
      <div className="rr-stage-connector" aria-hidden data-figma="Stage connector" />

      {/* Voting stage - Frame 427320127 */}
      <div
        className={`rr-cycle-stage rr-voting-stage${stageClass("voting")}`}
        aria-label="Voting stage"
        data-figma="Frame 427320127"
      >
        <div className="rr-stage-marker" data-figma="Stage marker">
          <VotingStageIcon />
        </div>
        <div className="rr-stage-text rr-voting-text">
          <span className="rr-stage-name">Voting</span>
          <span className="rr-stage-state">{votingStatus}</span>
        </div>
      </div>

      {/* Stage connector */}
      <div className="rr-stage-connector" aria-hidden data-figma="Stage connector" />

      {/* Winners stage - Cycle stage */}
      <div
        className={`rr-cycle-stage rr-winners-stage${stageClass("winners")}`}
        aria-label="Winners stage"
        data-figma="Cycle stage"
      >
        <div className="rr-stage-marker" data-figma="Stage marker">
          <WinnersStageIcon />
        </div>
        <div className="rr-stage-text rr-winners-text">
          <span className="rr-stage-name">Winners</span>
          <span className="rr-stage-state">{winnersStatus}</span>
        </div>
      </div>
    </div>
  );
}

function AnnouncementCycleCard({
  cycle,
}: {
  cycle: MyRewardsDashboard["winners"][number]["cycle"];
}) {
  return (
    <section
      className="rr-card rr-cycle-card rr-cycle-announced rr-monthly-nomination-cycle"
      aria-labelledby="rr-current-title"
      data-figma="Monthly nomination cycle"
    >
      <div className="rr-cycle-intro">
        <div
          className="rr-cycle-copy rr-recognition-message-container"
          data-figma="Frame 427319487"
        >
          <div className="rr-announcement-badge" data-figma="Open status">
            <span className="rr-badge-dot" aria-hidden />
            <span>WINNERS ANNOUNCED · {cycle.label.toUpperCase()}</span>
          </div>
          <h2 id="rr-current-title" className="rr-invitation-title" data-figma="Invitation title">
            Congratulations to {monthOf(cycle.label)}&apos;s winners!
          </h2>
          <p className="rr-cycle-lead">
            Thank you to everyone who nominated and voted. Here are the colleagues your team chose
            to recognize this month.
          </p>
        </div>
        <aside
          className="rr-deadline-card is-complete"
          aria-label="Winners announcement"
          data-figma="Nomination deadline"
        >
          <small>{cycle.label.toUpperCase()}</small>
          <strong>Completed</strong>
        </aside>
      </div>
      <RecognitionCycleProgress
        nominationsStatus="Completed"
        votingStatus="Completed"
        winnersStatus="Completed"
        cyclePhase="announced"
      />
    </section>
  );
}

export default function OrgRewardsPage({ isLeadershipPicker }: { isLeadershipPicker: boolean }) {
  const { showError, showSuccess } = useAppSnackbar();
  const [params, setParams] = useSearchParams();
  const tab: Tab = isTab(params.get("tab")) ? (params.get("tab") as Tab) : "winners";
  const requestedYear = Number(params.get("year"));
  const [data, setData] = useState<MyRewardsDashboard | null>(null);
  const [winnersView, setWinnersView] = useState<WinnersView>("grid");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [nominateOpen, setNominateOpen] = useState(false);
  const [editing, setEditing] = useState<MyRewardsDashboard["nominations"][number] | null>(null);
  const [withdrawing, setWithdrawing] = useState<MyRewardsDashboard["nominations"][number] | null>(
    null,
  );
  const [withdrawBusy, setWithdrawBusy] = useState(false);
  const loadSeq = useRef(0);

  const year = Number.isInteger(requestedYear) && requestedYear > 2000 ? requestedYear : null;

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    setLoading(true);
    try {
      const body = await api<{ success: true; data: MyRewardsDashboard }>(
        `/api/org/me/rewards${year ? `?year=${year}` : ""}`,
      );
      if (seq !== loadSeq.current) return;
      setData(body.data);
      setError("");
    } catch (err) {
      if (seq !== loadSeq.current) return;
      setError(errorText(err, "Could not load Rewards & Recognition."));
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [year]);

  useEffect(() => {
    void load();
  }, [load]);

  const setQuery = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(patch)) {
      if (value === null) next.delete(key);
      else next.set(key, value);
    }
    setParams(next, { replace: true });
  };

  const withdraw = async () => {
    if (!withdrawing) return;
    setWithdrawBusy(true);
    try {
      await api(`/api/org/me/rewards/nominations/${withdrawing.id}/withdraw`, { method: "POST" });
      showSuccess("Nomination withdrawn.");
      setWithdrawing(null);
      await load();
    } catch (err) {
      showError(errorText(err, "Could not withdraw the nomination."));
    } finally {
      setWithdrawBusy(false);
    }
  };

  if (loading && !data) return <LoadingMark label="Loading Rewards & Recognition" />;

  if (!data) {
    return (
      <div className="rr-page">
        <RewardsHeader showNominate={false} onNominate={() => undefined} />
        <div className="rr-error" role="alert">
          <p>{error || "Could not load Rewards & Recognition."}</p>
          <Button type="button" onClick={() => void load()}>
            Try again
          </Button>
        </div>
      </div>
    );
  }

  const current = data.current;
  const previewEmptyNominations =
    import.meta.env.DEV && params.get("previewEmptyNominations") === "1";
  const previewEmptyVoting = import.meta.env.DEV && params.get("previewEmptyVoting") === "1";
  const latestAnnounced = [...data.winners]
    .filter((month) => month.cycle.phase === "announced")
    .toSorted(
      (a, b) =>
        b.cycle.periodYear * 12 +
        b.cycle.periodMonth -
        (a.cycle.periodYear * 12 + a.cycle.periodMonth),
    )[0];

  const isEmptyNominationsTab =
    tab === "nominations" && (!data.nominations.length || previewEmptyNominations);

  return (
    <div className="rr-page">
      <RewardsHeader
        showNominate={Boolean(
          current?.cycle.phase === "nomination" && data.eligible && !isEmptyNominationsTab,
        )}
        onNominate={() => setNominateOpen(true)}
      />

      {!data.eligible ? (
        <p className="rr-note" role="note">
          <Info size={16} aria-hidden /> Only current employees can nominate and vote. You can still
          see this year's winners.
        </p>
      ) : null}

      {error ? (
        <div className="rr-error is-inline" role="alert">
          <p>{error}</p>
          <Button type="button" variant="ghost" onClick={() => void load()}>
            Retry
          </Button>
        </div>
      ) : null}

      {current ? (
        <CurrentCycleCard current={current} isLeadershipPicker={isLeadershipPicker} />
      ) : latestAnnounced ? (
        <AnnouncementCycleCard cycle={latestAnnounced.cycle} />
      ) : (
        <section className="rr-no-program" role="status">
          <Trophy aria-hidden />
          <div>
            <strong>No program is running right now</strong>
            <p>When HR opens nominations, you’ll see the cycle here.</p>
          </div>
        </section>
      )}

      <div className="rr-results rr-results-wrapper" data-figma="Frame 427319564">
        <div className="rr-results-navigation" data-figma="Frame 427319515">
          <div className="rr-history-tabs" role="tablist" aria-label="Rewards history">
            {TABS.map((item) => {
              const Icon = item.icon;
              const isSelected = tab === item.id || (item.id === "awards" && tab === "received");
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  className={`rr-tab-pill${isSelected ? " is-active" : ""}`}
                  onClick={() => setQuery({ tab: item.id === "winners" ? null : item.id })}
                >
                  <Icon size={18} aria-hidden />
                  {item.label}
                </button>
              );
            })}
          </div>
          <div className="rr-results-tools">
            {tab === "winners" ? (
              <div
                className="rr-view-toggle"
                role="group"
                aria-label="Winner display"
                data-figma="Frame 427320128"
              >
                <button
                  type="button"
                  aria-label="Grid view"
                  aria-pressed={winnersView === "grid"}
                  className={winnersView === "grid" ? "is-active" : ""}
                  onClick={() => setWinnersView("grid")}
                >
                  <Grid2X2 size={18} aria-hidden />
                </button>
                <button
                  type="button"
                  aria-label="List view"
                  aria-pressed={winnersView === "list"}
                  className={winnersView === "list" ? "is-active" : ""}
                  onClick={() => setWinnersView("list")}
                >
                  <List size={18} aria-hidden />
                </button>
              </div>
            ) : null}
            <label className="rr-year" data-figma="Year selection">
              <span>Year</span>
              <Select
                compact
                matchTrigger
                boundarySelector=".rr-page:not(.rr-admin)"
                value={String(data.year)}
                onChange={(value) => setQuery({ year: value })}
                options={data.years.map((value) => ({
                  value: String(value),
                  label: String(value),
                }))}
              />
            </label>
          </div>
        </div>

        <section className="rr-card rr-results-card" data-figma="Recognition results">
          {loading ? <LoadingMark label="Loading" /> : null}
          {!loading && tab === "winners" ? (
            <WinnersTab
              data={data}
              view={winnersView}
              canNominate={Boolean(data.eligible && current?.cycle.phase === "nomination")}
            />
          ) : null}
          {!loading && tab === "nominations" ? (
            <NominationsTab
              data={data}
              phase={current && current.cycle.periodYear === data.year ? current.cycle.phase : null}
              canNominate={Boolean(data.eligible && current?.cycle.phase === "nomination")}
              previewEmpty={previewEmptyNominations}
              onNominate={() => setNominateOpen(true)}
              onEdit={(row) => setEditing(row)}
              onWithdraw={(row) => setWithdrawing(row)}
            />
          ) : null}
          {!loading && tab === "voting" ? (
            <BallotPanel
              open
              previewEmpty={previewEmptyVoting}
              onChanged={async (message) => {
                showSuccess(message);
                await load();
              }}
            />
          ) : null}
          {!loading && (tab === "awards" || tab === "received") ? (
            <AwardsTab
              key={tab}
              data={data}
              initialSection={tab === "received" ? "received" : "awards"}
              onSectionChange={(section) => setQuery({ tab: section })}
            />
          ) : null}
        </section>
      </div>

      <NominateModal
        open={nominateOpen || Boolean(editing)}
        editing={editing}
        cycleLabel={current?.cycle.label ?? ""}
        onClose={() => {
          setNominateOpen(false);
          setEditing(null);
        }}
        onSaved={async (message) => {
          setNominateOpen(false);
          setEditing(null);
          showSuccess(message);
          await load();
        }}
      />

      <ConfirmDialog
        className="rr-confirm-dialog"
        open={Boolean(withdrawing)}
        title="Withdraw this nomination?"
        description={
          withdrawing
            ? `Your nomination of ${withdrawing.nominee?.name ?? "this colleague"} will be withdrawn. You can nominate them again while nominations are open.`
            : undefined
        }
        confirmLabel="Yes"
        cancelLabel="No"
        danger
        busy={withdrawBusy}
        onClose={() => (withdrawBusy ? undefined : setWithdrawing(null))}
        onConfirm={() => void withdraw()}
      />
    </div>
  );
}

function RewardsHeader({
  showNominate,
  onNominate,
}: {
  showNominate: boolean;
  onNominate: () => void;
}) {
  return (
    <header className="page-header rr-header" data-figma="Page introduction">
      <div>
        <h1 data-figma="Page title">Rewards &amp; Recognition</h1>
        <p className="rr-subtitle">Going above and beyond. Recognize a colleague every month.</p>
      </div>
      {showNominate ? (
        <div className="page-header-actions">
          <Button type="button" className="rr-nominate-btn" onClick={onNominate}>
            Nominate a colleague
          </Button>
        </div>
      ) : null}
    </header>
  );
}

function CurrentCycleCard({
  current,
  isLeadershipPicker,
}: {
  current: NonNullable<MyRewardsDashboard["current"]>;
  isLeadershipPicker: boolean;
}) {
  const { cycle } = current;
  const leadership = current.voteCategory === "leadership_choice" || isLeadershipPicker;
  const voteNoun = leadership ? "Leadership Choice pick" : "vote";
  const month = monthOf(cycle.label);
  const isAnnounced = cycle.phase === "announced";
  const status =
    cycle.phase === "nomination"
      ? "Nominations open"
      : cycle.phase === "voting"
        ? "Voting open"
        : cycle.phase === "review"
          ? "In review"
          : cycle.phase === "closed"
            ? "Voting closed"
            : "Winners announced";
  const title =
    cycle.phase === "nomination"
      ? `Who made your ${month} better?`
      : cycle.phase === "review"
        ? `${month} nominations are under review`
        : cycle.phase === "voting"
          ? `Vote for ${month} recognition`
          : cycle.phase === "closed"
            ? `${month} voting is complete`
            : `Congratulations to ${month}'s winners!`;
  const description =
    cycle.phase === "nomination"
      ? "Nominate a peer who went above and beyond and deserves recognition. It takes a minute and means a lot."
      : cycle.phase === "review"
        ? "Nominations are closed. HR is reviewing submissions before voting opens."
        : cycle.phase === "voting"
          ? leadership
            ? "Read the nominees’ citations and select this month’s Leadership Choice."
            : "Read the nominees’ citations and vote for this month’s Employee’s Choice."
          : cycle.phase === "closed"
            ? "Voting has closed. The results will be announced soon."
            : "Thank you to everyone who nominated and voted. Here are the colleagues your team chose to recognize this month.";
  const counting = cycle.phase === "nomination" || cycle.phase === "voting";
  const deadlineLabel = counting
    ? cycle.phase === "nomination"
      ? "Nominations close in"
      : "Voting closes in"
    : cycle.label;
  const deadlineValue = counting
    ? countdownValue(cycle.phase === "nomination" ? cycle.nominationClosesAt : cycle.votingClosesAt)
    : cycle.phase === "announced"
      ? "Completed"
      : cycle.phase === "review"
        ? "In review"
        : "Soon";

  const nominationsStatus = cycle.phase === "nomination" ? "Open" : "Completed";
  const votingStatus =
    cycle.phase === "nomination"
      ? "Upcoming"
      : cycle.phase === "review"
        ? "In review"
        : cycle.phase === "voting"
          ? "Open"
          : "Completed";
  const winnersStatus =
    cycle.phase === "announced" ? "Completed" : cycle.phase === "closed" ? "Ready" : "Upcoming";

  return (
    <section
      className={`rr-card rr-current rr-cycle-card rr-monthly-nomination-cycle${isAnnounced ? " rr-cycle-announced" : ""}`}
      aria-labelledby="rr-current-title"
      data-figma="Monthly nomination cycle"
    >
      <div className="rr-cycle-intro">
        <div
          className="rr-cycle-copy rr-recognition-message-container"
          data-figma="Frame 427319487"
        >
          {cycle.phase === "review" ? (
            <p className="rr-review-callout">Voting will open once HR completes its review.</p>
          ) : (
            <div className={`rr-announcement-badge is-${cycle.phase}`} data-figma="Open status">
              <span className="rr-badge-dot" aria-hidden />
              <span>
                {isAnnounced
                  ? `WINNERS ANNOUNCED · ${cycle.label.toUpperCase()}`
                  : `${status.toUpperCase()} · ${cycle.label.toUpperCase()}`}
              </span>
            </div>
          )}
          <h2 id="rr-current-title" className="rr-invitation-title" data-figma="Invitation title">
            {title}
          </h2>
          <p className="rr-cycle-lead">{description}</p>
        </div>
        <aside
          className={`rr-deadline-card${counting ? "" : " is-complete"}`}
          aria-label={deadlineLabel}
          data-figma="Nomination deadline"
        >
          <small>{deadlineLabel.toUpperCase()}</small>
          <strong>{deadlineValue}</strong>
        </aside>
      </div>

      <RecognitionCycleProgress
        nominationsStatus={nominationsStatus}
        votingStatus={votingStatus}
        winnersStatus={winnersStatus}
        cyclePhase={cycle.phase}
      />

      {cycle.phase === "voting" || cycle.phase === "closed" ? (
        <div className="rr-current-body">
          {cycle.phase === "voting" ? (
            <>
              <p className="rr-cycle-footnote">
                You can change your selections until voting closes.
              </p>
              {current.myVote && !current.myVote.onBallot ? (
                <p className="rr-note" role="note">
                  <Info size={16} aria-hidden /> Your vote no longer counts. Pick again.
                </p>
              ) : null}
              {!current.myVote && current.otherCategoryVote ? (
                <p className="rr-note" role="note">
                  <Info size={16} aria-hidden /> Your earlier vote no longer counts. Vote again.
                </p>
              ) : null}
            </>
          ) : null}

          {cycle.phase === "closed" ? (
            <>
              <p className="rr-cycle-footnote">Results will be announced after the cycle closes.</p>
              {current.myVote?.onBallot ? (
                <p className="rr-voted">
                  <CheckCircle2 size={16} aria-hidden /> Your {voteNoun}:{" "}
                  <strong>{current.myVote.nominee?.name ?? "a nominee"}</strong>.
                </p>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

type WinnerRecord = MyRewardsDashboard["winners"][number]["winners"][number];

function WinnerGridCard({
  winner,
  categories,
  active,
  onSelect,
}: {
  winner: WinnerRecord;
  categories: MyRewardsDashboard["categories"];
  active: boolean;
  onSelect: (winner: WinnerRecord, anchor: HTMLElement) => void;
}) {
  const initial = (winner.person?.name?.trim()?.charAt(0) || "?").toUpperCase();
  return (
    <li
      className={`rr-winner${active ? " is-active" : ""}`}
      data-figma="Finalist card"
      role="button"
      tabIndex={0}
      aria-haspopup="dialog"
      aria-expanded={active}
      onClick={(event) => onSelect(winner, event.currentTarget)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect(winner, event.currentTarget);
        }
      }}
    >
      <div className="rr-winner-head" data-figma="Frame 427320104">
        <span className="rr-finalist-avatar" aria-hidden data-figma="Initials avatar">
          {initial}
        </span>
        <div className="rr-finalist-info">
          <strong className="rr-finalist-name" data-figma="Text Finalist name">
            {winner.person?.name ?? "Former member"}
          </strong>
          <span
            className="rr-finalist-designation"
            data-figma="Text Team and role"
            title={winner.person?.designation || undefined}
          >
            {winner.person?.designation || "—"}
          </span>
          <span className="rr-finalist-votes" data-figma="Text Votes">
            Votes({winner.voteCount})
          </span>
        </div>
        <AwardCategoryBadge
          awardKey={winner.awardType}
          label={awardLabel(winner.awardType, categories)}
          variant="icon"
        />
      </div>
    </li>
  );
}

function WinnersTab({
  data,
  view,
  canNominate,
}: {
  data: MyRewardsDashboard;
  view: WinnersView;
  canNominate: boolean;
}) {
  const [awardFilter, setAwardFilter] = useState<"all" | string>("all");
  const [selectedWinner, setSelectedWinner] = useState<{
    winner: WinnerRecord;
    monthLabel: string;
    anchor: HTMLElement;
  } | null>(null);
  const [expandedCycleId, setExpandedCycleId] = useState<string | null>(null);

  const months = data.winners.filter((row) => row.winners.length > 0 || row.endedWithoutWinners);

  const filters = useMemo(() => {
    const rows = [...data.categories];
    const seen = new Set(rows.map((row) => row.key));
    for (const month of data.winners) {
      for (const winner of month.winners) {
        if (seen.has(winner.awardType)) continue;
        seen.add(winner.awardType);
        rows.push({
          key: winner.awardType,
          label: awardLabel(winner.awardType),
          description: "",
          builtIn: false,
        });
      }
    }
    return rows;
  }, [data.categories, data.winners]);

  const filteredMonths = months
    .map((month) => ({
      ...month,
      winners:
        awardFilter === "all"
          ? month.winners
          : month.winners.filter((winner) => winner.awardType === awardFilter),
    }))
    .filter(
      (month) => month.winners.length > 0 || (awardFilter === "all" && month.endedWithoutWinners),
    );

  const filterLabel = filters.find((row) => row.key === awardFilter)?.label ?? "winners";

  const expandedMonth = filteredMonths.find((month) => month.cycle.id === expandedCycleId) ?? null;
  const selectedWinnerRef = useRef(selectedWinner);
  selectedWinnerRef.current = selectedWinner;
  const closeExpandedMonth = useCallback(() => {
    setSelectedWinner(null);
    setExpandedCycleId(null);
  }, []);

  useEffect(() => {
    setSelectedWinner(null);
    setExpandedCycleId(null);
  }, [view, data.year, awardFilter]);

  useEffect(() => {
    if (!expandedMonth) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !selectedWinnerRef.current) closeExpandedMonth();
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [expandedMonth, closeExpandedMonth]);

  const selectWinner = (winner: WinnerRecord, monthLabel: string, anchor: HTMLElement) => {
    if (selectedWinner?.winner.id === winner.id) {
      setSelectedWinner(null);
    } else {
      setSelectedWinner({ winner, monthLabel, anchor });
    }
  };

  return (
    <div className={`rr-winners-content is-${view}`}>
      <div className="rr-winners-filter-bar">
        <label className="rr-winners-award-filter">
          <span>Award category</span>
          <Select
            aria-label="Filter winners by award category"
            matchTrigger
            value={awardFilter}
            onChange={setAwardFilter}
            options={[
              { value: "all", label: "All winners" },
              ...filters.map((award) => ({
                value: award.key,
                label: award.label,
              })),
            ]}
          />
        </label>
      </div>

      {filteredMonths.length ? (
        view === "grid" ? (
          <div className="rr-months">
            {filteredMonths.map((month) => (
              <article
                key={month.cycle.id}
                className={`rr-month${month.endedWithoutWinners ? " is-ended-without-winners" : ""}`}
                data-figma="Frame 427320117"
              >
                <header>
                  <h3 data-figma="Text Finalist name">{month.cycle.label}</h3>
                  {month.winners.length > 2 ? (
                    <button
                      type="button"
                      className="rr-view-all-button"
                      onClick={() => setExpandedCycleId(month.cycle.id)}
                      aria-label={`View all ${month.winners.length} winners for ${month.cycle.label}`}
                    >
                      View All <ChevronRight size={16} aria-hidden />
                    </button>
                  ) : null}
                </header>
                {month.endedWithoutWinners && !month.winners.length ? (
                  <NoWinnersEmpty message="This month ended without winners." />
                ) : (
                  <ul className="rr-winner-list is-grid">
                    {month.winners.slice(0, 2).map((winner) => (
                      <WinnerGridCard
                        key={winner.id}
                        winner={winner}
                        categories={data.categories}
                        active={selectedWinner?.winner.id === winner.id}
                        onSelect={(selected, anchor) =>
                          selectWinner(selected, month.cycle.label, anchor)
                        }
                      />
                    ))}
                  </ul>
                )}
              </article>
            ))}
          </div>
        ) : (
          <WinnersTable
            months={filteredMonths}
            data={data}
            onSelect={(winner, monthLabel, anchor) =>
              setSelectedWinner({ winner, monthLabel, anchor })
            }
          />
        )
      ) : (
        <NoWinnersEmpty
          message={
            awardFilter === "all" && !months.length
              ? `No winners announced in ${data.year} yet`
              : `No ${filterLabel.toLowerCase()} were announced in ${data.year}.`
          }
          detail={
            awardFilter === "all" && !months.length
              ? `Winners appear here after the voting and results stages.${
                  canNominate ? "\nNominate someone to get this month’s cycle moving." : ""
                }`
              : undefined
          }
        />
      )}
      {expandedMonth && view === "grid"
        ? createPortal(
            <div
              className="rr-view-all-backdrop rr-page"
              onClick={() => {
                if (selectedWinner) {
                  setSelectedWinner(null);
                } else {
                  closeExpandedMonth();
                }
              }}
              role="presentation"
            >
              <section
                className="rr-view-all-dialog"
                role="dialog"
                aria-modal="true"
                aria-labelledby="rr-view-all-title"
                aria-describedby="rr-view-all-description"
                onClick={(event) => event.stopPropagation()}
              >
                <header className="rr-view-all-header">
                  <div>
                    <h2 id="rr-view-all-title">{expandedMonth.cycle.label} Winners</h2>
                    <p id="rr-view-all-description">
                      A total of {expandedMonth.winners.length} employee
                      {expandedMonth.winners.length === 1 ? " was" : "s were"} recognized this
                      month.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="rr-view-all-close"
                    onClick={closeExpandedMonth}
                    aria-label="Close winners"
                  >
                    <X size={24} aria-hidden />
                  </button>
                </header>
                <ul className="rr-winner-list is-grid rr-view-all-winners-grid">
                  {expandedMonth.winners.map((winner) => (
                    <WinnerGridCard
                      key={winner.id}
                      winner={winner}
                      categories={data.categories}
                      active={selectedWinner?.winner.id === winner.id}
                      onSelect={(selected, anchor) =>
                        selectWinner(selected, expandedMonth.cycle.label, anchor)
                      }
                    />
                  ))}
                </ul>
                <footer className="rr-view-all-footer">
                  <button
                    type="button"
                    className="rr-view-all-footer-close"
                    onClick={closeExpandedMonth}
                  >
                    Close
                  </button>
                </footer>
              </section>
            </div>,
            document.body,
          )
        : null}
      {selectedWinner ? (
        view === "grid" ? (
          <WinnerDetailsGridPopover
            winner={selectedWinner.winner}
            monthLabel={selectedWinner.monthLabel}
            anchor={selectedWinner.anchor}
            categories={data.categories}
            onClose={() => setSelectedWinner(null)}
          />
        ) : (
          <WinnerDetailsListModal
            winner={selectedWinner.winner}
            monthLabel={selectedWinner.monthLabel}
            anchor={selectedWinner.anchor}
            categories={data.categories}
            onClose={() => setSelectedWinner(null)}
          />
        )
      ) : null}
    </div>
  );
}

function WinnersTable({
  months,
  data,
  onSelect,
}: {
  months: Array<MyRewardsDashboard["winners"][number]>;
  data: MyRewardsDashboard;
  onSelect: (
    winner: MyRewardsDashboard["winners"][number]["winners"][number],
    monthLabel: string,
    anchor: HTMLElement,
  ) => void;
}) {
  const winnerRows = months.flatMap(
    (
      month,
    ): Array<{
      key: string;
      monthLabel: string;
      winner: MyRewardsDashboard["winners"][number]["winners"][number] | null;
    }> =>
      month.winners.length
        ? month.winners.map((winner) => ({
            key: winner.id,
            monthLabel: month.cycle.label,
            winner,
          }))
        : [
            {
              key: month.cycle.id,
              monthLabel: month.cycle.label,
              winner: null,
            },
          ],
  );

  return (
    <PagedTable
      items={winnerRows}
      resetKey={winnerRows.map((row) => row.key).join("|")}
      itemLabel="winners"
      className="rr-winner-table-wrap"
    >
      {(rows) => (
        <table className="rr-winner-table">
          <thead>
            <tr>
              <th scope="col">Month</th>
              <th scope="col">Employee</th>
              <th scope="col">Award</th>
              <th scope="col">Votes</th>
              <th scope="col">
                <span className="rr-sr">Details</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) =>
              row.winner ? (
                <tr key={row.key}>
                  <td>{row.monthLabel}</td>
                  <td>
                    <RewardPersonChip person={row.winner.person} />
                  </td>
                  <td>
                    <AwardCategoryBadge
                      awardKey={row.winner.awardType}
                      label={awardLabel(row.winner.awardType, data.categories)}
                    />
                  </td>
                  <td>{row.winner.voteCount}</td>
                  <td>
                    <button
                      type="button"
                      className="rr-winner-row-open"
                      onClick={(event) =>
                        onSelect(row.winner!, row.monthLabel, event.currentTarget)
                      }
                      aria-label={`View details for ${row.winner.person?.name ?? "winner"}`}
                      aria-haspopup="dialog"
                    >
                      <ChevronRight size={19} aria-hidden />
                    </button>
                  </td>
                </tr>
              ) : (
                <tr key={row.key} className="rr-winner-table-empty-month">
                  <td>{row.monthLabel}</td>
                  <td colSpan={4}>This month ended without winners.</td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      )}
    </PagedTable>
  );
}

function WinnerDetailsListModal({
  winner,
  monthLabel,
  anchor,
  categories,
  onClose,
}: {
  winner: MyRewardsDashboard["winners"][number]["winners"][number];
  monthLabel: string;
  anchor: HTMLElement;
  categories: MyRewardsDashboard["categories"];
  onClose: () => void;
}) {
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const name = winner.person?.name ?? "Former member";
  const firstName = name.trim().split(/\s+/)[0];
  const citation = winner.citation?.trim();
  const badgeLabel = awardLabel(winner.awardType, categories);

  useEffect(() => {
    closeButtonRef.current?.focus({ preventScroll: true });
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closeAndRestoreFocus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, []);

  const closeAndRestoreFocus = () => {
    onClose();
    anchor.focus();
  };

  return createPortal(
    <div
      className="rr-winner-modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) closeAndRestoreFocus();
      }}
    >
      <section
        className="rr-winner-popover"
        role="dialog"
        aria-modal="true"
        aria-label={`Winner details for ${name}`}
      >
        <header className="rr-winner-modal-titlebar">
          <h2>Award Details</h2>
          <button
            ref={closeButtonRef}
            type="button"
            className="rr-winner-popover-close"
            aria-label="Close winner details"
            onClick={closeAndRestoreFocus}
          >
            <X size={22} aria-hidden />
          </button>
        </header>
        <header className="rr-winner-popover-header">
          <span className="rr-winner-popover-avatar" aria-hidden>
            {(firstName?.charAt(0) || "?").toUpperCase()}
          </span>
          <span className="rr-winner-popover-identity">
            <strong>{name}</strong>
            <small>{winner.person?.designation || winner.person?.department || "—"}</small>
          </span>
          <AwardCategoryBadge
            awardKey={winner.awardType}
            label={badgeLabel}
            className="rr-winner-popover-badge"
          />
        </header>
        <div className="rr-winner-popover-meta">
          <div>
            <Trophy size={13} aria-hidden />
            <span>Award month</span>
            <strong>{monthLabel}</strong>
          </div>
          <div>
            <Vote size={13} aria-hidden />
            <span>Total votes</span>
            <strong>
              {winner.voteCount} {winner.voteCount === 1 ? "vote" : "votes"}
            </strong>
          </div>
        </div>
        <section className="rr-winner-popover-citation">
          <h3>Citation</h3>
          <p>{citation ? `“${citation}”` : "No citation recorded for this award."}</p>
        </section>
      </section>
    </div>,
    document.body,
  );
}

function WinnerDetailsGridPopover({
  winner,
  monthLabel,
  anchor,
  categories,
  onClose,
}: {
  winner: MyRewardsDashboard["winners"][number]["winners"][number];
  monthLabel: string;
  anchor: HTMLElement;
  categories: MyRewardsDashboard["categories"];
  onClose: () => void;
}) {
  const popoverRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const metadataRef = useRef<HTMLDivElement>(null);
  const monthRowRef = useRef<HTMLDivElement>(null);
  const votesRowRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [position, setPosition] = useState<{
    top: number;
    left: number;
    side: "left" | "right" | "center";
    arrowTop: number;
  } | null>(null);
  const name = winner.person?.name ?? "Former member";
  const firstName = name.trim().split(/\s+/)[0];
  const citation = winner.citation?.trim();
  const badgeLabel = awardLabel(winner.awardType, categories);

  useEffect(() => {
    const updatePosition = () => {
      if (!anchor.isConnected) {
        onCloseRef.current();
        return;
      }
      const rect = anchor.getBoundingClientRect();
      const width = Math.min(400, window.innerWidth - 24);
      const height = popoverRef.current?.offsetHeight ?? 290;
      const gap = 18.5; // Connector arrow width is 19.01px, leaving seamless 0.5px overlap with border
      const fitsRight = rect.right + gap + width <= window.innerWidth - 12;
      const fitsLeft = rect.left - gap - width >= 12;
      const side = fitsRight ? "right" : fitsLeft ? "left" : "center";
      const left =
        side === "right"
          ? Math.round(rect.right + gap)
          : side === "left"
            ? Math.round(rect.left - gap - width)
            : Math.max(12, Math.round((window.innerWidth - width) / 2));

      // Arrow sits on the popover's edge, specifically between "Award month" and "Total votes" rows
      const monthRow = monthRowRef.current;
      const votesRow = votesRowRef.current;
      const popoverEl = popoverRef.current;
      let arrowCenterRelY = 112;
      if (monthRow && votesRow && popoverEl) {
        const popoverRect = popoverEl.getBoundingClientRect();
        const monthRect = monthRow.getBoundingClientRect();
        const votesRect = votesRow.getBoundingClientRect();
        arrowCenterRelY = Math.round((monthRect.bottom + votesRect.top) / 2 - popoverRect.top);
      } else if (metadataRef.current && popoverEl) {
        const popoverRect = popoverEl.getBoundingClientRect();
        const metaRect = metadataRef.current.getBoundingClientRect();
        arrowCenterRelY = Math.round((metaRect.top + metaRect.bottom) / 2 - popoverRect.top);
      }

      // The tip of the arrow touches the selected card's border (and not centered on the full card)
      const isCard = anchor.classList.contains("rr-winner");
      const targetCardY = Math.round(
        isCard ? rect.top + rect.height * 0.58 : rect.top + rect.height * 0.5,
      );

      // Position the popover so the arrow aligns with the card's border
      let top = Math.round(targetCardY - arrowCenterRelY);
      const clampedTop = Math.max(12, Math.min(top, window.innerHeight - height - 12));
      const delta = clampedTop - top;
      const arrowTop = Math.max(20, Math.min(arrowCenterRelY - 8 - delta, height - 28));

      setPosition({ top: clampedTop, left, side, arrowTop });
    };

    updatePosition();
    closeButtonRef.current?.focus({ preventScroll: true });

    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);

    const resizeObserver = popoverRef.current ? new ResizeObserver(updatePosition) : null;
    if (popoverRef.current) resizeObserver?.observe(popoverRef.current);

    const anchorObserver = anchor ? new ResizeObserver(updatePosition) : null;
    if (anchor) anchorObserver?.observe(anchor);

    const rootObserver = new ResizeObserver(updatePosition);
    const workspaceContent = document.querySelector(".workspace-content") || document.body;
    rootObserver.observe(workspaceContent);

    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
      resizeObserver?.disconnect();
      anchorObserver?.disconnect();
      rootObserver.disconnect();
    };
  }, [anchor]);

  // Click outside and Escape key handling
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (popoverRef.current && !popoverRef.current.contains(target) && !anchor.contains(target)) {
        onCloseRef.current();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onCloseRef.current();
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [anchor]);

  const closeAndRestoreFocus = () => {
    onClose();
    anchor.focus();
  };

  return createPortal(
    <div
      ref={popoverRef}
      className={`rr-winner-popover${position ? " is-positioned" : ""}`}
      data-side={position?.side ?? "right"}
      role="dialog"
      aria-label={`Winner details for ${name}`}
      style={
        position
          ? ({
              top: position.top,
              left: position.left,
              "--rr-arrow-top": `${position.arrowTop}px`,
            } as React.CSSProperties)
          : undefined
      }
    >
      {position?.side === "right" && (
        <svg
          className="rr-winner-popover-arrow is-left"
          width="19.01"
          height="16"
          viewBox="0 0 19.01 16"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          style={{ top: `${position.arrowTop}px` }}
          aria-hidden="true"
        >
          <path d="M19.01 0L0 8L19.01 16Z" fill="#ffffff" />
          <path
            d="M19.01 0.5L1 8L19.01 15.5"
            stroke="#e5e8f2"
            strokeWidth="1"
            strokeLinecap="round"
          />
        </svg>
      )}
      {position?.side === "left" && (
        <svg
          className="rr-winner-popover-arrow is-right"
          width="19.01"
          height="16"
          viewBox="0 0 19.01 16"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          style={{ top: `${position.arrowTop}px` }}
          aria-hidden="true"
        >
          <path d="M0 0L19.01 8L0 16Z" fill="#ffffff" />
          <path d="M0 0.5L18.01 8L0 15.5" stroke="#e5e8f2" strokeWidth="1" strokeLinecap="round" />
        </svg>
      )}
      <button
        ref={closeButtonRef}
        type="button"
        className="rr-winner-popover-close"
        aria-label="Close winner details"
        onClick={closeAndRestoreFocus}
      >
        <X size={15} aria-hidden />
      </button>
      <header className="rr-winner-popover-header">
        <span className="rr-winner-popover-avatar" aria-hidden>
          {(firstName?.charAt(0) || "?").toUpperCase()}
        </span>
        <span className="rr-winner-popover-identity">
          <strong>{name}</strong>
          <small>{winner.person?.designation || winner.person?.department || "—"}</small>
        </span>
        <AwardCategoryBadge
          awardKey={winner.awardType}
          label={badgeLabel}
          className="rr-winner-popover-badge"
        />
      </header>
      <div className="rr-winner-popover-meta" ref={metadataRef}>
        <div ref={monthRowRef}>
          <Trophy size={13} aria-hidden />
          <span>Award month</span>
          <strong>{monthLabel}</strong>
        </div>
        <div ref={votesRowRef}>
          <Vote size={13} aria-hidden />
          <span>Total votes</span>
          <strong>
            {winner.voteCount} {winner.voteCount === 1 ? "vote" : "votes"}
          </strong>
        </div>
      </div>
      <section className="rr-winner-popover-citation">
        <h3>Citation</h3>
        <p>{citation ? `“${citation}”` : "No citation recorded for this award."}</p>
      </section>
    </div>,
    document.body,
  );
}

function CitationText({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 360;
  return (
    <div className="rr-citation">
      <p>{long ? `${text.slice(0, 340).trimEnd()}…` : text}</p>
      {long ? (
        <button
          type="button"
          className="rr-link"
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
        >
          Read more
        </button>
      ) : null}
      <FormModal
        open={open}
        title="Citation"
        submitLabel="Close"
        hideCancel
        hideCloseButton
        className="rr-modal rr-citation-modal"
        onClose={() => setOpen(false)}
        onSubmit={() => setOpen(false)}
      >
        <p className="rr-citation-full">{text}</p>
      </FormModal>
    </div>
  );
}

const NOMINATION_STATUS: Record<string, { label: string; tone: string }> = {
  active: { label: "Submitted", tone: "is-success" },
  withdrawn: { label: "Withdrawn", tone: "is-neutral" },
  removed: { label: "Removed by HR", tone: "is-attention" },
};

type CitationPopoverPosition = {
  left: number;
  top: number;
  placement: "below" | "above";
  arrowOffset: number;
};

function NominationCitation({ text }: { text: string }) {
  const previewId = useId();
  const previewRef = useRef<HTMLParagraphElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [previewText, setPreviewText] = useState(text);
  const [canExpand, setCanExpand] = useState(false);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<CitationPopoverPosition>({
    left: 12,
    top: 12,
    placement: "below",
    arrowOffset: 24,
  });

  const measurePreview = useCallback(() => {
    const preview = previewRef.current;
    if (!preview?.clientWidth) return;

    const computed = window.getComputedStyle(preview);
    const parsedLineHeight = Number.parseFloat(computed.lineHeight);
    const maxPreviewHeight =
      (parsedLineHeight || Number.parseFloat(computed.fontSize) * 1.5) * 2 + 1;
    const measure = document.createElement("div");
    Object.assign(measure.style, {
      position: "fixed",
      left: "-10000px",
      top: "0",
      display: "block",
      visibility: "hidden",
      pointerEvents: "none",
      width: `${preview.clientWidth}px`,
      height: "auto",
      maxHeight: "none",
      margin: "0",
      padding: "0",
      overflow: "visible",
      font: computed.font,
      lineHeight: computed.lineHeight,
      letterSpacing: computed.letterSpacing,
      whiteSpace: "pre-wrap",
      overflowWrap: computed.overflowWrap,
      wordBreak: computed.wordBreak,
    });
    document.body.appendChild(measure);

    const measuredHeight = (candidate: string, includeEllipsis: boolean) => {
      measure.replaceChildren(document.createTextNode(candidate));
      if (includeEllipsis) {
        if (candidate && !/\s$/.test(candidate)) measure.appendChild(document.createTextNode(" "));
        const control = document.createElement("span");
        control.textContent = "...";
        Object.assign(control.style, {
          display: "inline",
          whiteSpace: "nowrap",
          fontWeight: "600",
        });
        measure.appendChild(control);
      }
      return measure.getBoundingClientRect().height;
    };

    try {
      const fullTextOverflows = measuredHeight(text, false) > maxPreviewHeight;
      if (!fullTextOverflows) {
        setCanExpand(false);
        setPreviewText(text);
        return;
      }

      const characters = Array.from(text);
      let low = 0;
      let high = characters.length;
      while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        const candidate = characters.slice(0, middle).join("").trimEnd();
        if (measuredHeight(candidate, true) <= maxPreviewHeight) low = middle;
        else high = middle - 1;
      }

      let candidate = characters.slice(0, low).join("").trimEnd();
      if (low < characters.length) {
        const lastWordBoundary = Math.max(
          candidate.lastIndexOf(" "),
          candidate.lastIndexOf("\n"),
          candidate.lastIndexOf("\t"),
        );
        if (lastWordBoundary > 0) candidate = candidate.slice(0, lastWordBoundary).trimEnd();
      }
      setCanExpand(true);
      setPreviewText(candidate);
    } finally {
      measure.remove();
    }
  }, [text]);

  useLayoutEffect(() => {
    setOpen(false);
    setCanExpand(false);
    setPreviewText(text);
    measurePreview();
    const preview = previewRef.current;
    if (!preview) return;
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measurePreview);
    observer?.observe(preview);
    window.addEventListener("resize", measurePreview);
    document.fonts?.addEventListener("loadingdone", measurePreview);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measurePreview);
      document.fonts?.removeEventListener("loadingdone", measurePreview);
    };
  }, [measurePreview, text]);

  const updatePopoverPosition = useCallback(() => {
    const trigger = triggerRef.current;
    const popover = popoverRef.current;
    if (!trigger || !popover) return;

    const anchor = trigger.getBoundingClientRect();
    const popup = popover.getBoundingClientRect();
    const gutter = 12;
    const gap = 10;
    const belowTop = anchor.bottom + gap;
    const aboveTop = anchor.top - popup.height - gap;
    const placement: CitationPopoverPosition["placement"] =
      belowTop + popup.height <= window.innerHeight - gutter || aboveTop < gutter
        ? "below"
        : "above";
    const desiredTop = placement === "below" ? belowTop : aboveTop;
    const top = Math.min(
      Math.max(desiredTop, gutter),
      Math.max(gutter, window.innerHeight - popup.height - gutter),
    );
    const left = Math.min(
      Math.max(anchor.left, gutter),
      Math.max(gutter, window.innerWidth - popup.width - gutter),
    );
    const arrowOffset = Math.min(
      Math.max(anchor.left + anchor.width / 2 - left, 14),
      Math.max(14, popup.width - 14),
    );
    setPosition({ left, top, placement, arrowOffset });
  }, []);

  useLayoutEffect(() => {
    if (!open || !canExpand) return;
    updatePopoverPosition();
    const popover = popoverRef.current;
    const observer =
      typeof ResizeObserver === "undefined" || !popover
        ? null
        : new ResizeObserver(updatePopoverPosition);
    if (popover) observer?.observe(popover);
    window.addEventListener("resize", updatePopoverPosition);
    window.addEventListener("scroll", updatePopoverPosition, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", updatePopoverPosition);
      window.removeEventListener("scroll", updatePopoverPosition, true);
    };
  }, [open, canExpand, updatePopoverPosition, text]);

  useEffect(() => {
    if (!open) return;
    const dismissOutside = (event: PointerEvent) => {
      const target = event.target;
      if (
        target instanceof Node &&
        !triggerRef.current?.contains(target) &&
        !popoverRef.current?.contains(target)
      ) {
        setOpen(false);
      }
    };
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", dismissOutside);
    window.addEventListener("keydown", dismissOnEscape);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside);
      window.removeEventListener("keydown", dismissOnEscape);
    };
  }, [open]);

  const cancelClose = () => {
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    closeTimerRef.current = null;
  };

  const closeSoon = () => {
    cancelClose();
    closeTimerRef.current = setTimeout(() => setOpen(false), 140);
  };

  useEffect(
    () => () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    },
    [],
  );

  const previewStyle: CSSProperties = {
    width: "100%",
    minWidth: 0,
    margin: 0,
    font: "inherit",
    lineHeight: 1.5,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  };
  const popoverStyle = {
    left: position.left,
    top: position.top,
    maxHeight: "none",
    overflow: "visible",
    "--rr-preview-arrow-offset": `${position.arrowOffset}px`,
  } as CSSProperties;

  return (
    <div className="rr-truncated-preview rr-nomination-citation-preview">
      <p
        ref={previewRef}
        id={previewId}
        className="rr-nomination-citation-text"
        style={
          canExpand
            ? {
                ...previewStyle,
                display: "-webkit-box",
                WebkitBoxOrient: "vertical",
                WebkitLineClamp: 2,
                overflow: "hidden",
              }
            : previewStyle
        }
      >
        {canExpand ? previewText : text}
        {canExpand ? (
          <>
            {" "}
            <button
              ref={triggerRef}
              type="button"
              className="rr-nomination-citation-toggle"
              aria-label="Show full citation"
              aria-expanded={open}
              aria-describedby={open ? `${previewId}-full` : undefined}
              onPointerEnter={(event) => {
                if (event.pointerType === "mouse" || event.pointerType === "pen") {
                  cancelClose();
                  setOpen(true);
                }
              }}
              onPointerLeave={closeSoon}
              onFocus={() => {
                cancelClose();
                setOpen(true);
              }}
              onBlur={closeSoon}
              onClick={() => setOpen(true)}
              style={{
                display: "inline",
                margin: 0,
                padding: 0,
                border: 0,
                background: "transparent",
                color: "var(--muted)",
                font: "inherit",
                fontWeight: 600,
                whiteSpace: "nowrap",
                cursor: "pointer",
              }}
            >
              ...
            </button>
          </>
        ) : null}
      </p>
      {open && canExpand
        ? createPortal(
            <div
              ref={popoverRef}
              id={`${previewId}-full`}
              role="tooltip"
              className="rr-truncated-preview-popover"
              data-placement={position.placement}
              style={popoverStyle}
              onPointerEnter={cancelClose}
              onPointerLeave={closeSoon}
            >
              {text}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

function NominationsTab({
  data,
  phase,
  canNominate,
  previewEmpty,
  onNominate,
  onEdit,
  onWithdraw,
}: {
  data: MyRewardsDashboard;
  phase: RewardPhase | null;
  canNominate: boolean;
  previewEmpty: boolean;
  onNominate: () => void;
  onEdit: (row: MyRewardsDashboard["nominations"][number]) => void;
  onWithdraw: (row: MyRewardsDashboard["nominations"][number]) => void;
}) {
  if (!data.nominations.length || previewEmpty) {
    return (
      <NominationsEmptyState phase={phase} canNominate={canNominate} onNominate={onNominate} />
    );
  }
  return (
    <ul className="rr-list rr-nominations-list">
      {data.nominations.map((row) => {
        const status = NOMINATION_STATUS[row.status] ?? NOMINATION_STATUS.active!;
        return (
          <li key={row.id} className="rr-list-item">
            <div className="rr-list-head">
              <RewardPersonChip person={row.nominee} />
              <span className="rr-list-meta">
                <small>{row.cycle.label}</small>
                <span className={`status-pill ${status.tone}`}>{status.label}</span>
              </span>
            </div>
            <NominationCitation text={row.citation} />
            {row.status === "removed" && row.removalReason ? (
              <p className="rr-removed">
                <strong>Reason from HR:</strong> {row.removalReason}
              </p>
            ) : null}
            {row.editable ? (
              <div className="rr-row-actions">
                <Button type="button" variant="ghost" onClick={() => onEdit(row)}>
                  Edit
                </Button>
                <Button type="button" variant="ghost" onClick={() => onWithdraw(row)}>
                  Withdraw
                </Button>
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function AwardsTab({
  data,
  initialSection = "awards",
  onSectionChange,
}: {
  data: MyRewardsDashboard;
  initialSection?: "awards" | "received";
  onSectionChange: (section: "awards" | "received") => void;
}) {
  const [section, setSection] = useState<"awards" | "received">(initialSection);
  return (
    <div className="rr-my-awards">
      <div className="people-tabs-row rr-award-filters" role="group" aria-label="My recognition">
        <button
          type="button"
          aria-pressed={section === "awards"}
          className={`people-tab-pill${section === "awards" ? " is-active" : ""}`}
          onClick={() => {
            setSection("awards");
            onSectionChange("awards");
          }}
        >
          My awards
        </button>
        <button
          type="button"
          aria-pressed={section === "received"}
          className={`people-tab-pill${section === "received" ? " is-active" : ""}`}
          onClick={() => {
            setSection("received");
            onSectionChange("received");
          }}
        >
          Citations received
        </button>
      </div>
      {section === "received" ? <ReceivedTab data={data} /> : <AwardItems data={data} />}
    </div>
  );
}

function AwardItems({ data }: { data: MyRewardsDashboard }) {
  if (!data.awards.length) {
    return (
      <RewardSpot
        src="/rewards-no-awards.png"
        title="No awards yet"
        detail={`Awards you win in ${data.year} show up here after winners are announced.`}
      />
    );
  }
  return (
    <ul className="rr-list">
      {data.awards.map((row) => (
        <li key={row.id} className="rr-list-item">
          <div className="rr-list-head">
            <AwardCategoryBadge
              awardKey={row.awardType}
              label={awardLabel(row.awardType, data.categories)}
            />
            <small>{row.cycle.label}</small>
          </div>
          <CitationText text={row.citation} />
        </li>
      ))}
    </ul>
  );
}

function ReceivedTab({ data }: { data: MyRewardsDashboard }) {
  if (!data.received.length) {
    return (
      <NoWinnersEmpty
        message={`No citations about you in ${data.year} yet. Citations show here once the month's winners are announced.`}
      />
    );
  }
  return (
    <ul className="rr-list">
      {data.received.map((row) => (
        <li key={row.id} className="rr-list-item">
          <div className="rr-list-head">
            <RewardPersonChip person={row.nominator} note="Nominated you" />
            <small>{row.cycle.label}</small>
          </div>
          <CitationText text={row.citation} />
        </li>
      ))}
    </ul>
  );
}

function NominateModal({
  open,
  editing,
  cycleLabel,
  onClose,
  onSaved,
}: {
  open: boolean;
  editing: MyRewardsDashboard["nominations"][number] | null;
  cycleLabel: string;
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
}) {
  const { showError } = useAppSnackbar();
  const [candidates, setCandidates] = useState<RewardCandidate[] | null>(null);
  const [candidatesError, setCandidatesError] = useState("");
  const [nomineeId, setNomineeId] = useState("");
  const [citation, setCitation] = useState("");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState("");
  const draftFor = useRef<string | null>(null);
  const counterId = useId();

  useEffect(() => {
    if (!open) return;
    const key = editing?.id ?? "new";
    // Keep what was typed when a submit fails and the modal is reopened.
    if (draftFor.current !== key) {
      draftFor.current = key;
      setNomineeId(editing?.nominee?.id ?? "");
      setCitation(editing?.citation ?? "");
    }
    setFormError("");
    if (editing) return;
    let cancelled = false;
    setCandidates(null);
    setCandidatesError("");
    void api<{ success: true; data: RewardCandidate[] }>("/api/org/me/rewards/candidates")
      .then((body) => {
        if (!cancelled) setCandidates(body.data);
      })
      .catch((err) => {
        if (!cancelled) setCandidatesError(errorText(err, "Could not load colleagues."));
      });
    return () => {
      cancelled = true;
    };
  }, [open, editing]);

  const available = useMemo(
    () => (candidates ?? []).filter((row) => !row.alreadyNominated),
    [candidates],
  );
  const already = (candidates ?? []).length - available.length;
  const check = citationCheck(citation);

  const submit = async () => {
    if (busy) return;
    if (!editing && !nomineeId) {
      setFormError("Choose who you're nominating.");
      return;
    }
    if (!check.ok) {
      setFormError(check.hint.includes("over") ? "Your citation is too long." : check.hint);
      return;
    }
    setBusy(true);
    setFormError("");
    try {
      if (editing) {
        await api(`/api/org/me/rewards/nominations/${editing.id}`, {
          method: "PATCH",
          body: JSON.stringify({ citation }),
        });
      } else {
        await api("/api/org/me/rewards/nominations", {
          method: "POST",
          body: JSON.stringify({ nomineeMembershipId: nomineeId, citation }),
        });
      }
      draftFor.current = null;
      setCitation("");
      setNomineeId("");
      await onSaved(editing ? "Nomination updated." : "Nomination submitted. Thank you!");
    } catch (err) {
      const message = errorText(err, "Could not save the nomination.");
      setFormError(message);
      showError(message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormModal
      open={open}
      title={editing ? "Edit nomination" : "Nominate a colleague"}
      description={
        editing
          ? `Update your ${editing.cycle.label} citation for ${editing.nominee?.name ?? "this colleague"}.`
          : `${cycleLabel}: tell everyone how they went above and beyond.`
      }
      busy={busy}
      submitLabel={editing ? "Save changes" : "Submit Nominations"}
      className="rr-modal rr-nomination-modal"
      onClose={() => (busy ? undefined : onClose())}
      onSubmit={submit}
    >
      {!editing ? (
        <div className="field">
          <span>Colleague</span>
          {candidatesError ? (
            <span className="field-error" role="alert">
              {candidatesError}
            </span>
          ) : candidates === null ? (
            <div className="rr-candidates-loading">
              <LoadingMark label="Loading colleagues" />
            </div>
          ) : (
            <Select
              searchInTrigger
              matchTrigger
              aria-label="Colleague"
              value={nomineeId}
              onChange={setNomineeId}
              placeholder={available.length ? "Search Colleague" : "Nobody left to nominate"}
              disabled={!available.length}
              menuClassName="rr-nomination-colleague-menu"
              options={available.map((row) => ({
                value: row.id,
                label: row.name,
                ...(row.designation ? { description: row.designation } : {}),
              }))}
            />
          )}
          {already ? (
            <small className="rr-muted">
              {already} colleague{already === 1 ? " is" : "s are"} hidden because you already
              nominated them this month. Edit those from Nominations.
            </small>
          ) : null}
        </div>
      ) : null}
      <label className="field">
        <span>Citation</span>
        <textarea
          rows={5}
          value={citation}
          onChange={(event) => setCitation(event.target.value)}
          placeholder="What did they do, and what difference did it make? At least 25 words."
          maxLength={4000}
          aria-describedby={counterId}
        />
        <small id={counterId} className={`rr-counter${check.ok ? " is-ok" : ""}`}>
          {check.ok ? check.hint : `${check.words} words · ${check.hint}`}
        </small>
      </label>
      {formError ? (
        <p className="field-error" role="alert">
          {formError}
        </p>
      ) : null}
    </FormModal>
  );
}

function BallotPanel({
  open,
  previewEmpty,
  onChanged,
}: {
  open: boolean;
  previewEmpty: boolean;
  onChanged: (message: string) => Promise<void>;
}) {
  const { showError } = useAppSnackbar();
  const [ballot, setBallot] = useState<RewardBallot | null>(null);
  const [error, setError] = useState("");
  const [validationError, setValidationError] = useState("");
  const [activeCategory, setActiveCategory] = useState("");
  const [selections, setSelections] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [readyToPick, setReadyToPick] = useState(false);

  const load = useCallback(async (category?: string) => {
    setError("");
    setValidationError("");
    try {
      const query = category ? `?category=${encodeURIComponent(category)}` : "";
      const body = await api<{ success: true; data: RewardBallot }>(
        `/api/org/me/rewards/ballot${query}`,
      );
      const data = body.data;
      setBallot(data);
      const initialSelections: Record<string, string> = {};
      for (const vote of data.myVotes ?? []) {
        if (vote.onBallot) {
          initialSelections[vote.category] = vote.nomineeMembershipId;
        }
      }
      if (!data.myVotes?.length && data.myVote?.onBallot) {
        initialSelections[data.myVote.category] = data.myVote.nomineeMembershipId;
      }
      setSelections(initialSelections);
      setActiveCategory((current) => current || data.category);
      setReadyToPick(
        (already) =>
          already ||
          Boolean(data.myVote) ||
          Boolean(data.myVotes && data.myVotes.some((vote) => vote.onBallot)),
      );
    } catch (err) {
      setError(errorText(err, "Could not load the ballot."));
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setBallot(null);
    setSelections({});
    setActiveCategory("");
    setValidationError("");
    setReadyToPick(false);
    void load();
  }, [open, load]);

  const eligibleCategories = useMemo(() => {
    if (!ballot) return [];
    return [
      { key: ballot.defaultCategory, label: awardLabel(ballot.defaultCategory) },
      ...ballot.categories.map((category) => ({ key: category.key, label: category.label })),
    ];
  }, [ballot]);

  const currentCategory =
    activeCategory && eligibleCategories.some((row) => row.key === activeCategory)
      ? activeCategory
      : (ballot?.category ?? "");
  const currentIndex = Math.max(
    0,
    eligibleCategories.findIndex((row) => row.key === currentCategory),
  );
  const currentCategoryLabel =
    eligibleCategories[currentIndex]?.label ?? (currentCategory ? awardLabel(currentCategory) : "");
  const totalCategories = eligibleCategories.length;
  const completedCount = eligibleCategories.filter((row) => Boolean(selections[row.key])).length;
  const progressPercent =
    totalCategories > 0 ? Math.min(100, Math.round((completedCount / totalCategories) * 100)) : 0;

  const savedVotesByCategory = useMemo(() => {
    const map = new Map<string, { nomineeMembershipId: string; onBallot: boolean }>();
    for (const vote of ballot?.myVotes ?? []) {
      map.set(vote.category, {
        nomineeMembershipId: vote.nomineeMembershipId,
        onBallot: vote.onBallot,
      });
    }
    if (!ballot?.myVotes?.length && ballot?.myVote) {
      map.set(ballot.myVote.category, {
        nomineeMembershipId: ballot.myVote.nomineeMembershipId,
        onBallot: ballot.myVote.onBallot,
      });
    }
    return map;
  }, [ballot]);

  const currentSaved = savedVotesByCategory.get(currentCategory) ?? null;
  const isCurrentCategorySaved = Boolean(currentSaved?.onBallot);
  const choice = selections[currentCategory] ?? "";

  const leadership = currentCategory === "leadership_choice";
  const votingOpen = ballot?.cycle?.phase === "voting";

  const setChoiceForCurrent = (nomineeMembershipId: string) => {
    if (!currentCategory) return;
    setValidationError("");
    setSelections((prev) => {
      const next = { ...prev };
      if (!nomineeMembershipId) {
        delete next[currentCategory];
      } else {
        next[currentCategory] = nomineeMembershipId;
      }
      return next;
    });
  };

  const allUnchanged =
    totalCategories > 0 &&
    eligibleCategories.every((row) => {
      const saved = savedVotesByCategory.get(row.key);
      return Boolean(saved?.onBallot && saved.nomineeMembershipId === selections[row.key]);
    });

  const submitAllVotes = async () => {
    if (busy || !votingOpen || !ballot) return;
    const missing = eligibleCategories.filter((row) => !selections[row.key]);
    if (missing.length) {
      const message = `Please select a nominee for: ${missing.map((row) => row.label).join(", ")}.`;
      setValidationError(message);
      showError(message);
      return;
    }
    if (allUnchanged) {
      showError("Your votes are already submitted.");
      return;
    }
    setValidationError("");
    setBusy(true);
    try {
      await api("/api/org/me/rewards/ballot/submit", {
        method: "POST",
        body: JSON.stringify({
          votes: eligibleCategories.map((row) => ({
            category: row.key,
            nomineeMembershipId: selections[row.key],
          })),
        }),
      });
      await onChanged("Your votes have been submitted.");
      await load(currentCategory);
    } catch (err) {
      const message = errorText(err, "Could not submit your votes.");
      setValidationError(message);
      showError(message);
    } finally {
      setBusy(false);
    }
  };

  const removeVote = async () => {
    if (busy || !currentCategory) return;
    setBusy(true);
    setValidationError("");
    try {
      const query = `?category=${encodeURIComponent(currentCategory)}`;
      await api(`/api/org/me/rewards/vote${query}`, { method: "DELETE" });
      await onChanged(`Your vote for ${currentCategoryLabel} was removed.`);
      await load(currentCategory);
    } catch (err) {
      showError(errorText(err, "Could not remove your vote."));
    } finally {
      setBusy(false);
    }
  };

  const phase = ballot?.cycle?.phase ?? null;
  const votingNotStarted =
    Boolean(ballot) && (!phase || phase === "nomination" || phase === "review");
  const votingClosedEmpty =
    Boolean(ballot) && !ballot?.myVote && (phase === "closed" || phase === "announced");

  if (ballot && (votingNotStarted || votingClosedEmpty || previewEmpty)) {
    const emptyCopy =
      phase === "closed"
        ? {
            title: "Voting is closed",
            detail: "The voting period has ended for this cycle.",
          }
        : phase === "announced"
          ? {
              title: "Winners announced",
              detail: "Voting has ended and winners have been announced for this cycle.",
            }
          : {
              title: "Voting is not open yet",
              detail: "You can cast your vote once the voting phase begins.",
            };
    return (
      <RewardSpot
        src="/rewards-voting-soon.png"
        title={emptyCopy.title}
        detail={emptyCopy.detail}
        className="rr-voting-soon-empty"
      />
    );
  }

  if (
    ballot &&
    votingOpen &&
    ballot.nominees.length &&
    !readyToPick &&
    !ballot.myVote &&
    !(ballot.myVotes && ballot.myVotes.some((vote) => vote.onBallot)) &&
    !ballot.otherCategoryVote
  ) {
    return (
      <RewardSpot
        src="/rewards-cast-vote.png"
        title="Voting is now open!"
        detail="Cast your vote and recognize a colleague who went above and beyond. Make your vote count!"
        className="rr-voting-open-prompt"
        action={
          <Button type="button" className="rr-cast-btn" onClick={() => setReadyToPick(true)}>
            {leadership ? "Make your pick" : "Cast your vote"}
          </Button>
        }
      />
    );
  }

  return (
    <div className="rr-voting-panel">
      {error ? (
        <div className="rr-error is-inline" role="alert">
          <p>{error}</p>
          <Button type="button" variant="ghost" onClick={() => void load(currentCategory)}>
            Retry
          </Button>
        </div>
      ) : null}
      {!ballot && !error ? <LoadingMark label="Loading ballot" /> : null}
      {ballot && votingOpen ? (
        <section className="rr-voting-hero">
          <div className="rr-voting-hero-lead">
            <span className="rr-voting-hero-icon" aria-hidden="true">
              <Vote size={20} strokeWidth={1.8} />
            </span>
            <div>
              <h2>Cast your votes</h2>
              <p>Choose one nominee in each award category to complete your ballot.</p>
            </div>
          </div>
          <div className="rr-voting-hero-divider" aria-hidden="true" />
          <div className="rr-voting-hero-progress">
            <span className="rr-voting-hero-progress-label">
              {completedCount} of {totalCategories}{" "}
              {totalCategories === 1 ? "category" : "categories"} completed
            </span>
            <div
              className="rr-voting-progress-track"
              role="progressbar"
              aria-label="Ballot completion progress"
              aria-valuemin={0}
              aria-valuemax={totalCategories}
              aria-valuenow={completedCount}
            >
              <div className="rr-voting-progress-fill" style={{ width: `${progressPercent}%` }} />
            </div>
          </div>
        </section>
      ) : null}
      {ballot && votingOpen && totalCategories > 0 ? (
        <div className="rr-voting-category-section">
          <span className="rr-voting-category-label">Award category</span>
          <div className="rr-voting-category-bar">
            <div className="rr-voting-category-select-group">
              <div className="rr-ballot-category">
                <Select
                  aria-label="Award category"
                  value={currentCategory}
                  disabled={busy}
                  onChange={(nextValue) => setActiveCategory(nextValue)}
                  options={eligibleCategories.map((category) => ({
                    value: category.key,
                    label: category.label,
                  }))}
                  renderLabel={(option) => {
                    const isCompleted = Boolean(selections[option.value]);
                    return (
                      <span className="rr-cat-option-label">
                        {isCompleted ? (
                          <CheckCircle2 size={16} className="rr-cat-check" aria-hidden="true" />
                        ) : null}
                        <span>{option.label}</span>
                      </span>
                    );
                  }}
                />
              </div>
              {isCurrentCategorySaved ? (
                <span className="rr-voted-pill">
                  <CheckCircle2 size={14} aria-hidden="true" />
                  <span>Voted</span>
                </span>
              ) : null}
            </div>
            {totalCategories > 1 ? (
              <div className="rr-voting-nav">
                <button
                  type="button"
                  className="rr-voting-nav-btn"
                  aria-label="Previous award category"
                  disabled={busy || currentIndex <= 0}
                  onClick={() => {
                    const prev = eligibleCategories[currentIndex - 1];
                    if (prev) setActiveCategory(prev.key);
                  }}
                >
                  <ChevronLeft size={16} aria-hidden="true" />
                </button>
                <span className="rr-voting-nav-count">
                  {currentIndex + 1} of {totalCategories}
                </span>
                <button
                  type="button"
                  className="rr-voting-nav-btn"
                  aria-label="Next award category"
                  disabled={busy || currentIndex >= totalCategories - 1}
                  onClick={() => {
                    const next = eligibleCategories[currentIndex + 1];
                    if (next) setActiveCategory(next.key);
                  }}
                >
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
      {ballot && !votingOpen ? <p className="rr-muted">Voting is not open right now.</p> : null}
      {ballot && votingOpen && currentSaved && !currentSaved.onBallot ? (
        <p className="rr-note" role="note">
          <Info size={16} aria-hidden /> Your vote in {currentCategoryLabel} no longer counts. Pick
          again.
        </p>
      ) : null}
      {ballot && votingOpen && !currentSaved && ballot.otherCategoryVote ? (
        <p className="rr-note" role="note">
          <Info size={16} aria-hidden /> Your earlier vote no longer counts. Vote again.
        </p>
      ) : null}
      {ballot && votingOpen && !ballot.nominees.length ? (
        <RewardSpot
          src="/rewards-cast-vote.png"
          title="Nobody is on the ballot yet"
          detail="Check back after nominations are reviewed."
        />
      ) : null}
      {ballot && votingOpen && ballot.nominees.length ? (
        <fieldset className="rr-ballot-list" disabled={busy}>
          <legend className="rr-sr">Nominees for {currentCategoryLabel}</legend>
          {ballot.nominees.map((nominee) => {
            const selected = choice === nominee.membershipId;
            return (
              <label
                key={nominee.membershipId}
                className={`rr-ballot-item${selected ? " is-selected" : ""}${nominee.isSelf ? " is-self" : ""}`}
              >
                <input
                  type="radio"
                  name={`rr-vote-${currentCategory}`}
                  value={nominee.membershipId}
                  checked={selected}
                  disabled={nominee.isSelf}
                  onChange={() => setChoiceForCurrent(nominee.membershipId)}
                />
                <span className="rr-ballot-body">
                  <RewardPersonChip
                    person={nominee.person}
                    note={nominee.isSelf ? "That's you. You can't vote for yourself." : undefined}
                  />
                  <CitationText text={nominee.citation} />
                </span>
              </label>
            );
          })}
        </fieldset>
      ) : null}
      {validationError ? (
        <p className="field-error rr-voting-validation-error" role="alert">
          {validationError}
        </p>
      ) : null}
      {votingOpen && ballot?.nominees.length ? (
        <div className="rr-voting-footer">
          <div className="rr-voting-deadline-pill">
            <Calendar size={16} aria-hidden="true" />
            <span>
              Voting closes <strong>{formatDateTime(ballot.cycle?.votingClosesAt)}</strong>
            </span>
          </div>
          <div className="rr-voting-footer-actions">
            {isCurrentCategorySaved ? (
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => void removeVote()}
              >
                Remove vote
              </Button>
            ) : choice ? (
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => setChoiceForCurrent("")}
              >
                Clear selection
              </Button>
            ) : null}
            <Button
              type="button"
              disabled={busy || allUnchanged}
              onClick={() => void submitAllVotes()}
            >
              Submit my votes
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
