/** Before an owner exists, sign-in paths open Superadmin. Later, only a signed-in owner at `/` does. */
export const shouldRedirectFirstVisitToSuperadmin = (input: {
  pathname: string;
  setupCompleted: boolean;
  hasSession: boolean;
  hasOwnerSession?: boolean;
}) => {
  if (input.hasSession) return false;
  if (input.hasOwnerSession && input.pathname === "/") return true;
  if (input.setupCompleted) return false;
  const path = input.pathname.length > 1 ? input.pathname.replace(/\/+$/, "") : input.pathname;
  return path === "/" || path === "/login" || path === "/signup";
};
