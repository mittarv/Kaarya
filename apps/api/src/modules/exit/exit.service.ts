import { writeAuditLog } from "../../lib/audit.js";
import { toDate, todayInTimeZone } from "../../lib/date-only.js";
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
  normalizeExitCaseStatus,
} from "./exit.types.js";
import { readExitJsonArray } from "./exit-json.js";
import { addDays, computeNoticeDaysForMembership } from "./notice-policy.service.js";
import {
  checkSettlementGating,
  getOrInitSettlementCase,
  lockExitCaseStage,
} from "./settlement.service.js";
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

type BypassActor = {
  reason: string;
  userId?: string;
  name: string | null;
};

const lockExitMembership = async (
  tx: Prisma.TransactionClient,
  organizationId: string,
  membershipId: string,
) => {
  const [membership] = await tx.$queryRaw<Array<{ employmentStatus: string }>>`
    SELECT employmentStatus FROM hrms_ce_memberships
    WHERE id = ${membershipId} AND organizationId = ${organizationId}
    FOR UPDATE
  `;
  if (!membership) throw new Error("Employee not found.");
  if (membership.employmentStatus === "exited") {
    throw new Error("This employee is already off the active roster.");
  }
};

const requireNoActiveCase = async (
  tx: Prisma.TransactionClient,
  organizationId: string,
  membershipId: string,
) => {
  await lockExitMembership(tx, organizationId, membershipId);
  const activeCase = await tx.exitCase.findFirst({
    where: { organizationId, membershipId, status: { not: "closed" } },
    select: { id: true },
  });
  if (activeCase) throw new Error("An active exit case already exists for this employee.");
};

const finalizeExit = async (
  tx: Prisma.TransactionClient,
  current: {
    id: string;
    organizationId: string;
    membershipId: string;
    status: string;
    lastWorkingDay: Date | null;
  },
  actorMembershipId: string | null,
  note?: string,
  bypass?: { actor: BypassActor; stages: ExitCaseStatus[] },
): Promise<ExitCaseRecord> => {
  const { id, organizationId, membershipId } = current;
  const check = await loadOffboardCheck(tx, organizationId, membershipId);
  if (!check) throw new Error("Employee not found.");
  if (!check.canOffboard) {
    const details = check.blockers.map((b) => `${b.label}: ${b.detail}`).join("; ");
    throw new Error(`Cannot close exit case due to organizational blockers: ${details}`);
  }

  const updated = await tx.exitCase.update({
    where: { id, organizationId, status: current.status },
    data: {
      status: "closed",
      closedAt: new Date(),
      closedByMembershipId: actorMembershipId,
      ...(bypass ? { bypassedStages: bypass.stages } : {}),
    },
    include: {
      membership: {
        include: { user: { select: { firstName: true, lastName: true, email: true } } },
      },
      closedBy: { include: { user: { select: { firstName: true, lastName: true, email: true } } } },
    },
  });

  await tx.membership.update({
    where: { id: membershipId, organizationId },
    data: {
      employmentStatus: "exited",
      lastWorkingDay: current.lastWorkingDay,
      ...(note ? { offboardNote: note } : {}),
    },
  });

  if (bypass) {
    await writeAuditLog(tx, {
      organizationId,
      actorUserId: bypass.actor.userId,
      actorName: bypass.actor.name,
      action: "CLOSE",
      entityType: "exit_case",
      entityId: id,
      module: "operations",
      feature: "exit_management",
      description: "Bypassed the exit pipeline and offboarded the employee.",
      previousValues: { status: current.status },
      updatedValues: { status: "closed", bypassedStages: bypass.stages },
      metadata: { bypassReason: bypass.actor.reason },
    });
  }
  return {
    ...updated,
    membership: { ...updated.membership, employmentStatus: "exited" },
  } as unknown as ExitCaseRecord;
};

const BYPASS_STAGES = ["acknowledged", "notice", "clearance", "settlement"] as const;

const bypassedStagesFor = (value: unknown) => {
  const stored = readExitJsonArray(value);
  return BYPASS_STAGES.filter((stage) => stored.includes(stage));
};

const restoreNoticeStage = (to: ExitCaseStatus, bypassedStages: unknown) =>
  to === "notice" && bypassedStagesFor(bypassedStages).includes("notice")
    ? { bypassedStages: bypassedStagesFor(bypassedStages).filter((stage) => stage !== "notice") }
    : {};

