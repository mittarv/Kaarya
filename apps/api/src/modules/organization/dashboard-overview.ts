export const overviewPermissionVisibility = (permissions: Iterable<string>) => {
  const granted = new Set(permissions);
  return {
    leave: granted.has("people.read") || granted.has("leave.approve"),
    onboarding: granted.has("people.invite"),
  };
};
