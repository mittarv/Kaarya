import type { Request, Response, Router } from "express";
import { describe, expect, it, vi } from "vitest";

// Validation must reject before any query, so a database that throws on use proves it.
vi.mock("../../lib/prisma.js", () => {
  const unreachable: unknown = new Proxy(
    {},
    {
      get: () => {
        throw new Error("database should not be reached");
      },
    },
  );
  return { Prisma: {}, prisma: unreachable };
});

import { JOINING_DATE_REQUIRED_MESSAGE } from "../../lib/date-only.js";
import workspaceRouter from "../organization/workspace.routes.js";
import employeesRouter from "./employees.routes.js";

type Layer = {
  route?: {
    path: string;
    methods: Record<string, boolean>;
    stack: Array<{ handle: (req: Request, res: Response) => unknown }>;
  };
};

/** The route's own handler, past the auth and permission middleware. */
const handlerFor = (router: Router, path: string) => {
  const layer = (router.stack as Layer[]).find(
    (row) => row.route?.path === path && row.route.methods.post,
  );
  const stack = layer?.route?.stack ?? [];
  return stack[stack.length - 1]!.handle;
};

const call = async (router: Router, path: string, body: Record<string, unknown>) => {
  const res = {
    statusCode: 200,
    body: null as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  await handlerFor(router, path)(
    { body, organizationId: "o1", membershipId: "m1" } as never,
    res as never,
  );
  return res;
};

const invite = {
  email: "ravi@example.com",
  firstName: "Ravi",
  employeeNumber: "EMP-0001",
  departmentId: "d1",
  designationId: "j1",
};

describe("joining date at onboarding", () => {
  it.each([
    ["missing", {}],
    ["empty", { joinedOn: "" }],
    ["not a real date", { joinedOn: "2026-02-31" }],
  ])("rejects an invite with the joining date %s", async (_label, extra) => {
    const res = await call(employeesRouter, "/invite", { ...invite, ...extra });
    expect(res.statusCode).toBe(400);
    expect(res.body).toMatchObject({ success: false, message: JOINING_DATE_REQUIRED_MESSAGE });
  });

  it("keeps the existing message for other missing fields", async () => {
    const res = await call(employeesRouter, "/invite", { joinedOn: "2026-10-01" });
    expect(res.statusCode).toBe(400);
    expect(res.body).toMatchObject({
      message: "Email, first name, employee ID, department, and job title are required.",
    });
  });

  it("rejects self-onboarding without a joining date", async () => {
    const res = await call(workspaceRouter, "/me/employment", { designationId: "j1" });
    expect(res.statusCode).toBe(400);
    expect(res.body).toMatchObject({ message: JOINING_DATE_REQUIRED_MESSAGE });
  });
});