export const bypassExitCase = withRequestIndex(
  "resignation",
  async (
    organizationId: string,
    exitCaseId: string,
    actorMembershipId: string | null,
    actor: BypassActor,
  ) => {
    return prisma.$transaction(
      async (tx) => {
        const target = await tx.exitCase.findFirst({
          where: { id: exitCaseId, organizationId, status: { not: "closed" } },
          select: { membershipId: true },
        });
        if (!target) throw new Error("Open exit case not found.");
        await lockExitMembership(tx, organizationId, target.membershipId);
        const current = await tx.exitCase.findFirst({
          where: { id: exitCaseId, organizationId, status: { not: "closed" } },
          include: {
            clearanceRun: { select: { status: true } },
            settlementCase: { select: { status: true } },
          },
        });
        if (!current) throw new Error("Open exit case not found.");

        const currentStatus = normalizeExitCaseStatus(current.status);
        const currentIndex = BYPASS_STAGES.findIndex((stage) => stage === currentStatus);
        const alreadyBypassed = bypassedStagesFor(current.bypassedStages);
        const stages = BYPASS_STAGES.filter((stage, index) => {
          if (alreadyBypassed.includes(stage)) return true;
          if (stage === "notice" && !current.noticeApplicable) return false;
          if (index !== currentIndex) return index > currentIndex;
          if (stage === "acknowledged") return false;
          if (stage === "clearance") return current.clearanceRun?.status !== "completed";
          if (stage === "settlement") return current.settlementCase?.status !== "completed";
          return true;
        });
        return finalizeExit(tx, current, actorMembershipId, undefined, { actor, stages });
      },
      { isolationLevel: "ReadCommitted" },
    );
  },
  ([organizationId], record) => ({ organizationId, ids: [record.id] }),
);

