import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AlertTriangle, Award, CalendarClock, CheckCircle2, Plus, Trophy } from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import {
  announcedSelection,
  AWARD_LABELS,
  AWARD_TYPES,
  canReopenNominations,
  closingIsValid,
  closingWithinLimit,
  countWords,
  defaultClosing,
  formatDateTime,
  fromLocalInputValue,
  GROUP_CITATION_MAX_WORDS,
  groupCitationDraft,
  MAX_PHASE_DAYS,
  nominationCountLabel,
  offLeaderPicks,
  PHASE_LABELS,
  REMOVAL_REASON_MAX_CHARS,
  sameSelection,
  selectionCount,
  startableMonths,
  suggestedSelection,
  toggleWinner,
  toLocalInputValue,
  type AdminCycleDetail,
  type AdminCycleList,
  type AdminNomination,
  type AdminNominee,
  type AdminResults,
  type AwardType,
  type RewardPhase,
  type WinnerSelection,
} from "../lib/rewards";
import Button from "../ui/Button";
import ConfirmDialog from "../ui/ConfirmDialog";
import FormModal from "../ui/FormModal";
import LoadingMark from "../ui/LoadingMark";
import Select from "../ui/Select";
import { NoWinnersEmpty, RewardPersonChip, RewardStepper } from "./OrgRewardsPage";

const errorText = (err: unknown, fallback: string) =>
  err instanceof Error && err.message ? err.message : fallback;

const RESULTS_PHASES = new Set<RewardPhase>(["voting", "closed", "announced"]);

const post = (path: string, body?: unknown, method = "POST") =>
  api(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });

type DateDialog =
  | { kind: "start" }
  | { kind: "nomination-deadline" }
  | { kind: "voting-deadline" }
  | { kind: "open-voting" }
  | { kind: "reopen-nominations" }
  | { kind: "reopen-voting" };

type Confirm = "close-nominations" | "close-voting" | "end-without-winners";

