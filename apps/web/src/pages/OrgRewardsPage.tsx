import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Award, CheckCircle2, Info, PenLine, Trophy, Users, Vote } from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import {
  AWARD_LABELS,
  citationCheck,
  formatDate,
  formatDateTime,
  PHASE_LABELS,
  phaseSteps,
  timeLeft,
  type MyRewardsDashboard,
  type AwardType,
  type RewardBallot,
  type RewardCandidate,
  type RewardCycle,
  type RewardPerson,
  type StepState,
  voteUnchanged,
} from "../lib/rewards";
import Button from "../ui/Button";
import ConfirmDialog from "../ui/ConfirmDialog";
import FormModal from "../ui/FormModal";
import LoadingMark from "../ui/LoadingMark";
import { PersonAvatar } from "../ui/PersonAvatar";
import Select from "../ui/Select";
import GuideModal from "../ui/GuideModal";

type Tab = "winners" | "nominations" | "awards" | "received";

const TABS: Array<{ id: Tab; label: string }> = [
  { id: "winners", label: "Winners" },
  { id: "nominations", label: "Your nominations" },
  { id: "awards", label: "My awards" },
  { id: "received", label: "Citations received" },
];

const isTab = (value: string | null): value is Tab => TABS.some((tab) => tab.id === value);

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

export function NoWinnersEmpty({ message, awardIcon = false }: { message: string; awardIcon?: boolean }) {
  return (
    <div className="rr-no-winners-empty" role="status">
      <img src="/rewards-no-winners.svg" alt="" width="181" height="92" />
      {awardIcon ? <Award className="rr-empty-award-icon" size={22} aria-hidden /> : null}
      <p>{message}</p>
    </div>
  );
}

