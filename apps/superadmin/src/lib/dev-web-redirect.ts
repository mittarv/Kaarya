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
  const host = (input.hostHeader || "").split(",")[0]?.trim() || "localhost";
  const protoHeader = (input.forwardedProto || "").split(",")[0]?.trim().toLowerCase();
  const protocol = protoHeader === "https" ? "https" : "http";
  const query = input.query || "";

  const isNgrok =
    host.includes(".ngrok-free.dev") ||
    host.includes(".ngrok-free.app") ||
    host.includes(".ngrok.app") ||
    host.includes(".ngrok.io");

  if (isNgrok) {
    return `${protocol}://${host.replace(/:\d+$/, "")}${input.pathname}${query}`;
  }

  const hostname = host.replace(/:\d+$/, "") || "localhost";
  return `${protocol}://${hostname}:${input.webPort}${input.pathname}${query}`;
};
