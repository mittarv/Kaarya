import { loadOffboardCheck } from "../../lib/employee-offboard.js";
import { seedExitFieldDefinitions } from "../../lib/exit-seeds.js";
import { prisma, type Prisma } from "../../lib/prisma.js";
import { checkClearanceGating, createClearanceRunForCase } from "./clearance.service.js";
import {
  ExitCaseRecord,
  ExitCaseStatus,
  ExitFieldAppliesTo,
  ExitFieldDefinitionRecord,
  ExitFieldType,
  ExitFieldVisibility,
  ExitType,
} from "./exit.types.js";
import { addDays, computeNoticeDaysForMembership } from "./notice-policy.service.js";
import { checkSettlementGating, getOrInitSettlementCase } from "./settlement.service.js";
import { withRequestIndex } from "../employees/request-index.js";

const ALLOWED_STAGE_TRANSITIONS: Record<ExitCaseStatus, ExitCaseStatus[]> = {
  draft: ["acknowledged"],
  // Clearance from acknowledged only when noticeApplicable is false (enforced in advanceCaseStage).
  acknowledged: ["notice", "clearance"],
  notice: ["clearance"],
  clearance: ["settlement"],
  settlement: ["closed"],
  closed: [],
};

/** Nested clearance + settlement payload for case detail (ops checklist / settlement form). */
const exitCasePipelineInclude = {
  clearanceRun: {
    include: {
      completedBy: {
        select: {
          id: true,
          user: { select: { firstName: true, lastName: true, email: true } },
        },
      },
      items: {
        orderBy: { createdAt: "asc" as const },
        include: {
          actor: {
            select: {
              id: true,
              user: { select: { firstName: true, lastName: true, email: true } },
            },
          },
        },
      },
    },
  },
  settlementCase: {
    include: {
      completedBy: {
        select: {
          id: true,
          user: { select: { firstName: true, lastName: true, email: true } },
        },
      },
      document: {
        select: {
          id: true,
          title: true,
          fileName: true,
          fileSize: true,
          mimeType: true,
        },
      },
    },
  },
} as const;

export const getFieldDefinitions = async (
  organizationId: string,
  options: {
    exitType?: ExitType;
    callerIsOps: boolean;
    activeOnly?: boolean;
  },
): Promise<ExitFieldDefinitionRecord[]> => {
  if (!organizationId) {
    throw new Error("Organization is required to load exit field definitions.");
  }

  // Ensure default definitions are seeded (idempotent upserts; concurrent first-loads are safe).
  const count = await prisma.exitFieldDefinition.count({ where: { organizationId } });
  if (count === 0) {
    try {
      await seedExitFieldDefinitions(prisma, organizationId);
    } catch (err) {
      // Another request may have seeded between count and upsert; re-check before failing.
      const after = await prisma.exitFieldDefinition.count({ where: { organizationId } });
      if (after === 0) {
        throw err;
      }
    }
  }

  const where: Prisma.ExitFieldDefinitionWhereInput = {
    organizationId,
    ...(options.activeOnly ? { isActive: true } : {}),
    ...(options.exitType ? { appliesTo: { in: [options.exitType, "both"] } } : {}),
    ...(!options.callerIsOps ? { visibility: { in: ["employee", "both"] } } : {}),
  };

  const rows = await prisma.exitFieldDefinition.findMany({
    where,
    orderBy: { displayOrder: "asc" },
  });

  return rows as unknown as ExitFieldDefinitionRecord[];
};

export const createFieldDefinition = async (
  organizationId: string,
  input: {
    key: string;
    label: string;
    fieldType: ExitFieldType;
    appliesTo: ExitFieldAppliesTo;
    required: boolean;
    options: string[] | null;
    visibility: ExitFieldVisibility;
  },
): Promise<ExitFieldDefinitionRecord> => {
  const existing = await prisma.exitFieldDefinition.findUnique({
    where: { organizationId_key: { organizationId, key: input.key } },
  });

  if (existing) {
    throw new Error(`A field with key "${input.key}" already exists.`);
  }

  const maxOrderRow = await prisma.exitFieldDefinition.findFirst({
    where: { organizationId },
    orderBy: { displayOrder: "desc" },
    select: { displayOrder: true },
  });

  const nextOrder = (maxOrderRow?.displayOrder ?? 0) + 1;

  const row = await prisma.exitFieldDefinition.create({
    data: {
      organizationId,
      key: input.key,
      label: input.label,
      fieldType: input.fieldType,
      appliesTo: input.appliesTo,
      required: input.required,
      optionsJson: input.options ?? undefined,
      visibility: input.visibility,
      isLocked: false,
      isActive: true,
      displayOrder: nextOrder,
      version: 1,
    },
  });

  return row as unknown as ExitFieldDefinitionRecord;
};

