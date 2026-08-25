const SENSITIVE = /password|secret|token|authorization/i;

export type SignupEvent =
  | "admin_signup_page_viewed"
  | "admin_signup_started"
  | "admin_signup_validation_error"
  | "admin_signup_submitted"
  | "admin_signup_failed"
  | "admin_signup_success"
  | "admin_signup_duplicate_email"
  | "admin_signup_duplicate_organization"
  | "admin_signup_company_details_started";

const deviceType = () => {
  if (typeof window === "undefined") return "desktop";
  if (window.innerWidth < 768) return "mobile";
  if (window.innerWidth < 1024) return "tablet";
  return "desktop";
};

export const track = (event: SignupEvent, properties: Record<string, unknown> = {}) => {
  const safe = Object.fromEntries(
    Object.entries(properties).filter(([key]) => !SENSITIVE.test(key)),
  );
  const payload = {
    event,
    properties: {
      ...safe,
      device_type: deviceType(),
      source: "web",
      timestamp: new Date().toISOString(),
    },
  };
  void fetch("/api/events", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }).catch(() => undefined);
};
