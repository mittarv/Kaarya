import type {
  ClearanceItemRecord,
  ClearanceRunRecord,
  ClearanceTemplateRecord,
} from "./clearance.types.js";

const personName = (user: { firstName: string; lastName: string; email: string }) =>
  [user.firstName, user.lastName].filter(Boolean).join(" ") || user.email;

export const serializeClearanceTemplate = (template: ClearanceTemplateRecord) => ({
  id: template.id,
  organizationId: template.organizationId,
  title: template.title,
  description: template.description,
  departmentId: template.departmentId,
  isActive: template.isActive,
  items: (template.items || [])
    .toSorted((a, b) => a.displayOrder - b.displayOrder)
    .map((item) => ({
      id: item.id,
      templateId: item.templateId,
      title: item.title,
      description: item.description,
      required: item.required,
      displayOrder: item.displayOrder,
    })),
});

export const serializeClearanceItem = (item: ClearanceItemRecord) => ({
  id: item.id,
  runId: item.runId,
  title: item.title,
  description: item.description,
  required: item.required,
  status: item.status,
  actorMembershipId: item.actorMembershipId,
  actorName: item.actor?.user ? personName(item.actor.user) : null,
  actionNote: item.actionNote,
  createdAt: item.createdAt.toISOString(),
  updatedAt: item.updatedAt.toISOString(),
});

export const serializeClearanceRun = (run: ClearanceRunRecord) => ({
  id: run.id,
  exitCaseId: run.exitCaseId,
  status: run.status,
  completedAt: run.completedAt?.toISOString() ?? null,
  completedByMembershipId: run.completedByMembershipId,
  completedByName: run.completedBy?.user ? personName(run.completedBy.user) : null,
  items: (run.items || []).map(serializeClearanceItem),
});
