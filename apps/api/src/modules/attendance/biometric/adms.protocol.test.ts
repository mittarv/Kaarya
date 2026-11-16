import { describe, expect, it } from "vitest";
import {
  buildAdmsHandshakeResponse,
  getTimeZoneOffsetMinutes,
  parseAdmsAttlogBody,
  parseDeviceTimeToUtc,
} from "./adms.protocol.js";

describe("adms.protocol", () => {
  describe("parseDeviceTimeToUtc", () => {
    it("converts Indian Standard Time (+05:30) correctly to UTC", () => {
      // 14:30:00 IST is 09:00:00 UTC
      const date = parseDeviceTimeToUtc("2026-11-02 14:30:00", "Asia/Kolkata");
      expect(date.getUTCHours()).toBe(9);
      expect(date.getUTCMinutes()).toBe(0);
      expect(date.getUTCDate()).toBe(2);
      expect(date.getUTCMonth()).toBe(10); // Nov is 10
      expect(date.getUTCFullYear()).toBe(2026);
    });

    it("handles slash formatted dates (2026/11/02 14:58:19)", () => {
      const date = parseDeviceTimeToUtc("2026/11/02 14:58:19", "Asia/Kolkata");
      expect(date.getUTCHours()).toBe(9);
      expect(date.getUTCMinutes()).toBe(28);
      expect(date.getUTCSeconds()).toBe(19);
    });
  });

  describe("getTimeZoneOffsetMinutes", () => {
    it("returns 330 for Asia/Kolkata", () => {
      expect(getTimeZoneOffsetMinutes("Asia/Kolkata")).toBe(330);
    });
  });

  describe("parseAdmsAttlogBody", () => {
    it("parses tab-separated eSSL punch line with direction and verify mode", () => {
      const payload = "183TBP\t2026-11-02 14:58:19\t0\t1\t0\r\n";
      const punches = parseAdmsAttlogBody(payload, "Asia/Kolkata");
      expect(punches).toHaveLength(1);
      expect(punches[0]).toMatchObject({
        deviceUserId: "183TBP",
        deviceLocalTime: "2026-11-02 14:58:19",
        inOutMode: 0,
        verifyMode: 1,
        workCode: "0",
      });
    });

    it("parses multi-line batch punches with mixed spacing", () => {
      const payload = [
        "101\t2026-11-02 09:02:15\t0\t1\t0",
        "102\t2026-11-02 09:05:00\t0\t1\t0",
        "183TBP 2026-11-02 18:30:00 1 1 0",
      ].join("\n");

      const punches = parseAdmsAttlogBody(payload, "Asia/Kolkata");
      expect(punches).toHaveLength(3);
      expect(punches[0].deviceUserId).toBe("101");
      expect(punches[0].inOutMode).toBe(0);
      expect(punches[1].deviceUserId).toBe("102");
      expect(punches[2].deviceUserId).toBe("183TBP");
      expect(punches[2].inOutMode).toBe(1);
    });

    it("handles empty lines and whitespace gracefully", () => {
      const payload = "\n\r\n  \t  \n";
      expect(parseAdmsAttlogBody(payload)).toEqual([]);
    });
  });

  describe("buildAdmsHandshakeResponse", () => {
    it("includes the serial number and TimeZone offset", () => {
      const response = buildAdmsHandshakeResponse("CQZ7232860416", "Asia/Kolkata");
      expect(response).toContain("GET OPTION FROM: CQZ7232860416");
      expect(response).toContain("Realtime=1");
      expect(response).toContain("TimeZone=330");
    });
  });
});
