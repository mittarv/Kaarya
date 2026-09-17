export type SettlementAmounts = {
  severance?: number;
  gratuity?: number;
  pendingSalary?: number;
  leaveEncashment?: number;
  deductions?: number;
  netPayable?: number;
  currency?: string;
};

export type SettlementCaseRecord = {
  id: string;
  exitCaseId: string;
  status: "open" | "completed";
  notes: string | null;
  amountsJson: SettlementAmounts | null;
  completedAt: Date | null;
  completedByMembershipId: string | null;
  documentId: string | null;
  createdAt: Date;
  updatedAt: Date;
  completedBy?: {
    id: string;
    user: { firstName: string; lastName: string; email: string };
  } | null;
  document?: {
    id: string;
    title: string;
    fileName: string;
    fileSize: number;
    mimeType: string;
  } | null;
};
