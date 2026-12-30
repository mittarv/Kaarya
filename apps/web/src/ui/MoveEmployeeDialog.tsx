import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { api, ApiError } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { refreshEntityMemberships } from "../lib/auth";
import { formatDmy } from "../lib/dates";
import {
  blockerLink,
  emptyMoveForm,
  leaveCarries,
  leaveChoice,
  leaveDays,
  leaveTargets,
  leaveToMatch,
  moveEmployeeType,
  moveFormProblem,
  moveRequest,
  type MoveCheck,
  type MoveForm,
  type MoveOptions,
} from "../lib/employee-move";
import { switchableEntityMemberships } from "../lib/org-routes";
import { orgPath } from "../lib/paths";
import { localIsoDate } from "../lib/salary-structure";
import Button from "./Button";
import Callout from "./Callout";
import DetailList from "./DetailList";
import FormModal from "./FormModal";
import LeaveTreatmentChoice from "./LeaveTreatmentChoice";
import LoadingMark from "./LoadingMark";
import Select from "./Select";

type MoveResult = {
  /** Saved for a future first day; nothing has moved yet. */
  scheduled?: false;
  personName: string;
  toMembershipId: string;
  toEntity: { id: string; name: string; slug: string };
  biometric: string;
  repeatingLeftBehind: number;
  canAssignSalary: boolean;
};

type ScheduledResult = { scheduled: true };

const numberHelp = (check: MoveCheck, untouched: boolean) => {
  const there = check.toEntity.name;
  if (check.employeeNumberFrom === "same") {
    return check.future && untouched
      ? "Same as now. If it is taken by their first day, they get another free one."
      : "Same as now. You can change it.";
  }
  const taken = `Someone in ${there} has or had their current number.`;
  if (check.employeeNumberFrom === "earlier") {
    return `${taken} This is their earlier number there. You can change it.`;
  }
  return check.future && untouched
    ? `${taken} This is the next free one today. If it is taken by their first day, they get the next one.`
    : `${taken} This is the next free one. You can change it.`;
};

const message = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);
const options = (rows: Array<{ id: string; name: string }>) =>
  rows.map((row) => ({ value: row.id, label: row.name }));
const Req = () => (
  <span className="req" aria-hidden="true">
    *
  </span>
);

