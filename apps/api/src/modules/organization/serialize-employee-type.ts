export type EmployeeTypeRecord = {
  id: string;
  organizationId: string;
  name: string;
  code: string | null;
  description: string | null;
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
};

/**
 * Serializes an EmployeeType database record into a safe, public API response format.
 */
export const serializeEmployeeType = (type: EmployeeTypeRecord) => ({
  id: type.id,
  name: type.name,
  code: type.code,
  description: type.description,
  isDefault: type.isDefault,
  organizationId: type.organizationId,
  createdAt: type.createdAt.toISOString(),
  updatedAt: type.updatedAt.toISOString(),
});

/**
 * Creates a minimal snapshot for diffing or auditing.
 */
export const employeeTypeSnapshot = (type: ReturnType<typeof serializeEmployeeType>) => ({
  name: type.name,
  code: type.code,
  description: type.description,
  isDefault: type.isDefault,
});
