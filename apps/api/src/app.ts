import path from "node:path";
import cookieParser from "cookie-parser";
import cors from "cors";
import express, { type Express, Router } from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import { env } from "./config/env.js";
import { logger } from "./lib/logger.js";
import { getLogoStorage } from "./lib/storage/create-logo-storage.js";
import { isMissingStorageObject, readStoredUpload } from "./lib/storage/create-blob-storage.js";
import { BRAND_LOGO_ROUTE, isBrandLogoKey } from "./lib/storage/logo-keys.js";
import { LOGO_MAX_BYTES } from "./lib/storage/logo-mime.js";
import { errorHandler, notFoundHandler } from "./middleware/error.js";
import catalogRouter from "./modules/catalog/catalog.routes.js";
import employeesRouter from "./modules/employees/employees.routes.js";
import { healthRouter } from "./modules/health/health.router.js";
import eventsRouter from "./modules/identity/events.routes.js";
import identityRouter from "./modules/identity/identity.routes.js";
import inviteRouter from "./modules/identity/invite.routes.js";
import instanceRouter from "./modules/instance/instance.routes.js";
import staffRouter from "./modules/instance/staff.routes.js";
import accessRouter from "./modules/organization/access.routes.js";
import auditRouter from "./modules/organization/audit.routes.js";
import companyRouter from "./modules/organization/company.routes.js";
import dashboardRouter from "./modules/organization/dashboard.routes.js";
import departmentRouter from "./modules/organization/department.routes.js";
import platformDepartmentsRouter from "./modules/organization/platform-departments.routes.js";
import platformStructureRouter from "./modules/organization/platform-structure.routes.js";
import jobRoleRouter from "./modules/organization/job-role.routes.js";
import { createBillablesRelay } from "./modules/payroll/billables-relay.routes.js";
import { relayPath } from "./modules/payroll/billables-handoff.js";
import billablesAdminRouter from "./modules/payroll/billables-admin.routes.js";
import organizationRouter from "./modules/organization/organization.routes.js";
import setupProgressRouter from "./modules/organization/setup-progress.routes.js";
import fieldSensitivityRouter from "./modules/organization/field-sensitivity.routes.js";
import policiesRouter from "./modules/organization/policies.routes.js";
import holidayCalendarRouter from "./modules/instance/holiday-calendar/holiday-calendar.routes.js";
import handbookPolicyRouter from "./modules/instance/handbook-policy/handbook-policy.routes.js";
import employeeTypeRouter from "./modules/organization/employee-type.routes.js";
import leaveAllowanceRouter from "./modules/organization/leave-allowance.routes.js";
import leaveRouter from "./modules/leave/leave.routes.js";
import leaveByEmailRouter from "./modules/leave/leave-by-email.routes.js";
import compOffRouter from "./modules/leave/comp-off.routes.js";
import attendanceRouter from "./modules/attendance/attendance.routes.js";
import approvalsRouter from "./modules/approvals/approvals.routes.js";
import notificationsRouter from "./modules/notifications/notifications.routes.js";
import companyPoliciesRouter from "./modules/knowledge/company-policies.routes.js";
import announcementsRouter from "./modules/knowledge/announcements.routes.js";
import orgChartRouter from "./modules/knowledge/org-chart.routes.js";
import orgHolidayCalendarsRouter from "./modules/organization/org-holiday-calendars.routes.js";
import { exitRouter } from "./modules/exit/exit.routes.js";
import workspaceRouter from "./modules/organization/workspace.routes.js";
import payrollRouter from "./modules/payroll/payroll.routes.js";
import meCompensationRouter from "./modules/payroll/me-compensation.routes.js";
import meReimbursementRouter from "./modules/payroll/me-reimbursement.routes.js";
import mePayslipRouter from "./modules/payroll/me-payslip.routes.js";
import meForm16Router from "./modules/payroll/me-form16.routes.js";
import meRewardsRouter from "./modules/rewards/me-rewards.routes.js";
import rewardsRouter from "./modules/rewards/rewards.routes.js";
import admsRouter from "./modules/attendance/biometric/adms.routes.js";
import { employeeRequestsRouter } from "./modules/employees/employee-requests.routes.js";
import setupRouter from "./modules/setup/setup.routes.js";
import costCenterRouter from "./modules/centers/cost-center.routes.js";
import revenueCenterRouter from "./modules/centers/revenue-center.routes.js";
import legalEntityRouter from "./modules/statutory/legal-entity.routes.js";
import schemeRouter from "./modules/statutory/scheme.routes.js";
import filingRouter from "./modules/statutory/filing.routes.js";
import trackerRouter from "./modules/tracker/tracker.routes.js";