export default function OrgRewardsAdminPage({ permissions }: { permissions: string[] }) {
  const canManage = permissions.includes("rewards.manage");
  const canAnnounce = permissions.includes("rewards.announce");
  const { showError, showSuccess } = useAppSnackbar();
  const [params, setParams] = useSearchParams();
  const [activeView, setActiveView] = useState<"dashboard" | "review">("dashboard");
  const selectedId = params.get("cycle");
  const [list, setList] = useState<AdminCycleList | null>(null);
  const [listError, setListError] = useState("");
  const [detail, setDetail] = useState<AdminCycleDetail | null>(null);
  const [detailError, setDetailError] = useState("");
  const [detailLoading, setDetailLoading] = useState(false);
  const [results, setResults] = useState<AdminResults | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [dateDialog, setDateDialog] = useState<DateDialog | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [announcing, setAnnouncing] = useState<"announce" | "correct" | null>(null);
  const detailSeq = useRef(0);

  const loadList = useCallback(async () => {
    try {
      const body = await api<{ success: true; data: AdminCycleList }>("/api/org/rewards");
      setList(body.data);
      setListError("");
      return body.data;
    } catch (err) {
      setListError(errorText(err, "Could not load reward cycles."));
      return null;
    }
  }, []);

  const activeId = useMemo(() => {
    if (!list) return null;
    if (selectedId && list.cycles.some((row) => row.id === selectedId)) return selectedId;
    return list.cycles.find((row) => row.phase !== "announced")?.id ?? list.cycles[0]?.id ?? null;
  }, [list, selectedId]);

  const loadDetail = useCallback(async (cycleId: string) => {
    const seq = ++detailSeq.current;
    setDetailLoading(true);
    try {
      const body = await api<{ success: true; data: AdminCycleDetail }>(
        `/api/org/rewards/${cycleId}`,
      );
      if (seq !== detailSeq.current) return;
      setDetail(body.data);
      setDetailError("");
      if (RESULTS_PHASES.has(body.data.cycle.phase)) {
        const res = await api<{ success: true; data: AdminResults }>(
          `/api/org/rewards/${cycleId}/results`,
        );
        if (seq === detailSeq.current) setResults(res.data);
      } else {
        setResults(null);
      }
    } catch (err) {
      if (seq !== detailSeq.current) return;
      setDetailError(errorText(err, "Could not load this cycle."));
    } finally {
      if (seq === detailSeq.current) setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (activeId) void loadDetail(activeId);
    else {
      setDetail(null);
      setResults(null);
    }
  }, [activeId, loadDetail]);

  const refresh = async () => {
    await loadList();
    if (activeId) await loadDetail(activeId);
  };

  const selectCycle = (id: string) => {
    const next = new URLSearchParams(params);
    next.set("cycle", id);
    setParams(next, { replace: true });
  };

  /** Runs one action at a time; a second click while busy is ignored. */
  const run = async (key: string, work: () => Promise<unknown>, success: string) => {
    if (busy) return false;
    setBusy(key);
    try {
      await work();
      showSuccess(success);
      return true;
    } catch (err) {
      showError(errorText(err, "That didn't work. Refresh and try again."));
      await refresh();
      return false;
    } finally {
      setBusy(null);
    }
  };

  const cycle = detail?.cycle ?? null;
  const openCycle = list?.cycles.find((row) => row.phase !== "announced") ?? null;
  const cycleOptions = (list?.cycles ?? []).map((row) => ({
    value: row.id,
    label:
      row.phase === "announced"
        ? `${row.label} · Winners announced`
        : `${row.label} · ${PHASE_LABELS[row.phase]}`,
  }));
  const reviewNominee = detail?.nominees.find((row) => row.membershipId === reviewing) ?? null;

  if (!list && !listError) return <LoadingMark label="Loading Rewards & Recognition" />;

  return (
    <div className="rr-page rr-admin">
      <header className="page-header rr-header">
        <div>
          <h1>Rewards &amp; Recognition</h1>
          <p className="rr-subtitle">
            Run the monthly program, review nominations, and announce winners.
          </p>
        </div>
      </header>

      {listError ? (
        <div className="rr-error" role="alert">
          <p>{listError}</p>
          <Button type="button" onClick={() => void loadList()}>
            Try again
          </Button>
        </div>
      ) : null}

      {list?.cycles.length ? (
        <div className="rr-admin-toolbar">
          <div
            className="people-tabs-row rr-admin-view-toggle"
            role="tablist"
            aria-label="Rewards views"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeView === "dashboard"}
              aria-controls="rr-admin-view-panel"
              className={`people-tab-pill${activeView === "dashboard" ? " is-active" : ""}`}
              onClick={() => setActiveView("dashboard")}
            >
              Rewards Dashboard
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeView === "review"}
              aria-controls="rr-admin-view-panel"
              className={`people-tab-pill${activeView === "review" ? " is-active" : ""}`}
              onClick={() => setActiveView("review")}
            >
              Review Nominations
            </button>
          </div>
          <label className="rr-campaign-picker">
            <span className="rr-sr">Campaign</span>
            <Select
              value={activeId ?? ""}
              onChange={selectCycle}
              options={cycleOptions}
              placeholder="Select a campaign"
              aria-label="Select campaign"
              className="rr-campaign-select"
            />
          </label>
        </div>
      ) : null}

      {list && !list.cycles.length ? (
        <section className="rr-card rr-idle">
          <Trophy size={20} aria-hidden />
          <div>
            <h2>No months yet</h2>
            <p>
              {canManage
                ? "Start the nomination phase to open nominations. Everyone gets notified."
                : "Nobody has started a Rewards & Recognition month yet."}
            </p>
          </div>
          {canManage ? (
            <Button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => setDateDialog({ kind: "start" })}
            >
              <Plus size={15} aria-hidden /> Start Nomination Phase
            </Button>
          ) : null}
        </section>
      ) : null}

      {list && list.cycles.length ? (
        <div
          className="rr-admin-main"
          id="rr-admin-view-panel"
          role="tabpanel"
          aria-label={activeView === "dashboard" ? "Rewards Dashboard" : "Review Nominations"}
        >
          {detailError ? (
            <div className="rr-error" role="alert">
              <p>{detailError}</p>
              <Button type="button" onClick={() => activeId && void loadDetail(activeId)}>
                Try again
              </Button>
            </div>
          ) : null}
          {!detail && detailLoading ? <LoadingMark label="Loading month" /> : null}
          {detail && cycle && activeView === "dashboard" ? (
            <>
              {cycle.phase === "announced" && !cycle.endedWithoutWinners ? (
                <section className="rr-announcement-banner" aria-label="Cycle announcement">
                  <span className="rr-announcement-icon" aria-hidden>
                    <Trophy size={19} />
                  </span>
                  <div className="rr-announcement-copy">
                    <p className="rr-kicker">
                      Winners announced <span aria-hidden>·</span> {cycle.label}
                    </p>
                    <h2>{cycle.label} cycle is complete</h2>
                    <p>
                      {cycle.announcedAt
                        ? `Winners were announced on ${formatDateTime(cycle.announcedAt)}.`
                        : "The winners for this cycle have been announced."}
                    </p>
                  </div>
                  <div className="rr-announcement-status">
                    <small>{cycle.label}</small>
                    <strong>Completed</strong>
                    <small>Recognition results are available below.</small>
                  </div>
                  <Button
                    type="button"
                    className="rr-announcement-view-all"
                    onClick={() =>
                      document.getElementById("rr-admin-winners")?.scrollIntoView({
                        behavior: "smooth",
                        block: "start",
                      })
                    }
                  >
                    View announcement
                  </Button>
                </section>
              ) : null}
              <section className="rr-card rr-dashboard-progress">
                <div className="rr-dashboard-progress-title">
                  <span>Rewards &amp; Recognition for</span>
                  <h2>{cycle.label}</h2>
                </div>
                <RewardStepper cycle={cycle} />
              </section>

              <div className="rr-overview-grid">
                <section className="rr-card rr-overview-panel">
                  <div className="rr-overview-panel-heading">
                    <div>
                      <p className="rr-kicker">
                        {cycle.endedWithoutWinners ? "Month status" : "Current phase"}
                      </p>
                      <h2>
                        {cycle.endedWithoutWinners
                          ? "Ended without winners"
                          : PHASE_LABELS[cycle.phase]}
                      </h2>
                    </div>
                  </div>
                  <PhaseActions
                    detail={detail}
                    canManage={canManage}
                    canAnnounce={canAnnounce}
                    busy={busy}
                    onDate={setDateDialog}
                    onConfirm={setConfirm}
                    onAnnounce={setAnnouncing}
                  />
                  {canManage && !openCycle ? (
                    <div className="rr-actions">
                      <Button
                        type="button"
                        disabled={Boolean(busy)}
                        onClick={() => setDateDialog({ kind: "start" })}
                      >
                        <Plus size={15} aria-hidden /> Start Nomination Phase
                      </Button>
                    </div>
                  ) : null}
                </section>

                <section
                  className="rr-card rr-overview-panel rr-overview-winners"
                  id="rr-admin-winners"
                >
                  <div className="rr-overview-panel-heading">
                    <div>
                      <p className="rr-kicker">Recognition</p>
                      <h2>Winners</h2>
                    </div>
                    <Trophy size={20} aria-hidden />
                  </div>
                  {results?.awards.some((award) => award.winners.length) ? (
                    <div className="rr-announced-winners">
                      {results.awards.flatMap((award) =>
                        award.winners.map((winner) => (
                          <article className="rr-announced-winner" key={winner.id}>
                            <div>
                              <strong>{award.label}</strong>
                              <RewardPersonChip person={winner.person} size="md" />
                            </div>
                            <span className="rr-winner-votes">
                              {winner.voteCount} vote{winner.voteCount === 1 ? "" : "s"}
                            </span>
                          </article>
                        )),
                      )}
                    </div>
                  ) : (
                    <NoWinnersEmpty
                      message={
                        cycle.phase === "announced"
                          ? "No winners to display for this month."
                          : "Winners will appear here after they are announced."
                      }
                    />
                  )}
                </section>
              </div>

              {results ? (
                <ResultsPanel
                  results={results}
                  canCorrect={canAnnounce}
                  disabled={Boolean(busy)}
                  onCorrect={() => setAnnouncing("correct")}
                />
              ) : null}
            </>
          ) : null}
          {detail && cycle && activeView === "review" ? (
            <NomineeTable
              detail={detail}
              showVotes={RESULTS_PHASES.has(cycle.phase)}
              onReview={(id) => setReviewing(id)}
            />
          ) : null}
        </div>
      ) : null}

      <DateDialogModal
        dialog={dateDialog}
        list={list}
        detail={detail}
        busy={Boolean(busy)}
        onClose={() => setDateDialog(null)}
        onSubmit={async (dialog, closesAt, period) => {
          const id = cycle?.id;
          const ok = await (async () => {
            switch (dialog.kind) {
              case "start":
                return run(
                  "start",
                  async () => {
                    const body = await api<{ success: true; data: { id: string } }>(
                      "/api/org/rewards",
                      {
                        method: "POST",
                        body: JSON.stringify({ ...period, nominationClosesAt: closesAt }),
                      },
                    );
                    selectCycle(body.data.id);
                  },
                  "Nominations are open. Everyone was notified.",
                );
              case "nomination-deadline":
              case "voting-deadline":
                return run(
                  dialog.kind,
                  () =>
                    post(
                      `/api/org/rewards/${id}/deadline`,
                      {
                        which: dialog.kind === "nomination-deadline" ? "nomination" : "voting",
                        closesAt,
                      },
                      "PATCH",
                    ),
                  "Closing date updated.",
                );
              case "open-voting":
                return run(
                  "open-voting",
                  () => post(`/api/org/rewards/${id}/open-voting`, { votingClosesAt: closesAt }),
                  "Voting is open. Everyone was notified.",
                );
              case "reopen-nominations":
                return run(
                  "reopen-nominations",
                  () =>
                    post(`/api/org/rewards/${id}/reopen-nominations`, {
                      nominationClosesAt: closesAt,
                    }),
                  "Nominations reopened.",
                );
              case "reopen-voting":
                return run(
                  "reopen-voting",
                  () => post(`/api/org/rewards/${id}/reopen-voting`, { votingClosesAt: closesAt }),
                  "Voting reopened.",
                );
            }
          })();
          if (ok) {
            setDateDialog(null);
            await refresh();
          }
        }}
      />

      <ConfirmDialog
        className="rr-confirm-dialog"
        open={confirm !== null}
        title={
          confirm === "close-nominations"
            ? "Close nominations now?"
            : confirm === "close-voting"
              ? "Close voting now?"
              : "End this month without winners?"
        }
        description={
          confirm === "close-nominations"
            ? "Nobody can nominate after this. You can reopen nominations later if you need to."
            : confirm === "close-voting"
              ? "Nobody can vote or change their vote after this. You can reopen voting before winners are announced."
              : detail?.nominees.length
                ? "Nobody is left on the ballot, because every nomination was withdrawn or removed or the nominees have left. There is nobody to announce. This closes the month."
                : "Nobody was nominated this month, so there is nobody to announce. This closes the month."
        }
        confirmLabel={
          confirm === "close-nominations"
            ? "Close nominations"
            : confirm === "close-voting"
              ? "Close voting"
              : "End month"
        }
        busy={Boolean(busy)}
        danger={confirm === "end-without-winners"}
        onClose={() => (busy ? undefined : setConfirm(null))}
        onConfirm={() =>
          void (async () => {
            if (!cycle || !confirm) return;
            const ok = await run(
              confirm,
              () => post(`/api/org/rewards/${cycle.id}/${confirm}`),
              confirm === "close-nominations"
                ? "Nominations closed."
                : confirm === "close-voting"
                  ? "Voting closed."
                  : "Month ended without winners.",
            );
            if (ok) {
              setConfirm(null);
              await refresh();
            }
          })()
        }
      />

      <GroupCitationDrawer
        nominee={reviewNominee}
        cycleId={cycle?.id ?? null}
        phase={cycle?.phase ?? "announced"}
        canManage={canManage}
        readiness={detail?.readiness ?? null}
        onClose={() => setReviewing(null)}
        onChanged={refresh}
      />

      <AnnounceDialog
        mode={announcing}
        results={results}
        onClose={() => setAnnouncing(null)}
        onDone={async (message) => {
          setAnnouncing(null);
          showSuccess(message);
          await refresh();
        }}
      />
    </div>
  );
}

