import { prisma, type Prisma } from "../../lib/prisma.js";
import type {
  ClearanceRunRecord,
  ClearanceTemplateItemInput,
  ClearanceTemplateRecord,
} from "./clearance.types.js";

type Db = Prisma.TransactionClient | typeof prisma;

export const DEFAULT_CLEARANCE_ITEMS = [
  {
    title: "Hardware & Assets Return",
    description: "Return laptop, chargers, monitors, security tokens, and access badges.",
    required: true,
    displayOrder: 0,
  },
  {
    title: "IT & System Access Revocation",
    description: "Deactivate corporate email, VPN, cloud consoles, Slack, and third-party tools.",
    required: true,
    displayOrder: 1,
  },
  {
    title: "Knowledge Transfer & Handover",
    description:
      "Complete transition documentation and handover active projects to designated peer.",
    required: true,
    displayOrder: 2,
  },
  {
    title: "Finance & Expense Settlement",
    description: "Clear outstanding travel advances, expense claims, and cancel corporate card.",
    required: true,
    displayOrder: 3,
  },
  {
    title: "HR Exit Interview",
    description: "Conduct exit feedback interview and review post-employment obligations.",
    required: false,
    displayOrder: 4,
  },
];

export const getOrSeedClearanceTemplate = async (
  organizationId: string,
): Promise<ClearanceTemplateRecord> => {
  const existing = await prisma.exitClearanceTemplate.findFirst({
    where: { organizationId, isActive: true },
    include: { items: { orderBy: { displayOrder: "asc" } } },
  });

  if (existing) {
    return existing;
  }

  return prisma.exitClearanceTemplate.create({
    data: {
      organizationId,
      title: "Standard Exit Clearance Checklist",
      description: "Default clearance checklist for departing employees.",
      isActive: true,
      items: {
        create: DEFAULT_CLEARANCE_ITEMS,
      },
    },
    include: { items: { orderBy: { displayOrder: "asc" } } },
  });
};

