import { randomUUID } from "node:crypto";
import express, { type ErrorRequestHandler } from "express";
import cookieParser from "cookie-parser";
import { createBillablesRelay } from "./billables-relay.routes.js";
import { partnerEntity, relayPath } from "./billables-handoff.js";
import { once } from "node:events";
import { expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import { ensureInstance } from "../../lib/instance-identity.js";
import { prisma } from "../../lib/prisma.js";
import { signAuthToken } from "../../lib/jwt.js";
import { seedOrgRoles } from "../../lib/permissions.js";
import { loadBillablesPayouts, saveBillablesPayout } from "./billables-payroll.js";
import { deleteRun } from "./payroll-run.service.js";
import { pollBillables } from "./billables-sync.js";

// Opt-in integration fixture. Use a migrated, disposable local MySQL database.
it.skipIf(process.env.BILLABLES_LOCAL_FLOW !== "1")(
  "links, syncs, scopes, updates, deletes and disconnects through the Kaarya API",
  async () => {
    const url = new URL(process.env.DATABASE_URL!);
    expect(["localhost", "127.0.0.1"]).toContain(url.hostname);
    const instance = await ensureInstance();
    const tag = randomUUID();
    const org = await prisma.organization.create({
      data: { name: tag, slug: tag, subdomain: tag },
    });
    const other = await prisma.organization.create({
      data: { name: "other-" + tag, slug: "other-" + tag, subdomain: "other-" + tag },
    });
    const server = createApp().listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing fixture port");
    const origin = "https://installation.example";
    const relayApp = express();
    relayApp.use(cookieParser(), express.json());
    relayApp.use(relayPath, createBillablesRelay("host-only-fixture"));
    const handleError: ErrorRequestHandler = (err, _req, res, _next) => {
      res.sendStatus(err.status ?? 500);
    };
    relayApp.use(handleError);
    const relayServer = relayApp.listen(0, "127.0.0.1");
    await once(relayServer, "listening");
    const relayAddress = relayServer.address();
    if (!relayAddress || typeof relayAddress === "string") throw new Error("Missing relay port");
    const relayOrigin = `http://127.0.0.1:${relayAddress.port}`;
    const localFetch = fetch;
    const users: string[] = [];
    async function session(firstName: string, isPlatformSuperadmin: boolean, roleSlug?: string) {
      const user = await prisma.user.create({
        data: {
          firstName,
          lastName: "Fixture",
          email: `${firstName}-${tag}@example.com`,
          isPlatformSuperadmin,
        },
      });
      users.push(user.id);
      if (roleSlug)
        await prisma.membership.create({
          data: { organizationId: org.id, userId: user.id, roleSlug },
        });
      return {
        email: user.email,
        token: signAuthToken({
          sub: user.id,
          email: user.email,
          tokenVersion: user.tokenVersion,
          isPlatformSuperadmin,
        }),
      };
    }
    async function request(
      path: string,
      token: string,
      body?: object,
      organizationId = org.id,
      method = body ? "POST" : "GET",
    ) {
      return localFetch(`http://127.0.0.1:${typeof address === "object" && address?.port}${path}`, {
        method,
        headers: {
          origin,
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          "x-organization-id": organizationId,
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    }
    try {
      await seedOrgRoles(prisma, org.id);
      const admin = await session("platform", true);
      const otherAdmin = await session("another", true);
      const employee = await session("employee", false, "user");
      const finance = await session("finance", false, "org_admin");
      const providerOrg = { id: randomUUID(), org_name: "Fixture" };
      const credentials = { clientId: randomUUID(), apiKey: "k".repeat(43) };
      const permissions = ["reimbursements.read"];
      let state = "";
      const now = new Date().toISOString();
      const claim = {
        id: randomUUID(),
        employeeEmail: employee.email.toUpperCase(),
        title: "Taxi",
        amount: 25,
        expenseDate: "2026-12-16",
        currency: "INR",
        status: "Pending",
        category: null,
        description: null,
        projectApprovalStatus: null,
        financeApprovalStatus: null,
        payoutStatus: null,
        createdAt: now,
        updatedAt: now,
        deleted: false,
      };
      const unmatched = {
        ...claim,
        id: randomUUID(),
        employeeEmail: null,
        employeeName: "Billables employee",
        expenseDate: "2099-01-01",
      };
      const outsideEntity = { ...claim, id: randomUUID(), employeeEmail: "outside@example.com" };
      const pages = [
        { changes: [claim, unmatched, outsideEntity], nextCursor: "1", hasMore: true },
        { changes: [{ ...claim, status: "Paid" }], nextCursor: "2", hasMore: false },
        {
          changes: [{ id: claim.id, deleted: true, updatedAt: now }],
          nextCursor: "3",
          hasMore: false,
        },
      ];
      vi.stubEnv("BILLABLES_RELAY_ORIGIN", relayOrigin);
      vi.stubEnv("BILLABLES_API_ORIGIN", "https://billables.example.test");
      vi.stubEnv("BILLABLES_PARTNER_SECRET", "");
      vi.stubGlobal("fetch", async (input: string, init: RequestInit) => {
        if (new URL(input).origin === relayOrigin) return localFetch(input, init);
        const path = new URL(input).pathname;
        if (path.endsWith("/authorize")) {
          state = JSON.parse(String(init.body)).state;
          return Response.json({ authorizationUrl: "https://example.com/consent#link=fixture" });
        }
        if (path.endsWith("/token"))
          return Response.json({
            organization: providerOrg,
            partnerOrganizationId: partnerEntity(origin, instance.id),
            credentials,
            permissions,
          });
        if (path.endsWith("/connection"))
          return Response.json({
            organization: providerOrg,
            partnerOrgId: partnerEntity(origin, instance.id),
            permissions,
            scope: "organization",
            projects: null,
          });
        if (path.endsWith("/claims")) return Response.json(pages.shift());
        if (path.endsWith("/revoke")) return new Response(null, { status: 401 });
        throw new Error("Unexpected fixture request");
      });
      const connect = `/api/platform/billables/${org.id}/connect`;
      const callback = "/api/platform/billables/callback";
      expect((await request(connect, employee.token, {})).status).toBe(403);
      async function consent(denied = false) {
        const begun = await request(connect, admin.token, {});
        expect(begun.status).toBe(200);
        const { action, fields } = await begun.json();
        const started = await localFetch(action, {
          method: "POST",
          headers: { origin },
          body: new URLSearchParams(fields),
          redirect: "manual",
        });
        expect(started.status).toBe(303);
        expect(started.headers.get("location")).toBe("https://example.com/consent#link=fixture");
        const cookie = started.headers.getSetCookie()[0].split(";")[0];
        const query = new URLSearchParams(
          denied ? { state, error: "access_denied" } : { state, code: "c".repeat(43) },
        );
        const completed = await localFetch(relayOrigin + relayPath + "/callback?" + query, {
          headers: { cookie },
          redirect: "manual",
        });
        expect(completed.status).toBe(303);
        const target = new URL(completed.headers.get("location")!);
        expect(target.origin).toBe(origin);
        return Object.fromEntries(new URLSearchParams(target.hash.slice(1)));
      }
      const denial = await consent(true);
      expect((await request(callback, admin.token, denial)).status).toBe(400);
      const grant = await consent();
      expect(grant.ticket).toBeTruthy();
      const wrongVerifier = await localFetch(relayOrigin + relayPath + "/redeem", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...grant,
          origin,
          organizationId: org.id,
          verifier: "x".repeat(43),
        }),
      });
      expect(wrongVerifier.status).toBe(400);
      expect((await request(callback, otherAdmin.token, grant)).status).toBe(400);
      expect((await request(callback, admin.token, grant)).status).toBe(200);
      expect((await request(callback, admin.token, grant)).status).toBe(400);
      const sharedPath = "/api/platform/billables/shared";
      expect((await request(sharedPath, employee.token)).status).toBe(403);
      expect(await (await request(sharedPath, admin.token)).json()).toMatchObject({
        connected: true,
      });
      expect(await pollBillables(instance.id)).toBe(true);
      expect(await pollBillables(instance.id, true)).toBe(false);
      const base = "/api/org/payroll/billables";
      const mine = base + "/me?page=1&size=20";
      const all = base + "/finance?page=1&size=20";
      expect(await (await request(mine, employee.token)).json()).toMatchObject({
        total: 1,
        claims: [{ id: claim.id, status: "Paid" }],
      });
      expect(await (await request(all, finance.token)).json()).toMatchObject({
        total: 1,
        claims: [{ id: claim.id }],
      });
      const membership = await prisma.membership.findFirstOrThrow({
        where: { organizationId: org.id, user: { email: employee.email } },
      });
      await seedOrgRoles(prisma, other.id);
      await prisma.organizationModule.create({
        data: { organizationId: other.id, moduleId: "reimbursements" },
      });
      await prisma.reimbursementSettings.create({
        data: { entityId: other.id, source: "billables" },
      });
      const formerMembership = await prisma.membership.create({
        data: {
          organizationId: other.id,
          userId: membership.userId,
          roleSlug: "user",
          isEmployed: true,
          employmentStatus: "exited",
        },
      });
      await prisma.reimbursementCategory.create({
        data: {
          entityId: org.id,
          name: "Billables Reimbursement",
          nameKey: "billables:payroll",
          taxable: false,
        },
      });
      const syncedClaim = { organizationId: instance.id, externalId: claim.id };
      const approve = async (status: string) => {
        await prisma.billablesClaim.update({
          where: { organizationId_externalId: syncedClaim },
          data: { details: { ...claim, status } },
        });
      };
      await approve("Approved for Payment");
      const filtered = mine + "&status=Approved%20for%20Payment&q=Taxi";
      expect(await (await request(filtered, employee.token)).json()).toMatchObject({ total: 1 });
      const loadPayouts = () =>
        loadBillablesPayouts(
          prisma,
          org.id,
          [{ id: membership.id, user: { email: employee.email } }],
          [],
          "2026-12-31",
        );
      const [payout] = (await loadPayouts()).payouts;
      expect(payout).toMatchObject({ amountApproved: claim.amount, category: { taxable: false } });
      await prisma.membership.update({
        where: { id: formerMembership.id },
        data: { employmentStatus: "active" },
      });
      expect(await loadPayouts()).toEqual({
        payouts: [],
        ambiguousMemberIds: new Set([membership.id]),
      });
      await prisma.membership.delete({ where: { id: formerMembership.id } });

      const run = await prisma.payrollRun.create({
        data: {
          entityId: org.id,
          periodYear: 2026,
          periodMonth: 12,
          periodStart: new Date("2026-12-01"),
          periodEnd: new Date("2026-12-31"),
          currency: "INR",
          excluded: [],
          calculatedAt: new Date(),
          createdByUserId: users[0],
        },
      });
      const slip = await prisma.payslip.create({
        data: {
          runId: run.id,
          entityId: org.id,
          membershipId: membership.id,
          status: "draft",
          currency: "INR",
          daysInPeriod: 31,
          employedDays: 31,
          unpaidLeaveDays: 0,
          paidDays: 31,
          monthlyCtc: 0,
          grossEarnings: 0,
          totalDeductions: 0,
          reimbursementTotal: claim.amount,
          employerContributions: 0,
          lopAmount: 0,
          netPay: claim.amount,
          employee: {},
          notes: [],
          calculatedAt: new Date(),
        },
      });
      await saveBillablesPayout(prisma, org.id, payout);
      await prisma.reimbursementClaim.update({
        where: { id: payout.id },
        data: { status: "queued_for_payroll", payrollRecordId: slip.id, payrollCycleId: run.id },
      });

      // Billables may change a claim after payroll paid it. The payment stays as published.
      const setPaid = async (paid: boolean) => {
        await prisma.payslip.update({
          where: { id: slip.id },
          data: { status: paid ? "published" : "draft" },
        });
        await prisma.reimbursementClaim.update({
          where: { id: payout.id },
          data: { status: paid ? "paid" : "queued_for_payroll" },
        });
      };
      const sync = (employeeEmail: string, currency: string) =>
        prisma.billablesClaim.update({
          where: { organizationId_externalId: syncedClaim },
          data: { employeeEmail, details: { ...claim, employeeEmail, currency } },
        });
      await setPaid(true);
      await sync(employee.email.toLowerCase(), "USD");
      expect(await (await request(mine, employee.token)).json()).toMatchObject({
        claims: [
          { currency: "USD", paid: { amount: 25, currency: "INR", period: "December 2026" } },
        ],
      });
      await sync(finance.email.toLowerCase(), "INR");
      expect(await (await request(mine, finance.token)).json()).toMatchObject({
        claims: [{ id: claim.id, paid: null }],
      });
      await sync(employee.email.toLowerCase(), "INR");
      await setPaid(false);

      await approve("Rejected");
      expect((await loadPayouts()).payouts).toEqual([]);
      await prisma.$transaction((tx) => deleteRun(tx, run, users[0]));
      expect(
        await prisma.reimbursementClaim.findUnique({ where: { id: payout.id } }),
      ).toMatchObject({ status: "withdrawn", billablesPayoutKey: null, payrollRecordId: null });

      const legacyClaim = { ...claim, id: randomUUID(), title: "Legacy claim" };
      await prisma.billablesConnection.create({
        data: {
          organizationId: org.id,
          legacyEntityId: org.id,
          providerOrgId: randomUUID(),
          clientId: randomUUID(),
          apiKeyCipher: "unused",
          claims: {
            create: {
              externalId: legacyClaim.id,
              employeeEmail: employee.email,
              expenseDate: legacyClaim.expenseDate,
              details: legacyClaim,
            },
          },
        },
      });
      expect(
        await (await request(sharedPath + "?entityId=" + org.id, admin.token)).json(),
      ).toMatchObject({
        connected: true,
        entityConnected: true,
      });
      expect(await (await request(mine, employee.token)).json()).toMatchObject({
        total: 1,
        claims: [{ id: legacyClaim.id }],
      });
      const updateProvider = (reimbursementSource: "billables" | "in_house") =>
        request(
          "/api/platform/organizations/" + org.id,
          admin.token,
          {
            moduleIds: ["reimbursements"],
            reimbursementSource,
          },
          org.id,
          "PATCH",
        );
      expect((await updateProvider("billables")).status).toBe(200);
      await prisma.billablesConnection.delete({ where: { organizationId: org.id } });
      expect((await request(all, employee.token)).status).toBe(403);
      expect((await request(mine, employee.token, undefined, other.id)).status).toBe(403);
      await pollBillables(instance.id);
      expect(await (await request(mine, employee.token)).json()).toMatchObject({ total: 0 });
      const disconnect = "/api/platform/billables/shared/disconnect";
      const rejected = await request(disconnect, admin.token, {});
      expect(rejected.status).toBe(409);
      expect(
        await prisma.billablesConnection.count({ where: { organizationId: instance.id } }),
      ).toBe(1);
      expect((await request(disconnect, admin.token, { confirmLocalReset: true })).ok).toBe(true);
      expect(await prisma.billablesClaim.count({ where: { organizationId: instance.id } })).toBe(0);
      expect(
        await prisma.reimbursementSettings.findUnique({ where: { entityId: org.id } }),
      ).toMatchObject({ source: "billables" });
      expect(
        await (await request(sharedPath + "?entityId=" + org.id, admin.token)).json(),
      ).toMatchObject({
        connected: false,
        entityConnected: false,
      });
      expect((await updateProvider("billables")).status).toBe(200);
      expect((await updateProvider("in_house")).status).toBe(200);
      expect((await updateProvider("billables")).status).toBe(409);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      relayServer.closeAllConnections();
      await new Promise<void>((resolve) => relayServer.close(() => resolve()));
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await prisma.billablesConnection.deleteMany({ where: { organizationId: instance.id } });
      await prisma.billablesGrant.deleteMany({ where: { organizationId: instance.id } });
      await prisma.reimbursementClaim.deleteMany({ where: { entityId: org.id } });

      await prisma.organization.deleteMany({ where: { id: { in: [org.id, other.id] } } });
      await prisma.user.deleteMany({ where: { id: { in: users } } });
    }
  },
  30000,
);
