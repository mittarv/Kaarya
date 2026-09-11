import type { OrgStatus } from "../generated/prisma/client.js";

export const organizationStatusMessage = (status: OrgStatus) => {
  if (status === "SUSPENDED") {
    return "This entity has paused access. Contact your platform administrator.";
    // return "This organization has been stopped. Contact your platform administrator.";
  }
  if (status === "INACTIVE") {
    return "This entity is inactive. Contact your platform administrator.";
  }
  return null;
};

export const isOrganizationActive = (status: OrgStatus) => status === "ACTIVE";
