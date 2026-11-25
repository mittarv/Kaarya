import { describe, expect, it } from "vitest";
import {
  buildAdmsHandshakeResponse,
  buildUpdateUserInfoCommand,
  formatAdmsCommandPollResponse,
  getTimeZoneOffsetMinutes,
  isCleanNumeric,
  isValidIanaTimeZone,
  parseAdmsAttlogBody,
  parseAdmsDeviceCmdBody,
  parseDeviceTimeToUtc,
  sanitizeAdmsUserName,
} from "./adms.protocol.js";

describe("adms.protocol", () => {
  describe("isValidIanaTimeZone", () => {
    it("validates standard IANA time zones", () => {
      expect(isValidIanaTimeZone("Asia/Kolkata")).toBe(true);
      expect(isValidIanaTimeZone("UTC")).toBe(true);
      expect(isValidIanaTimeZone("America/New_York")).toBe(true);
      expect(isValidIanaTimeZone("Europe/London")).toBe(true);
    });

    it("rejects garbage timezone strings", () => {
      expect(isValidIanaTimeZone("Not/ATimezone")).toBe(false);
      expect(isValidIanaTimeZone("")).toBe(false);
      expect(isValidIanaTimeZone("Asia/Invalid_Place")).toBe(false);
    });
  });
  describe("isCleanNumeric", () => {
    it("returns true for clean numeric employee numbers", () => {
      expect(isCleanNumeric("101")).toBe(true);
      expect(isCleanNumeric("0042")).toBe(true);
      expect(isCleanNumeric("  183  ")).toBe(true);
      expect(isCleanNumeric("987654321")).toBe(true);
    });

    it("returns false for alphanumeric IDs or non-digits", () => {
      expect(isCleanNumeric("183TBP")).toBe(false);
      expect(isCleanNumeric("EMP-01")).toBe(false);
      expect(isCleanNumeric("A101")).toBe(false);
      expect(isCleanNumeric("")).toBe(false);
      expect(isCleanNumeric("   ")).toBe(false);
      expect(isCleanNumeric(null)).toBe(false);
      expect(isCleanNumeric(undefined)).toBe(false);
    });
  });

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
      expect(date).not.toBeNull();
      expect(date!.getUTCHours()).toBe(9);
      expect(date!.getUTCMinutes()).toBe(28);
      expect(date!.getUTCSeconds()).toBe(19);
    });

    it("returns null for unparseable timestamp strings", () => {
      expect(parseDeviceTimeToUtc("invalid-date", "Asia/Kolkata")).toBeNull();
      expect(parseDeviceTimeToUtc("2026-99-99 99:99:99", "Asia/Kolkata")).toBeNull();
      expect(parseDeviceTimeToUtc("", "Asia/Kolkata")).toBeNull();
    });

    it("returns null for invalid time zones", () => {
      expect(parseDeviceTimeToUtc("2026-11-02 14:30:00", "Invalid/Timezone")).toBeNull();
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

    it("parses realistic 50-line ATTLOG fixture captured from CQZ7232860416", () => {
      // 50 lines representing morning check-ins, lunch break, and evening departures
      const lines: string[] = [];
      const userIds = ["183TBP", "101", "102", "103", "104", "105", "106", "107", "108", "109"];
      // Morning in: 10 lines
      userIds.forEach((uid, idx) => {
        lines.push(`${uid}\t2026-11-02 09:${String(10 + idx).padStart(2, "0")}:15\t0\t1\t0`);
      });
      // Lunch break out: 10 lines
      userIds.forEach((uid, idx) => {
        lines.push(`${uid}\t2026-11-02 13:${String(5 + idx).padStart(2, "0")}:00\t1\t1\t0`);
      });
      // Lunch break in: 10 lines
      userIds.forEach((uid, idx) => {
        lines.push(`${uid}\t2026-11-02 13:${String(45 + idx).padStart(2, "0")}:30\t0\t1\t0`);
      });
      // Evening out: 10 lines
      userIds.forEach((uid, idx) => {
        lines.push(`${uid}\t2026-11-02 18:${String(15 + idx).padStart(2, "0")}:45\t1\t1\t0`);
      });
      // Additional evening overtime punches: 10 lines
      userIds.forEach((uid, idx) => {
        lines.push(`${uid}\t2026-11-02 19:${String(30 + idx).padStart(2, "0")}:10\t1\t1\t0`);
      });

      const fixtureText = lines.join("\r\n");
      const parsed = parseAdmsAttlogBody(fixtureText, "Asia/Kolkata");
      expect(parsed).toHaveLength(50);
      expect(parsed[0].deviceUserId).toBe("183TBP");
      expect(parsed[0].inOutMode).toBe(0);
      expect(parsed[49].deviceUserId).toBe("109");
      expect(parsed[49].inOutMode).toBe(1);
    });

    it("handles empty lines and whitespace gracefully", () => {
      const payload = "\n\r\n  \t  \n";
      expect(parseAdmsAttlogBody(payload)).toEqual([]);
    });

    it("drops lines with unparseable or invalid timestamps", () => {
      const payload = [
        "101\t2026-11-02 09:00:00\t0\t1\t0",
        "102\tnot-a-valid-timestamp\t0\t1\t0",
        "103\t2026-11-02 18:00:00\t1\t1\t0",
      ].join("\n");
      const parsed = parseAdmsAttlogBody(payload, "Asia/Kolkata");
      expect(parsed).toHaveLength(2);
      expect(parsed[0].deviceUserId).toBe("101");
      expect(parsed[1].deviceUserId).toBe("103");
    });
  });

  describe("buildAdmsHandshakeResponse", () => {
    it("includes the serial number and TimeZone offset", () => {
      const response = buildAdmsHandshakeResponse("CQZ7232860416", "Asia/Kolkata");
      expect(response).toContain("GET OPTION FROM: CQZ7232860416");
      expect(response).toContain("Realtime=1");
      expect(response).toContain("TimeZone=330");
      expect(response).toContain("Stamp=0");
      expect(response).toContain("OpStamp=0");
    });

    it("reflects durable attlogStamp and operlogStamp when provided", () => {
      const response = buildAdmsHandshakeResponse(
        "CQZ7232860416",
        "Asia/Kolkata",
        "1794567890",
        "500",
      );
      expect(response).toContain("Stamp=1794567890");
      expect(response).toContain("OpStamp=500");
    });
  });

  describe("USERINFO name sync helpers", () => {
    it("sanitizes and truncates names for the device", () => {
      expect(sanitizeAdmsUserName("  Nalla\tAnantha  ")).toBe("Nalla Anantha");
      expect(sanitizeAdmsUserName("A".repeat(30)).length).toBe(24);
      expect(sanitizeAdmsUserName("")).toBe("");
    });

    it("builds DATA UPDATE USERINFO with tab-separated Name and Pri", () => {
      const cmd = buildUpdateUserInfoCommand("245FSP", "Nalla Anantha");
      expect(cmd).toBe("DATA UPDATE USERINFO PIN=245FSP\tName=Nalla Anantha\tPri=0");
      expect(buildUpdateUserInfoCommand("245FSP", "")).toBeNull();
      expect(buildUpdateUserInfoCommand("bad\tid", "Name")).toBeNull();
    });

    it("formats getrequest poll responses", () => {
      expect(formatAdmsCommandPollResponse([])).toBe("OK\n");
      expect(
        formatAdmsCommandPollResponse([
          { cmdSeq: 12, command: "DATA UPDATE USERINFO PIN=245FSP\tName=Ada\tPri=0" },
        ]),
      ).toBe("C:12:DATA UPDATE USERINFO PIN=245FSP\tName=Ada\tPri=0\n");
    });

    it("parses device command ACK bodies", () => {
      expect(parseAdmsDeviceCmdBody("ID=12&Return=0&CMD=DATA")).toEqual([
        { cmdSeq: 12, returnCode: 0, command: "DATA" },
      ]);
      expect(parseAdmsDeviceCmdBody("ID=1&Return=0&CMD=DATA\nID=2&Return=-1002&CMD=DATA")).toEqual([
        { cmdSeq: 1, returnCode: 0, command: "DATA" },
        { cmdSeq: 2, returnCode: -1002, command: "DATA" },
      ]);
    });
  });
});
