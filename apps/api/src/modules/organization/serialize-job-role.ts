type JobRoleRecord = {
  id: string;
  organizationId: string;
  departmentId: string | null;
  jobPositionId: string | null;
  name: string;
  salaryGradeId: string | null;
  description: string | null;
  createdAt: Date;
  updatedAt: Date;
  department?: { id: string; name: string } | null;
  jobPosition?: { id: string; name: string } | null;
  salaryGrade?: { id: string; name: string } | null;
};

export const serializeJobRole = (role: JobRoleRecord) => ({
  id: role.id,
  organizationId: role.organizationId,
  name: role.name,
  departmentId: role.departmentId,
  jobPositionId: role.jobPositionId,
  salaryGradeId: role.salaryGradeId,
  description: role.description,
  department: role.department ? { id: role.department.id, name: role.department.name } : null,
  jobPosition: role.jobPosition ? { id: role.jobPosition.id, name: role.jobPosition.name } : null,
  salaryGrade: role.salaryGrade ? { id: role.salaryGrade.id, name: role.salaryGrade.name } : null,
  createdAt: role.createdAt.toISOString(),
  updatedAt: role.updatedAt.toISOString(),
});

export const jobRoleSnapshot = (role: ReturnType<typeof serializeJobRole>) => ({
  name: role.name,
  departmentId: role.departmentId,
  jobPositionId: role.jobPositionId,
});
