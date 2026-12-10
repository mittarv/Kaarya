/** Site entry paths that should open Superadmin before an owner exists. */
export const shouldRedirectFirstVisitToSuperadmin = (input: {
  pathname: string;
  setupCompleted: boolean;
  hasSession: boolean;
}) => {
  if (input.setupCompleted || input.hasSession) return false;
  const path = input.pathname.length > 1 ? input.pathname.replace(/\/+$/, "") : input.pathname;
  return path === "/" || path === "/login" || path === "/signup";
};
