import TimeField from "@hrms/ui/time-field";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  CalendarClock,
  CalendarDays,
  ChevronRight,
  CheckCircle2,
  FileText,
  Info,
  LayoutGrid,
  Megaphone,
  Pencil,
  Plus,
  Search,
  Settings,
  Trophy,
  UsersRound,
  X,
} from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import {
  announcedSelection,
  canReopenNominations,
  closingIsValid,
  closingWithinLimit,
  countWords,
  defaultClosing,
  emptySelection,
  formatDate,
  formatDateTime,
  fromLocalInputValue,
  GROUP_CITATION_MAX_WORDS,
  MAX_PHASE_DAYS,
  offLeaderPicks,
  phaseSteps,
  PHASE_LABELS,
  REMOVAL_REASON_MAX_CHARS,
  sameSelection,
  selectionCount,
  startableMonths,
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
import PagedTable from "../ui/PagedTable";
import ConfirmDialog from "../ui/ConfirmDialog";
import FormModal from "../ui/FormModal";
import LoadingMark from "../ui/LoadingMark";
import Select from "../ui/Select";
import { RewardPeopleMark, RewardTrophyMark, RewardVoteMark } from "../ui/RewardMarks";
import AwardCategoryBadge from "../ui/AwardCategoryBadge";
import { NoWinnersEmpty, RecognitionCycleProgress, RewardPersonChip } from "./OrgRewardsPage";

const errorText = (err: unknown, fallback: string) =>
  err instanceof Error && err.message ? err.message : fallback;

const RESULTS_PHASES = new Set<RewardPhase>(["voting", "closed", "announced"]);

function NominationFlagIcon({ size = 17 }: { size?: number }) {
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
      <circle cx="8.5" cy="7.5" r="3.2" />
      <path d="M3.5 19.5a5 5 0 0 1 10 0Z" />
      <path d="M16.5 4.5v15" />
      <path d="M16.5 5.5h4.5l-1.4 2.2 1.4 2.3h-4.5" />
    </svg>
  );
}

const ADMIN_VIEW_TABS: Array<{
  id: "dashboard" | "nominations" | "voting" | "winners";
  label: string;
  renderIcon: () => React.JSX.Element;
}> = [
  { id: "dashboard", label: "Dashboard", renderIcon: () => <LayoutGrid size={17} aria-hidden /> },
  {
    id: "nominations",
    label: "Nominations",
    renderIcon: () => <NominationFlagIcon size={17} />,
  },
  { id: "voting", label: "Voting", renderIcon: () => <CheckCircle2 size={17} aria-hidden /> },
  { id: "winners", label: "Winners", renderIcon: () => <Trophy size={17} aria-hidden /> },
];

const post = (path: string, body?: unknown, method = "POST") =>
  api(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });

const resolveActiveCycleId = (list: AdminCycleList | null, selectedId: string | null) => {
  if (!list) return null;
  if (selectedId && list.cycles.some((row) => row.id === selectedId)) return selectedId;
  return list.cycles.find((row) => row.phase !== "announced")?.id ?? list.cycles[0]?.id ?? null;
};

type DateDialog =
  | { kind: "start" }
  | { kind: "nomination-deadline" }
  | { kind: "voting-deadline" }
  | { kind: "open-voting" }
  | { kind: "reopen-nominations" }
  | { kind: "reopen-voting" };

type Confirm = "close-nominations" | "close-voting" | "end-without-winners";

type CitationStatusKey = "needs_citation" | "needs_update" | "ready" | "inactive";

const nomineeCitationStatus = (
  nominee: AdminNominee,
): { key: CitationStatusKey; label: string; tone: string } => {
  if (!nominee.onBallot) {
    return { key: "inactive", label: "Inactive", tone: "is-neutral" };
  }
  if (!nominee.groupCitation) {
    return { key: "needs_citation", label: "Needs citation", tone: "is-danger" };
  }
  if (nominee.groupCitationStale) {
    return { key: "needs_update", label: "Needs update", tone: "is-attention" };
  }
  return { key: "ready", label: "Ready", tone: "is-success" };
};

const isNomineeCitationIncomplete = (nominee: AdminNominee): boolean => {
  const status = nomineeCitationStatus(nominee).key;
  return status === "needs_citation" || status === "needs_update";
};

