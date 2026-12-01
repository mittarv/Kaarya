type DepartmentEditRequest = (
  path: string,
  method: "PUT" | "PATCH",
  body: { name: string } | { headEmployeeId: string | null },
) => Promise<{ data: Record<string, unknown> }>;

export const saveDepartmentEdit = async ({
  endpoint,
  departmentId,
  originalName,
  name,
  headEmployeeId,
  request,
}: {
  endpoint: string;
  departmentId: string;
  originalName: string;
  name: string;
  headEmployeeId: string | null;
  request: DepartmentEditRequest;
}) => {
  let nameError: string | null = null;
  if (name.trim() !== originalName) {
    try {
      await request(`${endpoint}/${departmentId}`, "PUT", { name: name.trim() });
    } catch (error) {
      nameError = error instanceof Error ? error.message : "Could not update the department name.";
    }
  }

  // The head update has its own permission-checked route and must run even when
  // the platform structure lock rejects a rename.
  const result = await request(`${endpoint}/${departmentId}/head`, "PATCH", { headEmployeeId });
  return { data: result.data, nameError };
};
