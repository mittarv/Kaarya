/** Public contract for external reimbursement provider pull APIs. */

export const EXTERNAL_REIMBURSEMENT_EXAMPLE = {
  data: [
    {
      externalId: "expense-1042",
      employeeEmail: "alex@example.com",
      title: "Client travel",
      category: "Travel",
      expenseDate: "2026-11-25",
      description: "Taxi to client office",
      currency: "INR",
      amountClaimed: 850.5,
    },
  ],
} as const;

export const EXTERNAL_REIMBURSEMENT_EXAMPLE_JSON = JSON.stringify(
  EXTERNAL_REIMBURSEMENT_EXAMPLE,
  null,
  2,
);

export const EXTERNAL_REIMBURSEMENT_FIELD_GUIDE = [
  {
    field: "externalId",
    required: true,
    detail: "Stable provider-side claim ID. Repeated syncs upsert by this value.",
  },
  {
    field: "employeeEmail",
    required: true,
    detail:
      "Work email of the employee in Kaarya (case-insensitive). Preferred matcher. You may send employeeNumber instead if emails are unavailable.",
  },
  {
    field: "employeeNumber",
    required: false,
    detail:
      "Optional fallback when employeeEmail is omitted. Must match an active Kaarya employee number.",
  },
  {
    field: "title",
    required: true,
    detail: "Short claim title shown to the employee and reviewers.",
  },
  {
    field: "category",
    required: true,
    detail: "Category name. Created automatically on first import if missing.",
  },
  {
    field: "expenseDate",
    required: true,
    detail: "ISO date YYYY-MM-DD.",
  },
  {
    field: "amountClaimed",
    required: true,
    detail: "Positive number. Currency defaults to INR when omitted.",
  },
  {
    field: "currency",
    required: false,
    detail: "3-letter currency code. Defaults to INR.",
  },
  {
    field: "description",
    required: false,
    detail: "Optional notes. Defaults to an empty string.",
  },
] as const;
