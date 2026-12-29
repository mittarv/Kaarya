import { useEffect, useMemo, useState } from "react";
import { ArrowRight } from "lucide-react";
import { api, ApiError } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { formatDmy } from "../lib/dates";
import { leaveDays } from "../lib/employee-move";
import {
  changeBlockerLink,
  changeFormProblem,
  changeRequest,
  emptyChangeForm,
  NO_TARGET,
  type ChangeForm,
  type ChangeReview,
} from "../lib/employee-type-change";
import { orgPath } from "../lib/paths";
import { localIsoDate } from "../lib/salary-structure";
import type { PeopleOptions } from "../lib/types";
import Button from "./Button";
import Callout from "./Callout";
import DetailList from "./DetailList";
import FormModal from "./FormModal";
import LeaveTreatmentChoice from "./LeaveTreatmentChoice";
import LoadingMark from "./LoadingMark";
import Select from "./Select";

const message = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);
const Req = () => (
  <span className="req" aria-hidden="true">
    *
  </span>
);

/** "Old to New", or one value when it stays the same. */
const Changed = ({ from, to }: { from: string | null; to: string | null }) =>
  from === to ? (
    <>{to ?? "Not set"} (no change)</>
  ) : (
    <span className="type-change-value">
      {from ?? "Not set"} <ArrowRight size={14} role="img" aria-label="becomes" />{" "}
      <strong>{to ?? "Not set"}</strong>
    </span>
  );