function PhaseActions({
  detail,
  canManage,
  canAnnounce,
  busy,
  onDate,
  onConfirm,
  onAnnounce,
}: {
  detail: AdminCycleDetail;
  canManage: boolean;
  canAnnounce: boolean;
  busy: string | null;
  onDate: (dialog: DateDialog) => void;
  onConfirm: (confirm: Confirm) => void;
  onAnnounce: (mode: "announce" | "correct") => void;
}) {
  const { cycle, readiness } = detail;
  const disabled = Boolean(busy);
  const noNominees = readiness.total === 0;
  const actions: React.ReactNode[] = [];

  if (cycle.phase === "nomination") {
    if (canManage) {
      actions.push(
        <Button
          key="close"
          type="button"
          disabled={disabled}
          onClick={() => onConfirm("close-nominations")}
        >
          Close nominations now
        </Button>,
        <Button
          key="deadline"
          type="button"
          variant="ghost"
          disabled={disabled}
          onClick={() => onDate({ kind: "nomination-deadline" })}
        >
          <CalendarClock size={15} aria-hidden /> Change closing date
        </Button>,
      );
    }
  }
  if (cycle.phase === "review") {
    if (canManage && !noNominees) {
      actions.push(
        <Button
          key="open"
          type="button"
          disabled={disabled || readiness.ready < readiness.total}
          title={
            readiness.ready < readiness.total
              ? "Write or update the group citation for every nominee first."
              : undefined
          }
          onClick={() => onDate({ kind: "open-voting" })}
        >
          Open voting
        </Button>,
      );
    }
    if (canManage && canReopenNominations(cycle.phase)) {
      actions.push(
        <Button
          key="reopen"
          type="button"
          variant="ghost"
          disabled={disabled}
          onClick={() => onDate({ kind: "reopen-nominations" })}
        >
          Reopen nominations
        </Button>,
      );
    }
    if (canAnnounce && noNominees) {
      actions.push(
        <Button
          key="end"
          type="button"
          disabled={disabled}
          onClick={() => onConfirm("end-without-winners")}
        >
          End without winners
        </Button>,
      );
    }
  }
  if (cycle.phase === "voting" && canManage) {
    actions.push(
      <Button
        key="close"
        type="button"
        disabled={disabled}
        onClick={() => onConfirm("close-voting")}
      >
        Close voting now
      </Button>,
      <Button
        key="deadline"
        type="button"
        variant="ghost"
        disabled={disabled}
        onClick={() => onDate({ kind: "voting-deadline" })}
      >
        <CalendarClock size={15} aria-hidden /> Change closing date
      </Button>,
    );
  }
  if (cycle.phase === "closed") {
    if (canAnnounce && !noNominees) {
      actions.push(
        <Button
          key="announce"
          type="button"
          disabled={disabled}
          onClick={() => onAnnounce("announce")}
        >
          <Trophy size={15} aria-hidden /> Announce winners
        </Button>,
      );
    }
    if (canAnnounce && noNominees) {
      actions.push(
        <Button
          key="end"
          type="button"
          disabled={disabled}
          onClick={() => onConfirm("end-without-winners")}
        >
          End without winners
        </Button>,
      );
    }
    if (canManage) {
      actions.push(
        <Button
          key="reopen"
          type="button"
          variant="ghost"
          disabled={disabled}
          onClick={() => onDate({ kind: "reopen-voting" })}
        >
          Reopen voting
        </Button>,
      );
    }
  }
  return (
    <div className="rr-admin-status">
      {cycle.phase === "nomination" || cycle.phase === "review" ? (
        <p
          className={`rr-ready${readiness.total && readiness.ready === readiness.total ? " is-done" : ""}`}
        >
          {readiness.total ? (
            <>
              <strong>
                {readiness.ready} of {readiness.total}
              </strong>{" "}
              nominee{readiness.total === 1 ? " has" : "s have"} an up-to-date group citation
              {readiness.ready < readiness.total ? ". Voting can open once all are ready." : "."}
            </>
          ) : (
            "No nominations yet."
          )}
        </p>
      ) : null}
      {cycle.phase === "nomination" ? (
        <p className="rr-muted">Nominations close {formatDateTime(cycle.nominationClosesAt)}.</p>
      ) : null}
      {cycle.phase === "voting" ? (
        <p className="rr-muted">
          Voting closes {formatDateTime(cycle.votingClosesAt)}. {detail.voters.employee_choice} of{" "}
          {detail.voters.eligible} people have voted
          {detail.voters.leadership_choice
            ? `, plus ${detail.voters.leadership_choice} Leadership pick${detail.voters.leadership_choice === 1 ? "" : "s"}`
            : ""}
          .
        </p>
      ) : null}
      {actions.length ? <div className="rr-actions">{actions}</div> : null}
      {!canManage && !canAnnounce ? (
        <p className="rr-muted">You can view this month. Changes need the Run cycles permission.</p>
      ) : null}
    </div>
  );
}

