import { once } from "node:events";
import type { AddressInfo } from "node:net";
import express, { type NextFunction, type Request, type Response } from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

type Row = { password: string } & Record<string, unknown>;

const { db, envSmtp, sent } = vi.hoisted(() => ({
  db: { row: null as Row | null },
  envSmtp: { value: null as object | null },
  sent: vi.fn(),
}));

vi.mock("nodemailer", () => ({ default: { createTransport: () => ({ sendMail: sent }) } }));
vi.mock("../../lib/instance-branding.js", async (original) => ({
  ...(await original<object>()),
  getInstanceColorScheme: async () => null,
  getInstanceName: async () => "Acme",
}));

vi.mock("../../lib/prisma.js", () => ({
  Prisma: {},
  prisma: {
    smtpSettings: {
      findUnique: async () => db.row,
      upsert: async (args: { update: Row; create: Row }) =>
        (db.row = db.row ? { ...db.row, ...args.update } : args.create),
    },
  },
}));
vi.mock("../notifications/smtp-from-env.js", () => ({ smtpFromEnvironment: () => envSmtp.value }));
vi.mock("../../middleware/auth.js", async (original) => {
  const pass = (_req: Request, _res: Response, next: NextFunction) => next();
  return {
    ...(await original<object>()),
    requireAuth: pass,
    requireSuperadmin: pass,
    requireInstancePanel: () => pass,
  };
});

const { default: instanceRouter } = await import("./instance.routes.js");
const { getSmtpConfig, missingSmtpMessage, sendMail, sendSmtpTestMail } =
  await import("../notifications/mailer.js");
const { decryptSecret } = await import("../../lib/crypto.js");

const server = express().use(express.json(), instanceRouter).listen(0, "127.0.0.1");
const settings = {
  host: "smtp.example.com",
  port: 587,
  username: "apikey",
  fromEmail: "no-reply@example.com",
  fromName: "Kaarya",
};
const storedRow = (password: string): Row => ({ id: 1, ...settings, password });
const unreadable = `v1.${"00".repeat(12)}.${"00".repeat(16)}.abcd`;
const smtpUrl = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}/smtp`;
const save = (body: object) =>
  fetch(smtpUrl(), {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...settings, ...body }),
  });

beforeAll(async () => {
  if (!server.listening) await once(server, "listening");
});
afterAll(() => server.close());

describe("saved email password", () => {
  beforeEach(() => {
    db.row = null;
  });

  it("is stored encrypted, never returned, and readable by the mailer", async () => {
    const res = await save({ password: "test-password" });

    expect(res.status).toBe(200);
    expect(await res.text()).not.toContain("test-password");
    expect(db.row!.password).toMatch(/^v1\./);
    expect((await getSmtpConfig())?.password).toBe("test-password");
  });

  it("keeps working when it was saved before encryption, and is encrypted on the next save", async () => {
    db.row = storedRow("old-plain");
    expect((await getSmtpConfig())?.password).toBe("old-plain");

    await save({ host: "smtp2.example.com" });

    expect(db.row.password).toMatch(/^v1\./);
    expect(decryptSecret(db.row.password)).toBe("old-plain");
  });

  it("survives a save that leaves the password blank", async () => {
    await save({ password: "test-password" });
    await save({ fromName: "Acme" });

    expect((await getSmtpConfig())?.password).toBe("test-password");
  });

  it("asks for the password again when this server cannot decrypt it", async () => {
    db.row = storedRow(unreadable);

    expect((await getSmtpConfig())?.password).toBe("");
    expect((await save({})).status).toBe(400);
  });

  it("is not ready while the password cannot be decrypted, but keeps the other fields", async () => {
    db.row = storedRow(unreadable);
    const { data } = (await (await fetch(smtpUrl())).json()) as { data: object };

    expect(data).toMatchObject({ ...settings, configured: false, passwordSet: false });
    expect(await missingSmtpMessage()).toMatch(/password again/);
    await expect(sendMail("a@example.com", "smtpTest", {})).rejects.toThrow(/password again/);
    expect(sent).not.toHaveBeenCalled();

    await save({ password: "new-password" });
    expect(await missingSmtpMessage()).toBeNull();
  });
});

describe("test email", () => {
  beforeEach(() => {
    sent.mockReset();
    envSmtp.value = null;
    db.row = null;
  });

  it("is sent through a server that needs no sign-in, such as Mailpit", async () => {
    envSmtp.value = { ...settings, host: "localhost", port: 1025, username: "", password: "" };

    await sendSmtpTestMail("owner@example.com");

    expect(sent).toHaveBeenCalledOnce();
    expect(await missingSmtpMessage()).toBeNull();
  });

  it("still asks for the password when there is a username", async () => {
    await expect(sendSmtpTestMail("owner@example.com", settings)).rejects.toThrow(/password/);
  });
});