/** Changes someone's employee type from a date: the choices, then a review to confirm. */
export default function ChangeEmployeeTypeDialog({
  orgSlug,
  person,
  options,
  onClose,
  onChanged,
}: {
  orgSlug: string;
  person: {
    userId: string;
    name: string;
    employmentType: string;
    designationId: string;
    employeeNumber: string | null;
  };
  options: PeopleOptions | null;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const [form, setForm] = useState<ChangeForm>(() =>
    emptyChangeForm(person.designationId, localIsoDate(new Date())),
  );
  const [review, setReview] = useState<ChangeReview | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const url = `/api/org/employees/${person.userId}/type-change`;

  const update = (patch: Partial<ChangeForm>) => setForm((current) => ({ ...current, ...patch }));

  /** The review depends on every choice except the reason. */
  const request = useMemo(
    () =>
      form.employmentType && form.effectiveOn
        ? JSON.stringify(changeRequest(form, { designationId: person.designationId }))
        : null,
    [form, person.designationId],
  );

  useEffect(() => {
    setReviewError(null);
    if (!request) {
      setReview(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    const controller = new AbortController();
    api<{ data: ChangeReview }>(`${url}/review`, {
      method: "POST",
      body: request,
      signal: controller.signal,
    })
      .then((body) => {
        setReview(body.data);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setReview(null);
        setLoading(false);
        setReviewError(message(err, "Could not check this change."));
      });
    return () => controller.abort();
  }, [request, url, attempt]);

  const submit = async () => {
    if (!confirming) {
      const problem = changeFormProblem(form, review);
      if (problem || !review) {
        showError(problem ?? reviewError ?? "Still checking. Try again in a moment.");
        return;
      }
      setConfirming(true);
      return;
    }
    if (review?.blockers.length) {
      setAttempt((current) => current + 1);
      return;
    }
    setBusy(true);
    try {
      const body = await api<{ message: string; data: { scheduled: boolean } }>(url, {
        method: "POST",
        body: JSON.stringify({
          ...changeRequest(form, { designationId: person.designationId }),
          reason: form.reason.trim(),
        }),
      });
      showSuccess(
        body.data.scheduled
          ? `${person.name} will become ${form.employmentType} on ${date}.`
          : body.message,
        body.data.scheduled
          ? "You can cancel it until then on this page."
          : "Their salary did not change. Update it if it should.",
      );
      onChanged();
      onClose();
    } catch (err) {
      showError(message(err, "Could not change the employee type."));
      // Something changed since the review, so look again and show what blocks it now.
      if (err instanceof ApiError && err.status === 409) setAttempt((current) => current + 1);
    } finally {
      setBusy(false);
    }
  };

  const types = (options?.employeeTypes ?? []).filter(
    (row) =>
      !["user", "employee"].includes(row.name.trim().toLowerCase()) &&
      row.name !== person.employmentType,
  );
  const roles = (options?.designations ?? []).filter(
    (row) => row.isActive !== false || row.id === person.designationId,
  );
  const leave = review?.leave ?? [];
  const stays = leave.filter((row) => !row.ends);
  const resetting = form.leaveTreatment === "reset";
  const blocked = Boolean(review?.blockers.length);
  const date = formatDmy(form.effectiveOn);

  return (
    <FormModal
      open
      portal
      step={confirming ? "review" : "details"}
      className="record-leave-modal"
      title={
        confirming
          ? `Change ${person.name} to ${form.employmentType}`
          : `Change ${person.name}'s employee type`
      }
      busy={busy}
      submitLabel={
        !confirming
          ? "Next"
          : blocked
            ? "Check again"
            : review?.future
              ? `Schedule for ${date}`
              : "Change now"
      }
      submitDisabled={loading || (confirming && !review)}
      footerActions={
        confirming ? (
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={() => setConfirming(false)}
          >
            Back
          </Button>
        ) : null
      }
      onClose={onClose}
      onSubmit={submit}
    >
      {!confirming ? (
        <>
          <p className="hint">
            Now: <strong>{person.employmentType}</strong>
            {person.employeeNumber
              ? `. Employee ID ${person.employeeNumber} stays the same.`
              : null}
          </p>
          <div className="grid-2">
            <label>
              <span className="field-label">
                New employee type <Req />
              </span>
              <Select
                aria-label="New employee type"
                placeholder="Select type"
                value={form.employmentType}
                onChange={(next) => update({ employmentType: next, leaveTargets: {} })}
                options={types.map((row) => ({ value: row.name, label: row.name }))}
              />
            </label>
            <label>
              <span className="field-label">
                Starts on <Req />
              </span>
              <input
                type="date"
                value={form.effectiveOn}
                onChange={(event) => update({ effectiveOn: event.target.value })}
              />
            </label>
          </div>
          <label>
            <span className="field-label">Job role</span>
            <Select
              searchable
              aria-label="Job role"
              placeholder="Not set"
              value={form.designationId}
              onChange={(next) => update({ designationId: next, leaveTargets: {} })}
              options={roles.map((row) => ({
                value: row.id,
                label: `${row.department?.name ? `${row.name} (${row.department.name})` : row.name}${
                  row.id === person.designationId ? ", current" : ""
                }`,
              }))}
            />
            <span className="field-help">The department follows the job role.</span>
          </label>
          {reviewError ? (
            <p className="field-error" role="alert">
              {reviewError}
            </p>
          ) : null}
          {!review && loading ? <LoadingMark label="Loading their leave" /> : null}
          {leave.length ? (
            <section className="move-leave" aria-label="Leave" aria-busy={loading}>
              <h3 className="offboarded-subhead">Leave</h3>
              <LeaveTreatmentChoice
                value={form.leaveTreatment}
                carry="They keep the days they have left."
                reset={`They start again with the yearly days of ${form.employmentType}.`}
                onChange={(leaveTreatment) => update({ leaveTreatment })}
              />
              <div className="move-leave-row move-leave-head" aria-hidden="true">
                <span>Leave type</span>
                <span>Now</span>
                <span>After</span>
              </div>
              {leave.map((row) => (
                <div key={row.leaveTypeId} className="move-leave-row">
                  <span className="move-leave-name">{row.name}</span>
                  <span className="move-leave-days">{leaveDays({ days: row.balance })}</span>
                  {!form.leaveTreatment ? (
                    <span className="move-leave-none">Choose above</span>
                  ) : row.needsTarget ? (
                    <Select
                      aria-label={`Move the ${row.name} balance to`}
                      placeholder="Ends. Choose"
                      value={form.leaveTargets[row.leaveTypeId] ?? ""}
                      onChange={(next) =>
                        update({ leaveTargets: { ...form.leaveTargets, [row.leaveTypeId]: next } })
                      }
                      options={[
                        { value: NO_TARGET, label: "Do not carry" },
                        ...stays.map((to) => ({
                          value: to.leaveTypeId,
                          label: `Add to ${to.name}`,
                        })),
                      ]}
                    />
                  ) : (
                    <span className={row.ends ? "move-leave-none" : "move-leave-days"}>
                      {row.ends ? "Ends" : leaveDays({ days: row.after })}
                    </span>
                  )}
                </div>
              ))}
            </section>
          ) : null}
          <label>
            <span className="field-label">
              Reason <Req />
            </span>
            <textarea
              rows={2}
              maxLength={500}
              value={form.reason}
              onChange={(event) => update({ reason: event.target.value })}
            />
          </label>
        </>
      ) : !review ? (
        reviewError ? (
          <p className="field-error" role="alert">
            {reviewError}
          </p>
        ) : (
          <LoadingMark label="Checking the change" />
        )
      ) : (
        <>
          {blocked ? (
            <>
              <p className="hint">Fix these first, then check again.</p>
              {review.blockers.map((row, index) => {
                const link = changeBlockerLink(row.id);
                return (
                  <Callout
                    key={`${row.id}-${index}`}
                    title={row.label}
                    dismissible={false}
                    action={
                      link ? { label: link.label, to: orgPath(orgSlug, link.section) } : undefined
                    }
                  >
                    {row.detail}
                  </Callout>
                );
              })}
            </>
          ) : null}
          <DetailList
            className="move-summary"
            items={[
              {
                label: "Employee type",
                value: <Changed from={review.before.type} to={review.after.type} />,
              },
              { label: "Starts on", value: date },
              {
                label: "Department",
                value: <Changed from={review.before.department} to={review.after.department} />,
              },
              {
                label: "Job role",
                value: <Changed from={review.before.jobTitle} to={review.after.jobTitle} />,
              },
              {
                label: "Shift",
                value: <Changed from={review.before.shift} to={review.after.shift} />,
              },
              {
                label: "Notice period",
                value: (
                  <Changed
                    from={`${review.noticeDays.before} days`}
                    to={`${review.noticeDays.after} days`}
                  />
                ),
              },
              { label: "Employee ID", value: `${person.employeeNumber ?? "None"} (no change)` },
              { label: "Reason", value: form.reason.trim() },
            ]}
          />
          {leave.length ? (
            <section className="move-leave is-summary" role="table" aria-label="Leave">
              <div className="move-leave-row move-leave-head" role="row">
                <span role="columnheader">Leave type</span>
                <span role="columnheader">Now</span>
                <span role="columnheader">{resetting ? "After reset" : "After carry"}</span>
              </div>
              {leave.map((row) => {
                const to = stays.find(
                  (type) => type.leaveTypeId === form.leaveTargets[row.leaveTypeId],
                );
                return (
                  <div key={row.leaveTypeId} className="move-leave-row" role="row">
                    <span className="move-leave-name" role="cell">
                      {row.name}
                    </span>
                    <span className="move-leave-days" role="cell">
                      {leaveDays({ days: row.balance })}
                    </span>
                    <span className={row.ends ? "move-leave-none" : "move-leave-days"} role="cell">
                      {!row.ends
                        ? leaveDays({ days: row.after })
                        : row.needsTarget && to
                          ? `Added to ${to.name}`
                          : "Ends"}
                    </span>
                  </div>
                );
              })}
            </section>
          ) : null}
          <p className="move-next">
            <strong>What happens next</strong>
            {review.future
              ? `The change happens by itself on ${date}, with that day's leave balances. You can cancel before then. `
              : null}
            Old leave, attendance and payslips stay as they are. Their salary does not change.
            Update it separately if it should.
          </p>
        </>
      )}
    </FormModal>
  );
}
