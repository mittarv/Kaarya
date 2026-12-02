import { beforeEach, describe, expect, it, vi } from "vitest";

const mailauthMocks = vi.hoisted(() => ({
  authenticate: vi.fn(),
}));

vi.mock("mailauth", () => ({
  authenticate: mailauthMocks.authenticate,
}));

import { verifyLeaveEmailAuth } from "./leave-by-email.auth.js";

describe("verifyLeaveEmailAuth", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("passes when DMARC passes in IMAP mode (without smtpContext)", async () => {
    mailauthMocks.authenticate.mockResolvedValue({
      dmarc: { status: { result: "pass" } },
      spf: { status: { result: "temperror" } },
      dkim: { results: [] },
    });

    await expect(verifyLeaveEmailAuth(Buffer.from("raw"))).resolves.toEqual({ ok: true });
    expect(mailauthMocks.authenticate).toHaveBeenCalledWith(Buffer.from("raw"), {
      disableBimi: true,
    });
  });

  it("ignores SPF temperror when smtpContext is omitted (IMAP mode)", async () => {
    mailauthMocks.authenticate.mockResolvedValue({
      dmarc: { status: { result: "none" } },
      spf: { status: { result: "temperror" } },
      dkim: { results: [{ status: { result: "pass", aligned: "example.com" } }] },
    });

    await expect(verifyLeaveEmailAuth(Buffer.from("raw"))).resolves.toEqual({ ok: true });
  });

  it("returns temporaryError when SPF temperror occurs with smtpContext", async () => {
    mailauthMocks.authenticate.mockResolvedValue({
      dmarc: { status: { result: "none" } },
      spf: { status: { result: "temperror" } },
      dkim: { results: [] },
    });

    await expect(
      verifyLeaveEmailAuth(Buffer.from("raw"), { ip: "198.51.100.10", sender: "a@example.com" }),
    ).resolves.toEqual({ ok: false, temporaryError: true });
  });

  it("returns temporaryError when DKIM or DMARC returns temperror", async () => {
    mailauthMocks.authenticate.mockResolvedValue({
      dmarc: { status: { result: "temperror" } },
      spf: { status: { result: "none" } },
      dkim: { results: [] },
    });

    await expect(verifyLeaveEmailAuth(Buffer.from("raw"))).resolves.toEqual({
      ok: false,
      temporaryError: true,
    });
  });

  it("fails when neither DMARC nor an aligned DKIM signature passes", async () => {
    mailauthMocks.authenticate.mockResolvedValue({
      dmarc: { status: { result: "fail" } },
      spf: { status: { result: "temperror" } },
      dkim: { results: [{ status: { result: "pass", aligned: false } }] },
    });

    await expect(verifyLeaveEmailAuth(Buffer.from("raw"))).resolves.toEqual({ ok: false });
  });
});
