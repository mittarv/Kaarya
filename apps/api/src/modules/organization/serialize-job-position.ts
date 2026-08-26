type JobPositionRecord = {
  id: string;
  organizationId: string;
  departmentId: string;
  name: string;
  createdAt: Date;
  updatedAt: Date;
  department?: { id: string; name: string } | null;
};

export const serializeJobPosition = (position: JobPositionRecord) => ({
  id: position.id,
  organizationId: position.organizationId,
  departmentId: position.departmentId,
  department: position.department
    ? { id: position.department.id, name: position.department.name }
    : null,
  name: position.name,
  createdAt: position.createdAt.toISOString(),
  updatedAt: position.updatedAt.toISOString(),
});

export const jobPositionSnapshot = (position: ReturnType<typeof serializeJobPosition>) => ({
  name: position.name,
  departmentId: position.departmentId,
});
