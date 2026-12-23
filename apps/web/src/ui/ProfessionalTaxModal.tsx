import { useState } from "react";
import { api, ApiError } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import type { ProfessionalTaxSlab } from "../lib/salary-structure";
import { slabOrderProblem } from "../lib/salary-tds";
import FormModal from "./FormModal";
import SlabRows from "./SlabRows";

type Props = { slabs: ProfessionalTaxSlab[]; onClose: () => void; onSaved: () => Promise<void> };

const slabsProblem = (slabs: Array<{ upTo: string; value: string }>) => {
  const wrong = slabs.findIndex(
    ({ value }) => value.trim() === "" || !(Number(value) >= 0 && Number(value) <= 2_500),
  );
  return wrong >= 0
    ? `Enter an amount from 0 to 2,500 for slab ${wrong + 1}.`
    : slabOrderProblem(slabs);
};

/** Professional Tax taken each month, by that month's gross earnings. */
export default function ProfessionalTaxModal({ slabs, onClose, onSaved }: Props) {
  const { showError, showSuccess } = useAppSnackbar();
  const [form, setForm] = useState(() =>
    slabs.map((slab) => ({
      upTo: slab.upTo === null ? "" : String(slab.upTo),
      value: String(slab.amount),
    })),
  );
  const [busy, setBusy] = useState(false);
  const problem = slabsProblem(form);

  const save = async () => {
    setBusy(true);
    try {
      await api("/api/org/payroll/salary-components/professional-tax/settings", {
        method: "PUT",
        body: JSON.stringify({
          slabs: form.map((slab, index) => ({
            upTo: index === form.length - 1 ? null : Number(slab.upTo),
            amount: Number(slab.value),
          })),
        }),
      });
      showSuccess("Professional Tax saved. Recalculate draft payrolls to use it.");
      await onSaved();
      onClose();
    } catch (err) {
      showError(err instanceof ApiError ? err.message : "Could not save Professional Tax.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormModal
      open
      portal
      title="Edit Professional Tax (India)"
      description="Based on gross earnings for the month, and never more than ₹2,500 in a tax year. Payslips that are already finalized do not change."
      className="tds-settings-modal"
      busy={busy}
      submitDisabled={Boolean(problem)}
      onClose={onClose}
      onSubmit={save}
    >
      <SlabRows
        slabs={form}
        valueLabel="Tax a month"
        unit="₹"
        problem={problem}
        onChange={setForm}
      />
    </FormModal>
  );
}
