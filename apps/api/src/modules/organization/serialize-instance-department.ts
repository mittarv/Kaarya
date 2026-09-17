type InstanceDepartmentRecord = {
  id: string;
  name: string;
  nameKey: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
};

export const serializeInstanceDepartment = (row: InstanceDepartmentRecord) => ({
  id: row.id,
  name: row.name,
  status: row.status,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});
