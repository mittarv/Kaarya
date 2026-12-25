import { useState } from "react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import type { PeriodLock } from "../lib/payroll";
import { formatWorkDate } from "../lib/regularization";
import FormModal from "./FormModal";

type Props = {
  lock: Pick<PeriodLock, "id" | "periodName" | "startDate" | "endDate">;
  onClose: () => void;
  onUnlocked: () => void | Promise<void>;
};

export default function UnlockPeriodModal({ lock, onClose, onUnlocked }: Props) {
  const { showError, showSuccess } = useAppSnackbar();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const unlock = async () => {
    const unlockReason = reason.trim();
    if (!unlockReason) {
      showError("An unlock reason is required.");
      return;
    }
    setBusy(true);
    try {
      await api(`/api/org/attendance/payroll-locks/${lock.id}`, {
        method: "PATCH",
        body: JSON.stringify({ unlockReason }),
      });
      await onUnlocked();
      showSuccess(`${lock.periodName} unlocked.`);
      onClose();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not unlock period.");
      setBusy(false);
    }
  };

  return (
    <FormModal
      open
      title={`Unlock ${lock.periodName}`}
      description={`Leave and attendance between ${formatWorkDate(lock.startDate)} and ${formatWorkDate(lock.endDate)} can be changed again. The reason is kept with the lock.`}
      busy={busy}
      submitLabel="Unlock"
      onClose={onClose}
      onSubmit={unlock}
    >
      <label>
        Reason for unlocking
        <textarea
          rows={3}
          maxLength={500}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          required
        />
      </label>
    </FormModal>
  );
}