/** Moves one employee to another entity: details, then a check, then a summary to confirm. */
export default function MoveEmployeeDialog({
  orgSlug,
  entities,
  people,
  person,
  onClose,
  onMoved,
}: {
  orgSlug: string;
  entities: MoveOptions["entities"];
  /** Who can be chosen. Not needed when the person is already known. */
  people?: MoveOptions["people"];
  person?: { userId: string; name: string };
  onClose: () => void;
  onMoved: () => void;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const navigate = useNavigate();
  const [form, setForm] = useState<MoveForm>(() =>
    emptyMoveForm(person?.userId ?? "", localIsoDate(new Date())),
  );
  const [choices, setChoices] = useState<MoveOptions["choices"]>(null);
  const [check, setCheck] = useState<MoveCheck | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [step, setStep] = useState<"details" | "blocked" | "confirm">("details");
  const [busy, setBusy] = useState(false);
  const { userId, toOrganizationId, effectiveOn } = form;
  const name =
    person?.name ?? people?.find((row) => row.userId === userId)?.name ?? "this employee";
  const entityName = entities.find((row) => row.id === toOrganizationId)?.name ?? "the new entity";

  const update = (patch: Partial<MoveForm>) => setForm((current) => ({ ...current, ...patch }));

  useEffect(() => {
    if (!toOrganizationId) return;
    const controller = new AbortController();
    setChoices(null);
    api<{ data: MoveOptions }>(
      `/api/org/employees/move-options?${new URLSearchParams({ toOrganizationId })}`,
      { signal: controller.signal },
    )
      .then((body) => setChoices(body.data.choices))
      .catch((err: unknown) => {
        if (!controller.signal.aborted) showError(message(err, "Could not load the new entity."));
      });
    return () => controller.abort();
  }, [toOrganizationId, showError]);

  useEffect(() => {
    setCheck(null);
    setCheckError(null);
    if (!userId || !toOrganizationId || !effectiveOn) return;
    const controller = new AbortController();
    api<{ data: MoveCheck }>(
      `/api/org/employees/${userId}/move-check?${new URLSearchParams({ toOrganizationId, effectiveOn })}`,
      { signal: controller.signal },
    )
      .then((body) => {
        setCheck(body.data);
        setStep((current) =>
          current === "blocked" && body.data.canMove
            ? "confirm"
            : current === "confirm" && !body.data.canMove
              ? "blocked"
              : current,
        );
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setCheckError(message(err, "Could not check the move."));
      });
    return () => controller.abort();
  }, [userId, toOrganizationId, effectiveOn, attempt]);

  const openSalary = async (result: MoveResult) => {
    const user = await refreshEntityMemberships();
    const there = switchableEntityMemberships(user).find(
      (row) => row.organization.id === result.toEntity.id,
    );
    if (!there) return false;
    navigate(
      `${orgPath(there.organization.slug, "payroll")}?assign=${encodeURIComponent(result.toMembershipId)}`,
    );
    return true;
  };

  const move = async () => {
    if (!check) return;
    setBusy(true);
    try {
      const body = await api<{ message: string; data: MoveResult | ScheduledResult }>(
        `/api/org/employees/${userId}/move`,
        { method: "POST", body: JSON.stringify(moveRequest(form, check, choices)) },
      );
      const result = body.data;
      if (result.scheduled) {
        showSuccess(body.message, "You can cancel it until then under Employees, Move.");
        onMoved();
        onClose();
        return;
      }
      const opened =
        result.canAssignSalary && (await openSalary(result).catch(() => false as const));
      const next = [
        opened ? null : `Their salary still has to be assigned in ${result.toEntity.name}.`,
        result.biometric === "map_again" ? "Map them to a biometric device there." : null,
        result.repeatingLeftBehind
          ? "Repeating payroll items were not carried because the currencies differ. Add them there."
          : null,
      ].filter(Boolean);
      showSuccess(body.message, next.join(" ") || undefined);
      // The salary form is in the other entity, so there is nothing left here to refresh.
      if (opened) return;
      onMoved();
      onClose();
    } catch (err) {
      showError(message(err, "Could not move this employee."));
      // Something changed since the check, so look again and show what blocks it now.
      if (err instanceof ApiError && err.status === 409) setAttempt((current) => current + 1);
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    if (step === "confirm") return move();
    if (step === "blocked") return setAttempt((current) => current + 1);
    const problem = moveFormProblem(form, check, choices);
    if (problem || !check) {
      showError(problem ?? checkError ?? "Still checking. Try again in a moment.");
      return;
    }
    setStep(check.canMove ? "confirm" : "blocked");
  };

  const label = (rows: Array<{ id: string; name: string }> | undefined, id: string) =>
    rows?.find((row) => row.id === id)?.name ?? "None";
  const blockers = check?.blockers.map((row, index) => {
    const link = blockerLink(row.id);
    return (
      <Callout
        key={`${row.id}-${index}`}
        title={row.label}
        dismissible={false}
        action={link ? { label: link.label, to: orgPath(orgSlug, link.section) } : undefined}
      >
        {row.detail}
      </Callout>
    );
  });
  const givenLeave = check?.leave.filter((row) => row.given) ?? [];
  const leaveRows = check ? leaveToMatch(form, check) : [];
  const resetting = form.leaveMode === "reset";
  const employeeType = moveEmployeeType(form, check, choices);
  /** What an empty shift means: the one the employee type gives, if it gives one. */
  const typeShift = employeeType?.shift
    ? `${employeeType.shift} (${employeeType.name})`
    : choices?.shiftRequired
      ? "Select shift"
      : "None";
  const ready = Boolean(userId && toOrganizationId && effectiveOn);

  return (
    <FormModal
      open
      portal
      step={step}
      className="record-leave-modal"
      title={
        step === "confirm"
          ? `Move ${name} to ${entityName}`
          : person || userId
            ? `Move ${name} to another entity`
            : "Move an employee to another entity"
      }
      busy={busy}
      submitLabel={
        step === "confirm"
          ? check?.future
            ? "Schedule move"
            : "Move employee"
          : step === "blocked"
            ? "Check again"
            : "Next"
      }
      submitDisabled={step === "details" ? !check || !choices : !check}
      footerActions={
        step === "details" ? null : (
          <Button type="button" variant="ghost" disabled={busy} onClick={() => setStep("details")}>
            Back
          </Button>
        )
      }
      onClose={onClose}
      onSubmit={submit}
    >
      {step === "details" ? (
        <>
          {person ? null : (
            <label>
              <span className="field-label">
                Employee <Req />
              </span>
              <Select
                searchable
                aria-label="Employee"
                placeholder="Select employee"
                value={userId}
                onChange={(next) => update({ userId: next, leave: {}, employeeNumber: null })}
                options={(people ?? []).map((row) => ({
                  value: row.userId,
                  label: row.employeeNumber ? `${row.name} (${row.employeeNumber})` : row.name,
                }))}
              />
            </label>
          )}
          <div className="grid-2">
            <label>
              <span className="field-label">
                New entity <Req />
              </span>
              <Select
                aria-label="New entity"
                placeholder="Select entity"
                value={toOrganizationId}
                onChange={(next) =>
                  // Nothing picked in one entity exists in another.
                  setForm({ ...emptyMoveForm(userId, effectiveOn), toOrganizationId: next })
                }
                options={options(entities)}
              />
            </label>
            <label>
              <span className="field-label">
                First day there <Req />
              </span>
              <input
                type="date"
                value={effectiveOn}
                onChange={(event) => update({ effectiveOn: event.target.value })}
              />
            </label>
          </div>
          {toOrganizationId && !choices ? <LoadingMark label={`Loading ${entityName}`} /> : null}
          {choices ? (
            <>
              <div className="grid-2">
                <label>
                  <span className="field-label">
                    Employee type <Req />
                  </span>
                  <Select
                    aria-label="Employee type"
                    placeholder="Select employee type"
                    value={employeeType?.name ?? ""}
                    onChange={(next) => update({ employmentType: next, shiftTypeId: "" })}
                    options={choices.employeeTypes.map(({ name }) => ({
                      value: name,
                      label: name,
                    }))}
                  />
                </label>
                <label>
                  <span className="field-label">
                    Shift{" "}
                    {employeeType && !employeeType.shift && choices.shiftRequired ? <Req /> : null}
                  </span>
                  <Select
                    aria-label="Shift"
                    value={form.shiftTypeId}
                    onChange={(next) => update({ shiftTypeId: next })}
                    options={[{ value: "", label: typeShift }, ...options(choices.shifts)]}
                  />
                </label>
                <label>
                  <span className="field-label">
                    Department <Req />
                  </span>
                  <Select
                    aria-label="Department"
                    placeholder="Select department"
                    value={form.departmentId}
                    onChange={(next) => update({ departmentId: next, designationId: "" })}
                    options={options(choices.departments)}
                  />
                </label>
                <label>
                  <span className="field-label">
                    Job title <Req />
                  </span>
                  <Select
                    aria-label="Job title"
                    placeholder="Select job title"
                    disabled={!form.departmentId}
                    value={form.designationId}
                    onChange={(next) => update({ designationId: next })}
                    options={options(
                      choices.designations.filter(
                        (row) => !row.departmentId || row.departmentId === form.departmentId,
                      ),
                    )}
                  />
                </label>
                <label>
                  <span className="field-label">Manager</span>
                  <Select
                    aria-label="Manager"
                    value={form.reportsToMembershipId}
                    onChange={(next) => update({ reportsToMembershipId: next })}
                    options={[{ value: "", label: "None" }, ...options(choices.managers)]}
                  />
                </label>
                <label>
                  <span className="field-label">Employee number</span>
                  <input
                    maxLength={64}
                    value={form.employeeNumber ?? check?.suggestedEmployeeNumber ?? ""}
                    onChange={(event) => update({ employeeNumber: event.target.value })}
                  />
                  <span className="field-help">
                    {check ? numberHelp(check, form.employeeNumber === null) : null}
                  </span>
                </label>
              </div>
            </>
          ) : null}
          {ready && checkError ? (
            <p className="field-error" role="alert">
              {checkError}
            </p>
          ) : null}
          {choices && check ? (
            <section className="move-leave" aria-label="Leave">
              <h3 className="offboarded-subhead">Leave</h3>
              {check.leave.length ? (
                <LeaveTreatmentChoice
                  value={form.leaveMode}
                  carry={`Their balances move to ${entityName}.`}
                  reset={`They start again with the yearly days ${entityName} gives.`}
                  onChange={(leaveMode) => update({ leaveMode })}
                />
              ) : null}
              <p className="field-help">
                {resetting && check.leave.length
                  ? `Balances from ${check.fromEntity.name} are not carried.${leaveRows.length ? " Earned comp off and leave already booked still move." : ""}`
                  : check.leave.length
                    ? `Balances on ${formatDmy(check.lastDay)}, their last day here.${check.leave.some((row) => Number(row.days) === 0) ? " Types with 0 days have nothing to carry." : ""}`
                    : `${check.fromEntity.name} has no leave types.`}
              </p>
              {leaveRows.length ? (
                <div className="move-leave-row move-leave-head" aria-hidden="true">
                  <span>Leave type</span>
                  <span>{resetting ? "Moves" : "Balance"}</span>
                  <span>{resetting ? "Move to" : "Carry to"}</span>
                </div>
              ) : null}
              {leaveRows.map((row) => (
                <div key={row.leaveTypeId} className="move-leave-row">
                  <span className="move-leave-name">{row.name}</span>
                  <span className="move-leave-days">
                    {leaveCarries(form, row) ? leaveDays(row) : "Booked"}
                  </span>
                  <Select
                    aria-label={`Carry ${row.name} to`}
                    value={leaveChoice(form, row)}
                    onChange={(next) =>
                      update({ leave: { ...form.leave, [row.leaveTypeId]: next } })
                    }
                    options={[
                      { value: "", label: "Do not carry" },
                      ...leaveTargets(row, choices.leaveTypes).map((type) => ({
                        value: type.id,
                        label: type.name,
                      })),
                    ]}
                  />
                </div>
              ))}
            </section>
          ) : null}
        </>
      ) : !check ? (
        checkError ? (
          <p className="field-error" role="alert">
            {checkError}
          </p>
        ) : (
          <LoadingMark label="Checking the move" />
        )
      ) : step === "blocked" ? (
        <>
          <p className="hint">Fix these first, then check again.</p>
          {blockers}
        </>
      ) : (
        <>
          {check.blockers.length ? (
            <>
              <p className="hint">
                Finish these before {formatDmy(effectiveOn)}. The move waits until they are done.
              </p>
              {blockers}
            </>
          ) : null}
          <div className="move-route">
            <div>
              <span>From</span>
              <strong>{check.fromEntity.name}</strong>
              <span>Last day {formatDmy(check.lastDay)}</span>
            </div>
            <ArrowRight size={18} aria-hidden />
            <div>
              <span>To</span>
              <strong>{check.toEntity.name}</strong>
              <span>First day {formatDmy(effectiveOn)}</span>
            </div>
          </div>
          <DetailList
            className="move-summary"
            items={[
              { label: "Employee type", value: employeeType?.name ?? "None" },
              { label: "Department", value: label(choices?.departments, form.departmentId) },
              { label: "Job title", value: label(choices?.designations, form.designationId) },
              { label: "Manager", value: label(choices?.managers, form.reportsToMembershipId) },
              {
                label: "Shift",
                value: form.shiftTypeId ? label(choices?.shifts, form.shiftTypeId) : typeShift,
              },
              {
                label: "Employee number",
                value:
                  form.employeeNumber?.trim() ||
                  (!check.future
                    ? check.suggestedEmployeeNumber
                    : check.employeeNumberFrom === "next"
                      ? "Next free number that day"
                      : `${check.suggestedEmployeeNumber} (checked again that day)`),
              },
            ]}
          />
          {givenLeave.length ? (
            <section className="move-leave is-summary" role="table" aria-label="Leave">
              <div className="move-leave-row move-leave-head" role="row">
                <span role="columnheader">Leave type</span>
                <span role="columnheader">Balance</span>
                <span role="columnheader">{resetting ? "After the move" : "Carry to"}</span>
              </div>
              {givenLeave.map((row) => {
                const to = leaveChoice(form, row);
                return (
                  <div key={row.leaveTypeId} className="move-leave-row" role="row">
                    <span className="move-leave-name" role="cell">
                      {row.name}
                    </span>
                    <span className="move-leave-days" role="cell">
                      {leaveDays(row)}
                    </span>
                    {leaveCarries(form, row) ? (
                      <span className={to ? "move-leave-name" : "move-leave-none"} role="cell">
                        {to ? label(choices?.leaveTypes, to) : "Not carried"}
                      </span>
                    ) : (
                      <span className="move-leave-none" role="cell">
                        Reset
                        {row.booked ? `, booked leave to ${label(choices?.leaveTypes, to)}` : ""}
                      </span>
                    )}
                  </div>
                );
              })}
            </section>
          ) : null}
          <p className="move-next">
            <strong>What happens next</strong>
            {check.future
              ? `The move happens by itself on ${formatDmy(effectiveOn)}${resetting ? "" : ", with that day's leave balances"}. You can cancel before then. `
              : null}
            {resetting ? `Leave starts again at ${check.toEntity.name}'s yearly days. ` : null}
            {check.fromEntity.name} pays up to the last day. {check.toEntity.name} pays from the
            first day, once a salary is assigned there.
          </p>
        </>
      )}
    </FormModal>
  );
}
