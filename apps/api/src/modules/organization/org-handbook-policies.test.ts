import { describe, expect, it, vi } from "vitest";

vi.mock("../../lib/prisma.js", () => ({
  prisma: {
    handbookPolicyTemplate: { findMany: vi.fn() },
    organizationHandbookPolicy: { findMany: vi.fn() },
    membership: { groupBy: vi.fn(), count: vi.fn() },
    companyPolicyAcknowledgement: { groupBy: vi.fn(), count: vi.fn() },
  },
}));

import { prisma } from "../../lib/prisma.js";
import {
  aggregateHandbookTemplateAcknowledgements,
  normalizeHandbookPolicyIds,
  validateHandbookPolicyAttachIds,
} from "./org-handbook-policies.js";

describe("normalizeHandbookPolicyIds", () => {
  it("trims, drops empties, and dedupes", () => {
    expect(normalizeHandbookPolicyIds([" a ", "b", "a", "", "b", "c"])).toEqual(["a", "b", "c"]);
  });
});

describe("validateHandbookPolicyAttachIds", () => {
  it("allows already-attached inactive templates", () => {
    const result = validateHandbookPolicyAttachIds(
      ["t1"],
      [{ id: "t1", status: "inactive", deletedAt: null }],
      ["t1"],
    );
    expect(result).toEqual({ ok: true });
  });

  it("rejects newly attaching inactive templates", () => {
    const result = validateHandbookPolicyAttachIds(
      ["t1"],
      [{ id: "t1", status: "inactive", deletedAt: null }],
      [],
    );
    expect(result.ok).toBe(false);
  });

  it("rejects missing templates", () => {
    const result = validateHandbookPolicyAttachIds(["missing"], [], []);
    expect(result.ok).toBe(false);
  });
});

/** Documents the rematerialize decision used by ensureAttached / archive cleanup. */
describe("handbook attachment liveness", () => {
  const isLiveAttachment = (row: {
    companyPolicyId: string | null;
    companyPolicy: { deletedAt: Date | null } | null;
  }) => Boolean(row.companyPolicyId && row.companyPolicy && !row.companyPolicy.deletedAt);

  it("treats archived linked policies as not attached", () => {
    expect(
      isLiveAttachment({
        companyPolicyId: "p1",
        companyPolicy: { deletedAt: new Date() },
      }),
    ).toBe(false);
  });

  it("treats live linked policies as attached", () => {
    expect(
      isLiveAttachment({
        companyPolicyId: "p1",
        companyPolicy: { deletedAt: null },
      }),
    ).toBe(true);
  });

  it("treats nulled companyPolicyId as not attached", () => {
    expect(isLiveAttachment({ companyPolicyId: null, companyPolicy: null })).toBe(false);
  });
});