function NomineeTable({
  detail,
  showVotes,
  onReview,
}: {
  detail: AdminCycleDetail;
  showVotes: boolean;
  onReview: (membershipId: string) => void;
}) {
  if (!detail.nominees.length) {
    return (
      <section className="rr-card">
        <h3 className="rr-section-title">Nominees</h3>
        <p className="rr-empty">Nobody has been nominated yet.</p>
      </section>
    );
  }
  return (
    <section className="rr-card">
      <h3 className="rr-section-title">Nominees</h3>
      <div className="data-table-wrap rr-table-wrap">
        <table className="data-table rr-table">
          <thead>
            <tr>
              <th scope="col">Nominee</th>
              <th scope="col">Nominations</th>
              <th scope="col">Citation status</th>
              {showVotes ? <th scope="col">Employee's Choice</th> : null}
              {showVotes ? <th scope="col">Leadership</th> : null}
              <th scope="col">
                <span className="rr-sr">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {detail.nominees.map((nominee) => (
              <tr key={nominee.membershipId} className={nominee.onBallot ? "" : "is-off"}>
                <td>
                  <RewardPersonChip person={nominee.person} />
                </td>
                <td>
                  <Button
                    type="button"
                    variant="ghost"
                    aria-label={nominationCountLabel(
                      nominee.activeNominations,
                      nominee.person?.name ?? "this nominee",
                    )}
                    onClick={() => onReview(nominee.membershipId)}
                  >
                    {nominee.activeNominations}
                  </Button>
                  {nominee.nominations.length > nominee.activeNominations ? (
                    <small className="rr-muted">
                      {" "}
                      (+{nominee.nominations.length - nominee.activeNominations} withdrawn or
                      removed)
                    </small>
                  ) : null}
                </td>
                <td>
                  {!nominee.onBallot ? (
                    <span className="status-pill is-neutral">No active nomination</span>
                  ) : nominee.groupCitationStale ? (
                    <span
                      className="status-pill is-attention"
                      title="A nomination was added or edited after this was saved."
                    >
                      Needs update
                    </span>
                  ) : nominee.groupCitation ? (
                    <span className="status-pill is-success">Ready</span>
                  ) : (
                    <span className="status-pill is-attention">Not submitted</span>
                  )}
                </td>
                {showVotes ? <td>{nominee.votes.employee_choice}</td> : null}
                {showVotes ? <td>{nominee.votes.leadership_choice}</td> : null}
                <td className="rr-cell-action">
                  <Button
                    type="button"
                    className="rr-review-button"
                    onClick={() => onReview(nominee.membershipId)}
                  >
                    Review citations
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function ResultsPanel({
  results,
  canCorrect,
  disabled,
  onCorrect,
}: {
  results: AdminResults;
  canCorrect: boolean;
  disabled: boolean;
  onCorrect: () => void;
}) {
  return (
    <section className="rr-card">
      <div className="rr-results-heading">
        <div className="rr-results-title">
          <h3 className="rr-section-title">Results</h3>
          <p>{results.cycle.label}</p>
        </div>
        {canCorrect && results.cycle.phase === "announced" && !results.cycle.endedWithoutWinners ? (
          <Button type="button" disabled={disabled} onClick={onCorrect}>
            Correct announcement
          </Button>
        ) : null}
      </div>
      <p className="rr-muted">Only people with access to this page can see vote counts.</p>
      <div className="rr-results">
        {results.awards.map((award) => (
          <div key={award.award} className="rr-result">
            <h4>
              <Award size={15} aria-hidden /> {award.label}
            </h4>
            {award.tied ? (
              <p className="rr-tie">
                <AlertTriangle size={14} aria-hidden /> Tied at {award.topVotes} vote
                {award.topVotes === 1 ? "" : "s"}. You'll choose who wins.
              </p>
            ) : null}
            {award.topVotes === 0 ? <p className="rr-muted">No votes yet.</p> : null}
            <ol className="rr-tally">
              {award.tally.map((row) => {
                const share = award.topVotes ? Math.round((row.votes / award.topVotes) * 100) : 0;
                const winner = award.winners.some((w) => w.membershipId === row.membershipId);
                return (
                  <li key={row.membershipId} className={winner ? "is-winner" : ""}>
                    <RewardPersonChip person={row.person} note={row.left ? "Left" : null} />
                    <span className="rr-bar" aria-hidden>
                      <span style={{ width: `${share}%` }} />
                    </span>
                    <strong>{row.votes}</strong>
                    {winner ? <CheckCircle2 size={15} aria-label="Winner" /> : null}
                  </li>
                );
              })}
            </ol>
          </div>
        ))}
      </div>
    </section>
  );
}

function DateDialogModal({
  dialog,
  list,
  detail,
  busy,
  onClose,
  onSubmit,
}: {
  dialog: DateDialog | null;
  list: AdminCycleList | null;
  detail: AdminCycleDetail | null;
  busy: boolean;
  onClose: () => void;
  onSubmit: (
    dialog: DateDialog,
    closesAt: string,
    period: { year: number; month: number },
  ) => Promise<void>;
}) {
  const [value, setValue] = useState("");
  const [month, setMonth] = useState("");
  const [error, setError] = useState("");
  const months = useMemo(
    () => (list ? startableMonths(list.currentPeriod, list.cycles) : []),
    [list],
  );

  const openedFor = useRef<DateDialog | null>(null);

  // Fill the form once per opening. A refresh after a failed save must not wipe the input.
  useEffect(() => {
    if (!dialog) {
      openedFor.current = null;
      return;
    }
    if (openedFor.current === dialog) return;
    openedFor.current = dialog;
    setError("");
    const cycle = detail?.cycle;
    if (dialog.kind === "nomination-deadline" && cycle) {
      setValue(toLocalInputValue(cycle.nominationClosesAt));
    } else if (dialog.kind === "voting-deadline" && cycle) {
      setValue(toLocalInputValue(cycle.votingClosesAt));
    } else {
      setValue(
        defaultClosing(dialog.kind === "start" || dialog.kind === "reopen-nominations" ? 7 : 5),
      );
    }
    if (dialog.kind === "start") setMonth(months[0]?.value ?? "");
  }, [dialog, detail, months]);

  if (!dialog) return null;

  const copy: Record<
    DateDialog["kind"],
    { title: string; label: string; submit: string; text: string }
  > = {
    start: {
      title: "Start nomination phase",
      label: "Nomination deadline",
      submit: "Open nominations",
      text: "Choose the month and deadline. Everyone will be notified when nominations open.",
    },
    "nomination-deadline": {
      title: "Update nomination deadline",
      label: "Nomination deadline",
      submit: "Save deadline",
      text: "Nominations close automatically at this date and time.",
    },
    "voting-deadline": {
      title: "Update voting deadline",
      label: "Voting deadline",
      submit: "Save deadline",
      text: "Voting closes automatically at this date and time.",
    },
    "open-voting": {
      title: "Open voting",
      label: "Voting deadline",
      submit: "Open voting",
      text: "Everyone is notified. Leadership pickers get their own message.",
    },
    "reopen-nominations": {
      title: "Reopen nominations",
      label: "Nomination deadline",
      submit: "Reopen nominations",
      text: "Existing nominations and votes are kept. Voting has to be opened again afterwards. This is recorded in the activity log.",
    },
    "reopen-voting": {
      title: "Reopen voting",
      label: "Voting deadline",
      submit: "Reopen voting",
      text: "Existing votes are kept and people can change them again. This is recorded in the activity log.",
    },
  };
  const text = copy[dialog.kind];

  return (
    <FormModal
      open
      title={text.title}
      description={text.text}
      busy={busy}
      submitLabel={text.submit}
      className="rr-modal"
      onClose={() => (busy ? undefined : onClose())}
      onSubmit={async () => {
        const iso = fromLocalInputValue(value);
        if (!iso || !closingIsValid(value)) {
          setError("Choose a future date and time.");
          return;
        }
        if (!closingWithinLimit(value)) {
          setError(`Choose a deadline within ${MAX_PHASE_DAYS} days.`);
          return;
        }
        let period = { year: 0, month: 0 };
        if (dialog.kind === "start") {
          const option = months.find((row) => row.value === month);
          if (!option) {
            setError("Choose a month.");
            return;
          }
          period = { year: option.year, month: option.month };
        }
        setError("");
        await onSubmit(dialog, iso, period);
      }}
    >
      {dialog.kind === "start" ? (
        <label className="field rr-month-field">
          <span>
            Month <span className="req">*</span>
          </span>
          {months.length ? (
            <Select
              value={month}
              onChange={setMonth}
              options={months.map((row) => ({ value: row.value, label: row.label }))}
            />
          ) : (
            <span className="field-error">Every recent month already has a cycle.</span>
          )}
        </label>
      ) : null}
      <div className="field rr-deadline-field">
        <div className="rr-deadline-label">
          <span>{text.label}</span>
          <span className="rr-required" aria-hidden="true">
            *
          </span>
        </div>
        <div className="rr-deadline-inputs">
          <label className="field rr-date-part">
            <span>
              Date{" "}
              <span className="req" aria-hidden="true">
                *
              </span>
            </span>
            <input
              type="date"
              value={value.slice(0, 10)}
              min={toLocalInputValue(new Date()).slice(0, 10)}
              max={toLocalInputValue(
                new Date(Date.now() + MAX_PHASE_DAYS * 24 * 60 * 60 * 1000),
              ).slice(0, 10)}
              onChange={(event) =>
                setValue(`${event.target.value}T${value.slice(11, 16) || "18:00"}`)
              }
              required
            />
          </label>
          <label className="field rr-date-part">
            <span>
              Time{" "}
              <span className="req" aria-hidden="true">
                *
              </span>
            </span>
            <input
              type="time"
              value={value.slice(11, 16)}
              min={
                value.slice(0, 10) === toLocalInputValue(new Date()).slice(0, 10)
                  ? toLocalInputValue(new Date()).slice(11, 16)
                  : undefined
              }
              max={
                value.slice(0, 10) ===
                toLocalInputValue(
                  new Date(Date.now() + MAX_PHASE_DAYS * 24 * 60 * 60 * 1000),
                ).slice(0, 10)
                  ? toLocalInputValue(
                      new Date(Date.now() + MAX_PHASE_DAYS * 24 * 60 * 60 * 1000),
                    ).slice(11, 16)
                  : undefined
              }
              onChange={(event) => setValue(`${value.slice(0, 10)}T${event.target.value}`)}
              required
            />
          </label>
        </div>
        <small className="rr-muted">Times are shown in your local time.</small>
      </div>
      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
    </FormModal>
  );
}

function GroupCitationDrawer({
  nominee,
  cycleId,
  phase,
  canManage,
  readiness,
  onClose,
  onChanged,
}: {
  nominee: AdminNominee | null;
  cycleId: string | null;
  phase: RewardPhase;
  canManage: boolean;
  readiness: AdminCycleDetail["readiness"] | null;
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<AdminNomination | null>(null);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState("");
  const editable = canManage && (phase === "nomination" || phase === "review");
  const nomineeId = nominee?.membershipId ?? null;
  const savedText = nominee?.groupCitation?.text ?? null;

  useEffect(() => {
    if (nominee) setText(groupCitationDraft(nominee));
    // Reset only when switching nominee or after the saved text changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nomineeId, savedText]);

  if (!nominee || !cycleId) return null;
  const words = countWords(text);
  const dirty = text.trim() !== (savedText ?? "").trim();

  const save = async () => {
    if (!editable || busy) return;
    if (!words) {
      showError("Write the group citation before saving.");
      return;
    }
    if (words > GROUP_CITATION_MAX_WORDS) {
      showError(`Keep the group citation under ${GROUP_CITATION_MAX_WORDS} words.`);
      return;
    }
    setBusy(true);
    try {
      await api(`/api/org/rewards/${cycleId}/group-citations/${nominee.membershipId}`, {
        method: "PUT",
        body: JSON.stringify({ text }),
      });
      showSuccess("Group citation saved.");
      await onChanged();
    } catch (err) {
      showError(errorText(err, "Could not save the group citation."));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!removing || busy) return;
    if (!reason.trim()) {
      setReasonError("Give a reason. The nominator will see it.");
      return;
    }
    setBusy(true);
    try {
      await api(`/api/org/rewards/nominations/${removing.id}/remove`, {
        method: "POST",
        body: JSON.stringify({ reason }),
      });
      showSuccess("Nomination removed. The nominator was notified.");
      setRemoving(null);
      setReason("");
      await onChanged();
    } catch (err) {
      showError(errorText(err, "Could not remove the nomination."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <FormModal
        open
        drawer
        title={nominee.person?.name ?? "Nominee"}
        description={
          readiness
            ? `${readiness.ready} of ${readiness.total} nominees have an up-to-date group citation.`
            : undefined
        }
        busy={busy}
        submitLabel={editable ? "Save group citation" : "Close"}
        hideCancel={!editable}
        hideCloseButton={!editable}
        className="rr-review"
        onClose={() => (busy ? undefined : onClose())}
        onSubmit={editable ? save : onClose}
      >
        <h4 className="rr-section-title">Citations</h4>
        <ul className="rr-list">
          {nominee.nominations.map((row) => (
            <li key={row.id} className={`rr-list-item${row.status === "active" ? "" : " is-off"}`}>
              <div className="rr-list-head">
                <RewardPersonChip
                  person={row.nominator}
                  note={`Nominated ${formatDateTime(row.createdAt)}`}
                />
                {row.status !== "active" ? (
                  <span className="status-pill is-neutral">
                    {row.status === "removed" ? "Removed" : "Withdrawn"}
                  </span>
                ) : null}
              </div>
              <p className="rr-citation-text">{row.citation}</p>
              {row.status === "removed" ? (
                <p className="rr-removed">
                  Removed by {row.removedBy?.name ?? "HR"} on {formatDateTime(row.removedAt)}:{" "}
                  {row.removalReason}
                </p>
              ) : null}
              {editable && row.status === "active" ? (
                <div className="rr-row-actions">
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => {
                      setRemoving(row);
                      setReason("");
                      setReasonError("");
                    }}
                  >
                    Remove
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>

        {nominee.onBallot ? (
          <label className="field">
            <span>Group citation (voters only see this)</span>
            {nominee.groupCitationStale ? (
              <small className="rr-note" role="note">
                A nomination was added or edited after this was saved.
                {editable ? " Its text is added below the saved citation. Edit and save." : ""}
              </small>
            ) : null}
            {editable ? (
              <>
                <textarea rows={9} value={text} onChange={(event) => setText(event.target.value)} />
                <small
                  className={`rr-counter${words && words <= GROUP_CITATION_MAX_WORDS ? " is-ok" : ""}`}
                >
                  {words} / {GROUP_CITATION_MAX_WORDS} words
                  {nominee.groupCitation
                    ? dirty
                      ? " · unsaved changes"
                      : " · saved"
                    : " · not saved yet"}
                </small>
              </>
            ) : (
              <p className="rr-citation-text">{nominee.groupCitation?.text ?? "Not written."}</p>
            )}
          </label>
        ) : (
          <p className="rr-muted">
            This person has no active nomination, so they are not on the ballot.
          </p>
        )}
      </FormModal>

      <FormModal
        open={Boolean(removing)}
        title="Remove this nomination?"
        description={`${removing?.nominator?.name ?? "The nominator"} will be notified with your reason. They can nominate this colleague again while nominations are open. The group citation is cleared so you can rewrite it without this text.`}
        busy={busy}
        submitLabel="Remove nomination"
        className="rr-modal"
        onClose={() => (busy ? undefined : setRemoving(null))}
        onSubmit={remove}
      >
        <label className="field">
          <span>Reason</span>
          <textarea
            rows={4}
            value={reason}
            maxLength={REMOVAL_REASON_MAX_CHARS}
            onChange={(event) => setReason(event.target.value)}
            required
          />
          <small className="rr-muted">
            {reason.length}/{REMOVAL_REASON_MAX_CHARS}
          </small>
        </label>
        {reasonError ? (
          <p className="field-error" role="alert">
            {reasonError}
          </p>
        ) : null}
      </FormModal>
    </>
  );
}

function AnnounceDialog({
  mode,
  results,
  onClose,
  onDone,
}: {
  mode: "announce" | "correct" | null;
  results: AdminResults | null;
  onClose: () => void;
  onDone: (message: string) => Promise<void>;
}) {
  const { showError } = useAppSnackbar();
  const [step, setStep] = useState<1 | 2>(1);
  const [selection, setSelection] = useState<WinnerSelection>({
    employee_choice: [],
    leadership_choice: [],
  });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!mode || !results) return;
    setStep(1);
    setSelection(mode === "correct" ? announcedSelection(results) : suggestedSelection(results));
  }, [mode, results]);

  if (!mode || !results) return null;
  const original = announcedSelection(results);
  const unchanged = mode === "correct" && sameSelection(original, selection);
  const offLeader = offLeaderPicks(results, selection);
  const people = new Map(
    results.awards.flatMap((award) => [
      ...award.winners.map((row) => [row.membershipId, row.person] as const),
      ...award.tally.map((row) => [row.membershipId, row.person] as const),
    ]),
  );
  const nameOf = (id: string) => people.get(id)?.name ?? "A nominee";

  const submit = async () => {
    if (busy) return;
    if (step === 1) {
      if (!selectionCount(selection)) {
        showError("Choose at least one winner.");
        return;
      }
      if (unchanged) {
        showError("These are already the announced winners.");
        return;
      }
      setStep(2);
      return;
    }
    setBusy(true);
    try {
      await api(
        `/api/org/rewards/${results.cycle.id}/${mode === "correct" ? "correct-announcement" : "announce"}`,
        { method: "POST", body: JSON.stringify({ winners: selection }) },
      );
      await onDone(
        mode === "correct"
          ? "Announcement corrected. Newly added winners were notified."
          : "Winners announced. Everyone was notified.",
      );
    } catch (err) {
      showError(errorText(err, "Could not announce the winners."));
      setStep(1);
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormModal
      open
      title={
        mode === "correct"
          ? `Correct ${results.cycle.label} winners`
          : `Announce ${results.cycle.label} winners`
      }
      description={
        step === 1
          ? "Top vote-getters are pre-selected when one person clearly leads. Either award can be left empty."
          : "Check the winners before announcing."
      }
      busy={busy}
      submitLabel={
        step === 1 ? "Review" : mode === "correct" ? "Save correction" : "Announce winners"
      }
      className="rr-announce"
      onClose={() => (busy ? undefined : step === 2 ? setStep(1) : onClose())}
      onSubmit={submit}
    >
      {step === 1 ? (
        results.awards.map((award) => (
          <fieldset key={award.award} className="rr-announce-award">
            <legend>
              <Award size={15} aria-hidden /> {award.label}
            </legend>
            {award.tied ? (
              <p className="rr-tie">
                <AlertTriangle size={14} aria-hidden /> Tied at {award.topVotes} vote
                {award.topVotes === 1 ? "" : "s"} between {award.leaderIds.map(nameOf).join(", ")}.
                Choose who wins.
              </p>
            ) : null}
            {award.tally.map((row) => (
              <label key={row.membershipId} className="rr-check">
                <input
                  type="checkbox"
                  checked={selection[award.award].includes(row.membershipId)}
                  onChange={() =>
                    setSelection((current) =>
                      toggleWinner(current, award.award as AwardType, row.membershipId),
                    )
                  }
                />
                <RewardPersonChip person={row.person} note={null} />
                <span className="rr-votes">
                  {row.votes} vote{row.votes === 1 ? "" : "s"}
                  {row.left ? <span className="status-pill is-neutral">Left</span> : null}
                  {award.leaderIds.includes(row.membershipId) ? (
                    <span className="status-pill is-success">
                      {award.tied ? "Tied top" : "Top"}
                    </span>
                  ) : null}
                </span>
              </label>
            ))}
          </fieldset>
        ))
      ) : (
        <div className="rr-announce-review">
          {AWARD_TYPES.map((award) => (
            <div key={award}>
              <h4>{AWARD_LABELS[award]}</h4>
              <p>
                {selection[award].length
                  ? selection[award].map(nameOf).join(", ")
                  : "No winner this month."}
              </p>
            </div>
          ))}
          {offLeader.length ? (
            <p className="rr-tie">
              <AlertTriangle size={14} aria-hidden />{" "}
              {offLeader.map((pick) => nameOf(pick.membershipId)).join(", ")}{" "}
              {offLeader.length === 1 ? "is" : "are"} not the top vote-getter.
            </p>
          ) : null}
          <p className="rr-muted">
            {mode === "correct"
              ? "Only people newly added as winners are notified."
              : "Everyone is notified, and each winner gets a personal note."}
          </p>
        </div>
      )}
    </FormModal>
  );
}