export const updateFieldDefinition = async (
  organizationId: string,
  id: string,
  input: {
    label?: string;
    appliesTo?: ExitFieldAppliesTo;
    visibility?: ExitFieldVisibility;
    required?: boolean;
    options?: string[];
  },
): Promise<ExitFieldDefinitionRecord> => {
  const existing = await prisma.exitFieldDefinition.findFirst({
    where: { id, organizationId },
  });

  if (!existing) {
    throw new Error("Field definition not found.");
  }

  if (existing.isLocked) {
    // Locked system fields cannot be made optional or change appliesTo
    if (input.required === false && existing.required) {
      throw new Error("System fields cannot be made optional.");
    }
  }

  const row = await prisma.exitFieldDefinition.update({
    where: { id },
    data: {
      ...(input.label ? { label: input.label } : {}),
      ...(input.appliesTo && !existing.isLocked ? { appliesTo: input.appliesTo } : {}),
      ...(input.visibility && !existing.isLocked ? { visibility: input.visibility } : {}),
      ...(input.required !== undefined && !existing.isLocked ? { required: input.required } : {}),
      ...(input.options !== undefined && !existing.isLocked ? { optionsJson: input.options } : {}),
      version: { increment: 1 },
    },
  });

  return row as unknown as ExitFieldDefinitionRecord;
};

export const toggleFieldDefinitionStatus = async (
  organizationId: string,
  id: string,
  isActive: boolean,
): Promise<ExitFieldDefinitionRecord> => {
  const existing = await prisma.exitFieldDefinition.findFirst({
    where: { id, organizationId },
  });

  if (!existing) {
    throw new Error("Field definition not found.");
  }

  if (existing.isLocked && !isActive) {
    throw new Error("System fields cannot be deactivated.");
  }

  const row = await prisma.exitFieldDefinition.update({
    where: { id },
    data: { isActive },
  });

  return row as unknown as ExitFieldDefinitionRecord;
};

export const reorderFieldDefinitions = async (
  organizationId: string,
  orderedIds: string[],
): Promise<void> => {
  await prisma.$transaction(
    orderedIds.map((id, index) =>
      prisma.exitFieldDefinition.updateMany({
        where: { id, organizationId },
        data: { displayOrder: index },
      }),
    ),
  );
};

export const listExitCases = async (
  organizationId: string,
  filters: {
    membershipIds?: string[] | null;
    status?: string;
    exitType?: string;
    mine?: boolean;
    callerMembershipId?: string;
  },
): Promise<ExitCaseRecord[]> => {
  if (
    !filters.mine &&
    filters.membershipIds !== null &&
    (!Array.isArray(filters.membershipIds) || filters.membershipIds.length === 0)
  ) {
    return [];
  }

  const where: Prisma.ExitCaseWhereInput = {
    organizationId,
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.exitType ? { exitType: filters.exitType } : {}),
    ...(filters.mine && filters.callerMembershipId
      ? { membershipId: filters.callerMembershipId }
      : filters.membershipIds === null
        ? {}
        : { membershipId: { in: filters.membershipIds! } }),
  };

  const rows = await prisma.exitCase.findMany({
    where,
    include: {
      membership: {
        select: {
          id: true,
          employeeNumber: true,
          employmentStatus: true,
          department: { select: { id: true, name: true } },
          designation: { select: { id: true, name: true } },
          user: { select: { firstName: true, lastName: true, email: true } },
        },
      },
      initiatedBy: {
        select: {
          id: true,
          user: { select: { firstName: true, lastName: true, email: true } },
        },
      },
      acknowledgedBy: {
        select: {
          id: true,
          user: { select: { firstName: true, lastName: true, email: true } },
        },
      },
      closedBy: {
        select: {
          id: true,
          user: { select: { firstName: true, lastName: true, email: true } },
        },
      },
      clearanceRun: {
        select: {
          id: true,
          status: true,
          items: { select: { id: true, title: true, required: true, status: true } },
        },
      },
      settlementCase: {
        select: {
          id: true,
          status: true,
        },
      },
    },
    orderBy: { createdAt: "desc" },
  });

  return rows as unknown as ExitCaseRecord[];
};

