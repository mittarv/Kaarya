import { describe, expect, it } from "vitest";
import { retryDelayMinutes } from "./dispatcher.js";
import { dayCountLabel, formatRange, personName, withNote } from "./events/format.js";
import { escapeHtml, renderMail } from "./mailer.js";
import { dedupeKeyFor, entityUrl } from "./notification.service.js";

describe("dedupeKeyFor", () => {
  it("keeps short keys readable", () => {
    expect(dedupeKeyFor("leave.submitted:abc", "m1")).toBe("leave.submitted:abc:m1");
  });

  it("hashes long keys so different recipients never collide", () => {
    const eventKey = `policy.reminder:${"x".repeat(180)}`;
    const first = dedupeKeyFor(eventKey, "member-a");
    const second = dedupeKeyFor(eventKey, "member-b");
    expect(first).toHaveLength(64);
    expect(first).not.toBe(second);
    expect(dedupeKeyFor(eventKey, "member-a")).toBe(first);
  });
});

describe("entityUrl", () => {
  it("joins the slug and relative link without doubled slashes", () => {
    expect(entityUrl("acme", "/leave?tab=approvals")).toMatch(/\/acme\/leave\?tab=approvals$/);
    expect(entityUrl("acme", null)).toMatch(/\/acme$/);
  });
});

describe("mail rendering", () => {
  it("escapes HTML-significant characters", () => {
    expect(escapeHtml(`<b>"Tom" & 'Jerry'</b>`)).toBe(
      "&lt;b&gt;&quot;Tom&quot; &amp; &#39;Jerry&#39;&lt;/b&gt;",
    );
  });

  it("escapes user text in the body but keeps the subject as plain text", () => {
    const mail = renderMail("notification", {
      subject: "Leave from R&D",
      heading: "Leave request",
      firstName: "Asha",
      body: "Reason: <script>alert(1)</script>",
      ctaUrl: "https://app.example/acme/leave",
      ctaLabel: "Review",
      footnote: "",
      orgName: "Acme",
    });
    expect(mail.subject).toBe("Leave from R&D");
    expect(mail.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(mail.html).not.toContain("<script>");
  });
});

describe("retryDelayMinutes", () => {
  it("backs off and then gives up", () => {
    expect(retryDelayMinutes(1)).toBe(1);
    expect(retryDelayMinutes(2)).toBe(5);
    expect(retryDelayMinutes(4)).toBe(120);
    expect(retryDelayMinutes(5)).toBeNull();
  });
});

describe("format helpers", () => {
  it("collapses single-day ranges", () => {
    expect(formatRange("2026-10-05", "2026-10-05")).toBe("5 Oct 2026");
    expect(formatRange("2026-10-05", "2026-10-07")).toBe("5 Oct 2026 – 7 Oct 2026");
  });

  it("pluralizes day counts", () => {
    expect(dayCountLabel("1")).toBe("1 day");
    expect(dayCountLabel(0.5)).toBe("0.5 days");
  });

  it("falls back from name to email to a generic label", () => {
    expect(personName({ firstName: "Asha", lastName: "Rao" })).toBe("Asha Rao");
    expect(personName({ email: "asha@example.com" })).toBe("asha@example.com");
    expect(personName(null)).toBe("A teammate");
  });

  it("appends notes only when present", () => {
    expect(withNote("Approved.", "Note", "  enjoy  ")).toBe("Approved. Note: enjoy");
    expect(withNote("Approved.", "Note", "   ")).toBe("Approved.");
  });
});
