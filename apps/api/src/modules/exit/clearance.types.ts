export type ClearanceTemplateItemInput = {
  id?: string;
  title: string;
  description?: string | null;
  required: boolean;
  displayOrder: number;
};

export type ClearanceTemplateRecord = {
  id: string;
  organizationId: string;
  title: string;
  description: string | null;
  departmentId: string | null;
  isActive: boolean;
  items: Array<{
    id: string;
    templateId: string;
    title: string;
    description: string | null;
    required: boolean;
    displayOrder: number;
  }>;
};

export type ClearanceItemRecord = {
  id: string;
  runId: string;
  title: string;
  description: string | null;
  required: boolean;
  status: "pending" | "done" | "waived";
  actorMembershipId: string | null;
  actionNote: string | null;
  createdAt: Date;
  updatedAt: Date;
  actor?: {
    id: string;
    user: { firstName: string; lastName: string; email: string };
  } | null;
};

export type ClearanceRunRecord = {
  id: string;
  exitCaseId: string;
  status: "pending" | "completed" | "waived";
  completedAt: Date | null;
  completedByMembershipId: string | null;
  items: ClearanceItemRecord[];
  completedBy?: {
    id: string;
    user: { firstName: string; lastName: string; email: string };
  } | null;
};