export const getExitCaseById = async (
  organizationId: string,
  id: string,
): Promise<ExitCaseRecord | null> => {
  const row = await prisma.exitCase.findFirst({
    where: { id, organizationId },
    include: {
      membership: {
        select: {
          id: true,
          employeeNumber: true,
          employmentStatus: true,
          department: { select: { id: true, name: true } },
          designation: { select: { id: true, name: true } },
          user: { select: { firstName: true, lastName: true, email: true } },
        },
      },
      initiatedBy: {
        select: {
          id: true,
          user: { select: { firstName: true, lastName: true, email: true } },
        },
      },
      acknowledgedBy: {
        select: {
          id: true,
          user: { select: { firstName: true, lastName: true, email: true } },
        },
      },
      closedBy: {
        select: {
          id: true,
          user: { select: { firstName: true, lastName: true, email: true } },
        },
      },
      fieldValues: {
        include: {
          definition: true,
          document: {
            select: {
              id: true,
              title: true,
              fileName: true,
              fileSize: true,
              mimeType: true,
            },
          },
        },
      },
      ...exitCasePipelineInclude,
    },
  });

  return row as unknown as ExitCaseRecord | null;
};

const storeFieldValues = async (
  tx: Prisma.TransactionClient,
  exitCaseId: string,
  definitions: ExitFieldDefinitionRecord[],
  values: Record<string, unknown>,
) => {
  for (const def of definitions) {
    if (def.isLocked) {
      continue; // Locked system fields bound to ExitCase columns
    }

    if (def.fieldType === "file") {
      continue;
    }

    const rawVal = values[def.key];
    if (rawVal === undefined || rawVal === null || rawVal === "") {
      continue;
    }

    let valueText: string | null = null;
    let valueNumber: number | null = null;
    let valueDate: Date | null = null;
    let valueBool: boolean | null = null;
    let documentId: string | null = null;

    if (def.fieldType === "checkbox") {
      valueBool = Boolean(rawVal);
    } else if (def.fieldType === "number") {
      valueNumber = Number(rawVal);
    } else if (def.fieldType === "date") {
      valueDate = new Date(`${String(rawVal).trim()}T00:00:00.000Z`);
    } else {
      valueText = String(rawVal).trim();
    }

    await tx.exitFieldValue.upsert({
      where: {
        exitCaseId_fieldDefinitionId: {
          exitCaseId,
          fieldDefinitionId: def.id,
        },
      },
      create: {
        exitCaseId,
        fieldDefinitionId: def.id,
        valueText,
        valueNumber,
        valueDate,
        valueBool,
        documentId,
      },
      update: {
        valueText,
        valueNumber,
        valueDate,
        valueBool,
        documentId,
      },
    });
  }
};

export const createVoluntaryCase = withRequestIndex(
  "resignation",
  async (
    organizationId: string,
    membershipId: string,
    input: {
      noticeStartsOn: string;
      values: Record<string, unknown>;
    },
  ): Promise<ExitCaseRecord> => {
    // Check if an open exit case already exists
    const activeCase = await prisma.exitCase.findFirst({
      where: {
        organizationId,
        membershipId,
        status: { not: "closed" },
      },
    });

    if (activeCase) {
      throw new Error("An active exit case already exists for your account.");
    }

    const defs = await getFieldDefinitions(organizationId, {
      exitType: "voluntary",
      callerIsOps: false,
      activeOnly: true,
    });

    // Validate required fields
    for (const def of defs) {
      if (def.required && !def.isLocked && def.fieldType !== "file") {
        const val = input.values[def.key];
        if (val === undefined || val === null || val === "") {
          throw new Error(`Field "${def.label}" is required.`);
        }
      }
    }

    // Calculate notice days
    const { applicableNoticeDays } = await computeNoticeDaysForMembership(
      organizationId,
      membershipId,
    );

    const noticeStart = new Date(`${input.noticeStartsOn}T00:00:00.000Z`);
    const lwd = addDays(noticeStart, applicableNoticeDays);
    const fieldConfigVersion = Math.max(1, ...defs.map((d) => d.version || 1));

    return prisma.$transaction(async (tx) => {
      const createdCase = await tx.exitCase.create({
        data: {
          organizationId,
          membershipId,
          exitType: "voluntary",
          status: "draft",
          noticeStartsOn: noticeStart,
          lastWorkingDay: lwd,
          noticeApplicable: true,
          noticeDays: applicableNoticeDays,
          initiatedByMembershipId: membershipId,
          fieldConfigVersion,
        },
      });

      await storeFieldValues(tx, createdCase.id, defs, input.values);

      const full = await tx.exitCase.findUnique({
        where: { id: createdCase.id },
        include: {
          membership: {
            include: {
              user: { select: { firstName: true, lastName: true, email: true } },
            },
          },
          fieldValues: { include: { definition: true } },
        },
      });

      return full as unknown as ExitCaseRecord;
    });
  },
  ([organizationId], record) => ({ organizationId, ids: [record.id] }),
);

