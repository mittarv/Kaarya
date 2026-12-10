export type SalaryGradeRecord = {
  id: string;
  organizationId: string;
  name: string;
  code: string | null;
  minAmount: number | null;
  maxAmount: number | null;
  currency: string | null;
  description: string | null;
  sortOrder: number;
  status?: string;
  _count?: { memberships?: number } | null;
  createdAt: Date;
  updatedAt: Date;
};

/**
 * Serializes a SalaryGrade / Level database record for public API response.
 */
export const serializeSalaryGrade = (grade: SalaryGradeRecord) => ({
  id: grade.id,
  organizationId: grade.organizationId,
  name: grade.name,
  code: grade.code ?? "",
  rank: grade.sortOrder,
  minAmount: grade.minAmount,
  maxAmount: grade.maxAmount,
  currency: grade.currency,
  description: grade.description,
  sortOrder: grade.sortOrder,
  status: grade.status ?? "active",
  employeesCount: grade._count?.memberships ?? 0,
  createdAt: grade.createdAt.toISOString(),
  updatedAt: grade.updatedAt.toISOString(),
});

/**
 * Creates a minimal snapshot for diffing or auditing.
 */
export const salaryGradeSnapshot = (grade: ReturnType<typeof serializeSalaryGrade>) => ({
  name: grade.name,
  code: grade.code,
  rank: grade.rank,
  status: grade.status,
  minAmount: grade.minAmount,
  maxAmount: grade.maxAmount,
  currency: grade.currency,
  description: grade.description,
});
