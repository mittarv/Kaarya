import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Award, Check, CheckCircle2, Grid2X2, Info, List, Trophy, Users, Vote } from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import {
  awardLabel,
  citationCheck,
  formatDate,
  phaseSteps,
  timeLeft,
  type MyRewardsDashboard,
  type RewardBallot,
  type RewardCandidate,
  type RewardCycle,
  type RewardPerson,
  voteUnchanged,
} from "../lib/rewards";
import Button from "../ui/Button";
import PagedTable from "../ui/PagedTable";
import ConfirmDialog from "../ui/ConfirmDialog";
import FormModal from "../ui/FormModal";
import LoadingMark from "../ui/LoadingMark";
import { PersonAvatar } from "../ui/PersonAvatar";
import Select from "../ui/Select";
import { RewardStepMark, RewardTrophyMark } from "../ui/RewardMarks";

type Tab = "winners" | "nominations" | "voting" | "awards" | "received";
type WinnersView = "grid" | "list";

const TABS: Array<{ id: Tab; label: string; icon: typeof Trophy }> = [
  { id: "winners", label: "Winners", icon: Trophy },
  { id: "nominations", label: "Nominations", icon: Users },
  { id: "voting", label: "Voting", icon: Vote },
  { id: "awards", label: "My Award", icon: Award },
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
}: {
  src: string;
  title?: string;
  detail?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className={`rr-spot${action ? " has-action" : ""}`} role="status">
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

function AnnouncementProgress() {
  const steps = [
    { label: "Nominations", state: "done" },
    { label: "Voting", state: "done" },
    { label: "Winners", state: "current" },
  ];

  return (
    <ol className="rr-stepper is-numbered" aria-label="Program progress">
      {steps.map((step) => (
        <li key={step.label} className={`rr-step is-${step.state}`}>
          <span className="rr-step-marker" aria-hidden>
            {step.state === "done" ? <Check size={16} /> : null}
          </span>
          <span className="rr-step-label">{step.label}</span>
        </li>
      ))}
    </ol>
  );
}

function AnnouncementCycleCard({
  cycle,
}: {
  cycle: MyRewardsDashboard["winners"][number]["cycle"];
}) {
  return (
    <section
      className="rr-card rr-cycle-card rr-cycle-announced"
      aria-labelledby="rr-current-title"
    >
      <div className="rr-cycle-intro">
        <div className="rr-cycle-copy">
          <h2 id="rr-current-title">Congratulations to {monthOf(cycle.label)}&apos;s winners!</h2>
          <p className="rr-cycle-lead">
            Thank you to everyone who nominated and voted. Here are the colleagues your team chose
            to recognize this month.
          </p>
          <div className="rr-cycle-progress">
            <AnnouncementProgress />
          </div>
        </div>
        <aside className="rr-deadline-card is-complete" aria-label="Winners announcement">
          <small>{cycle.label}</small>
          <strong>Completed</strong>
        </aside>
      </div>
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
  const latestAnnounced = [...data.winners]
    .filter((month) => month.winners.length > 0)
    .toSorted(
      (a, b) =>
        b.cycle.periodYear * 12 +
        b.cycle.periodMonth -
        (a.cycle.periodYear * 12 + a.cycle.periodMonth),
    )[0];

  return (
    <div className="rr-page">
      <RewardsHeader
        showNominate={Boolean(current?.cycle.phase === "nomination" && data.eligible)}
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
        <CurrentCycleCard
          current={current}
          eligible={data.eligible}
          isLeadershipPicker={isLeadershipPicker}
          onVote={() => setQuery({ tab: "voting" })}
        />
      ) : latestAnnounced ? (
        <AnnouncementCycleCard cycle={latestAnnounced.cycle} />
      ) : (
        <section className="rr-no-program" role="status">
          <RewardTrophyMark />
          <div>
            <strong>No program is running right now</strong>
            <p>When HR opens nominations, you’ll see the cycle here.</p>
          </div>
        </section>
      )}

      <div className="rr-results">
        <div className="rr-results-navigation">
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
                  className={`people-tab-pill${isSelected ? " is-active" : ""}`}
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
              <div className="rr-view-toggle" role="group" aria-label="Winner display">
                <button
                  type="button"
                  aria-label="Grid view"
                  aria-pressed={winnersView === "grid"}
                  className={winnersView === "grid" ? "is-active" : ""}
                  onClick={() => setWinnersView("grid")}
                >
                  <Grid2X2 size={16} aria-hidden />
                </button>
                <button
                  type="button"
                  aria-label="List view"
                  aria-pressed={winnersView === "list"}
                  className={winnersView === "list" ? "is-active" : ""}
                  onClick={() => setWinnersView("list")}
                >
                  <List size={17} aria-hidden />
                </button>
              </div>
            ) : null}
            <label className="rr-year">
              <span>Year</span>
              <Select
                compact
                matchTrigger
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

        <section className="rr-card rr-results-card">
          {loading ? <LoadingMark label="Loading" /> : null}
          {!loading && tab === "winners" ? <WinnersTab data={data} view={winnersView} /> : null}
          {!loading && tab === "nominations" ? (
            <NominationsTab
              data={data}
              canNominate={Boolean(data.eligible && current?.cycle.phase === "nomination")}
              onNominate={() => setNominateOpen(true)}
              onEdit={(row) => setEditing(row)}
              onWithdraw={(row) => setWithdrawing(row)}
            />
          ) : null}
          {!loading && tab === "voting" ? (
            <BallotPanel
              open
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
        confirmLabel="Withdraw"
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
    <header className="page-header rr-header">
      <div>
        <h1>Rewards &amp; Recognition</h1>
        <p className="rr-subtitle">Going above and beyond? Recognize a colleague every month.</p>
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
  eligible,
  isLeadershipPicker,
  onVote,
}: {
  current: NonNullable<MyRewardsDashboard["current"]>;
  eligible: boolean;
  isLeadershipPicker: boolean;
  onVote: () => void;
}) {
  const { cycle } = current;
  const leadership = current.voteCategory === "leadership_choice" || isLeadershipPicker;
  const voteNoun = leadership ? "Leadership Choice pick" : "vote";
  const month = monthOf(cycle.label);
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
  return (
    <section className="rr-card rr-current rr-cycle-card" aria-labelledby="rr-current-title">
      <div className="rr-cycle-intro">
        <div className="rr-cycle-copy">
          {cycle.phase === "review" ? (
            <p className="rr-review-callout">Voting will open once HR completes its review.</p>
          ) : (
            <p className={`rr-cycle-status is-${cycle.phase}`}>
              <span aria-hidden /> {status} <span aria-hidden>·</span> {cycle.label}
            </p>
          )}
          <h2 id="rr-current-title">{title}</h2>
          <p className="rr-cycle-lead">{description}</p>
        </div>
        <aside
          className={`rr-deadline-card${counting ? "" : " is-complete"}`}
          aria-label={deadlineLabel}
        >
          <small>{deadlineLabel}</small>
          <strong>{deadlineValue}</strong>
        </aside>
      </div>
      <div className="rr-cycle-progress">
        <div className="rr-cycle-progress-heading">
          <span>Rewards &amp; Recognition for</span>
          <strong>{cycle.label}</strong>
        </div>
        <RewardStepper cycle={cycle} compact />
      </div>
      <div className="rr-current-body">
        {cycle.phase === "voting" ? (
          <>
            {current.myVote && current.myVote.onBallot ? (
              <p className="rr-voted">
                <CheckCircle2 size={16} aria-hidden /> Your {voteNoun}:{" "}
                <strong>{current.myVote.nominee?.name ?? "a nominee"}</strong>. You can change it
                until voting closes.
              </p>
            ) : null}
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
            {eligible ? (
              <div className="rr-actions">
                <Button type="button" onClick={onVote}>
                  <Vote size={15} aria-hidden />
                  {current.myVote?.onBallot
                    ? `Change ${voteNoun}`
                    : leadership
                      ? "Make your pick"
                      : "Vote now"}
                </Button>
              </div>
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
    </section>
  );
}

function WinnersTab({ data, view }: { data: MyRewardsDashboard; view: WinnersView }) {
  const [awardFilter, setAwardFilter] = useState<"all" | string>("all");
  const [selectedWinner, setSelectedWinner] = useState<
    MyRewardsDashboard["winners"][number]["winners"][number] | null
  >(null);
  const months = data.winners.filter((row) => row.winners.length || row.endedWithoutWinners);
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
  if (!months.length) {
    return (
      <NoWinnersEmpty
        message={`No winners announced in ${data.year} yet`}
        detail={
          "Winners appear here after the voting and results stages.\nNominate someone to get this month’s cycle moving."
        }
      />
    );
  }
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
  return (
    <div className={`rr-winners-content is-${view}`}>
      <div
        className="people-tabs-row rr-award-filters"
        role="group"
        aria-label="Filter winners by award"
      >
        <button
          type="button"
          className={`people-tab-pill${awardFilter === "all" ? " is-active" : ""}`}
          aria-pressed={awardFilter === "all"}
          onClick={() => setAwardFilter("all")}
        >
          All winners
        </button>
        {filters.map((award) => (
          <button
            key={award.key}
            type="button"
            className={`people-tab-pill${awardFilter === award.key ? " is-active" : ""}`}
            aria-pressed={awardFilter === award.key}
            onClick={() => setAwardFilter(award.key)}
          >
            {award.label}
          </button>
        ))}
      </div>
      {filteredMonths.length ? (
        view === "grid" ? (
          <div className="rr-months">
            {filteredMonths.map((month) => (
              <article
                key={month.cycle.id}
                className={`rr-month${month.endedWithoutWinners ? " is-ended-without-winners" : ""}`}
              >
                <header>
                  <h3>{month.cycle.label}</h3>
                  {month.announcedAt ? (
                    <small>Announced {formatDate(month.announcedAt)}</small>
                  ) : null}
                </header>
                {month.endedWithoutWinners ? (
                  <NoWinnersEmpty message="This month ended without winners." />
                ) : (
                  <ul className="rr-winner-list is-grid">
                    {month.winners.map((winner) => (
                      <li key={winner.id} className="rr-winner">
                        <div className="rr-winner-head">
                          <RewardPersonChip person={winner.person} size="md" />
                          <span
                            className={`rr-award is-${winner.awardType}`}
                            title={awardLabel(winner.awardType, data.categories)}
                            aria-label={awardLabel(winner.awardType, data.categories)}
                          >
                            <RewardTrophyMark className="rr-inline-mark" />
                            {awardLabel(winner.awardType, data.categories)}
                          </span>
                          <span className="rr-winner-votes">
                            {winner.voteCount} vote{winner.voteCount === 1 ? "" : "s"}
                          </span>
                          <button
                            type="button"
                            className="rr-winner-details-trigger"
                            aria-label={`View details for ${winner.person?.name ?? "winner"}`}
                            aria-haspopup="dialog"
                            onClick={() => setSelectedWinner(winner)}
                          >
                            <Info size={14} aria-hidden />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </article>
            ))}
          </div>
        ) : (
          <WinnersTable months={filteredMonths} data={data} onSelect={setSelectedWinner} />
        )
      ) : (
        <NoWinnersEmpty
          message={`No ${awardFilter === "all" ? "winners" : filterLabel.toLowerCase()} were announced in ${data.year}.`}
        />
      )}
      <FormModal
        open={Boolean(selectedWinner)}
        title="Winner details"
        submitLabel="Close"
        hideCancel
        hideCloseButton
        className="rr-modal rr-winner-details-modal"
        onClose={() => setSelectedWinner(null)}
        onSubmit={() => setSelectedWinner(null)}
      >
        {selectedWinner ? (
          <div className="rr-winner-details">
            <div className="rr-winner-details-person">
              <RewardPersonChip person={selectedWinner.person} size="lg" />
              <span className={`rr-award is-${selectedWinner.awardType}`}>
                <RewardTrophyMark className="rr-inline-mark" />
                {awardLabel(selectedWinner.awardType, data.categories)}
              </span>
              <small>
                {selectedWinner.voteCount} vote{selectedWinner.voteCount === 1 ? "" : "s"}
              </small>
            </div>
            <div className="rr-winner-details-citation">
              <h3>Citation</h3>
              <p>{selectedWinner.citation}</p>
            </div>
          </div>
        ) : null}
      </FormModal>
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
  onSelect: (winner: MyRewardsDashboard["winners"][number]["winners"][number]) => void;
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
                    <span className={`rr-award is-${row.winner.awardType}`}>
                      <RewardTrophyMark className="rr-inline-mark" />
                      {awardLabel(row.winner.awardType, data.categories)}
                    </span>
                  </td>
                  <td>{row.winner.voteCount}</td>
                  <td>
                    <button
                      type="button"
                      className="rr-link"
                      onClick={() => {
                        if (row.winner) onSelect(row.winner);
                      }}
                      aria-label={`View details for ${row.winner.person?.name ?? "winner"}`}
                      aria-haspopup="dialog"
                    >
                      View details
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

function NominationsTab({
  data,
  canNominate,
  onNominate,
  onEdit,
  onWithdraw,
}: {
  data: MyRewardsDashboard;
  canNominate: boolean;
  onNominate: () => void;
  onEdit: (row: MyRewardsDashboard["nominations"][number]) => void;
  onWithdraw: (row: MyRewardsDashboard["nominations"][number]) => void;
}) {
  if (!data.nominations.length) {
    return (
      <RewardSpot
        src="/rewards-nominate.png"
        title={canNominate ? undefined : `You didn't nominate anyone in ${data.year}.`}
        action={
          canNominate ? (
            <Button type="button" className="rr-nominate-btn" onClick={onNominate}>
              Nominate a colleague
            </Button>
          ) : undefined
        }
      />
    );
  }
  return (
    <ul className="rr-list">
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
            <CitationText text={row.citation} />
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
            <span className={`rr-award is-${row.awardType}`}>
              <RewardTrophyMark className="rr-inline-mark" />{" "}
              {awardLabel(row.awardType, data.categories)}
            </span>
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
        <label className="field">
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
              searchable
              value={nomineeId}
              onChange={setNomineeId}
              placeholder={available.length ? "Search Colleague" : "Nobody left to nominate"}
              disabled={!available.length}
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
        </label>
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
  onChanged,
}: {
  open: boolean;
  onChanged: (message: string) => Promise<void>;
}) {
  const { showError } = useAppSnackbar();
  const [ballot, setBallot] = useState<RewardBallot | null>(null);
  const [error, setError] = useState("");
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [readyToPick, setReadyToPick] = useState(false);

  const load = useCallback(async (category?: string) => {
    setError("");
    try {
      const query = category ? `?category=${encodeURIComponent(category)}` : "";
      const body = await api<{ success: true; data: RewardBallot }>(
        `/api/org/me/rewards/ballot${query}`,
      );
      setBallot(body.data);
      setChoice(body.data.myVote?.onBallot ? body.data.myVote.nomineeMembershipId : "");
      setReadyToPick((already) => already || Boolean(body.data.myVote));
    } catch (err) {
      setError(errorText(err, "Could not load the ballot."));
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setBallot(null);
    setReadyToPick(false);
    void load();
  }, [open, load]);

  const leadership = ballot?.category === "leadership_choice";
  const votingOpen = ballot?.cycle?.phase === "voting";
  const counted = Boolean(ballot?.myVote?.onBallot);

  const cast = async () => {
    if (busy || !choice || !votingOpen) return;
    if (voteUnchanged(ballot, choice)) return;
    setBusy(true);
    try {
      await api("/api/org/me/rewards/vote", {
        method: "PUT",
        body: JSON.stringify({ nomineeMembershipId: choice, category: ballot?.category }),
      });
      await onChanged(
        counted
          ? "Your vote was changed."
          : leadership
            ? "Your Leadership Choice pick was saved."
            : "Your vote was saved.",
      );
    } catch (err) {
      showError(errorText(err, "Could not save your vote."));
      await load(ballot?.category);
    } finally {
      setBusy(false);
    }
  };

  const removeVote = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const query = ballot?.category ? `?category=${encodeURIComponent(ballot.category)}` : "";
      await api(`/api/org/me/rewards/vote${query}`, { method: "DELETE" });
      await onChanged("Your vote was removed.");
    } catch (err) {
      showError(errorText(err, "Could not remove your vote."));
    } finally {
      setBusy(false);
    }
  };

  const submitLabel = counted ? "Change vote" : leadership ? "Save pick" : "Cast your vote";
  const votingSoon =
    Boolean(ballot) &&
    !votingOpen &&
    (!ballot?.cycle || ballot.cycle.phase === "nomination" || ballot.cycle.phase === "review");

  if (ballot && votingSoon) {
    const phase = ballot.cycle?.phase;
    return (
      <RewardSpot
        src="/rewards-voting-soon.png"
        title="Voting will begin soon"
        detail={
          phase === "review"
            ? "HR is reviewing nominations. Voting opens when that review is finished."
            : phase === "nomination"
              ? "Nominations are still open. Voting starts after they close."
              : "Voting opens once this month's cycle begins."
        }
      />
    );
  }

  if (
    ballot &&
    votingOpen &&
    ballot.nominees.length &&
    !readyToPick &&
    !ballot.myVote &&
    !ballot.otherCategoryVote
  ) {
    return (
      <RewardSpot
        src="/rewards-cast-vote.png"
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
      {ballot?.cycle ? (
        <p className="rr-voting-intro">
          {ballot.cycle.label} ·{" "}
          {leadership
            ? "Pick one nominee."
            : "One vote per category. You can change it until voting closes."}
        </p>
      ) : null}
      {error ? (
        <div className="rr-error is-inline" role="alert">
          <p>{error}</p>
          <Button type="button" variant="ghost" onClick={() => void load(ballot?.category)}>
            Retry
          </Button>
        </div>
      ) : null}
      {!ballot && !error ? <LoadingMark label="Loading ballot" /> : null}
      {ballot && ballot.categories.length ? (
        <label className="field rr-ballot-category">
          <span>Award category</span>
          <select
            value={ballot.category}
            disabled={busy}
            onChange={(event) => void load(event.target.value)}
          >
            <option value={ballot.defaultCategory}>{awardLabel(ballot.defaultCategory)}</option>
            {ballot.categories.map((category) => (
              <option key={category.key} value={category.key}>
                {category.label}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {ballot && !votingOpen ? <p className="rr-muted">Voting is not open right now.</p> : null}
      {ballot && votingOpen && ballot.myVote && !ballot.myVote.onBallot ? (
        <p className="rr-note" role="note">
          <Info size={16} aria-hidden /> Your vote no longer counts. Pick again.
        </p>
      ) : null}
      {ballot && votingOpen && !ballot.myVote && ballot.otherCategoryVote ? (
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
          <legend className="rr-sr">Nominees</legend>
          {ballot.nominees.map((nominee) => (
            <label
              key={nominee.membershipId}
              className={`rr-ballot-item${choice === nominee.membershipId ? " is-selected" : ""}${nominee.isSelf ? " is-self" : ""}`}
            >
              <input
                type="radio"
                name="rr-vote"
                value={nominee.membershipId}
                checked={choice === nominee.membershipId}
                disabled={nominee.isSelf}
                onChange={() => setChoice(nominee.membershipId)}
              />
              <span className="rr-ballot-body">
                <RewardPersonChip
                  person={nominee.person}
                  note={nominee.isSelf ? "That's you. You can't vote for yourself." : undefined}
                />
                <CitationText text={nominee.citation} />
              </span>
            </label>
          ))}
        </fieldset>
      ) : null}
      {votingOpen && ballot?.nominees.length ? (
        <div className="rr-row-actions">
          {ballot.myVote ? (
            <Button type="button" variant="ghost" disabled={busy} onClick={() => void removeVote()}>
              Remove my vote
            </Button>
          ) : null}
          <Button type="button" disabled={busy || !choice} onClick={() => void cast()}>
            {submitLabel}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