export const createOffboardingCase = withRequestIndex(
  "resignation",
  async (
    organizationId: string,
    targetMembershipId: string,
    actorMembershipId: string | null,
    input: {
      lastWorkingDay: string;
      noticeApplicable: boolean;
      values: Record<string, unknown>;
    },
  ): Promise<ExitCaseRecord> => {
    const activeCase = await prisma.exitCase.findFirst({
      where: {
        organizationId,
        membershipId: targetMembershipId,
        status: { not: "closed" },
      },
    });

    if (activeCase) {
      throw new Error("An active exit case already exists for this employee.");
    }

    const defs = await getFieldDefinitions(organizationId, {
      exitType: "offboarding",
      callerIsOps: true,
      activeOnly: true,
    });

    // Validate required fields
    for (const def of defs) {
      if (def.required && !def.isLocked && def.fieldType !== "file") {
        const val = input.values[def.key];
        if (val === undefined || val === null || val === "") {
          throw new Error(`Field "${def.label}" is required.`);
        }
      }
    }

    let noticeDays = 0;
    if (input.noticeApplicable) {
      const notice = await computeNoticeDaysForMembership(organizationId, targetMembershipId);
      noticeDays = notice.applicableNoticeDays;
    }

    const lwd = new Date(`${input.lastWorkingDay}T00:00:00.000Z`);
    const fieldConfigVersion = Math.max(1, ...defs.map((d) => d.version || 1));

    return prisma.$transaction(async (tx) => {
      const createdCase = await tx.exitCase.create({
        data: {
          organizationId,
          membershipId: targetMembershipId,
          exitType: "offboarding",
          status: "acknowledged", // Offboarding starts at Acknowledged
          lastWorkingDay: lwd,
          noticeApplicable: input.noticeApplicable,
          noticeDays,
          initiatedByMembershipId: actorMembershipId,
          fieldConfigVersion,
        },
      });

      await storeFieldValues(tx, createdCase.id, defs, input.values);

      const full = await tx.exitCase.findUnique({
        where: { id: createdCase.id },
        include: {
          membership: {
            include: {
              user: { select: { firstName: true, lastName: true, email: true } },
            },
          },
          fieldValues: { include: { definition: true } },
        },
      });

      return full as unknown as ExitCaseRecord;
    });
  },
  ([organizationId], record) => ({ organizationId, ids: [record.id] }),
);

export const acknowledgeVoluntaryCase = withRequestIndex(
  "resignation",
  async (
    organizationId: string,
    exitCaseId: string,
    actorMembershipId: string | null,
  ): Promise<ExitCaseRecord> => {
    const target = await prisma.exitCase.findFirst({
      where: { id: exitCaseId, organizationId },
    });

    if (!target) {
      throw new Error("Exit case not found.");
    }

    if (target.status !== "draft") {
      throw new Error(
        `Only cases in 'draft' status can be acknowledged (current: '${target.status}').`,
      );
    }

    const updated = await prisma.exitCase.update({
      where: { id: exitCaseId },
      data: {
        status: "acknowledged",
        acknowledgedByMembershipId: actorMembershipId,
        acknowledgedAt: new Date(),
      },
      include: {
        membership: {
          include: {
            user: { select: { firstName: true, lastName: true, email: true } },
          },
        },
        acknowledgedBy: {
          include: {
            user: { select: { firstName: true, lastName: true, email: true } },
          },
        },
      },
    });

    return updated as unknown as ExitCaseRecord;
  },
  ([organizationId], record) => ({ organizationId, ids: [record.id] }),
);

