import fs from "node:fs";
import path from "node:path";
import nodemailer from "nodemailer";
import { describe, expect, it } from "vitest";
import { retryDelayMinutes } from "./dispatcher.js";
import { publicEmailAssetBaseUrl } from "./email-assets.js";
import { dayCountLabel, formatRange, personName, withNote } from "./events/format.js";
import { buildColorScheme } from "../../lib/colors.js";
import {
  ANNOUNCEMENT_ILLUSTRATION_CID,
  ANNOUNCEMENT_ILLUSTRATION_PNG,
} from "./announcement-art.js";
import { KAARYA_MARK_CID, KAARYA_MARK_PNG } from "./kaarya-mark.js";
import {
  LEAVE_RECORDED_ILLUSTRATION_CID,
  LEAVE_RECORDED_ILLUSTRATION_PNG,
} from "./leave-recorded-art.js";
import {
  LEAVE_REJECTED_ILLUSTRATION_CID,
  LEAVE_REJECTED_ILLUSTRATION_PNG,
} from "./leave-rejected-art.js";
import {
  POLICY_ACKNOWLEDGEMENT_ILLUSTRATION_CID,
  POLICY_ACKNOWLEDGEMENT_ILLUSTRATION_PNG,
} from "./policy-acknowledgement-art.js";
import {
  SIGN_IN_CODE_ILLUSTRATION_CID,
  SIGN_IN_CODE_ILLUSTRATION_PNG,
} from "./sign-in-code-art.js";
import {
  LEAVE_REQUEST_SUBMITTED_ILLUSTRATION_CID,
  LEAVE_REQUEST_SUBMITTED_ILLUSTRATION_PNG,
} from "./leave-request-submitted-art.js";
import {
  PROFILE_CHANGE_REQUEST_ILLUSTRATION_CID,
  PROFILE_CHANGE_REQUEST_ILLUSTRATION_PNG,
} from "./profile-change-request-art.js";
import {
  SERVICE_REQUEST_SUBMITTED_ILLUSTRATION_CID,
  SERVICE_REQUEST_SUBMITTED_ILLUSTRATION_PNG,
} from "./service-request-submitted-art.js";
import { absoluteLogoUrl, defaultMailBrand, mailColors } from "./mail-brand.js";
import { deliverMail, escapeHtml, mailAttachmentsFor, renderMail } from "./mailer.js";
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
  // Gmail lists an inline image as a downloadable file unless an <img> tag references it.
  it.each([
    "announcement",
    "leaveRecorded",
    "leaveRejected",
    "leaveWithdrawn",
    "leaveSubmitted",
    "policyAcknowledgement",
    "loginOtp",
    "profileChangeRequest",
    "compOffSubmitted",
    "compOffApproved",
    "compOffRejected",
    "serviceRequestSubmitted",
    "serviceRequestApproved",
    "serviceRequestRejected",
    "serviceRequestWithdrawn",
  ] as const)("shows every embedded image and the entity logo with <img> in %s", (name) => {
    const { html } = renderMail(
      name,
      { firstName: "Asha", code: "012345" },
      { ...defaultMailBrand(), name: "Acme", logoUrl: "cid:entity-logo@kaarya" },
      { assetBaseUrl: null },
    );
    const cids = ["entity-logo@kaarya", ...mailAttachmentsFor(name).map((art) => art.cid)];
    for (const cid of cids) expect(html).toContain(`<img src="cid:${cid}"`);
    expect(html).not.toContain("background-image");
  });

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

  it("brands the layout with the entity name, logo and primary color", () => {
    const mail = renderMail(
      "adminWelcome",
      { firstName: "Asha", orgName: "Acme", appUrl: "https://a.example" },
      {
        name: `Acme "R&D"`,
        logoUrl: "https://cdn.example/acme.png?v=1&s=2",
        colors: mailColors(
          buildColorScheme({ primary: "#4a1d2e", secondary: "#f6ecee", accent: "#9f3d55" }),
        ),
      },
    );
    expect(mail.html).toContain("Acme &quot;R&amp;D&quot;");
    expect(mail.html).toContain(`src="https://cdn.example/acme.png?v=1&amp;s=2"`);
    expect(mail.html).toContain("background:#4a1d2e");
    expect(mail.html).toContain(`src="cid:${KAARYA_MARK_CID}"`);
    expect(mail.html).toContain("Hi Asha");
  });

  it("falls back to an initials badge when the entity has no logo", () => {
    const brand = { ...defaultMailBrand(), name: "Mitt Arv Technologies" };
    const mail = renderMail(
      "adminWelcome",
      { firstName: "Asha", orgName: "Mitt Arv", appUrl: "https://a.example" },
      brand,
    );
    expect(mail.html).not.toContain('<img src="https');
    expect(mail.html).toContain(">MA</td>");
  });

  it("only uses logos that a mail client can fetch", () => {
    expect(absoluteLogoUrl("https://cdn.example/l.png")).toBe("https://cdn.example/l.png");
    expect(absoluteLogoUrl("/uploads/orgs/o1/logo.png")).toMatch(
      /^https?:\/\/.+\/uploads\/orgs\/o1\/logo\.png$/,
    );
    expect(absoluteLogoUrl("data:image/png;base64,AAAA")).toBeNull();
    expect(absoluteLogoUrl("https://cdn.example/l.svg?v=1")).toBeNull();
    expect(absoluteLogoUrl(null)).toBeNull();
  });

  it("keeps button text readable on light and dark primaries", () => {
    const light = mailColors(
      buildColorScheme({ primary: "#f4efe6", secondary: "#0f2744", accent: "#8a6a32" }),
    );
    const dark = mailColors(
      buildColorScheme({ primary: "#0f2744", secondary: "#f4efe6", accent: "#8a6a32" }),
    );
    expect(light.onPrimary).toBe("#0f172a");
    expect(dark.onPrimary).toBe("#ffffff");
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

describe("announcement email template", () => {
  it("renders holiday variant with dynamic fields, CID assets, and responsive CSS", () => {
    const mail = renderMail(
      "announcement",
      {
        subject: "Holiday announcement · Acme Corp",
        heading: "Holiday announcement",
        firstName: "Asha",
        holidayName: "Diwali Holiday",
        holidayDate: "Sun, 8 Nov 2026",
        ctaUrl: "https://app.example/acme?announcements=1&announcementId=ann-1",
        ctaLabel: "View More Details",
      },
      { ...defaultMailBrand(), name: "Acme Corp" },
    );

    expect(mail.subject).toBe("Holiday announcement · Acme Corp");
    expect(mail.html).toContain("Acme Corp");
    expect(mail.html).toContain("TEAM UPDATE");
    expect(mail.html).toContain("Holiday announcement");
    expect(mail.html).toContain("Hi Asha,");
    expect(mail.html).toContain("Diwali Holiday");
    expect(mail.html).toContain("Sun, 8 Nov 2026");
    expect(mail.html).toContain(
      `href="https://app.example/acme?announcements=1&amp;announcementId=ann-1"`,
    );
    expect(mail.html).toContain("View More Details");
    expect(mail.html).toContain("Sent by Acme Corp");
    expect(mail.html).toContain(`<img src="cid:${ANNOUNCEMENT_ILLUSTRATION_CID}"`);
    expect(mail.html).toContain(`src="cid:${KAARYA_MARK_CID}"`);
    expect(mail.html).toContain("@media only screen and (max-width: 600px)");
    expect(mail.html).not.toContain("Christmas");
    expect(mail.html).not.toContain("SCAMBUSTERR");
    expect(mail.html).not.toContain("Sindhu");
  });

  it("renders general announcement fallback without a holiday details panel", () => {
    const mail = renderMail(
      "announcement",
      {
        subject: "Office timing update · Acme",
        heading: "Office timing update",
        body: "Starting Monday, office opens at 9:30 AM.",
        firstName: "Rohan",
        ctaUrl: "https://app.example/acme?announcements=1&announcementId=ann-2",
      },
      { ...defaultMailBrand(), name: "Acme" },
    );

    expect(mail.html).toContain("Office timing update");
    expect(mail.html).toContain("Hi Rohan,");
    expect(mail.html).toContain("Starting Monday, office opens at 9:30 AM.");
    expect(mail.html).not.toContain(">Holiday</td>");
    expect(mail.html).not.toContain(">Date</td>");
  });

  it("escapes HTML in announcement fields and attaches illustration only for announcement", () => {
    const mail = renderMail(
      "announcement",
      {
        heading: "<script>alert(1)</script>",
        firstName: "<b>Eve</b>",
        holidayName: `New Year & "Eve"`,
      },
      { ...defaultMailBrand(), name: `Org <Test>` },
    );

    expect(mail.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(mail.html).toContain("&lt;b&gt;Eve&lt;/b&gt;");
    expect(mail.html).toContain("New Year &amp; &quot;Eve&quot;");
    expect(mail.html).toContain("Org &lt;Test&gt;");
    expect(mail.html).not.toContain("<script>");
    expect(mailAttachmentsFor("announcement")).toHaveLength(1);
    expect(mailAttachmentsFor("notification")).toHaveLength(0);
    expect(mailAttachmentsFor("adminWelcome")).toHaveLength(0);
    expect(mailAttachmentsFor("loginOtp")).toHaveLength(1);
  });

  it("produces valid PNG buffers and MIME multipart/related message with both CIDs", async () => {
    const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(ANNOUNCEMENT_ILLUSTRATION_PNG.length).toBeGreaterThan(1000);
    expect(ANNOUNCEMENT_ILLUSTRATION_PNG.subarray(0, 8).equals(pngSig)).toBe(true);
    expect(KAARYA_MARK_PNG.length).toBeGreaterThan(500);
    expect(KAARYA_MARK_PNG.subarray(0, 8).equals(pngSig)).toBe(true);

    const rendered = renderMail(
      "announcement",
      {
        subject: "Holiday announcement · Acme",
        heading: "Holiday announcement",
        firstName: "Asha",
        holidayName: "Diwali Holiday",
        holidayDate: "Sun, 8 Nov 2026",
        ctaUrl: "https://app.example/acme?announcements=1&announcementId=ann-1",
      },
      { ...defaultMailBrand(), name: "Acme" },
    );

    const streamMailer = {
      config: {
        host: "127.0.0.1",
        port: 1025,
        username: "",
        password: "",
        fromEmail: "no-reply@example.com",
        fromName: "Kaarya",
        source: "environment" as const,
      },
      transporter: nodemailer.createTransport({ streamTransport: true, buffer: true }),
    };

    const raw = await new Promise<string>((resolve, reject) => {
      const origSend = streamMailer.transporter.sendMail.bind(streamMailer.transporter);
      streamMailer.transporter.sendMail = ((opts: Parameters<typeof origSend>[0]) =>
        origSend(opts).then((info) => {
          resolve(Buffer.isBuffer(info.message) ? info.message.toString("utf8") : "");
          return info;
        }, reject)) as typeof origSend;
      void deliverMail(
        streamMailer,
        { to: "test@example.com", subject: rendered.subject, html: rendered.html },
        mailAttachmentsFor("announcement"),
      );
    });

    expect(raw).toContain("multipart/related");
    expect(raw).toContain(`Content-ID: <${KAARYA_MARK_CID}>`);
    expect(raw).toContain(`Content-ID: <${ANNOUNCEMENT_ILLUSTRATION_CID}>`);
    expect(raw).toContain("Content-Type: image/png");
    expect(raw).toContain("Content-Disposition: inline");
    expect(raw.match(/Content-ID: <kaarya-mark@kaarya>/g)).toHaveLength(1);
    expect(raw.match(/Content-ID: <announcement-illustration@kaarya>/g)).toHaveLength(1);
  });

  it("uses public HTTPS PNG URLs with zero MIME image attachments when hosted", async () => {
    const svgPath = path.resolve(__dirname, "../../../assets/email/source/team-announcement.svg");
    const annPngPath = path.resolve(
      __dirname,
      "../../../../web/public/brand/email/v1/team-announcement.png",
    );
    const logoPngPath = path.resolve(
      __dirname,
      "../../../../web/public/brand/email/v1/kaarya-logo.png",
    );
    expect(fs.existsSync(svgPath)).toBe(true);
    expect(fs.existsSync(annPngPath)).toBe(true);
    expect(fs.existsSync(logoPngPath)).toBe(true);
    const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(fs.readFileSync(annPngPath).subarray(0, 8).equals(pngSig)).toBe(true);
    expect(fs.readFileSync(logoPngPath).subarray(0, 8).equals(pngSig)).toBe(true);

    expect(publicEmailAssetBaseUrl("http://localhost:3000")).toBeNull();
    expect(publicEmailAssetBaseUrl("https://hrms.example.com/")).toBe("https://hrms.example.com");

    const rendered = renderMail(
      "announcement",
      {
        subject: "Holiday announcement · Acme",
        heading: "Holiday announcement",
        firstName: "Asha",
        holidayName: "Diwali Holiday",
        holidayDate: "Sun, 8 Nov 2026",
        ctaUrl: "https://hrms.example.com/acme?announcements=1&announcementId=ann-1",
      },
      { ...defaultMailBrand(), name: "Acme" },
      { assetBaseUrl: "https://hrms.example.com" },
    );

    expect(rendered.useHostedImages).toBe(true);
    expect(rendered.html).toContain(
      `<img src="https://hrms.example.com/brand/email/v1/team-announcement.png"`,
    );
    expect(rendered.html).toContain(
      'src="https://hrms.example.com/brand/email/v1/kaarya-logo.png"',
    );
    expect(rendered.html).not.toContain(`cid:${ANNOUNCEMENT_ILLUSTRATION_CID}`);
    expect(rendered.html).not.toContain(`cid:${KAARYA_MARK_CID}`);
    expect(mailAttachmentsFor("announcement", rendered.useHostedImages)).toHaveLength(0);

    const streamMailer = {
      config: {
        host: "127.0.0.1",
        port: 1025,
        username: "",
        password: "",
        fromEmail: "no-reply@example.com",
        fromName: "Kaarya",
        source: "environment" as const,
      },
      transporter: nodemailer.createTransport({ streamTransport: true, buffer: true }),
    };

    const raw = await new Promise<string>((resolve, reject) => {
      const origSend = streamMailer.transporter.sendMail.bind(streamMailer.transporter);
      streamMailer.transporter.sendMail = ((opts: Parameters<typeof origSend>[0]) =>
        origSend(opts).then((info) => {
          resolve(Buffer.isBuffer(info.message) ? info.message.toString("utf8") : "");
          return info;
        }, reject)) as typeof origSend;
      void deliverMail(
        streamMailer,
        { to: "test@example.com", subject: rendered.subject, html: rendered.html },
        mailAttachmentsFor("announcement", rendered.useHostedImages),
        { includeBrandMark: !rendered.useHostedImages },
      );
    });

    expect(raw).not.toContain("Content-Type: image/png");
    expect(raw).not.toContain("Content-ID:");
    expect(raw).not.toContain("multipart/related");
  });
});

describe("leaveRejected and leaveWithdrawn email templates", () => {
  it("renders Leave Request Rejected with SVG-derived asset, dynamic fields, and VML", () => {
    const rejSvg = path.resolve(__dirname, "../../../assets/email/source/leave-rejected.svg");
    const rejPng = path.resolve(
      __dirname,
      "../../../../web/public/brand/email/v1/leave-rejected.png",
    );
    expect(fs.existsSync(rejSvg)).toBe(true);
    expect(fs.existsSync(rejPng)).toBe(true);
    const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(LEAVE_REJECTED_ILLUSTRATION_PNG.subarray(0, 8).equals(pngSig)).toBe(true);

    const hosted = renderMail(
      "leaveRejected",
      {
        subject: "Leave request rejected · Acme",
        firstName: "Sindhu",
        leaveType: "Casual leave",
        requestDate: "31 Dec 2026",
        leaveDate: "1 Jan 2026",
        reasonForRejection: "Insufficient <leave> balance",
        ctaUrl: "https://hrms.example.com/acme/time-leave?date=2026-01-01",
      },
      { ...defaultMailBrand(), name: "Acme" },
      { assetBaseUrl: "https://hrms.example.com" },
    );

    expect(hosted.html).toContain("LEAVE UPDATE");
    expect(hosted.html).toContain("Leave request rejected");
    expect(hosted.html).toContain("Reason for rejection");
    expect(hosted.html).toContain("Insufficient &lt;leave&gt; balance");
    expect(hosted.html).toContain(
      `<img src="https://hrms.example.com/brand/email/v1/leave-rejected.png"`,
    );
    expect(hosted.html).toContain("View leave");
    expect(mailAttachmentsFor("leaveRejected", true)).toHaveLength(0);

    const local = renderMail("leaveRejected", {
      firstName: "Sindhu",
      leaveType: "Casual leave",
      leaveDate: "1 Jan 2026",
    });
    expect(local.html).toContain(`cid:${LEAVE_REJECTED_ILLUSTRATION_CID}`);
    expect(mailAttachmentsFor("leaveRejected", false)).toHaveLength(1);
  });

  it("renders Leave Withdrawn with dynamic fields and hosted/CID support", () => {
    const rendered = renderMail(
      "leaveWithdrawn",
      {
        subject: "Approved leave withdrawn · Acme",
        heading: "Approved leave withdrawn",
        description: "Asha Rao withdrew a leave request. View the details below.",
        firstName: "Manager",
        leaveType: "Sick leave",
        requestDate: "20 Dec 2026",
        leaveDate: "22 Dec 2026",
        withdrawalReason: "Recovered early",
        ctaUrl: "https://hrms.example.com/acme/leave?tab=approvals",
      },
      { ...defaultMailBrand(), name: "Acme" },
      { assetBaseUrl: "https://hrms.example.com" },
    );

    expect(rendered.html).toContain("LEAVE UPDATE");
    expect(rendered.html).toContain("Approved leave withdrawn");
    expect(rendered.html).toContain("Asha Rao withdrew a leave request.");
    expect(rendered.html).not.toContain("Recovered early");
    expect(rendered.html).toContain(
      `<img src="https://hrms.example.com/brand/email/v1/leave-rejected.png"`,
    );
    expect(mailAttachmentsFor("leaveWithdrawn", true)).toHaveLength(0);
    expect(mailAttachmentsFor("leaveWithdrawn", false)).toHaveLength(1);
  });
});

describe("leaveRecorded email template", () => {
  it("renders Leave Recorded Successfully with dynamic fields, hosted PNG URL, and escaping", () => {
    const recSvg = path.resolve(__dirname, "../../../assets/email/source/leave-recorded.svg");
    const recPng = path.resolve(
      __dirname,
      "../../../../web/public/brand/email/v1/leave-recorded.png",
    );
    expect(fs.existsSync(recSvg)).toBe(true);
    expect(fs.existsSync(recPng)).toBe(true);
    const recSvgText = fs.readFileSync(recSvg, "utf8");
    expect(recSvgText).toContain('viewBox="0 0 204 170"');
    expect(recSvgText).toContain('fill="#343FAA"');
    const recPngBytes = fs.readFileSync(recPng);
    expect(recPngBytes.equals(LEAVE_RECORDED_ILLUSTRATION_PNG)).toBe(true);
    expect(LEAVE_RECORDED_ILLUSTRATION_CID).toBe("leave-recorded-illustration@kaarya");

    const rendered = renderMail(
      "leaveRecorded",
      {
        subject: "Leave recorded successfully · Acme Corp",
        firstName: "Asha",
        leaveType: "Casual leave",
        requestDate: "31 Dec 2026",
        leaveDate: "1 Jan 2026 – 2 Jan 2026",
        reason: "Medical <appointment> & checkup.",
        ctaUrl: "https://hrms.example.com/acme/time-leave?date=2026-01-01",
      },
      { ...defaultMailBrand(), name: "Acme Corp" },
      { assetBaseUrl: "https://hrms.example.com" },
    );

    expect(rendered.subject).toBe("Leave recorded successfully · Acme Corp");
    expect(rendered.useHostedImages).toBe(true);
    expect(rendered.html).toContain("Acme Corp");
    expect(rendered.html).toContain("LEAVE UPDATE");
    expect(rendered.html).toContain("Leave recorded successfully");
    expect(rendered.html).toContain("Hi Asha,");
    expect(rendered.html).toContain(
      "Your leave request has been successfully recorded. View the details below.",
    );
    expect(rendered.html).toContain("Casual leave");
    expect(rendered.html).toContain("31 Dec 2026");
    expect(rendered.html).toContain("1 Jan 2026 – 2 Jan 2026");
    expect(rendered.html).not.toContain("appointment");
    expect(rendered.html).not.toContain("<appointment>");
    expect(rendered.html).toContain("View leave");
    expect(rendered.html).toContain(
      "This is an automated notification regarding your leave request.",
    );
    expect(rendered.html).toContain(
      `<img src="https://hrms.example.com/brand/email/v1/leave-recorded.png"`,
    );
    expect(rendered.html).toContain(
      'src="https://hrms.example.com/brand/email/v1/kaarya-logo.png"',
    );
    expect(mailAttachmentsFor("leaveRecorded", rendered.useHostedImages)).toHaveLength(0);
  });

  it("handles missing optional requestDate and reason gracefully", () => {
    const rendered = renderMail(
      "leaveRecorded",
      {
        firstName: "Rohan",
        leaveType: "Sick leave",
        leaveDate: "5 Oct 2026",
        ctaUrl: "https://hrms.example.com/acme/time-leave?date=2026-10-05",
      },
      { ...defaultMailBrand(), name: "Acme" },
    );

    expect(rendered.html).toContain("Sick leave");
    expect(rendered.html).toContain("5 Oct 2026");
    expect(rendered.html).not.toContain(">Request date</td>");
    expect(rendered.html).not.toContain(">Reason</td>");
  });

  it("renders both persisted applicant and audience auto-approval outbox payloads with leaveRecorded", () => {
    const selectTemplate = (vars: Record<string, string>) =>
      vars.template === "announcement" || vars.template === "leaveRecorded"
        ? vars.template
        : "notification";

    const applicantVars = {
      template: "leaveRecorded",
      heading: "Leave request approved",
      description: "Your leave request has been automatically approved. View the details below.",
      leaveType: "cx",
      requestDate: "21 Dec 2026",
      leaveDate: "30 Dec 2026",
      reason: ".,kjhgf",
      firstName: "Dheeraj",
      body: "cx · 30 Dec 2026 (1 day) was auto-approved. Reason: .,kjhgf",
      ctaUrl: "https://hrms.example.com/scambusterr/time-leave?date=2026-12-30",
      ctaLabel: "View leave",
    };

    const audienceVars = {
      ...applicantVars,
      heading: "Leave auto-approved",
      description:
        "Dheeraj Guntaka's leave request was automatically approved. View the details below.",
    };

    for (const [vars, expectedHeading] of [
      [applicantVars, "Leave request approved"],
      [audienceVars, "Leave auto-approved"],
    ] as const) {
      const selected = selectTemplate(vars);
      expect(selected).toBe("leaveRecorded");
      const rendered = renderMail(selected, vars, { ...defaultMailBrand(), name: "SCAMBUSTERR" });
      expect(rendered.html).toContain("LEAVE UPDATE");
      expect(rendered.html).toContain("background:#e7eaf7");
      expect(rendered.html).toContain(expectedHeading);
      expect(rendered.html).toContain("Leave Type");
      expect(rendered.html).toContain("View leave");
      expect(rendered.html).not.toContain("This email was sent by SCAMBUSTERR.");
    }
  });

  it("matches Announcement Email zero-attachment MIME behavior in hosted HTTPS mode", async () => {
    const rendered = renderMail(
      "leaveRecorded",
      {
        subject: "Leave recorded successfully · Acme",
        firstName: "Asha",
        leaveType: "Casual leave",
        leaveDate: "25 Dec 2026",
        ctaUrl: "https://hrms.example.com/acme/time-leave?date=2026-12-25",
      },
      { ...defaultMailBrand(), name: "Acme" },
      { assetBaseUrl: "https://hrms.example.com" },
    );

    expect(rendered.useHostedImages).toBe(true);
    expect(mailAttachmentsFor("leaveRecorded", rendered.useHostedImages)).toHaveLength(0);

    const streamMailer = {
      config: {
        host: "127.0.0.1",
        port: 1025,
        username: "",
        password: "",
        fromEmail: "no-reply@example.com",
        fromName: "Kaarya",
        source: "environment" as const,
      },
      transporter: nodemailer.createTransport({ streamTransport: true, buffer: true }),
    };

    const raw = await new Promise<string>((resolve, reject) => {
      const origSend = streamMailer.transporter.sendMail.bind(streamMailer.transporter);
      streamMailer.transporter.sendMail = ((opts: Parameters<typeof origSend>[0]) =>
        origSend(opts).then((info) => {
          resolve(Buffer.isBuffer(info.message) ? info.message.toString("utf8") : "");
          return info;
        }, reject)) as typeof origSend;
      void deliverMail(
        streamMailer,
        { to: "test@example.com", subject: rendered.subject, html: rendered.html },
        mailAttachmentsFor("leaveRecorded", rendered.useHostedImages),
        { includeBrandMark: !rendered.useHostedImages },
      );
    });

    expect(raw).not.toContain("Content-Type: image/png");
    expect(raw).not.toContain("Content-ID:");
    expect(raw).not.toContain("multipart/related");
  });
});

describe("leaveRejected and leaveWithdrawn email templates", () => {
  it("renders Leave Request Rejected with SVG-derived asset, dynamic fields, and VML", () => {
    const rejSvg = path.resolve(__dirname, "../../../assets/email/source/leave-rejected.svg");
    const rejPng = path.resolve(
      __dirname,
      "../../../../web/public/brand/email/v1/leave-rejected.png",
    );
    expect(fs.existsSync(rejSvg)).toBe(true);
    expect(fs.existsSync(rejPng)).toBe(true);
    const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(LEAVE_REJECTED_ILLUSTRATION_PNG.subarray(0, 8).equals(pngSig)).toBe(true);

    const hosted = renderMail(
      "leaveRejected",
      {
        subject: "Leave request rejected · Acme",
        firstName: "Sindhu",
        leaveType: "Casual leave",
        requestDate: "31 Dec 2026",
        leaveDate: "1 Jan 2026",
        reasonForRejection: "Insufficient <leave> balance",
        ctaUrl: "https://hrms.example.com/acme/time-leave?date=2026-01-01",
      },
      { ...defaultMailBrand(), name: "Acme" },
      { assetBaseUrl: "https://hrms.example.com" },
    );

    expect(hosted.html).toContain("LEAVE UPDATE");
    expect(hosted.html).toContain("Leave request rejected");
    expect(hosted.html).toContain("Reason for rejection");
    expect(hosted.html).toContain("Insufficient &lt;leave&gt; balance");
    expect(hosted.html).toContain(
      `<img src="https://hrms.example.com/brand/email/v1/leave-rejected.png"`,
    );
    expect(hosted.html).toContain("View leave");
    expect(mailAttachmentsFor("leaveRejected", true)).toHaveLength(0);

    const local = renderMail("leaveRejected", {
      firstName: "Sindhu",
      leaveType: "Casual leave",
      leaveDate: "1 Jan 2026",
    });
    expect(local.html).toContain(`cid:${LEAVE_REJECTED_ILLUSTRATION_CID}`);
    expect(mailAttachmentsFor("leaveRejected", false)).toHaveLength(1);
  });

  it("renders Leave Withdrawn with dynamic fields and hosted/CID support", () => {
    const rendered = renderMail(
      "leaveWithdrawn",
      {
        subject: "Approved leave withdrawn · Acme",
        heading: "Approved leave withdrawn",
        description: "Asha Rao withdrew a leave request. View the details below.",
        firstName: "Manager",
        leaveType: "Sick leave",
        requestDate: "20 Dec 2026",
        leaveDate: "22 Dec 2026",
        withdrawalReason: "Recovered early",
        ctaUrl: "https://hrms.example.com/acme/leave?tab=approvals",
      },
      { ...defaultMailBrand(), name: "Acme" },
      { assetBaseUrl: "https://hrms.example.com" },
    );

    expect(rendered.html).toContain("LEAVE UPDATE");
    expect(rendered.html).toContain("Approved leave withdrawn");
    expect(rendered.html).toContain("Asha Rao withdrew a leave request.");
    expect(rendered.html).not.toContain("Recovered early");
    expect(rendered.html).toContain(
      `<img src="https://hrms.example.com/brand/email/v1/leave-rejected.png"`,
    );
    expect(mailAttachmentsFor("leaveWithdrawn", true)).toHaveLength(0);
    expect(mailAttachmentsFor("leaveWithdrawn", false)).toHaveLength(1);
  });

  it("generates structurally identical multipart/related CID MIME for leaveRecorded and leaveRejected", async () => {
    const buildMime = async (template: "leaveRecorded" | "leaveRejected") => {
      const rendered = renderMail(
        template,
        {
          firstName: "Dheeraj",
          leaveType: "Annual",
          requestDate: "21 Dec 2026",
          leaveDate: "25 Dec 2026",
          reason: "Personal",
          reasonForRejection: "Insufficient balance",
        },
        { ...defaultMailBrand(), name: "Acme" },
        { assetBaseUrl: null },
      );

      let raw = "";
      const realTransporter = nodemailer.createTransport({
        streamTransport: true,
        buffer: true,
      });
      const mailer = {
        config: { fromName: "Kaarya", fromEmail: "no-reply@kaarya.local" },
        transporter: {
          sendMail: async (opts: nodemailer.SendMailOptions) => {
            const info = (await realTransporter.sendMail(opts)) as { message: Buffer };
            raw = info.message.toString("utf8");
            return info;
          },
        },
      };

      await deliverMail(
        mailer as never,
        { to: "test@example.com", subject: rendered.subject, html: rendered.html },
        mailAttachmentsFor(template, rendered.useHostedImages),
        { includeBrandMark: !rendered.useHostedImages },
      );

      return { rendered, raw };
    };

    const recorded = await buildMime("leaveRecorded");
    const rejected = await buildMime("leaveRejected");

    for (const [name, { rendered, raw }, expectedCid, expectedFilename] of [
      ["leaveRecorded", recorded, LEAVE_RECORDED_ILLUSTRATION_CID, "leave-recorded.png"],
      ["leaveRejected", rejected, LEAVE_REJECTED_ILLUSTRATION_CID, "leave-rejected.png"],
    ] as const) {
      expect(rendered.useHostedImages, name).toBe(false);
      expect(raw, name).toMatch(/^Content-Type:\s*multipart\/related;\s*type="text\/html";/m);
      expect(raw, name).not.toMatch(/^Content-Type:\s*multipart\/mixed;/m);

      const imageHeaders = [
        ...raw.matchAll(/Content-Type:\s*image\/png[\s\S]*?(?=\r?\n\r?\n)/g),
      ].map((m) => m[0]);
      expect(imageHeaders, name).toHaveLength(2);

      expect(imageHeaders[0], name).toContain(`Content-ID: <${KAARYA_MARK_CID}>`);
      expect(imageHeaders[0], name).toContain("Content-Disposition: inline; filename=kaarya.png");
      expect(imageHeaders[0], name).toContain("Content-Transfer-Encoding: base64");

      expect(imageHeaders[1], name).toContain(`Content-ID: <${expectedCid}>`);
      expect(imageHeaders[1], name).toContain(
        `Content-Disposition: inline; filename=${expectedFilename}`,
      );
      expect(imageHeaders[1], name).toContain("Content-Transfer-Encoding: base64");

      expect(rendered.html, name).toContain(`<img src="cid:${expectedCid}"`);
      expect(rendered.html, name).toContain(`src="cid:${KAARYA_MARK_CID}"`);
    }
  });

  it("renders Policy Acknowledgement with desktop/mobile differences, dynamic fields, escaping, and hosted/CID MIME", async () => {
    const policySvg = path.resolve(
      __dirname,
      "../../../assets/email/source/policy-acknowledgement.svg",
    );
    const policyPng = path.resolve(
      __dirname,
      "../../../../web/public/brand/email/v1/policy-acknowledgement.png",
    );
    expect(fs.existsSync(policySvg)).toBe(true);
    expect(fs.existsSync(policyPng)).toBe(true);
    expect(fs.readFileSync(policyPng).equals(POLICY_ACKNOWLEDGEMENT_ILLUSTRATION_PNG)).toBe(true);

    const hosted = renderMail(
      "policyAcknowledgement",
      {
        firstName: "Sindhu",
        policyName: "POSH <2026>",
        policyVersion: "Version 1.0",
        actionRequired: "Acknowledge to confirm you’ve read it.",
        ctaUrl: "https://hrms.example.com/scambusterr/knowledge?tab=policies",
      },
      { ...defaultMailBrand(), name: "SCAMBUSTERR" },
      { assetBaseUrl: "https://hrms.example.com" },
    );

    expect(hosted.useHostedImages).toBe(true);
    expect(hosted.subject).toBe("Please review and acknowledge: POSH <2026>");
    expect(hosted.html).toContain("POLICY UPDATE");
    expect(hosted.html).toContain("TEAM UPDATE");
    expect(hosted.html).toContain("Acknowledge New Policy");
    expect(hosted.html).toContain("Hi Sindhu,");
    expect(hosted.html).toContain("POSH &lt;2026&gt; is waiting for your acknowledgement.");
    expect(hosted.html).toContain("Version 1.0 waiting for your acknowledgement.");
    expect(hosted.html).toContain("Policy Name");
    expect(hosted.html).toContain("Policy Version");
    expect(hosted.html).toContain("Action Required");
    expect(hosted.html).toContain("Review Policy");
    expect(hosted.html).toContain("View More Details");
    expect(hosted.html).toContain(
      "This notification is a reminder to review and acknowledge the assigned policies.",
    );
    expect(hosted.html).toContain(
      "You&rsquo;re receiving this email because you&rsquo;re part of the announcement audience.",
    );
    expect(hosted.html).toContain("https://hrms.example.com/scambusterr/knowledge?tab=policies");
    expect(hosted.html).toContain(
      `<img src="https://hrms.example.com/brand/email/v1/policy-acknowledgement.png"`,
    );
    expect(hosted.html).toContain(
      `<img src="https://hrms.example.com/brand/email/v1/team-announcement.png"`,
    );
    expect(mailAttachmentsFor("policyAcknowledgement", true)).toHaveLength(0);

    const local = renderMail(
      "policyAcknowledgement",
      {
        firstName: "Sindhu",
        policyName: "POSH",
        policyVersion: "Version 1.0",
        actionRequired: "Acknowledge to confirm you’ve read it.",
        ctaUrl: "http://localhost:3000/scambusterr/knowledge?tab=policies",
      },
      { ...defaultMailBrand(), name: "SCAMBUSTERR" },
      { assetBaseUrl: null },
    );

    expect(local.useHostedImages).toBe(false);
    expect(local.html).toContain(`cid:${POLICY_ACKNOWLEDGEMENT_ILLUSTRATION_CID}`);
    expect(local.html).toContain(`cid:${ANNOUNCEMENT_ILLUSTRATION_CID}`);
    expect(local.html).toContain(`cid:${KAARYA_MARK_CID}`);

    let raw = "";
    const rt = nodemailer.createTransport({ streamTransport: true, buffer: true });
    await deliverMail(
      {
        config: { fromName: "Kaarya", fromEmail: "no-reply@kaarya.local" },
        transporter: {
          sendMail: async (opts: nodemailer.SendMailOptions) => {
            const info = (await rt.sendMail(opts)) as { message: Buffer };
            raw = info.message.toString("utf8");
            return info;
          },
        },
      } as never,
      { to: "sindhu@example.com", subject: local.subject, html: local.html },
      mailAttachmentsFor("policyAcknowledgement", local.useHostedImages),
      { includeBrandMark: !local.useHostedImages },
    );

    expect(raw).toMatch(/^Content-Type:\s*multipart\/related;\s*type="text\/html";/m);
    const imageHeaders = [...raw.matchAll(/Content-Type:\s*image\/png[\s\S]*?(?=\r?\n\r?\n)/g)].map(
      (m) => m[0],
    );
    expect(imageHeaders).toHaveLength(3);
    expect(imageHeaders[0]).toContain(`Content-ID: <${KAARYA_MARK_CID}>`);
    expect(imageHeaders[1]).toContain(`Content-ID: <${POLICY_ACKNOWLEDGEMENT_ILLUSTRATION_CID}>`);
    expect(imageHeaders[2]).toContain(`Content-ID: <${ANNOUNCEMENT_ILLUSTRATION_CID}>`);
  });

  it("renders loginOtp with Sign-in Code Figma layout, 6-box leading-zero OTP, responsive CSS, and hosted/CID MIME", async () => {
    const signInSvg = path.resolve(__dirname, "../../../assets/email/source/sign-in-code.svg");
    const signInPng = path.resolve(
      __dirname,
      "../../../../web/public/brand/email/v1/sign-in-code.png",
    );
    expect(fs.existsSync(signInSvg)).toBe(true);
    expect(fs.existsSync(signInPng)).toBe(true);
    expect(fs.readFileSync(signInPng).equals(SIGN_IN_CODE_ILLUSTRATION_PNG)).toBe(true);

    const hosted = renderMail(
      "loginOtp",
      { code: "045321", orgName: "SCAMBUSTERR <HQ>", expiresIn: "10 minutes" },
      { ...defaultMailBrand(), name: "SCAMBUSTERR <HQ>" },
      { assetBaseUrl: "https://hrms.example.com" },
    );

    expect(hosted.useHostedImages).toBe(true);
    expect(hosted.subject).toBe("Your SCAMBUSTERR <HQ> sign-in code");
    expect(hosted.html).toContain("SIGN-IN VERIFICATION");
    expect(hosted.html).toContain("Your sign-in code");
    expect(hosted.html).toContain(
      "Use this code to sign in to SCAMBUSTERR &lt;HQ&gt;. It expires in 10 minutes.",
    );
    expect(hosted.html).toContain("If you did not request this code, you can ignore this email.");
    expect(hosted.html).not.toContain("Hi ");
    expect(hosted.html).toContain(".email-otp-table");
    expect(hosted.html).toContain(
      `<img src="https://hrms.example.com/brand/email/v1/sign-in-code.png"`,
    );
    expect(mailAttachmentsFor("loginOtp", true)).toHaveLength(0);

    // Leading zero and digit order preserved across the 6 boxes
    const boxDigits = [...hosted.html.matchAll(/class="email-otp-box"[^>]*>([^<]+)<\/td>/g)].map(
      (m) => m[1],
    );
    expect(boxDigits).toEqual(["0", "4", "5", "3", "2", "1"]);

    const local = renderMail(
      "loginOtp",
      { code: "045321", orgName: "SCAMBUSTERR", expiresIn: "10 minutes" },
      { ...defaultMailBrand(), name: "SCAMBUSTERR" },
      { assetBaseUrl: null },
    );
    expect(local.useHostedImages).toBe(false);
    expect(local.html).toContain(`cid:${SIGN_IN_CODE_ILLUSTRATION_CID}`);
    expect(local.html).toContain(`cid:${KAARYA_MARK_CID}`);

    let raw = "";
    const rt = nodemailer.createTransport({ streamTransport: true, buffer: true });
    await deliverMail(
      {
        config: { fromName: "Kaarya", fromEmail: "no-reply@kaarya.local" },
        transporter: {
          sendMail: async (opts: nodemailer.SendMailOptions) => {
            const info = (await rt.sendMail(opts)) as { message: Buffer };
            raw = info.message.toString("utf8");
            return info;
          },
        },
      } as never,
      { to: "user@example.com", subject: local.subject, html: local.html },
      mailAttachmentsFor("loginOtp", local.useHostedImages),
      { includeBrandMark: !local.useHostedImages },
    );

    expect(raw).toMatch(/^Content-Type:\s*multipart\/related;\s*type="text\/html";/m);
    const imageHeaders = [...raw.matchAll(/Content-Type:\s*image\/png[\s\S]*?(?=\r?\n\r?\n)/g)].map(
      (m) => m[0],
    );
    expect(imageHeaders).toHaveLength(2);
    expect(imageHeaders[0]).toContain(`Content-ID: <${KAARYA_MARK_CID}>`);
    expect(imageHeaders[1]).toContain(`Content-ID: <${SIGN_IN_CODE_ILLUSTRATION_CID}>`);
  });

  it("renders Leave Request Submitted with 4-row panel, compact mobile hero, escaping, and hosted/CID MIME", async () => {
    const subSvg = path.resolve(
      __dirname,
      "../../../assets/email/source/leave-request-submitted.svg",
    );
    const subPng = path.resolve(
      __dirname,
      "../../../../web/public/brand/email/v1/leave-request-submitted.png",
    );
    expect(fs.existsSync(subSvg)).toBe(true);
    expect(fs.existsSync(subPng)).toBe(true);
    expect(fs.readFileSync(subPng).equals(LEAVE_REQUEST_SUBMITTED_ILLUSTRATION_PNG)).toBe(true);

    const hosted = renderMail(
      "leaveSubmitted",
      {
        firstName: "Laxmi",
        employeeName: "Sindhu <Gone>",
        requestDate: "31 Dec 2026",
        leaveDate: "01 Jan 2026",
        reason: "Medical appointment.",
        ctaUrl: "https://hrms.example.com/scambusterr/leave?tab=approvals",
      },
      { ...defaultMailBrand(), name: "SCAMBUSTERR" },
      { assetBaseUrl: "https://hrms.example.com" },
    );

    expect(hosted.useHostedImages).toBe(true);
    expect(hosted.subject).toBe("New Leave Request Submitted");
    expect(hosted.html).toContain("LEAVE UPDATE");
    expect(hosted.html).toContain("New Leave Request Submitted");
    expect(hosted.html).toContain("email-hero-compact");
    expect(hosted.html).toContain("Hi Laxmi,");
    expect(hosted.html).toContain(
      "Sindhu &lt;Gone&gt; has submitted a leave request for your approval.",
    );
    expect(hosted.html).toContain("Employee");
    expect(hosted.html).toContain("Request date");
    expect(hosted.html).toContain("Leave date");
    expect(hosted.html).toContain("31 Dec 2026");
    expect(hosted.html).toContain("01 Jan 2026");
    expect(hosted.html).not.toContain("Medical appointment.");
    expect(hosted.html).toContain("Review request");
    expect(hosted.html).toContain(
      "This is an automated notification to inform you of a pending employee leave request.",
    );
    expect(hosted.html).toContain(
      `<img src="https://hrms.example.com/brand/email/v1/leave-request-submitted.png"`,
    );
    expect(mailAttachmentsFor("leaveSubmitted", true)).toHaveLength(0);

    const local = renderMail(
      "leaveSubmitted",
      {
        firstName: "Laxmi",
        employeeName: "Sindhu Gone",
        requestDate: "31 Dec 2026",
        leaveDate: "01 Jan 2026",
      },
      { ...defaultMailBrand(), name: "SCAMBUSTERR" },
      { assetBaseUrl: null },
    );
    expect(local.html).toContain(`cid:${LEAVE_REQUEST_SUBMITTED_ILLUSTRATION_CID}`);
    expect(local.html).toContain(`cid:${KAARYA_MARK_CID}`);

    let raw = "";
    const rt = nodemailer.createTransport({ streamTransport: true, buffer: true });
    await deliverMail(
      {
        config: { fromName: "Kaarya", fromEmail: "no-reply@kaarya.local" },
        transporter: {
          sendMail: async (opts: nodemailer.SendMailOptions) => {
            const info = (await rt.sendMail(opts)) as { message: Buffer };
            raw = info.message.toString("utf8");
            return info;
          },
        },
      } as never,
      { to: "laxmi@example.com", subject: local.subject, html: local.html },
      mailAttachmentsFor("leaveSubmitted", local.useHostedImages),
      { includeBrandMark: !local.useHostedImages },
    );

    const imageHeaders = [...raw.matchAll(/Content-Type:\s*image\/png[\s\S]*?(?=\r?\n\r?\n)/g)].map(
      (m) => m[0],
    );
    expect(imageHeaders).toHaveLength(2);
    expect(imageHeaders[0]).toContain(`Content-ID: <${KAARYA_MARK_CID}>`);
    expect(imageHeaders[1]).toContain(`Content-ID: <${LEAVE_REQUEST_SUBMITTED_ILLUSTRATION_CID}>`);
  });

  it("renders Profile Change Request with desktop/mobile heading & copy differences, no details panel, and hosted/CID MIME", async () => {
    const pcSvg = path.resolve(
      __dirname,
      "../../../assets/email/source/profile-change-request.svg",
    );
    const pcPng = path.resolve(
      __dirname,
      "../../../../web/public/brand/email/v1/profile-change-request.png",
    );
    expect(fs.existsSync(pcSvg)).toBe(true);
    expect(fs.existsSync(pcPng)).toBe(true);
    expect(fs.readFileSync(pcPng).equals(PROFILE_CHANGE_REQUEST_ILLUSTRATION_PNG)).toBe(true);

    const hosted = renderMail(
      "profileChangeRequest",
      {
        firstName: "Laxmi",
        employeeName: "Pavan <Daravath>",
        ctaUrl: "https://hrms.example.com/scambusterr/approvals?pane=profile-changes",
      },
      { ...defaultMailBrand(), name: "SCAMBUSTERR" },
      { assetBaseUrl: "https://hrms.example.com" },
    );

    expect(hosted.useHostedImages).toBe(true);
    expect(hosted.subject).toBe("Profile Change Request");
    expect(hosted.html).toContain("PROFILE UPDATE");
    expect(hosted.html).toContain("Profile Change Request");
    expect(hosted.html).toContain("Profile Changes Pending");
    expect(hosted.html).toContain("email-hero-compact");
    expect(hosted.html).toContain("Hi Laxmi,");
    expect(hosted.html).toContain(
      "Pavan &lt;Daravath&gt; has requested an update to their profile details. Please review and approve the changes.",
    );
    expect(hosted.html).toContain(
      "Pavan &lt;Daravath&gt; has requested a change to their profile details. Your approval is required.",
    );
    expect(hosted.html).toContain("Review request");
    expect(hosted.html).toContain(
      "This notification has been sent to you for review and necessary action.",
    );
    expect(hosted.html).not.toContain(">Employee<");
    expect(hosted.html).toContain(
      `<img src="https://hrms.example.com/brand/email/v1/profile-change-request.png"`,
    );
    expect(mailAttachmentsFor("profileChangeRequest", true)).toHaveLength(0);

    const local = renderMail(
      "profileChangeRequest",
      {
        firstName: "Laxmi",
        employeeName: "Pavan Daravath",
      },
      { ...defaultMailBrand(), name: "SCAMBUSTERR" },
      { assetBaseUrl: null },
    );
    expect(local.html).toContain(`cid:${PROFILE_CHANGE_REQUEST_ILLUSTRATION_CID}`);
    expect(local.html).toContain(`cid:${KAARYA_MARK_CID}`);

    let raw = "";
    const rt = nodemailer.createTransport({ streamTransport: true, buffer: true });
    await deliverMail(
      {
        config: { fromName: "Kaarya", fromEmail: "no-reply@kaarya.local" },
        transporter: {
          sendMail: async (opts: nodemailer.SendMailOptions) => {
            const info = (await rt.sendMail(opts)) as { message: Buffer };
            raw = info.message.toString("utf8");
            return info;
          },
        },
      } as never,
      { to: "laxmi@example.com", subject: local.subject, html: local.html },
      mailAttachmentsFor("profileChangeRequest", local.useHostedImages),
      { includeBrandMark: !local.useHostedImages },
    );

    const imageHeaders = [...raw.matchAll(/Content-Type:\s*image\/png[\s\S]*?(?=\r?\n\r?\n)/g)].map(
      (m) => m[0],
    );
    expect(imageHeaders).toHaveLength(2);
    expect(imageHeaders[0]).toContain(`Content-ID: <${KAARYA_MARK_CID}>`);
    expect(imageHeaders[1]).toContain(`Content-ID: <${PROFILE_CHANGE_REQUEST_ILLUSTRATION_CID}>`);
  });

  it("renders Comp-Off Request Submitted reusing Calendar Waiting illustration, 4-row panel, compact mobile hero, and hosted/CID MIME", async () => {
    const hosted = renderMail(
      "compOffSubmitted",
      {
        firstName: "Laxmi",
        employeeName: "Sindhu <Gone>",
        workedOn: "15 Dec 2026",
        requestedCompOffDate: "22 Dec 2026",
        reason: "Worked on a scheduled holiday",
        ctaUrl: "https://hrms.example.com/scambusterr/approvals?pane=comp-off",
      },
      { ...defaultMailBrand(), name: "SCAMBUSTERR" },
      { assetBaseUrl: "https://hrms.example.com" },
    );

    expect(hosted.useHostedImages).toBe(true);
    expect(hosted.subject).toBe("New Comp-Off Request Submitted");
    expect(hosted.html).toContain("LEAVE UPDATE");
    expect(hosted.html).toContain("New Comp-Off Request Submitted");
    expect(hosted.html).toContain("email-hero-compact");
    expect(hosted.html).toContain("Hi Laxmi,");
    expect(hosted.html).toContain(
      "Sindhu &lt;Gone&gt; has submitted a Compensatory off request for your approval.",
    );
    expect(hosted.html).toContain("Employee");
    expect(hosted.html).toContain("Worked On");
    expect(hosted.html).toContain("Requested comp-off date");
    expect(hosted.html).toContain("15 Dec 2026");
    expect(hosted.html).toContain("22 Dec 2026");
    expect(hosted.html).not.toContain("Worked on a scheduled holiday");
    expect(hosted.html).toContain("Review request");
    expect(hosted.html).toContain(
      `<img src="https://hrms.example.com/brand/email/v1/leave-request-submitted.png"`,
    );
    expect(mailAttachmentsFor("compOffSubmitted", true)).toHaveLength(0);

    const local = renderMail(
      "compOffSubmitted",
      {
        firstName: "Laxmi",
        employeeName: "Sindhu Gone",
        workedOn: "15 Dec 2026",
        requestedCompOffDate: "22 Dec 2026",
      },
      { ...defaultMailBrand(), name: "SCAMBUSTERR" },
      { assetBaseUrl: null },
    );
    expect(local.html).toContain(`cid:${LEAVE_REQUEST_SUBMITTED_ILLUSTRATION_CID}`);
    expect(local.html).toContain(`cid:${KAARYA_MARK_CID}`);

    let raw = "";
    const rt = nodemailer.createTransport({ streamTransport: true, buffer: true });
    await deliverMail(
      {
        config: { fromName: "Kaarya", fromEmail: "no-reply@kaarya.local" },
        transporter: {
          sendMail: async (opts: nodemailer.SendMailOptions) => {
            const info = (await rt.sendMail(opts)) as { message: Buffer };
            raw = info.message.toString("utf8");
            return info;
          },
        },
      } as never,
      { to: "laxmi@example.com", subject: local.subject, html: local.html },
      mailAttachmentsFor("compOffSubmitted", local.useHostedImages),
      { includeBrandMark: !local.useHostedImages },
    );

    const imageHeaders = [...raw.matchAll(/Content-Type:\s*image\/png[\s\S]*?(?=\r?\n\r?\n)/g)].map(
      (m) => m[0],
    );
    expect(imageHeaders).toHaveLength(2);
    expect(imageHeaders[0]).toContain(`Content-ID: <${KAARYA_MARK_CID}>`);
    expect(imageHeaders[1]).toContain(`Content-ID: <${LEAVE_REQUEST_SUBMITTED_ILLUSTRATION_CID}>`);
  });

  it("renders Service Request Submitted with 5-row panel, compact mobile hero, escaping, and hosted/CID MIME", async () => {
    const srSvg = path.resolve(
      __dirname,
      "../../../assets/email/source/service-request-submitted.svg",
    );
    const srPng = path.resolve(
      __dirname,
      "../../../../web/public/brand/email/v1/service-request-submitted.png",
    );
    expect(fs.existsSync(srSvg)).toBe(true);
    expect(fs.existsSync(srPng)).toBe(true);
    expect(fs.readFileSync(srPng).equals(SERVICE_REQUEST_SUBMITTED_ILLUSTRATION_PNG)).toBe(true);

    const hosted = renderMail(
      "serviceRequestSubmitted",
      {
        firstName: "Laxmi",
        employeeName: "Sindhu Gone",
        requestType: "IT Support",
        requestSubject: "Laptop <Replacement>",
        requestedOn: "17 Dec 2026",
        requestDescription: "My laptop is facing performance issues. Requesting a replacement.",
        ctaUrl: "https://hrms.example.com/scambusterr/approvals?pane=service-requests&request=sr-1",
      },
      { ...defaultMailBrand(), name: "SCAMBUSTERR" },
      { assetBaseUrl: "https://hrms.example.com" },
    );

    expect(hosted.useHostedImages).toBe(true);
    expect(hosted.subject).toBe("New service request submitted");
    expect(hosted.html).toContain("SERVICE REQUEST");
    expect(hosted.html).toContain("New service request submitted");
    expect(hosted.html).toContain("email-hero-compact");
    expect(hosted.html).toContain("Hi Laxmi,");
    expect(hosted.html).toContain("Sindhu Gone has submitted a service request for your approval.");
    expect(hosted.html).toContain("Employee");
    expect(hosted.html).toContain("Request Type");
    expect(hosted.html).toContain("Requested On");
    expect(hosted.html).not.toContain("Laptop");
    expect(hosted.html).toContain("17 Dec 2026");
    expect(hosted.html).not.toContain("performance issues");
    expect(hosted.html).toContain("Review request");
    expect(hosted.html).toContain(
      `<img src="https://hrms.example.com/brand/email/v1/service-request-submitted.png"`,
    );
    expect(mailAttachmentsFor("serviceRequestSubmitted", true)).toHaveLength(0);

    const local = renderMail(
      "serviceRequestSubmitted",
      {
        firstName: "Laxmi",
        employeeName: "Sindhu Gone",
        requestType: "IT Support",
        requestSubject: "SR-0001",
        requestedOn: "17 Dec 2026",
      },
      { ...defaultMailBrand(), name: "SCAMBUSTERR" },
      { assetBaseUrl: null },
    );
    expect(local.html).toContain(`cid:${SERVICE_REQUEST_SUBMITTED_ILLUSTRATION_CID}`);
    expect(local.html).toContain(`cid:${KAARYA_MARK_CID}`);

    let raw = "";
    const rt = nodemailer.createTransport({ streamTransport: true, buffer: true });
    await deliverMail(
      {
        config: { fromName: "Kaarya", fromEmail: "no-reply@kaarya.local" },
        transporter: {
          sendMail: async (opts: nodemailer.SendMailOptions) => {
            const info = (await rt.sendMail(opts)) as { message: Buffer };
            raw = info.message.toString("utf8");
            return info;
          },
        },
      } as never,
      { to: "laxmi@example.com", subject: local.subject, html: local.html },
      mailAttachmentsFor("serviceRequestSubmitted", local.useHostedImages),
      { includeBrandMark: !local.useHostedImages },
    );

    const imageHeaders = [...raw.matchAll(/Content-Type:\s*image\/png[\s\S]*?(?=\r?\n\r?\n)/g)].map(
      (m) => m[0],
    );
    expect(imageHeaders).toHaveLength(2);
    expect(imageHeaders[0]).toContain(`Content-ID: <${KAARYA_MARK_CID}>`);
    expect(imageHeaders[1]).toContain(
      `Content-ID: <${SERVICE_REQUEST_SUBMITTED_ILLUSTRATION_CID}>`,
    );
  });

  it("renders Comp-Off Approved & Rejected and Service Request Approved & Withdrawn with reused assets, and hosted/CID MIME", async () => {
    const cases = [
      {
        template: "compOffApproved" as const,
        vars: {
          firstName: "Dheeraj",
          workedOn: "12 Dec 2026",
          approvedCompOff: "0.5 days",
          approvedBy: "Laxmi",
          validUntil: "12 Mar 2027",
          ctaUrl: "https://hrms.example.com/scambusterr/time-leave?pane=comp-off",
        },
        expectedBadge: "LEAVE UPDATE",
        expectedHeading: "Comp-Off Request Approved",
        expectedPng: "leave-recorded.png",
        expectedCid: LEAVE_RECORDED_ILLUSTRATION_CID,
        expectedDetails: ["Worked On", "Approved Comp-Off", "Approved By", "Valid Until"],
      },
      {
        template: "compOffRejected" as const,
        vars: {
          firstName: "Dheeraj",
          workedOn: "8 Dec 2026",
          requestedCompOff: "1 day",
          rejectedBy: "Laxmi",
          reasonForRejection: "No prior <approval>",
          ctaUrl: "https://hrms.example.com/scambusterr/time-leave?pane=comp-off",
        },
        expectedBadge: "LEAVE UPDATE",
        expectedHeading: "Comp-Off Request Rejected",
        expectedPng: "leave-rejected.png",
        expectedCid: LEAVE_REJECTED_ILLUSTRATION_CID,
        expectedDetails: ["Worked On", "Requested Comp-Off", "Rejected By", "Reason for rejection"],
      },
      {
        template: "serviceRequestApproved" as const,
        vars: {
          firstName: "Dheeraj",
          requestType: "Employment verification letter",
          requestNumber: "REQ-2026-00039",
          requestStatus: "Approved",
          ctaUrl: "https://hrms.example.com/scambusterr/my-requests?id=sr-1",
        },
        expectedBadge: "SERVICE REQUEST",
        expectedHeading: "Service Request Approved",
        expectedPng: "leave-recorded.png",
        expectedCid: LEAVE_RECORDED_ILLUSTRATION_CID,
        expectedDetails: ["Request Type", "Request Number", "Status"],
      },
      {
        template: "serviceRequestRejected" as const,
        vars: {
          firstName: "Dheeraj",
          requestType: "Bonafide certificate",
          requestNumber: "REQ-2026-00041",
          requestSubject: "Visa <support>",
          requestStatus: "Rejected",
          reasonForRejection: "Missing <document>",
          ctaUrl: "https://hrms.example.com/scambusterr/my-requests?id=sr-5",
        },
        expectedBadge: "SERVICE REQUEST",
        expectedHeading: "Service Request Rejected",
        expectedPng: "leave-rejected.png",
        expectedCid: LEAVE_REJECTED_ILLUSTRATION_CID,
        expectedDetails: ["Request Type", "Request Number", "Status", "Reason for rejection"],
      },
      {
        template: "serviceRequestWithdrawn" as const,
        vars: {
          firstName: "Laxmi",
          employeeName: "Dheeraj Guntaka",
          requestType: "Bonafide certificate",
          requestNumber: "REQ-2026-00038",
          requestStatus: "Withdrawn",
          ctaUrl:
            "https://hrms.example.com/scambusterr/approvals?pane=service-requests&request=sr-2",
        },
        expectedBadge: "SERVICE REQUEST",
        expectedHeading: "Service Request Withdrawn",
        expectedPng: "service-request-submitted.png",
        expectedCid: SERVICE_REQUEST_SUBMITTED_ILLUSTRATION_CID,
        expectedDetails: ["Employee", "Request Type", "Request Number", "Status"],
      },
    ];

    for (const c of cases) {
      const hosted = renderMail(
        c.template,
        c.vars,
        { ...defaultMailBrand(), name: "SCAMBUSTERR" },
        { assetBaseUrl: "https://hrms.example.com" },
      );
      expect(hosted.useHostedImages, c.template).toBe(true);
      expect(hosted.html, c.template).toContain(c.expectedBadge);
      expect(hosted.html, c.template).toContain(c.expectedHeading);
      expect(hosted.html, c.template).toContain("email-hero-compact");
      expect(hosted.html, c.template).toContain(
        `<img src="https://hrms.example.com/brand/email/v1/${c.expectedPng}"`,
      );
      for (const label of c.expectedDetails) {
        expect(hosted.html, `${c.template}:${label}`).toContain(label);
      }
      expect(mailAttachmentsFor(c.template, true), c.template).toHaveLength(0);

      const local = renderMail(
        c.template,
        c.vars,
        { ...defaultMailBrand(), name: "SCAMBUSTERR" },
        { assetBaseUrl: null },
      );
      expect(local.html, c.template).toContain(`cid:${c.expectedCid}`);
      expect(local.html, c.template).toContain(`cid:${KAARYA_MARK_CID}`);

      let raw = "";
      const rt = nodemailer.createTransport({ streamTransport: true, buffer: true });
      await deliverMail(
        {
          config: { fromName: "Kaarya", fromEmail: "no-reply@kaarya.local" },
          transporter: {
            sendMail: async (opts: nodemailer.SendMailOptions) => {
              const info = (await rt.sendMail(opts)) as { message: Buffer };
              raw = info.message.toString("utf8");
              return info;
            },
          },
        } as never,
        { to: "test@example.com", subject: local.subject, html: local.html },
        mailAttachmentsFor(c.template, local.useHostedImages),
        { includeBrandMark: !local.useHostedImages },
      );

      const imageHeaders = [
        ...raw.matchAll(/Content-Type:\s*image\/png[\s\S]*?(?=\r?\n\r?\n)/g),
      ].map((m) => m[0]);
      expect(imageHeaders, c.template).toHaveLength(2);
      expect(imageHeaders[0], c.template).toContain(`Content-ID: <${KAARYA_MARK_CID}>`);
      expect(imageHeaders[1], c.template).toContain(`Content-ID: <${c.expectedCid}>`);
    }
  });
});

describe("request card emails", () => {
  it.each(["requestPending", "requestApproved", "requestRejected", "attendanceNotice"] as const)(
    "renders %s with escaped details and its illustration",
    (name) => {
      const vars = {
        subject: "Reimbursement Request",
        heading: "Reimbursement Request",
        employeeName: "Ravi <b>Kumar</b>",
        amountClaimed: "₹4,250.50",
        ctaUrl: "https://kaarya.example.test/alpha/reimbursement",
        ctaLabel: "Review",
      };
      const mail = renderMail(name, vars);
      expect(mail.subject).toBe("Reimbursement Request");
      expect(mail.html).toContain("₹4,250.50");
      expect(mail.html).toContain("Ravi &lt;b&gt;Kumar&lt;/b&gt;");
      expect(mail.html).not.toContain("<b>Kumar</b>");
      expect(mail.html).toContain("https://kaarya.example.test/alpha/reimbursement");
      const [art] = mailAttachmentsFor(name);
      expect(mail.html).toContain(`cid:${art!.cid}`);
      expect(mailAttachmentsFor(name, true)).toEqual([]);
    },
  );

  it("leaves the button out when there is nowhere to go", () => {
    const vars = { heading: "Missed Check-out Entered", ctaLabel: "Open Kaarya", ctaUrl: "" };
    expect(renderMail("attendanceNotice", vars).html).not.toContain("Open Kaarya");
  });
});
