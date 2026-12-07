const deductionKey = (label: string) => {
  const key = label.toLowerCase().replace(/[^a-z0-9]/g, "");
  return key === "pt" || key === "professiontax" ? "professionaltax" : key;
};

/** A payroll rule can fail even when the same deduction was supplied another way. */
export const filterPayslipNotes = <T extends { code: string; message: string }>(
  notes: T[],
  items: ReadonlyArray<{ section: string; label: string; amount: number }>,
) => {
  const applied = new Set(
    items
      .filter((item) => item.section === "deduction" && item.amount > 0)
      .map((item) => deductionKey(item.label)),
  );
  return notes.filter((note) => {
    if (note.code !== "payroll_deduction_failed") return true;
    const missed = /^(.+?) was not applied:/.exec(note.message)?.[1];
    return !missed || !applied.has(deductionKey(missed));
  });
};