const legacyPublicLogoObjectKey = (requestPath: string): string | null => {
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(requestPath);
  } catch {
    return null;
  }

  if (decodedPath.includes("\\")) return null;
  const segments = decodedPath.split("/").filter(Boolean);
  if (segments.some((segment) => segment === "." || segment === "..")) return null;

  const imageFile = /^(?:logo|avatar)\.(?:png|jpg|webp|svg)$/i;
  const isOrgLogo =
    segments.length === 3 &&
    segments[0] === "orgs" &&
    segments[1].length > 0 &&
    /^logo\.(?:png|jpg|webp|svg)$/i.test(segments[2]);
  const isCompanyLogo =
    segments.length === 5 &&
    segments[0] === "orgs" &&
    segments[1].length > 0 &&
    segments[2] === "companies" &&
    segments[3].length > 0 &&
    /^logo\.(?:png|jpg|webp|svg)$/i.test(segments[4]);
  const isUserAvatar =
    segments.length === 3 &&
    segments[0] === "users" &&
    segments[1].length > 0 &&
    /^avatar\.(?:png|jpg|webp|svg)$/i.test(segments[2]);

  if (!imageFile.test(segments.at(-1) ?? "") || !(isOrgLogo || isCompanyLogo || isUserAvatar)) {
    return null;
  }
  return segments.join("/");
};