export const offboardEmployeeImmediately = withRequestIndex(
  "resignation",
  async (
    organizationId: string,
    membershipId: string,
    actorMembershipId: string | null,
    actor: BypassActor,
  ): Promise<ExitCaseRecord> =>
    prisma.$transaction(
      async (tx) => {
        await requireNoActiveCase(tx, organizationId, membershipId);
        const organization = await tx.organization.findUniqueOrThrow({
          where: { id: organizationId },
          select: { timezone: true },
        });
        const lastWorkingDay = toDate(todayInTimeZone(organization.timezone || "Asia/Kolkata"));
        const opened = await tx.exitCase.create({
          data: {
            organizationId,
            membershipId,
            exitType: "offboarding",
            status: "draft",
            lastWorkingDay,
            noticeApplicable: false,
            noticeDays: 0,
            initiatedByMembershipId: actorMembershipId,
          },
        });
        return finalizeExit(tx, opened, actorMembershipId, undefined, {
          actor,
          stages: [...BYPASS_STAGES],
        });
      },
      { isolationLevel: "ReadCommitted" },
    ),
  ([organizationId], record) => ({ organizationId, ids: [record.id] }),
);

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
      await requireNoActiveCase(tx, organizationId, membershipId);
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
      await requireNoActiveCase(tx, organizationId, targetMembershipId);
      const createdCase = await tx.exitCase.create({
        data: {
          organizationId,
          membershipId: targetMembershipId,
          exitType: "offboarding",
          status: "acknowledged",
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
      where: { id: exitCaseId, organizationId, status: "draft" },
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

export const skipNoticePeriod = withRequestIndex(
  "resignation",
  async (
    organizationId: string,
    exitCaseId: string,
    note: string,
    actor: { userId?: string; name: string | null },
    memberScope: Prisma.MembershipWhereInput | null,
  ): Promise<ExitCaseRecord> => {
    return prisma.$transaction(async (tx) => {
      const current = await tx.exitCase.findFirst({
        where: {
          id: exitCaseId,
          organizationId,
          ...(memberScope ? { membership: memberScope } : {}),
        },
        select: { status: true, noticeApplicable: true, bypassedStages: true },
      });
      if (!current) throw new Error("Exit case not found.");
      const status = normalizeExitCaseStatus(current.status);
      if (status !== "notice" && !(status === "acknowledged" && current.noticeApplicable)) {
        throw new Error("Notice can only be skipped before or during an applicable notice period.");
      }

      const stages = [...new Set([...bypassedStagesFor(current.bypassedStages), "notice"])];
      const updated = await tx.exitCase.update({
        where: { id: exitCaseId, organizationId, status: current.status },
        data: { status: "clearance", bypassedStages: stages },
      });
      await createClearanceRunForCase(tx, exitCaseId, organizationId);
      await writeAuditLog(tx, {
        organizationId,
        actorUserId: actor.userId,
        actorName: actor.name,
        action: "UPDATE",
        entityType: "exit_case",
        entityId: exitCaseId,
        module: "operations",
        feature: "exit_management",
        description: "Skipped the notice period and moved the exit case to clearance.",
        changedFields: ["status", "bypassedStages"],
        previousValues: { status, bypassedStages: bypassedStagesFor(current.bypassedStages) },
        updatedValues: { status: "clearance", bypassedStages: stages },
        metadata: note ? { note } : undefined,
      });
      return updated as unknown as ExitCaseRecord;
    });
  },
  ([organizationId], record) => ({ organizationId, ids: [record.id] }),
);

export const returnCaseStage = withRequestIndex(
  "resignation",
  async (
    organizationId: string,
    exitCaseId: string,
    input: { from: ExitCaseStatus; to: ExitCaseStatus; note: string },
    actor: { userId?: string; name: string | null },
    memberScope: Prisma.MembershipWhereInput | null,
  ): Promise<ExitCaseRecord> => {
    const { from, to, note } = input;
    const stages = Object.keys(ALLOWED_STAGE_TRANSITIONS);
    if (from === "closed" || stages.indexOf(to) >= stages.indexOf(from) || !stages.includes(to)) {
      throw new Error("Choose an earlier stage on an open exit case.");
    }

    return prisma.$transaction(async (tx) => {
      const current = await tx.exitCase.findFirst({
        where: {
          id: exitCaseId,
          organizationId,
          ...(memberScope ? { membership: memberScope } : {}),
        },
        select: { status: true, noticeApplicable: true, bypassedStages: true },
      });
      if (!current) throw new Error("Exit case not found.");
      if (normalizeExitCaseStatus(current.status) !== from)
        throw new Error("The case stage has changed. Reload it and try again.");
      if (to === "notice" && !current.noticeApplicable) {
        throw new Error("The notice period does not apply to this case.");
      }

      const updated = await tx.exitCase.update({
        where: { id: exitCaseId, organizationId, status: current.status },
        data: {
          status: to,
          ...restoreNoticeStage(to, current.bypassedStages),
          ...(to === "draft" ? { acknowledgedAt: null, acknowledgedByMembershipId: null } : {}),
        },
      });
      await writeAuditLog(tx, {
        organizationId,
        actorUserId: actor.userId,
        actorName: actor.name,
        action: "UPDATE",
        entityType: "exit_case",
        entityId: exitCaseId,
        module: "operations",
        feature: "exit_management",
        description: `Returned exit case from "${from}" to "${to}".`,
        changedFields: ["status"],
        previousValues: { status: from },
        updatedValues: { status: to },
        metadata: note ? { note } : undefined,
      });
      return updated as unknown as ExitCaseRecord;
    });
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

    const currentStatus = normalizeExitCaseStatus(currentCase.status) as ExitCaseStatus;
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
      return prisma.$transaction(async (tx) => {
        await lockExitMembership(tx, organizationId, currentCase.membershipId);
        if ((await lockExitCaseStage(tx, organizationId, exitCaseId)) !== "settlement") {
          throw new Error("The case stage has changed. Reload it and try again.");
        }
        const settlementGating = await checkSettlementGating(exitCaseId, tx);
        if (!settlementGating.canProceed) {
          throw new Error(
            "Settlement is not completed. Mark settlement as completed before closing the case.",
          );
        }
        return finalizeExit(tx, currentCase, actorMembershipId, note);
      });
    }

    const transition = (db: Prisma.TransactionClient) =>
      db.exitCase.update({
        where: { id: exitCaseId, organizationId, status: currentCase.status },
        data: {
          status: targetStatus,
          ...restoreNoticeStage(targetStatus, currentCase.bypassedStages),
        },
        include: {
          membership: {
            include: {
              user: { select: { firstName: true, lastName: true, email: true } },
            },
          },
        },
      });
    const updated =
      targetStatus === "clearance"
        ? await prisma.$transaction(async (tx) => {
            const changed = await transition(tx);
            await createClearanceRunForCase(tx, exitCaseId, organizationId);
            return changed;
          })
        : await transition(prisma);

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
