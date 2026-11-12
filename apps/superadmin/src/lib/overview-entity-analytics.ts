import { orgStatusLabel } from "../modules/admin/utils";

export type EntityItem = {
  id: string;
  name: string;
  status?: string;
  holidayCalendars?: Array<unknown>;
  memberships?: Array<unknown>;
};

export type EntityActivityCount = {
  id: string;
  employees: number;
};

export type AnalyzedEntity = {
  id: string;
  name: string;
  employees: number;
  subtext: string;
  status: "Ready" | "In progress" | "Needs review";
};

export function buildEntitiesList(
  orgs: EntityItem[],
  activityEntities?: EntityActivityCount[],
): AnalyzedEntity[] {
  return orgs.map((org) => {
    const hasCal = (org.holidayCalendars?.length ?? 0) > 0;
    const hasAdmin = (org.memberships?.length ?? 0) > 0;
    let status: "Ready" | "In progress" | "Needs review" = "Ready";
    let subtext = "Setup complete";

    if (org.status === "SUSPENDED") {
      status = "Needs review";
      subtext = "Suspended";
    } else if (org.status === "INACTIVE") {
      status = "Needs review";
      subtext = "Inactive";
    } else if (org.status !== "ACTIVE") {
      status = "In progress";
      subtext = (org.status ? orgStatusLabel(org.status) : "Pending") || "Pending";
    } else if (!hasCal) {
      status = "Needs review";
      subtext = "Holiday calendar needed";
    } else if (!hasAdmin) {
      status = "Needs review";
      subtext = "Administrator invite needed";
    }

    const empCount = activityEntities?.find((e) => e.id === org.id)?.employees ?? 0;
    const empLabel = `${empCount} ${empCount === 1 ? "employee" : "employees"}`;

    return {
      id: org.id,
      name: org.name,
      employees: empCount,
      subtext: `${empLabel} · ${subtext}`,
      status,
    };
  });
}
