import { describe, expect, it } from "vitest";
import { maskCompensationAmounts } from "./compensation-mask.js";
import { planCompensationRevision, reviewCompensation } from "./compensation-review.js";

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

describe("reviewCompensation", () => {
  it("accepts the PRD allocation (earnings + employer contributions = CTC)", () => {
    const result = reviewCompensation(800_000, [
      {
        componentId: "basic",
        componentName: "Basic",
        componentType: "earning",
        calculationMethod: "percent_of_ctc",
        percent: 50,
        taxable: true,
        sortOrder: 1,
      },
      {
        componentId: "special",
        componentName: "Special Allowance",
        componentType: "earning",
        calculationMethod: "remaining_of_ctc",
        taxable: true,
        sortOrder: 2,
      },
    ]);
    expect(result.ok).toBe(true);
  });

  it("rejects assignment when earnings plus employer contributions do not equal CTC", () => {
    const result = reviewCompensation(800_000, [
      {
        componentId: "basic",
        componentName: "Basic",
        componentType: "earning",
        calculationMethod: "percent_of_ctc",
        percent: 50,
        taxable: true,
        sortOrder: 1,
      },
    ]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("template_allocation_invalid");
  });
});

describe("planCompensationRevision", () => {
  it("keeps a future assignment when an employee moves templates in the current period", () => {
    const today = day("2026-09-16");
    const plan = planCompensationRevision(
      [
        { id: "current", status: "current", effectiveFrom: day("2026-01-01") },
        { id: "future", status: "scheduled", effectiveFrom: day("2026-10-01") },
      ],
      today,
      today,
    );
    expect(plan).toMatchObject({
      ok: true,
      closeCurrentId: "current",
      newEffectiveTo: day("2026-09-30"),
      replaceLaterIds: [],
    });
  });

  it("rejects an effective date that overlaps the current version start", () => {
    const plan = planCompensationRevision(
      [{ id: "current", status: "current", effectiveFrom: day("2026-04-01") }],
      day("2026-04-01"),
      day("2026-09-16"),
    );
    expect(plan.ok).toBe(false);
    if (plan.ok) return;
    expect(plan.code).toBe("effective_date_invalid");
  });

  it("closes the current version and keeps a planned raise", () => {
    const plan = planCompensationRevision(
      [
        { id: "current", status: "current", effectiveFrom: day("2026-01-01") },
        { id: "future", status: "scheduled", effectiveFrom: day("2026-10-01") },
      ],
      day("2026-09-16"),
      day("2026-09-16"),
    );
    expect(plan).toEqual({
      ok: true,
      status: "current",
      supersedesId: "current",
      closeCurrentId: "current",
      boundPreviousId: null,
      boundPreviousEffectiveTo: null,
      newEffectiveTo: day("2026-09-30"),
      replaceLaterIds: [],
    });
  });

  it("keeps the current version when the revision is scheduled for the future", () => {
    const plan = planCompensationRevision(
      [{ id: "current", status: "current", effectiveFrom: day("2026-01-01") }],
      day("2026-12-01"),
      day("2026-09-16"),
    );
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.status).toBe("scheduled");
    expect(plan.closeCurrentId).toBeNull();
    expect(plan.boundPreviousId).toBe("current");
    expect(plan.boundPreviousEffectiveTo).toEqual(day("2026-11-30"));
  });

  it("corrects a scheduled CTC while preserving a later scheduled version", () => {
    const plan = planCompensationRevision(
      [
        { id: "current", status: "current", effectiveFrom: day("2026-01-01") },
        { id: "scheduled", status: "scheduled", effectiveFrom: day("2026-12-01") },
        { id: "later", status: "scheduled", effectiveFrom: day("2027-01-01") },
      ],
      day("2026-12-01"),
      day("2026-09-16"),
      "scheduled",
    );
    expect(plan).toEqual({
      ok: true,
      status: "scheduled",
      supersedesId: "scheduled",
      replaceVersionId: "scheduled",
      newEffectiveTo: day("2026-12-31"),
      closeCurrentId: null,
      boundPreviousId: null,
      boundPreviousEffectiveTo: null,
      replaceLaterIds: [],
    });
  });

  it.each(["current", "historical"] as const)(
    "corrects a %s version only after confirming its id",
    (status) => {
      const versions = [
        {
          id: "previous",
          status,
          effectiveFrom: day("2026-04-01"),
          effectiveTo: day("2026-05-31"),
        },
        { id: "next", status: "scheduled" as const, effectiveFrom: day("2026-06-01") },
      ];
      expect(
        planCompensationRevision(versions, day("2026-04-01"), day("2026-05-15"), "previous"),
      ).toMatchObject({
        ok: true,
        status,
        replaceVersionId: "previous",
        newEffectiveTo: day("2026-05-31"),
        replaceLaterIds: [],
      });
      expect(
        planCompensationRevision(versions, day("2026-04-01"), day("2026-05-15"), "old-preview"),
      ).toMatchObject({ ok: false, code: "replacement_changed" });
    },
  );

  it("ends the latest scheduled version, not the current one, when stacking a later raise", () => {
    const plan = planCompensationRevision(
      [
        { id: "current", status: "current", effectiveFrom: day("2026-01-01") },
        { id: "nov", status: "scheduled", effectiveFrom: day("2026-11-01") },
      ],
      day("2027-01-01"),
      day("2026-09-16"),
    );
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.boundPreviousId).toBe("nov");
    expect(plan.boundPreviousEffectiveTo).toEqual(day("2026-12-31"));
    expect(plan.replaceLaterIds).toEqual([]);
  });

  describe("replacing every later salary", () => {
    const today = day("2026-12-24");
    const past = {
      id: "past",
      status: "historical" as const,
      effectiveFrom: day("2026-04-01"),
      effectiveTo: day("2026-10-31"),
    };
    const current = { id: "current", status: "current" as const, effectiveFrom: day("2026-11-01") };
    const raise = { id: "raise", status: "scheduled" as const, effectiveFrom: day("2027-01-01") };

    it("becomes the current salary, up to a planned raise", () => {
      const versions = [past, current, raise];
      expect(planCompensationRevision(versions, day("2026-09-01"), today, undefined, true)).toEqual(
        {
          ok: true,
          status: "current",
          supersedesId: "current",
          replaceVersionId: undefined,
          replaceLaterIds: ["current"],
          newEffectiveTo: day("2026-12-31"),
          closeCurrentId: null,
          boundPreviousId: "past",
          boundPreviousEffectiveTo: day("2026-08-31"),
        },
      );
    });

    it("also replaces a salary that starts on the same day, once confirmed", () => {
      const versions = [past, current];
      const from = day("2026-04-01");
      expect(planCompensationRevision(versions, from, today, undefined, true)).toMatchObject({
        ok: false,
        code: "effective_date_invalid",
      });
      expect(planCompensationRevision(versions, from, today, "past", true)).toMatchObject({
        ok: true,
        status: "current",
        replaceVersionId: "past",
        replaceLaterIds: ["current"],
        boundPreviousId: null,
      });
    });

    it("changes nothing extra when no salary starts later", () => {
      expect(
        planCompensationRevision([current], day("2026-12-01"), today, undefined, true),
      ).toMatchObject({ status: "current", closeCurrentId: "current", replaceLaterIds: [] });
    });
  });

  it("serializes concurrent revisions: second plan must see the first as current", () => {
    const today = day("2026-09-16");
    const first = planCompensationRevision(
      [{ id: "v1", status: "current", effectiveFrom: day("2026-01-01") }],
      day("2026-06-01"),
      today,
    );
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    // After applying first: v1 closed, v2 is current. A stale second actor still
    // seeing only v1 would incorrectly supersede v1 again — callers must re-read
    // open versions inside a transaction. With fresh state, second revises v2.
    const secondFresh = planCompensationRevision(
      [{ id: "v2", status: "current", effectiveFrom: day("2026-06-01") }],
      day("2026-09-01"),
      today,
    );
    expect(secondFresh).toEqual({
      ok: true,
      status: "current",
      supersedesId: "v2",
      closeCurrentId: "v2",
      boundPreviousId: null,
      boundPreviousEffectiveTo: null,
      replaceLaterIds: [],
    });

    // Stale read (same open set as before first applied) is rejected when the
    // new effective date is not after the still-open current start — or if it
    // is after, it would close the wrong row. Assert the invariant used by routes:
    // effectiveFrom must be strictly after the open current's effectiveFrom.
    const staleOverlap = planCompensationRevision(
      [{ id: "v1", status: "current", effectiveFrom: day("2026-01-01") }],
      day("2026-06-01"),
      today,
    );
    expect(staleOverlap.ok).toBe(true);
    if (!staleOverlap.ok) return;
    expect(staleOverlap.closeCurrentId).toBe("v1");
    expect(staleOverlap.supersedesId).toBe("v1");
    // Both plans target closing v1 — applying both without locking would race.
    // Transaction + re-read ensures only one closeCurrentId applies to an open row.
    expect(first.closeCurrentId).toBe(staleOverlap.closeCurrentId);
  });

  it("inserts a backdated revision before the current CTC without changing the current period", () => {
    const plan = planCompensationRevision(
      [{ id: "v2", status: "current", effectiveFrom: day("2026-06-01") }],
      day("2026-05-01"),
      day("2026-09-16"),
    );
    expect(plan).toEqual({
      ok: true,
      status: "historical",
      supersedesId: null,
      closeCurrentId: null,
      boundPreviousId: null,
      boundPreviousEffectiveTo: null,
      newEffectiveTo: day("2026-05-31"),
      replaceLaterIds: [],
    });
  });

  it("splits an earlier historical CTC and keeps later versions", () => {
    const plan = planCompensationRevision(
      [
        {
          id: "v1",
          status: "historical",
          effectiveFrom: day("2026-01-01"),
          effectiveTo: day("2026-05-31"),
        },
        { id: "v2", status: "current", effectiveFrom: day("2026-06-01") },
        { id: "v3", status: "scheduled", effectiveFrom: day("2026-12-01") },
      ],
      day("2026-04-15"),
      day("2026-09-16"),
    );
    expect(plan).toEqual({
      ok: true,
      status: "historical",
      supersedesId: "v1",
      closeCurrentId: null,
      boundPreviousId: "v1",
      boundPreviousEffectiveTo: day("2026-04-14"),
      newEffectiveTo: day("2026-05-31"),
      replaceLaterIds: [],
    });
  });

  it("rejects a duplicate historical start date", () => {
    const plan = planCompensationRevision(
      [
        { id: "v1", status: "historical", effectiveFrom: day("2026-01-01") },
        { id: "v2", status: "current", effectiveFrom: day("2026-06-01") },
      ],
      day("2026-01-01"),
      day("2026-09-16"),
    );
    expect(plan.ok).toBe(false);
    if (plan.ok) return;
    expect(plan.code).toBe("effective_date_invalid");
  });
});

describe("maskCompensationAmounts", () => {
  const policies = [
    {
      key: "compensation.annualCtc",
      sensitive: true,
      maskPattern: "full" as const,
    },
    {
      key: "compensation.componentAmount",
      sensitive: true,
      maskPattern: "full" as const,
    },
  ];

  it("masks ops viewers who cannot reveal salary data", () => {
    const masked = maskCompensationAmounts(
      { annualCtc: "800000.00", lines: [{ annualAmount: "400000.00" }] },
      policies,
      { self: false, reveal: false },
    );
    expect(masked.annualCtc).not.toBe("800000.00");
    expect(masked.lines?.[0]?.annualAmount).not.toBe("400000.00");
    expect(masked.maskedFields).toEqual(["compensation.annualCtc", "compensation.componentAmount"]);
  });

  it("leaves amounts visible for the employee and for reveal permission", () => {
    const record = { annualCtc: "800000.00", lines: [{ annualAmount: "400000.00" }] };
    expect(maskCompensationAmounts(record, policies, { self: true, reveal: false }).annualCtc).toBe(
      "800000.00",
    );
    expect(maskCompensationAmounts(record, policies, { self: false, reveal: true }).annualCtc).toBe(
      "800000.00",
    );
  });
});
