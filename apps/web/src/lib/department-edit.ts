import { api } from "./api";
import type { Department } from "./types";

export const saveDepartmentHead = (
  departmentId: string,
  headEmployeeId: string | null,
  request: (path: string, init: RequestInit) => Promise<{ data: Department }> = api,
) =>
  request(`/api/org/departments/${encodeURIComponent(departmentId)}/head`, {
    method: "PATCH",
    body: JSON.stringify({ headEmployeeId }),
  });