export default function OrgRewardsAdminPage({ permissions }: { permissions: string[] }) {
  const canManage = permissions.includes("rewards.manage");
  const canAnnounce = permissions.includes("rewards.announce");
  const { showError, showSuccess } = useAppSnackbar();
  const [params, setParams] = useSearchParams();
  const [activeView, setActiveView] = useState<"dashboard" | "nominations" | "voting" | "winners">(
    "dashboard",
  );
  const selectedId = params.get("cycle");
  const [list, setList] = useState<AdminCycleList | null>(null);
  const [listError, setListError] = useState("");
  const [detail, setDetail] = useState<AdminCycleDetail | null>(null);
  const [detailError, setDetailError] = useState<{ cycleId: string; message: string } | null>(null);
  const [results, setResults] = useState<AdminResults | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [dateDialog, setDateDialog] = useState<DateDialog | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [startNominationsConfirmOpen, setStartNominationsConfirmOpen] = useState(false);
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [showIncomplete, setShowIncomplete] = useState(false);
  const [expandedAwards, setExpandedAwards] = useState<Record<string, boolean>>({});
  const [announcing, setAnnouncing] = useState<"announce" | "correct" | null>(null);
  const [announceSelection, setAnnounceSelection] = useState<WinnerSelection | null>(null);
  const [announceStartAward, setAnnounceStartAward] = useState<string | null>(null);
  const [categoryFlow, setCategoryFlow] = useState<{
    cycleId: string;
    startIndex: number;
    index: number;
    selection: WinnerSelection;
  } | null>(null);
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [categoryName, setCategoryName] = useState("");
  const [categoryDescription, setCategoryDescription] = useState("");
  const [savingCategory, setSavingCategory] = useState(false);
  const detailSeq = useRef(0);
  const detailAbort = useRef<AbortController | null>(null);
  const preloadedCycleId = useRef<string | null>(null);

  const loadList = useCallback(async (commit = true) => {
    try {
      const body = await api<{ success: true; data: AdminCycleList }>("/api/org/rewards");
      if (commit) {
        setList(body.data);
        setListError("");
      }
      return body.data;
    } catch (err) {
      setListError(errorText(err, "Could not load reward cycles."));
      return null;
    }
  }, []);

  const activeId = useMemo(() => resolveActiveCycleId(list, selectedId), [list, selectedId]);

  useEffect(() => {
    setCategoryFlow(null);
    setShowIncomplete(false);
    setExpandedAwards({});
  }, [activeId]);

  const loadDetail = useCallback(async (cycleId: string, commit = true) => {
    detailAbort.current?.abort();
    const controller = new AbortController();
    detailAbort.current = controller;
    const seq = ++detailSeq.current;
    setDetailError(null);
    try {
      const body = await api<{ success: true; data: AdminCycleDetail }>(
        `/api/org/rewards/${cycleId}`,
        { signal: controller.signal },
      );
      if (seq !== detailSeq.current) return null;
      let nextResults: AdminResults | null = null;
      if (RESULTS_PHASES.has(body.data.cycle.phase)) {
        const res = await api<{ success: true; data: AdminResults }>(
          `/api/org/rewards/${cycleId}/results`,
          { signal: controller.signal },
        );
        nextResults = res.data;
      }
      if (seq !== detailSeq.current) return null;
      const loaded = { detail: body.data, results: nextResults };
      if (commit) {
        setDetail(loaded.detail);
        setResults(loaded.results);
        setDetailError(null);
      }
      return loaded;
    } catch (err) {
      if (seq !== detailSeq.current) return null;
      setDetailError({ cycleId, message: errorText(err, "Could not load this cycle.") });
      return null;
    }
  }, []);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (activeId) {
      if (preloadedCycleId.current === activeId) {
        preloadedCycleId.current = null;
        return;
      }
      void loadDetail(activeId);
    } else {
      detailAbort.current?.abort();
      detailSeq.current += 1;
      setDetail(null);
      setResults(null);
      setDetailError(null);
    }
    return () => detailAbort.current?.abort();
  }, [activeId, loadDetail]);

  const refresh = async (cycleId: string | null = activeId, honorCycleId = false) => {
    const [updatedList, requestedDetail] = await Promise.all([
      loadList(false),
      cycleId ? loadDetail(cycleId, false) : Promise.resolve(null),
    ]);
    if (!updatedList) return false;
    const refreshedActiveId = honorCycleId
      ? cycleId
      : (resolveActiveCycleId(updatedList, selectedId) ?? cycleId);
    let loadedDetail = requestedDetail;
    if (refreshedActiveId && refreshedActiveId !== cycleId) {
      loadedDetail = await loadDetail(refreshedActiveId, false);
    }
    if (refreshedActiveId && !loadedDetail) return false;

    if (honorCycleId && refreshedActiveId) selectCycle(refreshedActiveId);
    preloadedCycleId.current = refreshedActiveId !== activeId ? refreshedActiveId : null;
    setList(updatedList);
    setListError("");
    if (refreshedActiveId && loadedDetail) {
      setDetail(loadedDetail.detail);
      setResults(loadedDetail.results);
      setDetailError(null);
    } else {
      setDetail(null);
      setResults(null);
      setDetailError(null);
    }
    return true;
  };

  const saveCategory = async () => {
    if (savingCategory) return;
    setSavingCategory(true);
    try {
      await api("/api/org/rewards/categories", {
        method: "POST",
        body: JSON.stringify({ name: categoryName, description: categoryDescription }),
      });
      setCategoryOpen(false);
      setCategoryName("");
      setCategoryDescription("");
      if (await refresh()) {
        showSuccess(
          "Award category added. It is on the ballot immediately, including a voting phase that is already open.",
        );
      } else {
        showError("The award category was added, but the dashboard could not refresh. Try again.");
      }
    } catch (err) {
      showError(errorText(err, "Could not add the award category."));
    } finally {
      setSavingCategory(false);
    }
  };

  function selectCycle(id: string) {
    const next = new URLSearchParams(params);
    next.set("cycle", id);
    setParams(next, { replace: true });
  }

  /** Runs one action at a time; a second click while busy is ignored. */
  const run = async (key: string, work: () => Promise<unknown>, success: string) => {
    if (busy) return false;
    setBusy(key);
    try {
      const result = await work();
      const refreshCycleId =
        typeof result === "string"
          ? result
          : key === "end-without-winners" && !selectedId
            ? null
            : activeId;
      const refreshed = await refresh(refreshCycleId, typeof result === "string");
      if (refreshed) showSuccess(success);
      else showError("The action completed, but the dashboard could not refresh. Try again.");
      return true;
    } catch (err) {
      showError(errorText(err, "That didn't work. Refresh and try again."));
      await refresh();
      return false;
    } finally {
      setBusy(null);
    }
  };

  const activeDetail =
    detail?.cycle.id === activeId && detailError?.cycleId !== activeId ? detail : null;
  const activeResults =
    results?.cycle.id === activeId && detailError?.cycleId !== activeId ? results : null;
  const cycle = activeDetail?.cycle ?? null;
  const openCategoryFlow = (awardKey: string) => {
    if (!activeDetail) return;
    const index = activeDetail.categories.findIndex((award) => award.key === awardKey);
    if (index < 0) return;
    const selection =
      activeResults && activeDetail.cycle.phase === "announced"
        ? announcedSelection(activeResults)
        : emptySelection(activeDetail.categories.map((award) => award.key));
    setCategoryFlow({
      cycleId: activeDetail.cycle.id,
      startIndex: index,
      index,
      selection,
    });
  };
  const updateCategorySelection = (awardKey: string, membershipId: string) => {
    setCategoryFlow((current) =>
      current
        ? { ...current, selection: toggleWinner(current.selection, awardKey, membershipId) }
        : current,
    );
  };
  const continueCategoryFlow = () => {
    if (!categoryFlow || !activeDetail || !cycle) return;
    if (categoryFlow.index < activeDetail.categories.length - 1) {
      setCategoryFlow((current) => (current ? { ...current, index: current.index + 1 } : current));
      return;
    }
    setAnnounceSelection(categoryFlow.selection);
    setCategoryFlow(null);
    setAnnouncing(cycle.phase === "announced" ? "correct" : "announce");
  };
  const openCycle = list?.cycles.find((row) => row.phase !== "announced") ?? null;
  const activeCycle = list?.cycles.find((row) => row.id === activeId) ?? null;
  const canStartNewCycle =
    canManage &&
    !openCycle &&
    Boolean(list && startableMonths(list.currentPeriod, list.cycles).length);
  const announcedCycle = cycle?.phase === "announced" && !cycle.endedWithoutWinners;
  const cycleMonth = cycle
    ? new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" }).format(
        new Date(Date.UTC(cycle.periodYear, cycle.periodMonth - 1, 1)),
      )
    : "";
  const stageDetails = cycle ? phaseSteps(cycle) : [];
  const nominationStep = stageDetails.find((step) => step.phase === "nomination");
  const votingStep = stageDetails.find((step) => step.phase === "voting");
  const winnersStep = stageDetails.find((step) => step.phase === "announced");
  const nominationsStatus = cycle
    ? cycle.phase === "review"
      ? "Under HR review"
      : nominationStep?.state === "current"
        ? `Open until ${formatDate(nominationStep.at)}`
        : nominationStep?.at
          ? `Closed ${formatDate(nominationStep.at)}`
          : "Upcoming"
    : "";
  const votingStatus = cycle
    ? votingStep?.state === "skipped"
      ? "No voting this month"
      : votingStep?.state === "current"
        ? `Closes ${formatDate(votingStep.at)}`
        : votingStep?.state === "done" && votingStep.at
          ? `Closed ${formatDate(votingStep.at)}`
          : cycle.votingOpenedAt
            ? `Opened ${formatDate(cycle.votingOpenedAt)}`
            : cycle.phase === "review"
              ? "After HR review"
              : "After nominations"
    : "";
  const winnersStatus = cycle
    ? cycle.endedWithoutWinners
      ? "No winners this month"
      : cycle.phase === "closed"
        ? "Ready to announce"
        : winnersStep?.state === "done" && winnersStep.at
          ? `Announced ${formatDate(winnersStep.at)}`
          : "After voting"
    : "";
  const cycleStatusLabel = cycle
    ? cycle.endedWithoutWinners
      ? "Ended without winners"
      : cycle.phase === "announced"
        ? "Winners announced"
        : PHASE_LABELS[cycle.phase]
    : "";
  const cycleDescription = announcedCycle
    ? "Thank you to everyone who nominated and voted. Here are the colleagues your team chose to recognize this month."
    : cycle?.endedWithoutWinners
      ? "This recognition cycle ended without winners."
      : "Track nominations, voting, and winners for this recognition cycle.";
  const nominationLineComplete =
    cycle?.phase === "voting" || cycle?.phase === "closed" || cycle?.phase === "announced";
  const votingLineComplete =
    (cycle?.phase === "closed" || cycle?.phase === "announced") && Boolean(cycle.votingClosedAt);
  const activeCycleStatus = activeCycle
    ? activeCycle.phase === "announced"
      ? "Announced"
      : PHASE_LABELS[activeCycle.phase]
    : "";
  const cycleOptions = (list?.cycles ?? []).map((row) => ({
    value: row.id,
    label: row.label,
    description: row.phase === "announced" ? "Winners announced" : PHASE_LABELS[row.phase],
    statusTone: row.phase === "announced" ? ("success" as const) : undefined,
  }));
  const reviewNominee =
    activeDetail?.nominees.find((row) => row.membershipId === reviewing) ?? null;
  const incompleteNominees = useMemo(
    () => (activeDetail ? activeDetail.nominees.filter(isNomineeCitationIncomplete) : []),
    [activeDetail],
  );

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
        {activeView === "nominations" && canManage && cycle?.phase === "nomination" ? (
          <div className="page-header-actions rr-nominations-close-action">
            <Button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => setConfirm("close-nominations")}
            >
              Close Nomination
            </Button>
          </div>
        ) : null}
        {activeView === "voting" && canManage && cycle?.phase === "voting" ? (
          <div className="page-header-actions rr-voting-close-action">
            <Button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => setConfirm("close-voting")}
            >
              Close Voting
            </Button>
          </div>
        ) : null}
        {activeView === "winners" &&
        canAnnounce &&
        cycle?.phase === "announced" &&
        !cycle.endedWithoutWinners ? (
          <div className="page-header-actions rr-winners-edit-action">
            <Button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => {
                setAnnounceStartAward(null);
                setAnnouncing("correct");
              }}
            >
              <Pencil size={15} aria-hidden /> Edit announcement
            </Button>
          </div>
        ) : null}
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
            {ADMIN_VIEW_TABS.map((view) => (
              <button
                key={view.id}
                type="button"
                role="tab"
                aria-selected={activeView === view.id}
                aria-controls="rr-admin-view-panel"
                className={`rr-tab-pill${activeView === view.id ? " is-active" : ""}`}
                onClick={() => setActiveView(view.id)}
              >
                {view.renderIcon()}
                <span>{view.label}</span>
              </button>
            ))}
          </div>
          <label className="rr-campaign-picker rr-admin-campaign-picker">
            <span className="rr-sr">Campaign</span>
            <Select
              value={activeId ?? ""}
              onChange={selectCycle}
              options={cycleOptions}
              placeholder="Select a campaign"
              aria-label="Select campaign"
              className="rr-campaign-select"
              menuClassName="rr-campaign-select-menu"
              matchTrigger
              leadingIcon={<CalendarDays size={16} aria-hidden />}
              renderLabel={(option) => (
                <>
                  <span className="rr-campaign-option-period">{option.label}</span>
                  {option.description ? (
                    <>
                      <span className="rr-campaign-option-divider" aria-hidden="true">
                        ·
                      </span>
                      <span
                        className={`rr-campaign-option-status${
                          option.statusTone === "success" ? " is-announced" : ""
                        }`}
                      >
                        {option.statusTone === "success" ? (
                          <>
                            <span className="rr-campaign-option-status-prefix">Winners </span>
                            <span>announced</span>
                          </>
                        ) : (
                          option.description
                        )}
                      </span>
                    </>
                  ) : null}
                </>
              )}
            />
          </label>
        </div>
      ) : null}

      {list && !list.cycles.length ? (
        <section className="rr-card rr-idle">
          <img src="/rewards-no-winners.svg" alt="" width="239" height="121" />
          <div>
            <h2>No months yet</h2>
            <p>
              {canManage
                ? "Start the nomination phase to open nominations. Everyone gets notified."
                : "Nobody has started a Rewards & Recognition month yet."}
            </p>
          </div>
          {canStartNewCycle ? (
            <Button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => setStartNominationsConfirmOpen(true)}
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
          aria-label={`${activeView[0].toUpperCase()}${activeView.slice(1)}`}
        >
          {detailError?.cycleId === activeId ? (
            <div className="rr-error" role="alert">
              <p>{detailError.message}</p>
              <Button type="button" onClick={() => activeId && void loadDetail(activeId)}>
                Try again
              </Button>
            </div>
          ) : null}
          {!activeDetail && activeId && detailError?.cycleId !== activeId ? (
            <LoadingMark label="Loading month" />
          ) : null}
          {activeDetail && cycle && activeView === "dashboard" ? (
            <>
              <section
                className="rr-admin-stat-grid rr-admin-summary-grid"
                aria-label="Cycle summary"
              >
                <article className="rr-card rr-admin-stat rr-admin-summary-stat">
                  <RewardPeopleMark className="rr-admin-summary-icon" />
                  <div>
                    <strong>
                      {activeDetail.nominees.reduce(
                        (total, nominee) => total + nominee.activeNominations,
                        0,
                      )}
                    </strong>
                    <span>Nominations received</span>
                  </div>
                  <button
                    type="button"
                    className="rr-admin-summary-action"
                    aria-label="Open Nominations"
                    onClick={() => setActiveView("nominations")}
                  >
                    <ChevronRight className="rr-admin-summary-chevron" aria-hidden="true" />
                  </button>
                </article>
                <article className="rr-card rr-admin-stat rr-admin-summary-stat">
                  <RewardVoteMark className="rr-admin-summary-icon" />
                  <div>
                    <strong>
                      {Object.entries(activeDetail.voters)
                        .filter(([key]) => key !== "eligible")
                        .reduce((sum, [, count]) => sum + count, 0)}
                    </strong>
                    <span>Votes Submitted</span>
                  </div>
                  <button
                    type="button"
                    className="rr-admin-summary-action"
                    aria-label="Open Voting"
                    onClick={() => setActiveView("voting")}
                  >
                    <ChevronRight className="rr-admin-summary-chevron" aria-hidden="true" />
                  </button>
                </article>
                <article className="rr-card rr-admin-stat rr-admin-summary-stat">
                  <RewardTrophyMark className="rr-admin-summary-icon" />
                  <div>
                    <strong>{activeDetail.categories.length}</strong>
                    <span>Award categories</span>
                  </div>
                  <button
                    type="button"
                    className="rr-admin-summary-action"
                    aria-label="Open award categories"
                    onClick={() => setActiveView("voting")}
                  >
                    <ChevronRight className="rr-admin-summary-chevron" aria-hidden="true" />
                  </button>
                </article>
              </section>
              <section
                className={`rr-card rr-cycle-card rr-monthly-nomination-cycle rr-admin-progress-cycle${
                  announcedCycle ? " rr-cycle-announced" : ""
                }${nominationLineComplete ? " has-nominations-complete" : ""}${
                  votingLineComplete ? " has-voting-complete" : ""
                }${cycle.endedWithoutWinners ? " is-ended-without-winners" : ""}`}
                aria-label="Recognition cycle"
              >
                <div className="rr-cycle-intro">
                  <div className="rr-cycle-copy rr-recognition-message-container">
                    <div className={`rr-announcement-badge is-${cycle.phase}`}>
                      <span className="rr-badge-dot" aria-hidden="true" />
                      <span>
                        {cycleStatusLabel.toUpperCase()} · {cycle.label.toUpperCase()}
                      </span>
                    </div>
                    <h2 className="rr-invitation-title">
                      {announcedCycle
                        ? `Congratulations to ${cycleMonth}'s winners!`
                        : cycle.endedWithoutWinners
                          ? `${cycleMonth} cycle ended without winners`
                          : `Rewards & Recognition for ${cycle.label}`}
                    </h2>
                    <p className="rr-cycle-lead">{cycleDescription}</p>
                  </div>
                  <aside
                    className={`rr-deadline-card${
                      cycle.phase === "nomination" || cycle.phase === "voting" ? "" : " is-complete"
                    }`}
                    aria-label={`${cycle.label} cycle status`}
                  >
                    <small>{cycle.label.toUpperCase()}</small>
                    <strong>
                      {cycle.endedWithoutWinners
                        ? "Ended without winners"
                        : cycle.phase === "announced"
                          ? "Completed"
                          : activeCycleStatus}
                    </strong>
                  </aside>
                </div>
                <RecognitionCycleProgress
                  nominationsStatus={nominationsStatus}
                  votingStatus={votingStatus}
                  winnersStatus={winnersStatus}
                  cyclePhase={cycle.phase}
                />
              </section>

              <div className="rr-overview-grid">
                <section className="rr-card rr-overview-panel">
                  <div className="rr-admin-management-heading">
                    <span className="rr-admin-management-icon" aria-hidden="true">
                      <Settings size={24} />
                    </span>
                    <div>
                      <h2>Program Management</h2>
                      <p>Manage the current phase and prepare your next cycle</p>
                    </div>
                  </div>
                  {cycle.phase === "announced" ||
                  cycle.endedWithoutWinners ||
                  cycle.phase === "closed" ? (
                    <div
                      className={`rr-admin-cycle-outcome${
                        cycle.phase === "announced"
                          ? " is-announced"
                          : cycle.endedWithoutWinners
                            ? " is-no-winners"
                            : " is-ready"
                      }`}
                      role="status"
                    >
                      <CheckCircle2 size={16} aria-hidden />
                      <span>
                        {cycle.phase === "announced"
                          ? "Winners announced"
                          : cycle.endedWithoutWinners
                            ? "Winners not announced"
                            : "Ready to announce"}
                      </span>
                      {cycle.phase === "announced" && cycle.announcedAt ? (
                        <time dateTime={cycle.announcedAt}>
                          {formatDateTime(cycle.announcedAt)}
                        </time>
                      ) : null}
                    </div>
                  ) : null}
                  <PhaseActions
                    detail={activeDetail}
                    canManage={canManage}
                    canAnnounce={canAnnounce}
                    busy={busy}
                    onDate={setDateDialog}
                    onConfirm={setConfirm}
                    onAnnounce={setAnnouncing}
                  />
                  {canStartNewCycle ? (
                    <div className="rr-actions rr-start-nominations-actions">
                      <Button
                        type="button"
                        disabled={Boolean(busy)}
                        onClick={() => setStartNominationsConfirmOpen(true)}
                      >
                        <Plus size={18} strokeWidth={1.75} aria-hidden />
                        <span>Start nomination phase</span>
                      </Button>
                    </div>
                  ) : null}
                </section>

                <section
                  className="rr-card rr-overview-panel rr-overview-winners"
                  id="rr-admin-winners"
                >
                  <div className="rr-admin-winners-heading">
                    <span className="rr-admin-winners-trophy" aria-hidden="true">
                      <Trophy size={22} />
                    </span>
                    <h2>{cycleMonth ? `${cycleMonth} Winners` : "Winners"}</h2>
                  </div>
                  {activeResults?.awards.some((award) => award.winners.length) ? (
                    <div className="rr-announced-winners">
                      {activeResults.awards.flatMap((award) =>
                        award.winners.map((winner) => (
                          <article className="rr-announced-winner" key={winner.id}>
                            <div>
                              <RewardPersonChip person={winner.person} size="md" />
                              <AwardCategoryBadge awardKey={award.award} label={award.label} />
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
            </>
          ) : null}
          {activeDetail && cycle && activeView === "voting" ? (
            <section className="rr-admin-voting-view">
              <div className="rr-admin-stat-grid">
                <article className="rr-card rr-admin-stat">
                  <RewardPeopleMark />
                  <div>
                    <span>Eligible Voters</span>
                    <strong>{activeDetail.voters.eligible}</strong>
                  </div>
                </article>
                <article className="rr-card rr-admin-stat">
                  <RewardVoteMark />
                  <div>
                    <span>Votes Submitted</span>
                    <strong>
                      {Object.entries(activeDetail.voters).reduce(
                        (sum, [key, count]) => (key === "eligible" ? sum : sum + count),
                        0,
                      )}
                    </strong>
                  </div>
                </article>
                <article className="rr-card rr-admin-stat rr-admin-voting-status-card">
                  <div className="rr-admin-stat-main">
                    <span className={`rr-admin-stat-status-icon is-${cycle.phase}`} aria-hidden>
                      <CheckCircle2 size={20} strokeWidth={1.8} />
                    </span>
                    <div>
                      <span>Voting Status</span>
                      <strong className={`rr-admin-phase is-${cycle.phase}`}>
                        {cycle.phase === "voting"
                          ? "Open"
                          : cycle.phase === "closed"
                            ? "Closed"
                            : PHASE_LABELS[cycle.phase]}
                      </strong>
                    </div>
                  </div>
                  {cycle.phase === "closed" && canManage ? (
                    <Button
                      type="button"
                      variant="ghost"
                      className="rr-admin-reopen-voting-btn"
                      disabled={Boolean(busy)}
                      onClick={() => setDateDialog({ kind: "reopen-voting" })}
                    >
                      Reopen voting
                    </Button>
                  ) : null}
                </article>
              </div>
              <section className={`rr-card rr-admin-voting-actions is-${cycle.phase}`}>
                <div className="rr-admin-voting-top">
                  <div className="rr-admin-voting-lead">
                    <span className="rr-admin-voting-icon" aria-hidden>
                      <Megaphone size={18} strokeWidth={1.8} />
                    </span>
                    <div>
                      <h2>
                        {cycle.endedWithoutWinners
                          ? "Cycle ended without winners"
                          : cycle.phase === "nomination"
                            ? "Nominations are open"
                            : cycle.phase === "review"
                              ? "Nominations closed"
                              : cycle.phase === "voting"
                                ? "Voting is Open!"
                                : cycle.phase === "closed"
                                  ? "Voting is closed"
                                  : "Winners announced"}
                      </h2>
                      <p className="rr-muted">
                        {cycle.endedWithoutWinners
                          ? "This cycle closed with no winners announced."
                          : cycle.phase === "nomination"
                            ? "Voting opens after nominations close and HR reviews the nominees."
                            : cycle.phase === "review"
                              ? "Review nominees and open voting when you're ready."
                              : cycle.phase === "voting"
                                ? "You can finalise the results and announce the winners once the voting period ends."
                                : cycle.phase === "closed"
                                  ? "Finalise the results and announce the winners, or reopen voting if needed."
                                  : "Results for this cycle have been finalised and announced."}
                      </p>
                    </div>
                  </div>
                  {cycle.phase === "voting" && canManage ? (
                    <div className="rr-admin-voting-banner-actions">
                      <Button
                        type="button"
                        className="rr-admin-voting-finalise-btn"
                        disabled={Boolean(busy)}
                        onClick={() => setConfirm("close-voting")}
                      >
                        <FileText size={16} aria-hidden />
                        <span>Finalise Result</span>
                      </Button>
                    </div>
                  ) : cycle.phase === "closed" &&
                    canAnnounce &&
                    activeDetail.readiness.total > 0 ? (
                    <div className="rr-admin-voting-banner-actions">
                      <Button
                        type="button"
                        className="rr-admin-voting-finalise-btn"
                        disabled={Boolean(busy)}
                        onClick={() => setAnnouncing("announce")}
                      >
                        <FileText size={16} aria-hidden />
                        <span>Finalise Result</span>
                      </Button>
                    </div>
                  ) : (
                    <PhaseActions
                      detail={activeDetail}
                      canManage={canManage}
                      canAnnounce={canAnnounce}
                      busy={busy}
                      layout="actions-only"
                      onDate={setDateDialog}
                      onConfirm={setConfirm}
                      onAnnounce={setAnnouncing}
                    />
                  )}
                </div>
                {cycle.phase === "nomination" || cycle.phase === "review" ? (
                  <div className="rr-admin-voting-progress">
                    <GroupCitationProgress readiness={activeDetail.readiness} variant="inline" />
                  </div>
                ) : null}
              </section>
              <section className="rr-card rr-admin-category-list">
                <div className="rr-admin-category-head">
                  <div>
                    <h2>Voting by Award Category</h2>
                    <p className="rr-muted">Track participation for each category</p>
                  </div>
                  {canManage ? (
                    <Button
                      type="button"
                      className="rr-admin-add-category"
                      onClick={() => setCategoryOpen(true)}
                    >
                      Add New Category
                    </Button>
                  ) : null}
                </div>
                <div className="rr-admin-category-rows">
                  {activeDetail.categories.map((award) => (
                    <div className="rr-admin-category-row" key={award.key}>
                      <AwardCategoryBadge
                        awardKey={award.key}
                        label={award.label}
                        variant="icon"
                        className="rr-admin-category-icon"
                      />
                      <div className="rr-admin-category-info">
                        <strong className="rr-admin-category-title">{award.label}</strong>
                        {award.description ? (
                          <small className="rr-admin-category-description">
                            {award.description}
                          </small>
                        ) : null}
                      </div>
                      {canAnnounce ? (
                        <button
                          type="button"
                          className="rr-admin-category-open"
                          aria-label={`Choose ${award.label} winner`}
                          onClick={() => openCategoryFlow(award.key)}
                        >
                          <ChevronRight size={18} aria-hidden />
                        </button>
                      ) : null}
                    </div>
                  ))}
                </div>
              </section>
            </section>
          ) : null}
          {activeDetail && cycle && activeView === "winners" ? (
            <section className="rr-admin-winners-view" id="rr-admin-winners">
              {activeResults?.awards.some((award) => award.winners.length) ? (
                <>
                  <p className="rr-admin-winners-caption">You can check winners of each category</p>
                  <div className="rr-admin-winner-categories">
                    {activeResults.awards.map((award) => {
                      const categoryMeta = activeDetail.categories.find(
                        (category) => category.key === award.award,
                      );
                      const isAnnounced =
                        cycle.phase === "announced" &&
                        !cycle.endedWithoutWinners &&
                        award.winners.length > 0;
                      return (
                        <section className="rr-card rr-admin-winner-category" key={award.award}>
                          <header className="rr-admin-winner-category-head">
                            <div className="rr-admin-winner-category-title">
                              <AwardCategoryBadge
                                awardKey={award.award}
                                label={award.label}
                                variant="icon"
                              />
                              <div>
                                <h2>{award.label}</h2>
                                {categoryMeta?.description ? (
                                  <p className="rr-muted">{categoryMeta.description}</p>
                                ) : null}
                              </div>
                            </div>
                            {isAnnounced ? (
                              <span className="status-pill is-success rr-admin-announced-pill">
                                <CheckCircle2 size={14} aria-hidden="true" />
                                <span>Announced</span>
                              </span>
                            ) : null}
                          </header>
                          {award.winners.length
                            ? (() => {
                                const spotlightVotes = Math.max(
                                  ...award.winners.map((winner) => winner.voteCount),
                                  0,
                                );
                                return (
                                  <div className="rr-admin-winner-spotlight">
                                    <div className="rr-admin-winner-spotlight-people">
                                      {award.winners.map((winner) => (
                                        <RewardPersonChip
                                          key={winner.membershipId}
                                          person={winner.person}
                                          size="md"
                                        />
                                      ))}
                                    </div>
                                    <div
                                      className="rr-admin-winner-spotlight-divider"
                                      aria-hidden="true"
                                    />
                                    <div className="rr-admin-winner-spotlight-votes">
                                      <Trophy size={20} aria-hidden="true" />
                                      <div>
                                        <strong>{spotlightVotes}</strong>
                                        <span>{spotlightVotes === 1 ? "Vote" : "Votes"}</span>
                                      </div>
                                    </div>
                                  </div>
                                );
                              })()
                            : null}
                          {award.winners.length ? (
                            (() => {
                              const votedRows = award.tally
                                .filter((row) => row.votes > 0)
                                .toSorted((a, b) => b.votes - a.votes);
                              if (!votedRows.length) {
                                return (
                                  <p className="rr-empty">No votes received in this category.</p>
                                );
                              }
                              const isExpanded = Boolean(expandedAwards[award.award]);
                              const visibleRows = isExpanded ? votedRows : votedRows.slice(0, 5);
                              const maxVotes = Math.max(
                                award.topVotes,
                                ...votedRows.map((row) => row.votes),
                              );
                              return (
                                <>
                                  <div className="rr-admin-winner-list">
                                    {visibleRows.map((row) => {
                                      const isWinner = award.winners.some(
                                        (winner) => winner.membershipId === row.membershipId,
                                      );
                                      const share = maxVotes
                                        ? Math.round((row.votes / maxVotes) * 100)
                                        : 0;
                                      return (
                                        <article
                                          className={`rr-admin-winner-row${isWinner ? " is-winner" : ""}`}
                                          key={row.membershipId}
                                        >
                                          <RewardPersonChip
                                            person={row.person}
                                            size="md"
                                            note={row.left ? "Left" : null}
                                          />
                                          <span className="rr-admin-winner-bar" aria-hidden>
                                            <span style={{ width: `${share}%` }} />
                                          </span>
                                          <strong>
                                            {row.votes} vote{row.votes === 1 ? "" : "s"}
                                          </strong>
                                        </article>
                                      );
                                    })}
                                  </div>
                                  {votedRows.length > 5 ? (
                                    <div className="rr-admin-winner-more">
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        className="rr-admin-winner-more-btn"
                                        onClick={() =>
                                          setExpandedAwards((prev) => ({
                                            ...prev,
                                            [award.award]: !isExpanded,
                                          }))
                                        }
                                      >
                                        {isExpanded
                                          ? "Show less"
                                          : `View all (${votedRows.length})`}
                                      </Button>
                                    </div>
                                  ) : null}
                                </>
                              );
                            })()
                          ) : (
                            <p className="rr-empty">No winner announced in this category.</p>
                          )}
                        </section>
                      );
                    })}
                  </div>
                </>
              ) : (
                <section className="rr-card rr-admin-winners-empty">
                  <div className="rr-overview-panel-heading">
                    <div>
                      <p className="rr-kicker">Recognition</p>
                      <h2>{cycle.label} winners</h2>
                    </div>
                    <RewardTrophyMark />
                  </div>
                  <NoWinnersEmpty
                    message={
                      cycle.phase === "announced"
                        ? "No winners were announced for this cycle."
                        : "Winners will appear here after voting closes and results are announced."
                    }
                  />
                  {canAnnounce && cycle.phase === "closed" && activeDetail.nominees.length ? (
                    <div className="rr-admin-winners-toolbar">
                      <Button
                        type="button"
                        disabled={Boolean(busy)}
                        onClick={() => {
                          setAnnounceStartAward(null);
                          setAnnouncing("announce");
                        }}
                      >
                        <Trophy size={15} aria-hidden /> Announce winners
                      </Button>
                    </div>
                  ) : null}
                </section>
              )}
            </section>
          ) : null}
          {activeDetail && cycle && activeView === "nominations" ? (
            <section className="rr-admin-nominations-view">
              <div className="rr-admin-nominations-toolbar">
                <div className="rr-admin-nominations-summary">
                  <GroupCitationProgress readiness={activeDetail.readiness} variant="compact" />
                </div>
                <div className="rr-admin-nominations-controls">
                  {activeDetail.nominees.length > 0 ? (
                    <label className="rr-incomplete-toggle">
                      <input
                        type="checkbox"
                        checked={showIncomplete}
                        onChange={(event) => setShowIncomplete(event.target.checked)}
                      />
                      <span>Show incomplete</span>
                    </label>
                  ) : null}
                  {canStartNewCycle || (canManage && canReopenNominations(cycle.phase)) ? (
                    <div className="rr-actions rr-start-nominations-actions rr-admin-nominations-actions">
                      {canManage && canReopenNominations(cycle.phase) ? (
                        <Button
                          type="button"
                          disabled={Boolean(busy)}
                          onClick={() => setDateDialog({ kind: "reopen-nominations" })}
                        >
                          Reopen nominations
                        </Button>
                      ) : null}
                      {canStartNewCycle ? (
                        <Button
                          type="button"
                          disabled={Boolean(busy)}
                          onClick={() => setStartNominationsConfirmOpen(true)}
                        >
                          <Plus size={18} strokeWidth={1.75} aria-hidden />
                          <span>Start nomination phase</span>
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </div>
              <NomineeTable
                detail={activeDetail}
                showIncomplete={showIncomplete}
                onResetFilter={() => setShowIncomplete(false)}
                onReview={(id) => setReviewing(id)}
              />
            </section>
          ) : null}
        </div>
      ) : null}

      <FormModal
        open={categoryOpen}
        title="Add a new Category"
        submitLabel="Add Category"
        busy={savingCategory}
        className="rr-modal rr-add-award-category"
        onClose={() => (savingCategory ? undefined : setCategoryOpen(false))}
        onSubmit={saveCategory}
      >
        <label className="field">
          <span>Category name</span>
          <input
            value={categoryName}
            maxLength={80}
            onChange={(event) => setCategoryName(event.target.value)}
            required
            minLength={3}
            placeholder="e.g. Innovation Champion"
          />
        </label>
        <label className="field">
          <span>Description</span>
          <textarea
            value={categoryDescription}
            maxLength={240}
            onChange={(event) => setCategoryDescription(event.target.value)}
            required
            minLength={3}
            rows={3}
            placeholder="Describe the recognition this award celebrates"
          />
        </label>
      </FormModal>
      <DateDialogModal
        dialog={dateDialog}
        list={list}
        detail={activeDetail}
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
                    return body.data.id;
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
          }
        }}
      />

      <ConfirmDialog
        className="rr-start-nominations-confirm"
        open={startNominationsConfirmOpen}
        title="Are you sure you want to start the nomination phase?"
        confirmLabel="Yes"
        cancelLabel="No"
        icon={<Info size={22} aria-hidden />}
        busy={Boolean(busy)}
        onClose={() => setStartNominationsConfirmOpen(false)}
        onConfirm={() => {
          setStartNominationsConfirmOpen(false);
          setDateDialog({ kind: "start" });
        }}
      />

      <ConfirmDialog
        className={
          confirm === "close-voting"
            ? "rr-confirm-dialog rr-close-voting-confirm"
            : "rr-confirm-dialog"
        }
        open={confirm !== null}
        title={
          confirm === "close-nominations"
            ? "Close nominations now?"
            : confirm === "close-voting"
              ? "Are you sure you want to close voting?"
              : "End this month without winners?"
        }
        description={
          confirm === "close-voting"
            ? undefined
            : confirm === "close-nominations"
              ? "Nobody can nominate after this. You can reopen nominations later if you need to."
              : detail?.nominees.length
                ? "Nobody is left on the ballot, because every nomination was withdrawn or removed or the nominees have left. There is nobody to announce. This closes the month."
                : "Nobody was nominated this month, so there is nobody to announce. This closes the month."
        }
        confirmLabel="Yes"
        cancelLabel="No"
        icon={confirm === "close-voting" ? <Info size={20} aria-hidden /> : undefined}
        busy={Boolean(busy) && busy === confirm}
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
            }
          })()
        }
      />

      <GroupCitationDrawer
        nominee={reviewNominee}
        cycleId={cycle?.id ?? null}
        phase={cycle?.phase ?? "announced"}
        canManage={canManage}
        incompleteNominees={incompleteNominees}
        onSelectNominee={(membershipId) => setReviewing(membershipId)}
        onClose={() => setReviewing(null)}
        onChanged={async () => {
          await refresh();
        }}
      />

      <AnnounceDialog
        mode={announcing}
        results={activeResults}
        initialSelection={announceSelection}
        initialAwardKey={announceStartAward}
        onClose={() => {
          setAnnouncing(null);
          setAnnounceSelection(null);
          setAnnounceStartAward(null);
        }}
        onDone={async (message) => {
          setAnnouncing(null);
          setAnnounceSelection(null);
          setAnnounceStartAward(null);
          if (await refresh(selectedId ? activeId : null)) showSuccess(message);
          else showError("Winners were updated, but the dashboard could not refresh. Try again.");
        }}
      />
      {categoryFlow && activeDetail?.cycle.id === categoryFlow.cycleId ? (
        <AwardCategorySelectionDialog
          award={activeDetail.categories[categoryFlow.index]}
          nominees={activeDetail.nominees.filter((nominee) => nominee.onBallot && nominee.person)}
          selection={categoryFlow.selection[activeDetail.categories[categoryFlow.index]?.key] ?? []}
          canGoBack={categoryFlow.index > categoryFlow.startIndex}
          hasNext={categoryFlow.index < activeDetail.categories.length - 1}
          canFinalize={canAnnounce && (cycle?.phase === "closed" || cycle?.phase === "announced")}
          onToggle={(membershipId) =>
            updateCategorySelection(activeDetail.categories[categoryFlow.index].key, membershipId)
          }
          onBack={() =>
            setCategoryFlow((current) =>
              current && current.index > current.startIndex
                ? { ...current, index: current.index - 1 }
                : current,
            )
          }
          onClose={() => setCategoryFlow(null)}
          onContinue={continueCategoryFlow}
        />
      ) : null}
    </div>
  );
}

function GroupCitationProgress({
  readiness,
  variant = "card",
}: {
  readiness: AdminCycleDetail["readiness"];
  variant?: "card" | "compact" | "inline";
}) {
  const pendingCount = Math.max(0, readiness.total - readiness.ready);
  const isComplete = readiness.total > 0 && readiness.ready === readiness.total;
  const progressPercent =
    readiness.total > 0 ? Math.min(100, Math.round((readiness.ready / readiness.total) * 100)) : 0;

  return (
    <div
      className={`rr-citation-progress rr-citation-progress--${variant}${isComplete ? " is-done" : ""}`}
    >
      <div className="rr-citation-progress-header">
        <span className="rr-citation-progress-title">Group citations progress</span>
        <span className="rr-citation-progress-count">
          {readiness.ready} of {readiness.total} ready
        </span>
      </div>
      <div
        className="rr-citation-progress-track"
        role="progressbar"
        aria-label="Group citations progress"
        aria-valuemin={0}
        aria-valuemax={readiness.total}
        aria-valuenow={readiness.ready}
      >
        <div className="rr-citation-progress-fill" style={{ width: `${progressPercent}%` }} />
      </div>
      <p className="rr-citation-progress-caption">
        {readiness.total === 0
          ? "No nominations yet."
          : pendingCount > 0
            ? `${pendingCount} ${pendingCount === 1 ? "nominee" : "nominees"} pending group citations.`
            : "All group citations are ready."}
      </p>
    </div>
  );
}

function PhaseActions({
  detail,
  canManage,
  canAnnounce,
  busy,
  hideAnnounce = false,
  layout = "stack",
  onDate,
  onConfirm,
  onAnnounce,
}: {
  detail: AdminCycleDetail;
  canManage: boolean;
  canAnnounce: boolean;
  busy: string | null;
  hideAnnounce?: boolean;
  layout?: "stack" | "actions-only";
  onDate: (dialog: DateDialog) => void;
  onConfirm: (confirm: Confirm) => void;
  onAnnounce: (mode: "announce" | "correct") => void;
}) {
  const { cycle, readiness } = detail;
  const disabled = Boolean(busy);
  const noNominees = readiness.total === 0;
  const actions: React.ReactNode[] = [];
  let deadlineAction: React.ReactNode = null;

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
      );
      deadlineAction = (
        <Button
          type="button"
          variant="ghost"
          disabled={disabled}
          onClick={() => onDate({ kind: "nomination-deadline" })}
        >
          <CalendarClock size={15} aria-hidden /> Change closing date
        </Button>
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
    );
    deadlineAction = (
      <Button
        type="button"
        variant="ghost"
        disabled={disabled}
        onClick={() => onDate({ kind: "voting-deadline" })}
      >
        <CalendarClock size={15} aria-hidden /> Change closing date
      </Button>
    );
  }
  if (cycle.phase === "closed") {
    if (canAnnounce && !noNominees && !hideAnnounce) {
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
  const actionsOnly = layout === "actions-only";

  return (
    <div className="rr-admin-status">
      {!actionsOnly && (cycle.phase === "nomination" || cycle.phase === "review") ? (
        <GroupCitationProgress readiness={readiness} variant="card" />
      ) : null}
      {!actionsOnly && cycle.phase === "nomination" ? (
        <div className="rr-phase-deadline">
          <p>
            Nominations close <strong>{formatDateTime(cycle.nominationClosesAt)}</strong>
          </p>
        </div>
      ) : null}
      {!actionsOnly && cycle.phase === "voting" ? (
        <div className="rr-phase-deadline">
          <p>
            Voting closes <strong>{formatDateTime(cycle.votingClosesAt)}</strong>
          </p>
        </div>
      ) : null}
      {deadlineAction || actions.length ? (
        <div className="rr-actions">
          {deadlineAction}
          {actions}
        </div>
      ) : null}
      {!canManage && !canAnnounce ? (
        <p className="rr-muted">You can view this month. Changes need the Run cycles permission.</p>
      ) : null}
    </div>
  );
}

function NomineeTable({
  detail,
  showIncomplete,
  onResetFilter,
  onReview,
}: {
  detail: AdminCycleDetail;
  showIncomplete: boolean;
  onResetFilter: () => void;
  onReview: (membershipId: string) => void;
}) {
  if (!detail.nominees.length) {
    return (
      <section className="rr-card rr-admin-nominations-table">
        <h3 className="rr-section-title">Nominees</h3>
        <p className="rr-empty">Nobody has been nominated yet.</p>
      </section>
    );
  }
  const filteredNominees = showIncomplete
    ? detail.nominees.filter(isNomineeCitationIncomplete)
    : detail.nominees;

  if (!filteredNominees.length) {
    return (
      <section className="rr-card rr-admin-nominations-table rr-admin-nominations-empty">
        <p className="rr-empty">All active nominees have up-to-date group citations.</p>
        <Button type="button" variant="ghost" onClick={onResetFilter}>
          Show all nominees
        </Button>
      </section>
    );
  }

  return (
    <section className="rr-admin-nominations-table">
      <PagedTable
        items={filteredNominees}
        resetKey={`${detail.cycle.id}|${filteredNominees.length}|${showIncomplete ? "inc" : "all"}`}
        itemLabel="nominees"
        className="data-table-wrap rr-table-wrap rr-admin-nominations-wrap"
      >
        {(rows) => (
          <table className="data-table rr-table">
            <thead>
              <tr>
                <th scope="col">Nominee</th>
                <th scope="col">Nominations</th>
                <th scope="col">Submitted Date</th>
                <th scope="col">Citation Status</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((nominee) => {
                const submittedAt = nominee.nominations.reduce<string | null>(
                  (earliest, nomination) => {
                    if (nomination.status !== "active") return earliest;
                    if (!earliest || Date.parse(nomination.createdAt) < Date.parse(earliest)) {
                      return nomination.createdAt;
                    }
                    return earliest;
                  },
                  null,
                );
                const citationStatus = nomineeCitationStatus(nominee);
                return (
                  <tr key={nominee.membershipId} className={nominee.onBallot ? "" : "is-off"}>
                    <td>
                      <RewardPersonChip person={nominee.person} />
                    </td>
                    <td>
                      <span className="rr-nomination-count">
                        {String(nominee.activeNominations).padStart(2, "0")}
                      </span>
                    </td>
                    <td>{formatDate(submittedAt)}</td>
                    <td>
                      <span className={`status-pill ${citationStatus.tone}`}>
                        {citationStatus.label}
                      </span>
                    </td>
                    <td className="rr-cell-action">
                      <button
                        type="button"
                        className="rr-review-link"
                        aria-label={`Review citations for ${nominee.person?.name ?? "this nominee"}`}
                        onClick={() => onReview(nominee.membershipId)}
                      >
                        Review
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </PagedTable>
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
      className={
        dialog.kind === "start"
          ? "rr-modal rr-start-nominations-modal"
          : dialog.kind === "open-voting"
            ? "rr-modal rr-open-voting-modal"
            : "rr-modal"
      }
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
                setValue(`${event.target.value}T${value.slice(11, 16) || "17:00"}`)
              }
              required
            />
          </label>
          <TimeField
            label={
              <>
                Time{" "}
                <span className="req" aria-hidden="true">
                  *
                </span>
              </>
            }
            labelClassName="rr-time-label"
            value={value.slice(11, 16)}
            onChange={(time) => setValue(`${value.slice(0, 10)}T${time}`)}
            required
          />
        </div>
        {dialog.kind === "start" || dialog.kind === "open-voting" ? null : (
          <small className="rr-muted">Times are shown in your local time.</small>
        )}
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
  incompleteNominees,
  onSelectNominee,
  onClose,
  onChanged,
}: {
  nominee: AdminNominee | null;
  cycleId: string | null;
  phase: RewardPhase;
  canManage: boolean;
  incompleteNominees: AdminNominee[];
  onSelectNominee: (membershipId: string) => void;
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<AdminNomination | null>(null);
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState("");
  const editable =
    Boolean(nominee?.onBallot) && canManage && (phase === "nomination" || phase === "review");
  const drawerOpen = Boolean(nominee && cycleId);
  const nomineeId = nominee?.membershipId ?? null;
  const savedText = nominee?.groupCitation?.text ?? null;

  useEffect(() => {
    if (!drawerOpen) return;
    const workspaceContent = document.querySelector<HTMLElement>(".workspace-content");
    const scrollTargets = [document.body, workspaceContent].filter(
      (target): target is HTMLElement => Boolean(target),
    );
    const previousOverflow = scrollTargets.map((target) => target.style.overflow);
    scrollTargets.forEach((target) => {
      target.style.overflow = "hidden";
    });
    return () => {
      scrollTargets.forEach((target, index) => {
        target.style.overflow = previousOverflow[index];
      });
    };
  }, [drawerOpen]);

  useEffect(() => {
    if (nominee) {
      setText(savedText ?? "");
      setDiscardConfirmOpen(false);
    }
    // Load only the saved group citation. Individual nominations remain separate citations.
  }, [nomineeId, savedText]);

  useEffect(() => {
    if (!drawerOpen) return;
    const frame = window.requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>(".rr-admin-citation-drawer .policy-form-scroll")
        ?.scrollTo({ top: 0 });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [drawerOpen, nomineeId]);

  if (!nominee || !cycleId) return null;
  const words = countWords(text);
  const dirty = text.trim() !== (savedText ?? "").trim();
  const nextIncomplete = (() => {
    if (!incompleteNominees.length) return null;
    const currentIndex = incompleteNominees.findIndex(
      (row) => row.membershipId === nominee.membershipId,
    );
    if (currentIndex >= 0) {
      return (
        incompleteNominees[currentIndex + 1] ??
        incompleteNominees.find((row) => row.membershipId !== nominee.membershipId) ??
        null
      );
    }
    return incompleteNominees[0] ?? null;
  })();
  const forceClose = () => {
    if (busy) return;
    setDiscardConfirmOpen(false);
    setText(savedText ?? "");
    onClose();
  };

  const close = () => {
    if (busy) return;
    if (editable && dirty) {
      setDiscardConfirmOpen(true);
      return;
    }
    forceClose();
  };

  const save = async () => {
    const trimmed = text.trim();
    if (!editable || busy) return;
    if (!trimmed || !words) {
      showError("Write the group citation before saving.");
      return;
    }
    if (words > GROUP_CITATION_MAX_WORDS) {
      showError(`Keep the group citation under ${GROUP_CITATION_MAX_WORDS} words.`);
      return;
    }
    const targetNextId = nextIncomplete?.membershipId ?? null;
    setBusy(true);
    try {
      await api(`/api/org/rewards/${cycleId}/group-citations/${nominee.membershipId}`, {
        method: "PUT",
        body: JSON.stringify({ text: trimmed }),
      });
      showSuccess("Group citation saved.");
      await onChanged();
      if (targetNextId) {
        onSelectNominee(targetNextId);
      } else {
        onClose();
      }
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
        title=""
        titleAside={<RewardPersonChip person={nominee.person} size="lg" />}
        busy={busy}
        submitLabel={editable ? (nextIncomplete ? "Save & Next" : "Save & Close") : "Close"}
        hideCancel={!editable}
        className="rr-review rr-admin-citation-drawer"
        onClose={close}
        onSubmit={editable ? save : close}
      >
        <h3 className="rr-review-citations-title">Citations</h3>
        {nominee.nominations.length ? (
          <ul className="rr-list">
            {nominee.nominations.map((row) => (
              <li
                key={row.id}
                className={`rr-list-item${row.status === "active" ? "" : " is-off"}`}
              >
                <div className="rr-list-head">
                  <RewardPersonChip
                    person={row.nominator}
                    note={formatDateTime(row.createdAt)}
                    size="md"
                  />
                  {row.status !== "active" ? (
                    <span className="status-pill is-neutral">
                      {row.status === "removed" ? "Removed" : "Withdrawn"}
                    </span>
                  ) : null}
                </div>
                <p className="rr-citation-text">“{row.citation}”</p>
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
        ) : (
          <p className="rr-muted">No citations submitted for this nominee yet.</p>
        )}

        <section className="rr-group-citation-card">
          <h4 className="rr-group-citation-heading">
            <UsersRound size={18} strokeWidth={1.75} aria-hidden />
            <span>Create Group Citation</span>
          </h4>
          {nominee.groupCitationStale ? (
            <small className="rr-note" role="note">
              A nomination was added or edited after this was saved.
            </small>
          ) : null}
          {editable ? (
            <label className="field rr-group-citation-field">
              <span className="rr-sr">Group citation (voters only see this)</span>
              <textarea
                rows={4}
                value={text}
                placeholder="Add group citation...."
                onChange={(event) => setText(event.target.value)}
              />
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
            </label>
          ) : nominee.groupCitation?.text ? (
            <p className="rr-citation-text rr-group-citation-readonly">
              {nominee.groupCitation.text}
            </p>
          ) : nominee.onBallot ? (
            <p className="rr-citation-text rr-group-citation-readonly">Not written.</p>
          ) : (
            <p className="rr-muted rr-group-citation-readonly">
              This person has no active nomination, so the group citation is read-only.
            </p>
          )}
        </section>
      </FormModal>

      <ConfirmDialog
        className="rr-confirm-dialog"
        open={discardConfirmOpen}
        title="Discard unsaved group citation?"
        description="You have unsaved changes to this group citation. If you close now, your changes will be lost."
        confirmLabel="Yes"
        cancelLabel="No"
        busy={busy}
        onClose={() => setDiscardConfirmOpen(false)}
        onConfirm={forceClose}
      />

      <FormModal
        open={Boolean(removing)}
        pinned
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
  initialSelection,
  initialAwardKey,
  onClose,
  onDone,
}: {
  mode: "announce" | "correct" | null;
  results: AdminResults | null;
  initialSelection?: WinnerSelection | null;
  initialAwardKey?: string | null;
  onClose: () => void;
  onDone: (message: string) => Promise<void>;
}) {
  const { showError } = useAppSnackbar();
  const [step, setStep] = useState<1 | 2>(1);
  const [awardIndex, setAwardIndex] = useState(0);
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState<WinnerSelection>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!mode || !results) return;
    setStep(1);
    setAwardIndex(0);
    setQuery("");
    setSelection(
      initialSelection ??
        (mode === "correct"
          ? announcedSelection(results)
          : emptySelection(results.awards.map((award) => award.award))),
    );
  }, [mode, results, initialSelection]);

  if (!mode || !results) return null;
  const original = announcedSelection(results);
  const unchanged = mode === "correct" && sameSelection(original, selection);
  const offLeader = offLeaderPicks(results, selection);
  const startingIndex = results.awards.findIndex((award) => award.award === initialAwardKey);
  const wizardAwards =
    startingIndex > 0
      ? [...results.awards.slice(startingIndex), ...results.awards.slice(0, startingIndex)]
      : results.awards;
  const activeAward = wizardAwards[awardIndex];
  const filteredCandidates = (activeAward?.tally ?? []).filter((row) =>
    (row.person?.name ?? "A nominee")
      .toLocaleLowerCase()
      .includes(query.trim().toLocaleLowerCase()),
  );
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
      if (awardIndex < wizardAwards.length - 1) {
        setAwardIndex((current) => current + 1);
        setQuery("");
        return;
      }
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
        step === 2
          ? mode === "correct"
            ? `Edit ${results.cycle.label} Winners`
            : "Review and Announce"
          : (activeAward?.label ??
            (mode === "correct"
              ? `Correct ${results.cycle.label} winners`
              : `Announce ${results.cycle.label} winners`))
      }
      description={
        step === 1
          ? "Select the employees to be announced in this category."
          : "Check the winners before announcing"
      }
      icon={<Trophy size={22} aria-hidden />}
      busy={busy}
      submitLabel={
        step === 1
          ? awardIndex < wizardAwards.length - 1
            ? "Finalise and Next"
            : "Review and Announce"
          : mode === "correct"
            ? "Save Correction"
            : "Announce Winners"
      }
      className={
        step === 2
          ? "rr-announce rr-announce-wizard rr-announce-review-step"
          : "rr-announce rr-announce-wizard"
      }
      onClose={() => {
        if (busy) return;
        if (step === 2) {
          setStep(1);
          setAwardIndex(Math.max(wizardAwards.length - 1, 0));
        } else {
          onClose();
        }
      }}
      onSubmit={submit}
    >
      {step === 1 ? (
        activeAward ? (
          <div
            key={activeAward.award}
            className="rr-announce-current-award"
            role="group"
            aria-label={activeAward.label}
          >
            <label className="rr-announce-search">
              <Search size={16} aria-hidden />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search for employee"
                aria-label="Search nominees"
              />
            </label>
            {activeAward.tied ? (
              <p className="rr-tie">
                <AlertTriangle size={14} aria-hidden /> Tied at {activeAward.topVotes} vote
                {activeAward.topVotes === 1 ? "" : "s"} between{" "}
                {activeAward.leaderIds.map(nameOf).join(", ")}. Choose who wins.
              </p>
            ) : null}
            <div className="rr-announce-candidates">
              {filteredCandidates.length ? (
                filteredCandidates.map((row) => (
                  <label key={row.membershipId} className="rr-check">
                    <input
                      type="checkbox"
                      checked={(selection[activeAward.award] ?? []).includes(row.membershipId)}
                      onChange={() =>
                        setSelection((current) =>
                          toggleWinner(current, activeAward.award as AwardType, row.membershipId),
                        )
                      }
                    />
                    <RewardPersonChip person={row.person} note={null} />
                    <span className="rr-votes">
                      {row.votes} {row.votes === 1 ? "Vote" : "Votes"}
                      {row.left ? <span className="status-pill is-neutral">Left</span> : null}
                      {activeAward.leaderIds.includes(row.membershipId) ? (
                        <span className="status-pill is-success">
                          {activeAward.tied ? "Tied top" : "Top"}
                        </span>
                      ) : null}
                    </span>
                  </label>
                ))
              ) : (
                <p className="rr-muted rr-announce-empty">
                  {activeAward.tally.length
                    ? "No employees match your search."
                    : "No votes recorded in this category yet."}
                </p>
              )}
            </div>
          </div>
        ) : (
          <p className="rr-muted rr-announce-empty">No award categories are available.</p>
        )
      ) : (
        <div className="rr-announce-review">
          {results.awards.map((award) => {
            const selectedIds = selection[award.award] ?? [];
            return (
              <section className="rr-announce-review-card" key={award.award}>
                <header className="rr-announce-review-card-head">
                  <div className="rr-announce-review-card-title">
                    <AwardCategoryBadge awardKey={award.award} label={award.label} variant="icon" />
                    <h4>{award.label}</h4>
                  </div>
                  <span className="rr-announce-selected-pill">{selectedIds.length} Selected</span>
                </header>
                {selectedIds.length ? (
                  <div className="rr-announce-review-grid">
                    {selectedIds.map((id) => (
                      <div className="rr-announce-review-person" key={id}>
                        <RewardPersonChip person={people.get(id) ?? null} size="sm" />
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="rr-muted rr-announce-review-empty">No winner selected.</p>
                )}
              </section>
            );
          })}
          {offLeader.length ? (
            <p className="rr-tie rr-announce-offleader-note">
              <AlertTriangle size={15} aria-hidden="true" />
              <span>Some selected winners are not the top vote-getters.</span>
            </p>
          ) : null}
          <p className="rr-muted rr-announce-review-footnote">
            {mode === "correct"
              ? "Only people newly added as winners are notified."
              : "Everyone is notified, and each winner gets a personal note."}
          </p>
        </div>
      )}
    </FormModal>
  );
}

function AwardCategorySelectionDialog({
  award,
  nominees,
  selection,
  canGoBack,
  hasNext,
  canFinalize,
  onToggle,
  onBack,
  onClose,
  onContinue,
}: {
  award: { key: string; label: string; description: string; builtIn: boolean } | undefined;
  nominees: AdminNominee[];
  selection: string[];
  canGoBack: boolean;
  hasNext: boolean;
  canFinalize: boolean;
  onToggle: (membershipId: string) => void;
  onBack: () => void;
  onClose: () => void;
  onContinue: () => void;
}) {
  const [query, setQuery] = useState("");
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);
  useEffect(() => setQuery(""), [award?.key]);

  if (!award) return null;
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const filteredNominees = nominees.filter((nominee) => {
    const person = nominee.person;
    const searchable = [person?.name, person?.designation, person?.department]
      .filter(Boolean)
      .join(" ")
      .toLocaleLowerCase();
    return searchable.includes(normalizedQuery);
  });

  return createPortal(
    <div
      className="rr-admin-award-overlay"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="rr-admin-award-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rr-admin-award-title"
        aria-describedby="rr-admin-award-description"
      >
        <header className="rr-admin-award-dialog-head">
          <AwardCategoryBadge
            awardKey={award.key}
            label={award.label}
            variant="icon"
            className="rr-admin-award-dialog-icon"
          />
          <div className="rr-admin-award-dialog-title">
            <h2 id="rr-admin-award-title">{award.label}</h2>
            <p id="rr-admin-award-description">
              Select the employees to be announced in this category
            </p>
          </div>
          <button
            type="button"
            className="rr-admin-award-close"
            aria-label="Close"
            onClick={onClose}
          >
            <X size={20} aria-hidden />
          </button>
        </header>
        <label className="rr-admin-award-search">
          <Search size={14} aria-hidden />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search for employee"
            aria-label="Search employees"
          />
        </label>
        <div
          className="rr-admin-award-candidates"
          role="group"
          aria-label={`${award.label} candidates`}
        >
          {filteredNominees.length ? (
            filteredNominees.map((nominee) => {
              const person = nominee.person;
              if (!person) return null;
              const votes = nominee.votes[award.key] ?? 0;
              return (
                <label className="rr-admin-award-candidate" key={nominee.membershipId}>
                  <input
                    type="checkbox"
                    checked={selection.includes(nominee.membershipId)}
                    onChange={() => onToggle(nominee.membershipId)}
                    aria-label={`Select ${person.name}`}
                  />
                  <RewardPersonChip
                    person={person}
                    note={person.designation || person.department || ""}
                  />
                  <span className="rr-admin-award-votes">
                    {votes} Vote{votes === 1 ? "" : "s"}
                  </span>
                </label>
              );
            })
          ) : (
            <p className="rr-admin-award-empty" role="status">
              {nominees.length
                ? "No employees match your search."
                : "No eligible employees are on this ballot."}
            </p>
          )}
        </div>
        <footer className="rr-admin-award-dialog-actions">
          <div>
            {canGoBack ? (
              <Button type="button" variant="ghost" onClick={onBack}>
                Back
              </Button>
            ) : (
              <Button type="button" variant="ghost" onClick={onClose}>
                Cancel
              </Button>
            )}
          </div>
          <Button type="button" disabled={!hasNext && !canFinalize} onClick={onContinue}>
            {hasNext ? "Finalise and Next" : "Finalise"}
          </Button>
        </footer>
      </section>
    </div>,
    document.body,
  );
}