export const advanceCaseStage = withRequestIndex(
  "resignation",
  async (
    organizationId: string,
    exitCaseId: string,
    targetStatus: ExitCaseStatus,
    actorMembershipId: string | null,
    note?: string,
  ): Promise<ExitCaseRecord> => {
    const currentCase = await prisma.exitCase.findFirst({
      where: { id: exitCaseId, organizationId },
      include: {
        membership: true,
      },
    });

    if (!currentCase) {
      throw new Error("Exit case not found.");
    }

    const currentStatus = currentCase.status as ExitCaseStatus;
    const allowed = ALLOWED_STAGE_TRANSITIONS[currentStatus] || [];

    if (!allowed.includes(targetStatus)) {
      throw new Error(
        `Cannot advance from stage '${currentStatus}' to '${targetStatus}'. Allowed next: ${allowed.join(", ") || "none"}.`,
      );
    }

    // Notice is required in the pipeline unless offboarding set noticeApplicable=false.
    if (
      currentStatus === "acknowledged" &&
      targetStatus === "clearance" &&
      currentCase.noticeApplicable
    ) {
      throw new Error(
        "Notice period applies to this case. Advance to Notice before Clearance, or set notice as not applicable on offboarding.",
      );
    }

    // If entering clearance stage, clone clearance checklist run
    if (targetStatus === "clearance") {
      await createClearanceRunForCase(prisma, exitCaseId, organizationId);
    }

    // If advancing clearance -> settlement, check clearance gating
    if (currentStatus === "clearance" && targetStatus === "settlement") {
      const gating = await checkClearanceGating(organizationId, exitCaseId);
      if (!gating.canProceed) {
        throw new Error(
          `Clearance is not complete. Pending required items: ${gating.pendingItemTitles.join(", ")}. Complete or waive them before advancing.`,
        );
      }
      // Initialize settlement case
      await getOrInitSettlementCase(organizationId, exitCaseId);
    }

    // If advancing settlement -> closed, check settlement gating, blockers, and finalize employee
    if (currentStatus === "settlement" && targetStatus === "closed") {
      const settlementGating = await checkSettlementGating(exitCaseId);
      if (!settlementGating.canProceed) {
        throw new Error(
          "Settlement is not completed. Mark settlement as completed before closing the case.",
        );
      }

      return prisma.$transaction(async (tx) => {
        // Check offboard blockers (direct reports, dept head, sole admin)
        const check = await loadOffboardCheck(tx, organizationId, currentCase.membershipId);
        if (check && !check.canOffboard) {
          const blockerDetails = check.blockers.map((b) => `${b.label}: ${b.detail}`).join("; ");
          throw new Error(
            `Cannot close exit case due to organizational blockers: ${blockerDetails}`,
          );
        }

        // Finalize membership
        await tx.membership.update({
          where: { id: currentCase.membershipId },
          data: {
            employmentStatus: "exited",
            lastWorkingDay: currentCase.lastWorkingDay,
            ...(note ? { offboardNote: note } : {}),
          },
        });

        // Update exit case
        const updated = await tx.exitCase.update({
          where: { id: exitCaseId },
          data: {
            status: "closed",
            closedAt: new Date(),
            closedByMembershipId: actorMembershipId,
          },
          include: {
            membership: {
              include: {
                user: { select: { firstName: true, lastName: true, email: true } },
              },
            },
            closedBy: {
              include: {
                user: { select: { firstName: true, lastName: true, email: true } },
              },
            },
          },
        });

        return updated as unknown as ExitCaseRecord;
      });
    }

    // Standard advance
    const updated = await prisma.exitCase.update({
      where: { id: exitCaseId },
      data: {
        status: targetStatus,
      },
      include: {
        membership: {
          include: {
            user: { select: { firstName: true, lastName: true, email: true } },
          },
        },
      },
    });

    return updated as unknown as ExitCaseRecord;
  },
  ([organizationId], record) => ({ organizationId, ids: [record.id] }),
);

export const updateCaseValues = async (
  organizationId: string,
  exitCaseId: string,
  values: Record<string, unknown>,
  callerIsOps: boolean,
): Promise<ExitCaseRecord> => {
  const currentCase = await prisma.exitCase.findFirst({
    where: { id: exitCaseId, organizationId },
  });

  if (!currentCase) {
    throw new Error("Exit case not found.");
  }

  if (currentCase.status === "closed") {
    throw new Error("Cannot modify field values of a closed exit case.");
  }

  const defs = await getFieldDefinitions(organizationId, {
    exitType: currentCase.exitType as ExitType,
    callerIsOps,
    activeOnly: true,
  });

  await prisma.$transaction(async (tx) => {
    await storeFieldValues(tx, exitCaseId, defs, values);
  });

  const updated = await getExitCaseById(organizationId, exitCaseId);
  return updated!;
};
