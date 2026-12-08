import { getToken } from "./api";
import { readRequestOrganizationId } from "./org-routes";

/** Opens a comp-off request's proof in a new tab. The file sits behind auth, so it goes via a blob URL. */
export const openCompOffProof = async (requestId: string) => {
  const token = getToken();
  const organizationId = readRequestOrganizationId();
  const res = await fetch(`/api/org/leave/comp-off/requests/${requestId}/proof`, {
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(organizationId ? { "x-organization-id": organizationId } : {}),
    },
    cache: "no-store",
  });
  if (!res.ok) throw new Error("Could not open the proof.");
  const url = URL.createObjectURL(await res.blob());
  window.open(url, "_blank", "noopener,noreferrer");
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
};
