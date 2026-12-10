type JobRoleRecord = {
  id: string;
  organizationId: string;
  departmentId: string;
  name: string;
  description: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
  department?: { id: string; name: string } | null;
  _count?: { memberships?: number } | null;
};

export const serializeJobRole = (role: JobRoleRecord) => ({
  id: role.id,
  organizationId: role.organizationId,
  name: role.name,
  departmentId: role.departmentId,
  description: role.description,
  isActive: role.isActive,
  department: role.department ? { id: role.department.id, name: role.department.name } : null,
  employeesCount: role._count?.memberships ?? 0,
  createdAt: role.createdAt.toISOString(),
  updatedAt: role.updatedAt.toISOString(),
  deletedAt: role.deletedAt ? role.deletedAt.toISOString() : null,
});

export const jobRoleSnapshot = (role: ReturnType<typeof serializeJobRole>) => ({
  name: role.name,
  departmentId: role.departmentId,
  isActive: role.isActive,
});
