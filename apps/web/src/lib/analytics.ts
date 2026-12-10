const SENSITIVE = /password|secret|token|authorization|\botp\b/i;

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

const sessionKey = (event: SignupEvent) => `hrms_analytics:${event}`;

export const track = (event: SignupEvent, properties: Record<string, unknown> = {}) => {
  if (typeof window === "undefined") {
    return;
  }

  // Page-view style events should fire at most once per browser tab session.
  if (event.endsWith("_viewed") || event.endsWith("_started")) {
    const key = sessionKey(event);
    if (sessionStorage.getItem(key) === "1") {
      return;
    }
    sessionStorage.setItem(key, "1");
  }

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
    keepalive: true,
  }).catch(() => undefined);
};