export const updateClearanceTemplate = async (
  organizationId: string,
  input: {
    title?: string;
    description?: string;
    items: ClearanceTemplateItemInput[];
  },
): Promise<ClearanceTemplateRecord> => {
  const current = await getOrSeedClearanceTemplate(organizationId);

  return prisma.$transaction(async (tx) => {
    // Delete existing template items
    await tx.exitClearanceTemplateItem.deleteMany({
      where: { templateId: current.id },
    });

    // Create new items
    const updated = await tx.exitClearanceTemplate.update({
      where: { id: current.id },
      data: {
        ...(input.title ? { title: input.title } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        items: {
          create: input.items.map((item, index) => ({
            title: item.title,
            description: item.description ?? null,
            required: item.required,
            displayOrder: item.displayOrder ?? index,
          })),
        },
      },
      include: { items: { orderBy: { displayOrder: "asc" } } },
    });

    return updated;
  });
};

export const createClearanceRunForCase = async (
  db: Db,
  exitCaseId: string,
  organizationId: string,
): Promise<ClearanceRunRecord> => {
  const existing = await db.exitClearanceRun.findUnique({
    where: { exitCaseId },
    include: {
      items: {
        include: {
          actor: {
            select: {
              id: true,
              user: { select: { firstName: true, lastName: true, email: true } },
            },
          },
        },
        orderBy: { createdAt: "asc" },
      },
      completedBy: {
        select: {
          id: true,
          user: { select: { firstName: true, lastName: true, email: true } },
        },
      },
    },
  });

  if (existing) {
    return existing as ClearanceRunRecord;
  }

  // Load template items
  let template = await db.exitClearanceTemplate.findFirst({
    where: { organizationId, isActive: true },
    include: { items: { orderBy: { displayOrder: "asc" } } },
  });

  if (!template) {
    template = await db.exitClearanceTemplate.create({
      data: {
        organizationId,
        title: "Standard Exit Clearance Checklist",
        description: "Default clearance checklist for departing employees.",
        isActive: true,
        items: {
          create: DEFAULT_CLEARANCE_ITEMS,
        },
      },
      include: { items: { orderBy: { displayOrder: "asc" } } },
    });
  }

  const run = await db.exitClearanceRun.create({
    data: {
      exitCaseId,
      status: "pending",
      items: {
        create: template.items.map((item) => ({
          title: item.title,
          description: item.description,
          required: item.required,
          status: "pending",
        })),
      },
    },
    include: {
      items: {
        include: {
          actor: {
            select: {
              id: true,
              user: { select: { firstName: true, lastName: true, email: true } },
            },
          },
        },
        orderBy: { createdAt: "asc" },
      },
      completedBy: {
        select: {
          id: true,
          user: { select: { firstName: true, lastName: true, email: true } },
        },
      },
    },
  });

  return run as ClearanceRunRecord;
};

const assertExitCaseInOrg = async (organizationId: string, exitCaseId: string) => {
  const exitCase = await prisma.exitCase.findFirst({
    where: { id: exitCaseId, organizationId },
    select: { id: true },
  });
  if (!exitCase) {
    throw new Error("Exit case not found.");
  }
  return exitCase;
};

export const getClearanceRunForCase = async (
  organizationId: string,
  exitCaseId: string,
): Promise<ClearanceRunRecord | null> => {
  await assertExitCaseInOrg(organizationId, exitCaseId);

  const run = await prisma.exitClearanceRun.findUnique({
    where: { exitCaseId },
    include: {
      items: {
        include: {
          actor: {
            select: {
              id: true,
              user: { select: { firstName: true, lastName: true, email: true } },
            },
          },
        },
        orderBy: { createdAt: "asc" },
      },
      completedBy: {
        select: {
          id: true,
          user: { select: { firstName: true, lastName: true, email: true } },
        },
      },
    },
  });

  return run as ClearanceRunRecord | null;
};

export const updateClearanceItem = async (
  organizationId: string,
  exitCaseId: string,
  itemId: string,
  input: {
    status: "pending" | "done" | "waived";
    actionNote?: string;
    actorMembershipId: string | null;
    canWaive: boolean;
  },
): Promise<{ run: ClearanceRunRecord; item: ClearanceRunRecord["items"][number] }> => {
  await assertExitCaseInOrg(organizationId, exitCaseId);

  const run = await prisma.exitClearanceRun.findUnique({
    where: { exitCaseId },
    include: { items: true },
  });

  if (!run) {
    throw new Error("Clearance run not found for this exit case.");
  }

  const targetItem = run.items.find((item) => item.id === itemId);
  if (!targetItem) {
    throw new Error("Clearance item not found.");
  }

  if (input.status === "waived" && !input.canWaive) {
    throw new Error("Permission required to waive clearance items.");
  }

  return prisma.$transaction(async (tx) => {
    // Update target item
    const updatedItem = await tx.exitClearanceItem.update({
      where: { id: itemId },
      data: {
        status: input.status,
        actionNote: input.actionNote ?? null,
        actorMembershipId: input.actorMembershipId,
      },
      include: {
        actor: {
          select: {
            id: true,
            user: { select: { firstName: true, lastName: true, email: true } },
          },
        },
      },
    });

    // Check all items for this run
    const allItems = await tx.exitClearanceItem.findMany({
      where: { runId: run.id },
    });

    const pendingRequired = allItems.filter((item) => item.required && item.status === "pending");

    const isComplete = pendingRequired.length === 0;

    const updatedRun = await tx.exitClearanceRun.update({
      where: { id: run.id },
      data: {
        status: isComplete ? "completed" : "pending",
        completedAt: isComplete ? new Date() : null,
        completedByMembershipId: isComplete ? input.actorMembershipId : null,
      },
      include: {
        items: {
          include: {
            actor: {
              select: {
                id: true,
                user: { select: { firstName: true, lastName: true, email: true } },
              },
            },
          },
          orderBy: { createdAt: "asc" },
        },
        completedBy: {
          select: {
            id: true,
            user: { select: { firstName: true, lastName: true, email: true } },
          },
        },
      },
    });

    return {
      run: updatedRun as ClearanceRunRecord,
      item: updatedItem as ClearanceRunRecord["items"][number],
    };
  });
};

export const checkClearanceGating = async (
  organizationId: string,
  exitCaseId: string,
): Promise<{
  canProceed: boolean;
  pendingItemsCount: number;
  pendingItemTitles: string[];
}> => {
  const run = await getClearanceRunForCase(organizationId, exitCaseId);
  if (!run) {
    return {
      canProceed: false,
      pendingItemsCount: 1,
      pendingItemTitles: ["Clearance not initiated"],
    };
  }

  const pendingRequired = run.items.filter((item) => item.required && item.status === "pending");

  return {
    canProceed: pendingRequired.length === 0,
    pendingItemsCount: pendingRequired.length,
    pendingItemTitles: pendingRequired.map((item) => item.title),
  };
};