export function RewardStepper({
  cycle,
  compact = false,
}: {
  cycle: RewardCycle;
  compact?: boolean;
}) {
  const steps = phaseSteps(cycle);
  const nomination = steps[0]!;
  const nominationState: StepState = cycle.phase === "review" ? "current" : nomination.state;
  const votingSkipped = Boolean(cycle.endedWithoutWinners && !cycle.votingClosedAt);
  const votingState: StepState = votingSkipped
    ? "skipped"
    : cycle.phase === "voting"
      ? "current"
      : cycle.phase === "closed" || cycle.phase === "announced"
        ? "done"
        : "upcoming";
  const winnersState: StepState = cycle.endedWithoutWinners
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
            ? cycle.nominationClosedAt
              ? `Closed ${formatDateTime(cycle.nominationClosedAt)}`
              : "Under HR review"
            : `Open until ${formatDateTime(cycle.nominationClosesAt)}`
          : cycle.nominationClosedAt
            ? `Closed ${formatDateTime(cycle.nominationClosedAt)}`
            : `Opens ${formatDateTime(cycle.nominationOpenedAt)}`,
    },
    {
      label: "Voting",
      state: votingState,
      detail:
        votingState === "skipped"
          ? "Voting skipped"
          : votingState === "current"
            ? `Closes ${formatDateTime(cycle.votingClosesAt)}`
            : votingState === "done"
              ? `Closed ${formatDateTime(cycle.votingClosedAt ?? cycle.votingClosesAt)}`
              : cycle.phase === "review"
                ? "After HR review"
                : "After nominations",
    },
    {
      label: "Winners",
      state: winnersState,
      detail:
        winnersState === "done"
          ? `Announced ${formatDateTime(cycle.announcedAt)}`
          : winnersState === "current"
            ? "Ready to announce"
            : winnersState === "skipped"
              ? "No winners this month"
              : "After voting",
    },
  ];
  return (
    <ol className={`rr-stepper${compact ? " is-compact" : ""}`} aria-label="Program progress">
      {milestones.map((step, index) => (
        <li key={step.label} className={`rr-step is-${step.state}`}>
          <span className="rr-step-icon" aria-hidden>
            {step.state === "done" ? (
              <CheckCircle2 size={19} />
            ) : index === 0 ? (
              <Users size={19} />
            ) : index === 1 ? (
              <Vote size={19} />
            ) : (
              <Trophy size={19} />
            )}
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

function AnnouncementProgress({ announcedAt }: { announcedAt: string | null }) {
  const steps = [
    { label: "Nominations", detail: "Completed" },
    { label: "Voting", detail: "Completed" },
    {
      label: "Winners",
      detail: announcedAt ? `Announced ${formatDateTime(announcedAt)}` : "Announced",
    },
  ];

  return (
    <ol className="rr-stepper is-compact rr-announcement-steps" aria-label="Program progress">
      {steps.map((step) => (
        <li key={step.label} className="rr-step is-done">
          <span className="rr-step-icon" aria-hidden>
            <CheckCircle2 size={19} />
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

function AnnouncementCycleCard({
  cycle,
  announcedAt,
}: {
  cycle: MyRewardsDashboard["winners"][number]["cycle"];
  announcedAt: string | null;
}) {
  return (
    <section className="rr-card rr-cycle-card rr-cycle-announced" aria-labelledby="rr-current-title">
      <div className="rr-cycle-intro">
        <div className="rr-cycle-copy">
          <p className="rr-cycle-status is-announced">
            <span aria-hidden /> Cycle complete <span aria-hidden>·</span> {cycle.label}
          </p>
          <h2 id="rr-current-title">{cycle.label} recognition results</h2>
          <p>See the colleagues recognized by your team in this monthly cycle.</p>
        </div>
        <aside className="rr-deadline-card" aria-label="Winners announcement">
          <small>Winners announced</small>
          <strong>Complete</strong>
          <span>{announcedAt ? formatDateTime(announcedAt) : cycle.label}</span>
        </aside>
      </div>
      <div className="rr-cycle-progress">
        <div className="rr-cycle-progress-heading">
          <span>Rewards &amp; Recognition for</span>
          <strong>{cycle.label}</strong>
        </div>
        <AnnouncementProgress announcedAt={announcedAt} />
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
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [nominateOpen, setNominateOpen] = useState(false);
  const [editing, setEditing] = useState<MyRewardsDashboard["nominations"][number] | null>(null);
  const [withdrawing, setWithdrawing] = useState<MyRewardsDashboard["nominations"][number] | null>(
    null,
  );
  const [withdrawBusy, setWithdrawBusy] = useState(false);
  const [ballotOpen, setBallotOpen] = useState(false);
  const [winnersOpen, setWinnersOpen] = useState(false);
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
        showNominate={Boolean(
          current?.cycle.phase === "nomination" && data.eligible,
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
        <CurrentCycleCard
          current={current}
          eligible={data.eligible}
          isLeadershipPicker={isLeadershipPicker}
          onVote={() => setBallotOpen(true)}
          onShowNominations={() =>
            setQuery({ tab: "nominations", year: String(current.cycle.periodYear) })
          }
        />
      ) : latestAnnounced ? (
        <AnnouncementCycleCard
          cycle={latestAnnounced.cycle}
          announcedAt={latestAnnounced.announcedAt}
        />
      ) : (
        <section className="rr-no-program" role="status">
          <Trophy size={20} aria-hidden />
          <div>
            <strong>No program is running right now</strong>
            <p>When HR opens nominations, you’ll see the cycle here.</p>
          </div>
        </section>
      )}

      <section className="rr-card rr-results-card">
        <div className="rr-results-navigation">
          <div className="rr-history-tabs" role="tablist" aria-label="Rewards history">
            {TABS.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                className={tab === item.id ? "active" : ""}
                onClick={() => setQuery({ tab: item.id === "winners" ? null : item.id })}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="rr-results-actions">
            {data.winners.some((month) => month.winners.length > 0) ? (
              <Button type="button" variant="ghost" onClick={() => setWinnersOpen(true)}>
                View all
              </Button>
            ) : null}
            <label className="rr-year">
              <span>Year</span>
              <Select
                compact
                matchTrigger
                value={String(data.year)}
                onChange={(value) => setQuery({ year: value })}
                options={data.years.map((value) => ({ value: String(value), label: String(value) }))}
              />
            </label>
          </div>
        </div>

        {loading ? <LoadingMark label="Loading" /> : null}
        {!loading && tab === "winners" ? <WinnersTab data={data} /> : null}
        {!loading && tab === "nominations" ? (
          <NominationsTab
            data={data}
            onEdit={(row) => setEditing(row)}
            onWithdraw={(row) => setWithdrawing(row)}
          />
        ) : null}
        {!loading && tab === "awards" ? <AwardsTab data={data} /> : null}
        {!loading && tab === "received" ? <ReceivedTab data={data} /> : null}
      </section>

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

      <BallotDrawer
        open={ballotOpen}
        onClose={() => setBallotOpen(false)}
        onChanged={async (message) => {
          showSuccess(message);
          await load();
        }}
      />

      <FormModal
        open={winnersOpen}
        title="Past winners"
        description="All announced winners and their awards."
        submitLabel="Close"
        hideCancel
        pinned
        className="rr-modal rr-winners-modal"
        onClose={() => setWinnersOpen(false)}
        onSubmit={() => setWinnersOpen(false)}
      >
        <div className="rr-winners-list">
          {data.winners
            .filter((month) => month.winners.length > 0)
            .flatMap((month) =>
              month.winners.map((winner) => (
                <article className="rr-announced-winner" key={winner.id}>
                  <div>
                    <strong>{month.cycle.label}</strong>
                    <RewardPersonChip person={winner.person} size="md" />
                    <span className={`rr-award is-${winner.awardType}`}>
                      <Award size={13} aria-hidden /> {AWARD_LABELS[winner.awardType]}
                    </span>
                  </div>
                  <span className="rr-winner-votes">
                    {winner.voteCount} vote{winner.voteCount === 1 ? "" : "s"}
                  </span>
                </article>
              )),
            )}
        </div>
      </FormModal>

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
  const [open, setOpen] = useState(false);
  return (
    <header className="page-header rr-header">
      <div>
        <h1>Rewards &amp; Recognition</h1>
        <p className="rr-subtitle">Going above and beyond. Recognize a colleague every month.</p>
      </div>
      <div className="page-header-actions">
        {showNominate ? (
          <Button type="button" onClick={onNominate}>
            <PenLine size={15} aria-hidden /> Nominate a colleague
          </Button>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          className="rr-howto-icon-button"
          aria-label="How it works"
          title="How it works"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <Info size={18} aria-hidden />
        </Button>
      </div>
      {open ? (
        <GuideModal
          title="How Rewards & Recognition works"
          onClose={() => setOpen(false)}
          confirmLabel="Got it"
          className="rr-how-it-works-modal"
        >
          <div className="rr-howto">
            <p className="rr-howto-intro">
              A simple monthly cycle helps everyone recognize meaningful contributions.
            </p>
            <ol className="rr-howto-steps">
              <li>
                <strong>Nominate a colleague</strong>
                <p>
                  Share what they did and why it mattered in at least 25 words. You can nominate
                  multiple colleagues, once per person each month.
                </p>
              </li>
              <li>
                <strong>Review nominations</strong>
                <p>HR reviews submissions and prepares one combined citation for each nominee.</p>
              </li>
              <li>
                <strong>Cast your vote</strong>
                <p>
                  Vote for Employee&apos;s Choice before voting closes. Leadership selects the
                  Leadership Choice winner. Vote counts stay private until results are announced.
                </p>
              </li>
              <li>
                <strong>Celebrate the winners</strong>
                <p>
                  Winners receive a ₹500 voucher, or ₹1,000 if they receive both awards in the same
                  month.
                </p>
              </li>
            </ol>
          </div>
        </GuideModal>
      ) : null}
    </header>
  );
}

function RecentWinnersPanel({
  data,
  onViewAll,
}: {
  data: MyRewardsDashboard;
  onViewAll: () => void;
}) {
  const latest = [...data.winners]
    .filter((month) => month.winners.length > 0)
    .toSorted(
      (a, b) =>
        b.cycle.periodYear * 12 +
        b.cycle.periodMonth -
        (a.cycle.periodYear * 12 + a.cycle.periodMonth),
    )[0];

  return (
    <section className="rr-card rr-overview-panel rr-overview-winners">
      <div className="rr-overview-panel-heading">
        <div>
          <p className="rr-kicker">Recognition</p>
          <h2>Past winners</h2>
        </div>
        {latest ? (
          <button
            type="button"
            className="overview-view-all rr-overview-view-all"
            onClick={onViewAll}
          >
            View all
          </button>
        ) : null}
      </div>
      {latest ? (
        <div className="rr-announced-winners">
          {latest.winners.map((winner) => (
            <article className="rr-announced-winner" key={winner.id}>
              <div>
                <strong>{latest.cycle.label}</strong>
                <RewardPersonChip person={winner.person} size="md" />
                <span className={`rr-award is-${winner.awardType}`}>
                  <Award size={13} aria-hidden /> {AWARD_LABELS[winner.awardType]}
                </span>
              </div>
              <span className="rr-winner-votes">
                {winner.voteCount} vote{winner.voteCount === 1 ? "" : "s"}
              </span>
            </article>
          ))}
        </div>
      ) : (
        <NoWinnersEmpty message="No past winners to display." />
      )}
    </section>
  );
}

function CurrentCycleCard({
  current,
  eligible,
  isLeadershipPicker,
  onVote,
  onShowNominations,
}: {
  current: NonNullable<MyRewardsDashboard["current"]>;
  eligible: boolean;
  isLeadershipPicker: boolean;
  onVote: () => void;
  onShowNominations: () => void;
}) {
  const { cycle } = current;
  const leadership = current.voteCategory === "leadership_choice" || isLeadershipPicker;
  const voteNoun = leadership ? "Leadership Choice pick" : "vote";
  const deadline =
    cycle.phase === "nomination"
      ? cycle.nominationClosesAt
      : cycle.phase === "voting"
        ? cycle.votingClosesAt
        : cycle.phase === "review"
          ? cycle.nominationClosedAt
          : cycle.phase === "closed"
            ? cycle.votingClosedAt
            : cycle.announcedAt;
  const phaseLabel =
    cycle.phase === "nomination"
      ? "Nominations"
      : cycle.phase === "voting"
        ? "Voting"
        : cycle.phase === "review"
          ? "Nominations"
          : cycle.phase === "closed"
            ? "Voting"
            : "Winners";
  const countdown =
    cycle.phase === "nomination" || cycle.phase === "voting" ? timeLeft(deadline) : null;
  const countdownSummary = countdown
    ? countdown === "closing now"
      ? "Closes now"
      : countdown.startsWith("closes in ")
        ? `Closes in ${countdown.slice("closes in ".length)}`
        : countdown.charAt(0).toUpperCase() + countdown.slice(1)
    : null;
  const title =
    cycle.phase === "nomination"
      ? `Recognize a colleague in ${cycle.label}`
      : cycle.phase === "review"
        ? `${cycle.label} nominations are under review`
        : cycle.phase === "voting"
          ? `Vote for ${cycle.label} recognition`
          : cycle.phase === "closed"
            ? `${cycle.label} voting is complete`
            : `Congratulations to ${cycle.label} winners`;
  const description =
    cycle.phase === "nomination"
      ? "Celebrate someone who has gone above and beyond. Share a specific example of their impact."
      : cycle.phase === "review"
        ? "Nominations are closed. HR is reviewing submissions before voting opens."
        : cycle.phase === "voting"
          ? leadership
            ? "Read the nominees’ citations and select this month’s Leadership Choice."
            : "Read the nominees’ citations and vote for this month’s Employee’s Choice."
          : cycle.phase === "closed"
            ? "Voting has closed. The results will be announced soon."
            : "Here are the colleagues your team recognized this month.";
  return (
    <section className="rr-card rr-current rr-cycle-card" aria-labelledby="rr-current-title">
      <div className="rr-cycle-intro">
        <div className="rr-cycle-copy">
          <p className={`rr-cycle-status is-${cycle.phase}`}>
            <span aria-hidden /> {cycle.phase === "nomination" ? "Open" : PHASE_LABELS[cycle.phase]}{" "}
            <span aria-hidden>·</span> {cycle.label}
          </p>
          <h2 id="rr-current-title">{title}</h2>
          <p>{description}</p>
        </div>
        <aside className="rr-deadline-card" aria-label={`${phaseLabel} phase status`}>
          <small>{phaseLabel}</small>
          <strong>
            {cycle.phase === "nomination" || cycle.phase === "voting"
              ? "Open"
              : PHASE_LABELS[cycle.phase]}
          </strong>
          <span>
            {countdownSummary ?? (deadline ? formatDateTime(deadline) : "Date to be confirmed")}
            {countdownSummary && deadline ? ` · ${formatDateTime(deadline)}` : ""}
          </span>
        </aside>
      </div>
      <div className="rr-cycle-progress">
        <div className="rr-cycle-progress-heading">
          <span>Rewards &amp; Recognition for</span>
          <strong>{cycle.label}</strong>
        </div>
        <RewardStepper cycle={cycle} compact />
      </div>
      <div className={`rr-current-body${cycle.phase === "nomination" ? " is-nomination" : ""}`}>
        {cycle.phase === "nomination" ? (
          <>
            {current.myNominations ? (
              <div className="rr-nomination-summary">
                <CheckCircle2 size={19} aria-hidden />
                <div>
                  <strong>
                    You’ve nominated {current.myNominations} colleague
                    {current.myNominations === 1 ? "" : "s"} this month
                  </strong>
                  <span>Your nomination has been submitted for this cycle.</span>
                </div>
                <Button type="button" variant="ghost" onClick={onShowNominations}>
                  See nominations
                </Button>
              </div>
            ) : null}
          </>
        ) : null}

        {cycle.phase === "review" ? (
          <p className="rr-cycle-footnote">Voting will open once HR completes its review.</p>
        ) : null}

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

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rr-empty">{children}</p>;
}

function WinnersTab({ data }: { data: MyRewardsDashboard }) {
  const [awardFilter, setAwardFilter] = useState<"all" | AwardType>("all");
  const months = data.winners.filter((row) => row.winners.length || row.endedWithoutWinners);
  if (!months.length) {
    return <NoWinnersEmpty message={`No winners were announced in ${data.year}.`} />;
  }
  const filteredMonths = months
    .map((month) => ({
      ...month,
      winners:
        awardFilter === "all"
          ? month.winners
          : month.winners.filter((winner) => winner.awardType === awardFilter),
    }))
    .filter((month) => month.winners.length > 0 || (awardFilter === "all" && month.endedWithoutWinners));
  return (
    <div className="rr-winners-content">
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
        {(["employee_choice", "leadership_choice"] as const).map((award) => (
          <button
            key={award}
            type="button"
            className={`people-tab-pill${awardFilter === award ? " is-active" : ""}`}
            aria-pressed={awardFilter === award}
            onClick={() => setAwardFilter(award)}
          >
            {AWARD_LABELS[award]}
          </button>
        ))}
      </div>
      {filteredMonths.length ? (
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
                <ul className="rr-winner-list">
                  {month.winners.map((winner) => (
                    <li key={winner.id} className="rr-winner">
                      <div className="rr-winner-head">
                        <RewardPersonChip person={winner.person} size="md" />
                        <span className={`rr-award is-${winner.awardType}`}>
                          <Award size={13} aria-hidden /> {AWARD_LABELS[winner.awardType]}
                        </span>
                        <span className="rr-winner-votes">
                          {winner.voteCount} vote{winner.voteCount === 1 ? "" : "s"}
                        </span>
                      </div>
                      <CitationText text={winner.citation} />
                    </li>
                  ))}
                </ul>
              )}
            </article>
          ))}
        </div>
      ) : (
        <NoWinnersEmpty
          message={`No ${awardFilter === "all" ? "winners" : AWARD_LABELS[awardFilter].toLowerCase()} were announced in ${data.year}.`}
        />
      )}
    </div>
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
  onEdit,
  onWithdraw,
}: {
  data: MyRewardsDashboard;
  onEdit: (row: MyRewardsDashboard["nominations"][number]) => void;
  onWithdraw: (row: MyRewardsDashboard["nominations"][number]) => void;
}) {
  if (!data.nominations.length) return <Empty>You didn't nominate anyone in {data.year}.</Empty>;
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

function AwardsTab({ data }: { data: MyRewardsDashboard }) {
  if (!data.awards.length) {
    return <NoWinnersEmpty message={`You have no awards in ${data.year} yet.`} awardIcon />;
  }
  return (
    <ul className="rr-list">
      {data.awards.map((row) => (
        <li key={row.id} className="rr-list-item">
          <div className="rr-list-head">
            <span className={`rr-award is-${row.awardType}`}>
              <Trophy size={13} aria-hidden /> {AWARD_LABELS[row.awardType]}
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
      submitLabel={editing ? "Save changes" : "Submit nomination"}
      className="rr-modal"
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
              placeholder={available.length ? "Search by name" : "Nobody left to nominate"}
              disabled={!available.length}
              options={available.map((row) => ({
                value: row.id,
                label: [row.name, row.designation].filter(Boolean).join(" · "),
              }))}
            />
          )}
          {already ? (
            <small className="rr-muted">
              {already} colleague{already === 1 ? " is" : "s are"} hidden because you already
              nominated them this month. Edit those from Your nominations.
            </small>
          ) : null}
        </label>
      ) : null}
      <label className="field">
        <span>Citation</span>
        <textarea
          rows={8}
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

function BallotDrawer({
  open,
  onClose,
  onChanged,
}: {
  open: boolean;
  onClose: () => void;
  onChanged: (message: string) => Promise<void>;
}) {
  const { showError } = useAppSnackbar();
  const [ballot, setBallot] = useState<RewardBallot | null>(null);
  const [error, setError] = useState("");
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError("");
    try {
      const body = await api<{ success: true; data: RewardBallot }>("/api/org/me/rewards/ballot");
      setBallot(body.data);
      setChoice(body.data.myVote?.onBallot ? body.data.myVote.nomineeMembershipId : "");
    } catch (err) {
      setError(errorText(err, "Could not load the ballot."));
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setBallot(null);
    void load();
  }, [open, load]);

  const leadership = ballot?.category === "leadership_choice";
  const votingOpen = ballot?.cycle?.phase === "voting";
  const counted = Boolean(ballot?.myVote?.onBallot);

  const cast = async () => {
    if (busy || !choice || !votingOpen) return;
    if (voteUnchanged(ballot, choice)) {
      onClose();
      return;
    }
    setBusy(true);
    try {
      await api("/api/org/me/rewards/vote", {
        method: "PUT",
        body: JSON.stringify({ nomineeMembershipId: choice }),
      });
      onClose();
      await onChanged(
        counted
          ? "Your vote was changed."
          : leadership
            ? "Your Leadership Choice pick was saved."
            : "Your vote was saved.",
      );
    } catch (err) {
      showError(errorText(err, "Could not save your vote."));
      await load();
    } finally {
      setBusy(false);
    }
  };

  const removeVote = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await api("/api/org/me/rewards/vote", { method: "DELETE" });
      onClose();
      await onChanged("Your vote was removed.");
    } catch (err) {
      showError(errorText(err, "Could not remove your vote."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormModal
      open={open}
      drawer
      title={leadership ? "Leadership Choice" : "Employee's Choice"}
      description={
        ballot?.cycle
          ? `${ballot.cycle.label} · ${leadership ? "Pick one nominee." : "One vote. You can change it until voting closes."}`
          : undefined
      }
      busy={busy}
      submitLabel={counted ? "Change vote" : leadership ? "Save pick" : "Cast vote"}
      className="rr-ballot"
      onClose={() => (busy ? undefined : onClose())}
      onSubmit={cast}
    >
      {error ? (
        <div className="rr-error is-inline" role="alert">
          <p>{error}</p>
          <Button type="button" variant="ghost" onClick={() => void load()}>
            Retry
          </Button>
        </div>
      ) : null}
      {!ballot && !error ? <LoadingMark label="Loading ballot" /> : null}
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
        <p className="rr-muted">There is nobody on the ballot right now. Check back later.</p>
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
      {ballot?.myVote && votingOpen ? (
        <div className="rr-row-actions">
          <Button type="button" variant="ghost" disabled={busy} onClick={() => void removeVote()}>
            Remove my vote
          </Button>
        </div>
      ) : null}
    </FormModal>
  );
}
