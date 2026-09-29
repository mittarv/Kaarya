type HeadRecord = {
  id: string;
  employmentStatus: string;
  designation: { name: string } | null;
  user: { firstName: string; lastName: string; email: string };
};

type DepartmentRecord = {
  id: string;
  organizationId: string;
  instanceDepartmentId?: string | null;
  name: string;
  code: string | null;
  description: string | null;
  headMembershipId: string | null;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  head?: HeadRecord | null;
  toolAccess?: Array<{ moduleId: string; allowed: boolean }>;
  _count?: { memberships?: number } | null;
};

const personName = (user: HeadRecord["user"]) =>
  `${user.firstName} ${user.lastName}`.trim() || user.email;

export const serializeHead = (head: HeadRecord | null | undefined) =>
  head
    ? {
        id: head.id,
        name: personName(head.user),
        title: head.designation?.name ?? null,
        employmentStatus: head.employmentStatus,
      }
    : null;

export const serializeDepartment = (department: DepartmentRecord) => ({
  id: department.id,
  organizationId: department.organizationId,
  instanceManaged: Boolean(department.instanceDepartmentId),
  name: department.name,
  code: department.code,
  description: department.description,
  headEmployeeId: department.headMembershipId,
  head: serializeHead(department.head),
  status: department.status,
  tools: (department.toolAccess || []).filter((row) => row.allowed).map((row) => row.moduleId),
  employeesCount: department._count?.memberships ?? 0,
  createdAt: department.createdAt.toISOString(),
  updatedAt: department.updatedAt.toISOString(),
});

export const departmentSnapshot = (department: ReturnType<typeof serializeDepartment>) => ({
  name: department.name,
  headEmployeeId: department.headEmployeeId,
  status: department.status,
  tools: department.tools,
});