describe("aggregateHandbookTemplateAcknowledgements", () => {
  it("returns empty map when templateIds is empty", async () => {
    const result = await aggregateHandbookTemplateAcknowledgements([]);
    expect(result.size).toBe(0);
  });

  it("handles template with no attachments and defaults required status", async () => {
    vi.mocked(prisma.handbookPolicyTemplate.findMany).mockResolvedValueOnce([
      {
        id: "tpl-1",
        currentVersionId: "v-1",
        versions: [
          {
            id: "v-1",
            versionLabel: "1.0",
            requiresAcknowledgement: true,
            status: "published",
          },
        ],
      },
    ] as any);

    vi.mocked(prisma.organizationHandbookPolicy.findMany).mockResolvedValueOnce([]);

    const result = await aggregateHandbookTemplateAcknowledgements(["tpl-1"]);
    const summary = result.get("tpl-1");
    expect(summary).toEqual({
      required: true,
      totalEmployees: 0,
      acknowledgedEmployees: 0,
      pendingEmployees: 0,
      percentage: 0,
      assignedEntityCount: 0,
    });
  });

  it("aggregates organization-wide attachments accurately", async () => {
    vi.mocked(prisma.handbookPolicyTemplate.findMany).mockResolvedValueOnce([
      {
        id: "tpl-1",
        currentVersionId: "v-1",
        versions: [
          {
            id: "v-1",
            versionLabel: "1.0",
            requiresAcknowledgement: true,
            status: "published",
          },
        ],
      },
    ] as any);

    vi.mocked(prisma.organizationHandbookPolicy.findMany).mockResolvedValueOnce([
      {
        id: "att-1",
        templateId: "tpl-1",
        organizationId: "org-1",
        companyPolicyId: "cp-1",
        companyPolicy: {
          id: "cp-1",
          currentVersionId: "cpv-1",
          status: "active",
          targets: [{ targetType: "organization", targetValue: "org-1" }],
          versions: [
            {
              id: "cpv-1",
              versionLabel: "1.0",
              requiresAcknowledgement: true,
              status: "published",
            },
          ],
        },
      },
      {
        id: "att-2",
        templateId: "tpl-1",
        organizationId: "org-2",
        companyPolicyId: "cp-2",
        companyPolicy: {
          id: "cp-2",
          currentVersionId: "cpv-2",
          status: "active",
          targets: [],
          versions: [
            {
              id: "cpv-2",
              versionLabel: "1.0",
              requiresAcknowledgement: true,
              status: "published",
            },
          ],
        },
      },
    ] as any);

    vi.mocked(prisma.membership.groupBy).mockResolvedValueOnce([
      { organizationId: "org-1", _count: { id: 4 } },
      { organizationId: "org-2", _count: { id: 2 } },
    ] as any);

    vi.mocked(prisma.companyPolicyAcknowledgement.groupBy).mockResolvedValueOnce([
      { organizationId: "org-1", policyId: "cp-1", policyVersionId: "cpv-1", _count: { id: 4 } },
      { organizationId: "org-2", policyId: "cp-2", policyVersionId: "cpv-2", _count: { id: 1 } },
    ] as any);

    const result = await aggregateHandbookTemplateAcknowledgements(["tpl-1"]);
    const summary = result.get("tpl-1");
    expect(summary).toEqual({
      required: true,
      totalEmployees: 6, // 4 + 2
      acknowledgedEmployees: 5, // 4 + 1
      pendingEmployees: 1, // 6 - 5
      percentage: 83, // Math.round((5 / 6) * 100)
      assignedEntityCount: 2,
    });
  });

  it("enforces cross-organization isolation and ignores acks with mismatched tenant/policy", async () => {
    vi.mocked(prisma.handbookPolicyTemplate.findMany).mockResolvedValueOnce([
      {
        id: "tpl-iso",
        currentVersionId: "v-iso",
        versions: [
          {
            id: "v-iso",
            versionLabel: "1.0",
            requiresAcknowledgement: true,
            status: "published",
          },
        ],
      },
    ] as any);

    vi.mocked(prisma.organizationHandbookPolicy.findMany).mockResolvedValueOnce([
      {
        id: "att-iso",
        templateId: "tpl-iso",
        organizationId: "org-isolated",
        companyPolicyId: "cp-isolated",
        companyPolicy: {
          id: "cp-isolated",
          currentVersionId: "cpv-isolated",
          status: "published",
          targets: [],
          versions: [
            {
              id: "cpv-isolated",
              versionLabel: "1.0",
              requiresAcknowledgement: true,
              status: "published",
            },
          ],
        },
      },
    ] as any);

    vi.mocked(prisma.membership.groupBy).mockResolvedValueOnce([
      { organizationId: "org-isolated", _count: { id: 5 } },
    ] as any);

    // groupBy returns an acknowledgement from another organization that leaked into version
    vi.mocked(prisma.companyPolicyAcknowledgement.groupBy).mockResolvedValueOnce([
      {
        organizationId: "org-foreign",
        policyId: "cp-other",
        policyVersionId: "cpv-isolated",
        _count: { id: 3 },
      },
      {
        organizationId: "org-isolated",
        policyId: "cp-isolated",
        policyVersionId: "cpv-isolated",
        _count: { id: 2 },
      },
    ] as any);

    const result = await aggregateHandbookTemplateAcknowledgements(["tpl-iso"]);
    const summary = result.get("tpl-iso");
    expect(summary).toEqual({
      required: true,
      totalEmployees: 5,
      acknowledgedEmployees: 2, // Only the matching org-isolated:cp-isolated:cpv-isolated is counted
      pendingEmployees: 3, // 5 - 2
      percentage: 40,
      assignedEntityCount: 1,
    });
  });

  it("handles optional policies (requiresAcknowledgement: false)", async () => {
    vi.mocked(prisma.handbookPolicyTemplate.findMany).mockResolvedValueOnce([
      {
        id: "tpl-opt",
        currentVersionId: "v-opt",
        versions: [
          {
            id: "v-opt",
            versionLabel: "1.0",
            requiresAcknowledgement: false,
            status: "published",
          },
        ],
      },
    ] as any);

    vi.mocked(prisma.organizationHandbookPolicy.findMany).mockResolvedValueOnce([]);

    const result = await aggregateHandbookTemplateAcknowledgements(["tpl-opt"]);
    const summary = result.get("tpl-opt");
    expect(summary?.required).toBe(false);
  });

  it("handles zero employees with zero percentage and zero pending without division by zero", async () => {
    vi.mocked(prisma.handbookPolicyTemplate.findMany).mockResolvedValueOnce([
      {
        id: "tpl-zero",
        currentVersionId: "v-zero",
        versions: [
          {
            id: "v-zero",
            versionLabel: "1.0",
            requiresAcknowledgement: true,
            status: "published",
          },
        ],
      },
    ] as any);

    vi.mocked(prisma.organizationHandbookPolicy.findMany).mockResolvedValueOnce([
      {
        id: "att-zero",
        templateId: "tpl-zero",
        organizationId: "org-zero",
        companyPolicyId: "cp-zero",
        companyPolicy: {
          id: "cp-zero",
          currentVersionId: "cpv-zero",
          status: "active",
          targets: [],
          versions: [
            {
              id: "cpv-zero",
              versionLabel: "1.0",
              requiresAcknowledgement: true,
              status: "published",
            },
          ],
        },
      },
    ] as any);

    vi.mocked(prisma.membership.groupBy).mockResolvedValueOnce([
      { organizationId: "org-zero", _count: { id: 0 } },
    ] as any);

    vi.mocked(prisma.companyPolicyAcknowledgement.groupBy).mockResolvedValueOnce([]);

    const result = await aggregateHandbookTemplateAcknowledgements(["tpl-zero"]);
    const summary = result.get("tpl-zero");
    expect(summary).toEqual({
      required: true,
      totalEmployees: 0,
      acknowledgedEmployees: 0,
      pendingEmployees: 0,
      percentage: 0,
      assignedEntityCount: 1,
    });
  });

  it("handles custom-targeted policies with symmetric applicability filters", async () => {
    vi.mocked(prisma.handbookPolicyTemplate.findMany).mockResolvedValueOnce([
      {
        id: "tpl-custom",
        currentVersionId: "v-custom",
        versions: [
          {
            id: "v-custom",
            versionLabel: "1.0",
            requiresAcknowledgement: true,
            status: "published",
          },
        ],
      },
    ] as any);

    vi.mocked(prisma.organizationHandbookPolicy.findMany).mockResolvedValueOnce([
      {
        id: "att-c",
        templateId: "tpl-custom",
        organizationId: "org-c",
        companyPolicyId: "cp-c",
        companyPolicy: {
          id: "cp-c",
          currentVersionId: "cpv-c",
          status: "active",
          targets: [{ targetType: "department", targetValue: "dept-eng" }],
          versions: [
            {
              id: "cpv-c",
              versionLabel: "1.0",
              requiresAcknowledgement: true,
              status: "published",
            },
          ],
        },
      },
    ] as any);

    vi.mocked(prisma.membership.count).mockResolvedValueOnce(10);
    vi.mocked(prisma.companyPolicyAcknowledgement.count).mockResolvedValueOnce(10);

    const result = await aggregateHandbookTemplateAcknowledgements(["tpl-custom"]);
    const summary = result.get("tpl-custom");
    expect(summary).toEqual({
      required: true,
      totalEmployees: 10,
      acknowledgedEmployees: 10,
      pendingEmployees: 0,
      percentage: 100,
      assignedEntityCount: 1,
    });
  });
});
