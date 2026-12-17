/** Entity Google can start: own client or the shared relay. Both platform loads must use this. */
export const readEntityGoogleReady = (data: { instanceGoogleConfigured?: boolean }) =>
  Boolean(data.instanceGoogleConfigured);

export const googleReadyAfterBothLoads = (
  organizations: { instanceGoogleConfigured?: boolean },
  google: { instanceGoogleConfigured?: boolean; configured?: boolean },
  order: ["organizations", "google"] | ["google", "organizations"],
) => {
  let ready = false;
  for (const source of order) {
    ready = readEntityGoogleReady(source === "organizations" ? organizations : google);
  }
  return ready;
};