export function createApp(): Express {
  const app = express();
  app.set("etag", false);

  app.disable("x-powered-by");
  app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
  const corsOrigins = new Set(
    [env.WEB_APP_URL, env.SUPERADMIN_APP_URL].map((value) => {
      try {
        return new URL(value).origin;
      } catch {
        return value;
      }
    }),
  );
  if (env.nodeEnv !== "production") {
    corsOrigins.add("http://localhost:3000");
    corsOrigins.add("http://127.0.0.1:3000");
    corsOrigins.add("http://localhost:3001");
    corsOrigins.add("http://127.0.0.1:3001");
  }
  app.use(
    cors({
      origin: [...corsOrigins],
      credentials: true,
      exposedHeaders: ["Content-Disposition"],
    }),
  );
  // ADMS Biometric machine push protocol uses plain text bodies (exempt from JSON parsing)
  app.use("/iclock", express.text({ type: "*/*", limit: "5mb" }), admsRouter);

  app.use(express.json({ limit: "3mb" }));
  app.use(cookieParser());
  // Callback URLs contain single-use provider codes. Keep relay traffic out of request logs.
  if (process.env.BILLABLES_HOST_RELAY === "true") {
    const secret = process.env.BILLABLES_PARTNER_SECRET;
    if (secret) app.use(relayPath, createBillablesRelay(secret));
    else
      app.use(relayPath, (_req, res) =>
        res
          .set("Cache-Control", "no-store")
          .status(503)
          .send("Hosted Billables authorization is awaiting activation."),
      );
  }
  app.use(pinoHttp({ logger }));
  // Branding images are public. Restrict this route to logo keys before reading storage.
  app.get(`${BRAND_LOGO_ROUTE}/{*objectKey}`, async (req, res) => {
    const key = req.params.objectKey?.join("/") ?? "";
    if (!isBrandLogoKey(key)) {
      res.sendStatus(404);
      return;
    }
    try {
      const buffer = await readStoredUpload(key);
      if (buffer.length > LOGO_MAX_BYTES) {
        res.sendStatus(404);
        return;
      }
      res.set("Cache-Control", "public, max-age=300");
      res.set("Content-Security-Policy", "default-src 'none'; sandbox");
      res.type(path.posix.extname(key)).send(buffer);
    } catch (error) {
      if (!isMissingStorageObject(error)) throw error;
      res.sendStatus(404);
    }
  });

  const storageConfig = env.storage;
  const logoStorage = getLogoStorage();
  if (
    storageConfig.driver === "local" &&
    logoStorage.servesUploadsLocally() &&
    logoStorage.localUploadsRoot
  ) {
    app.use(
      "/uploads",
      (req, res, next) => {
        let p = req.path;
        try {
          p = decodeURIComponent(req.path);
        } catch {
          // malformed uri
        }
        const normalized = p.replace(/\\/g, "/");
        if (
          normalized.includes("/tax-documents") ||
          normalized.includes("/employees/") ||
          normalized.includes("/comp-off/") ||
          normalized.includes("/reimbursement/") ||
          normalized.includes("/employee-requests/") ||
          normalized.includes("/company-policies/") ||
          normalized.includes("/handbook-policies/") ||
          normalized.includes("/announcements/")
        ) {
          res.status(404).end();
          return;
        }
        next();
      },
      express.static(logoStorage.localUploadsRoot),
    );
  } else if (storageConfig.driver === "s3") {
    // Older organization records can still contain local /uploads URLs. Keep
    // those public logo/avatar URLs working when storage has moved to S3.
    app.use("/uploads", (req, res) => {
      const objectKey = legacyPublicLogoObjectKey(req.path);
      if (!objectKey) {
        res.status(404).end();
        return;
      }

      const publicUrl = new URL(
        objectKey.split("/").map(encodeURIComponent).join("/"),
        `${storageConfig.publicUrlBase.replace(/\/+$/, "")}/`,
      );
      const query = req.originalUrl.includes("?")
        ? req.originalUrl.slice(req.originalUrl.indexOf("?") + 1)
        : "";
      publicUrl.search = query;
      res.redirect(302, publicUrl.toString());
    });
  }

  const v1: Router = Router();
  v1.use("/health", healthRouter);
  app.use("/api/v1", v1);

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", service: "hrms-api" });
  });

  app.use("/api/catalog", catalogRouter);
  app.use("/api/setup", setupRouter);
  app.use("/api/auth", identityRouter);
  app.use("/api/events", eventsRouter);
  app.use("/api/invites", inviteRouter);
  app.use("/api/platform/staff", staffRouter);
  app.use("/api/platform", instanceRouter);
  app.use("/api/platform/billables", billablesAdminRouter);
  app.use("/api/platform/organizations", organizationRouter);
  app.use("/api/platform/departments", platformDepartmentsRouter);
  app.use("/api/platform/structure", platformStructureRouter);
  app.use("/api/platform/holiday-calendars", holidayCalendarRouter);
  app.use("/api/platform/handbook-policies", handbookPolicyRouter);
  app.use("/api/org/employees", employeesRouter);
  app.use("/api/org/tracker", trackerRouter);
  app.use("/api/org/companies", companyRouter);
  app.use("/api/org/departments", departmentRouter);
  app.use("/api/org/cost-centers", costCenterRouter);
  app.use("/api/org/revenue-centers", revenueCenterRouter);
  app.use("/api/org/legal-entities", legalEntityRouter);
  app.use("/api/org/statutory-schemes", schemeRouter);
  app.use("/api/org/filings", filingRouter);
  app.use("/api/org/job-roles", jobRoleRouter);
  app.use("/api/org/access-roles", accessRouter);
  app.use("/api/org/setup-progress", setupProgressRouter);
  app.use("/api/org/field-sensitivity", fieldSensitivityRouter);
  app.use("/api/org/policies", policiesRouter);
  app.use("/api/org/company-policies", companyPoliciesRouter);
  app.use("/api/org/announcements", announcementsRouter);
  app.use("/api/org/org-chart", orgChartRouter);
  app.use("/api/org/leave/comp-off", compOffRouter);
  app.use("/api/org/leave", leaveRouter);
  app.use("/api/org/leave-by-email", leaveByEmailRouter);
  app.use("/api/org/attendance", attendanceRouter);
  app.use("/api/org/approvals", approvalsRouter);
  app.use("/api/org/notifications", notificationsRouter);
  app.use("/api/org/holiday-calendars", orgHolidayCalendarsRouter);
  app.use("/api/org/employee-types", employeeTypeRouter);
  app.use("/api/org/leave-allowances", leaveAllowanceRouter);
  app.use("/api/org/exit", exitRouter);
  app.use("/api/org/audit-logs", auditRouter);
  app.use("/api/org/dashboard", dashboardRouter);
  app.use("/api/org/payroll", payrollRouter);
  app.use("/api/org/me/compensation", meCompensationRouter);
  app.use("/api/org/me/reimbursement-claims", meReimbursementRouter);
  app.use("/api/org/me/payslips", mePayslipRouter);
  app.use("/api/org/me/form16", meForm16Router);
  app.use("/api/org/rewards", rewardsRouter);
  app.use("/api/org/me/rewards", meRewardsRouter);
  app.use("/api/org/my-requests", employeeRequestsRouter);
  app.use("/api/org", workspaceRouter);

  app.use(notFoundHandler);
  app.use(
    (error: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
      if (res.headersSent) {
        next(error);
        return;
      }
      if (error && typeof error === "object" && "status" in error && "message" in error) {
        const status = Number((error as { status: number }).status) || 500;
        const message =
          status >= 500
            ? "Something went wrong. Please try again."
            : String((error as { message: string }).message);
        const code = "code" in error ? String((error as { code: string }).code) : undefined;
        res.status(status).json({ success: false, code, message });
        return;
      }
      errorHandler(error, req, res, next);
    },
  );

  return app;
}
