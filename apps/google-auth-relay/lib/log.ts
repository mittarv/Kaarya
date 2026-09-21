export type AuthLogOutcome = "ok" | "rejected" | "error";

export const logAuthEvent = (fields: {
  event: string;
  tenant_id?: string;
  email?: string;
  outcome: AuthLogOutcome;
  reason?: string;
}) => {
  const line = {
    ts: new Date().toISOString(),
    service: "google-auth-relay",
    ...fields,
  };
  // Structured JSON to stdout; never include secrets or full tokens.
  // oxlint-disable-next-line no-console -- intentional structured logging sink
  console.log(JSON.stringify(line));
};
