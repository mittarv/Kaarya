/**
 * Build a same-LAN redirect to the org web app from the superadmin Vite host.
 * Uses the request Host header so phones/other devices are not sent to *their* localhost.
 */
export const webAppRedirectUrl = (input: {
  hostHeader: string | undefined;
  forwardedProto?: string | undefined;
  webPort: number;
  pathname: string;
  query?: string;
}): string => {
  const hostname = (input.hostHeader || "localhost").replace(/:\d+$/, "") || "localhost";
  const protoHeader = (input.forwardedProto || "").split(",")[0]?.trim().toLowerCase();
  const protocol = protoHeader === "https" ? "https" : "http";
  const query = input.query || "";
  return `${protocol}://${hostname}:${input.webPort}${input.pathname}${query}`;
};
