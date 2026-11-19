/**
 * Protocol helpers for ZKTeco / eSSL ADMS (iClock) Push Protocol.
 */

export type ParsedAdmsPunch = {
  deviceUserId: string;
  deviceLocalTime: string;
  punchedAt: Date;
  inOutMode: number; // 0=in, 1=out, 2=break-out, 3=break-in, 4=ot-in, 5=ot-out
  verifyMode: number; // 1=fingerprint, 2=pin, 3=card, etc.
  workCode: string | null;
  rawLine: string;
};

export const isValidIanaTimeZone = (timeZone: string): boolean => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
};

/**
 * Converts a device local timestamp string (e.g. "2026-11-02 14:58:19")
 * and an IANA timezone (e.g. "Asia/Kolkata") into a UTC Date.
 * Returns null if the timestamp is unparseable or the timezone is invalid.
 */
export function parseDeviceTimeToUtc(localTimeStr: string, timeZone = "Asia/Kolkata"): Date | null {
  // Normalize "2026-11-02 14:58:19" or "2026/11/02 14:58:19"
  const clean = localTimeStr.trim().replace(/\//g, "-");
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{1,2}):(\d{1,2})$/.exec(clean);
  if (!match) {
    return null;
  }

  const [_, year, month, day, hour, min, sec] = match;
  // Construct ISO string assuming UTC first, then adjust by timezone offset
  const pad = (n: string | number) => String(n).padStart(2, "0");
  const isoNaive = `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(min)}:${pad(sec)}Z`;

  try {
    const targetDate = new Date(isoNaive);
    if (isNaN(targetDate.getTime())) return null;

    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
    const parts = formatter.formatToParts(targetDate);
    const map: Record<string, string> = {};
    for (const p of parts) {
      map[p.type] = p.value;
    }
    const targetIso = `${map.year}-${map.month}-${map.day}T${map.hour === "24" ? "00" : map.hour}:${map.minute}:${map.second}Z`;
    const offsetMs = targetDate.getTime() - new Date(targetIso).getTime();
    return new Date(targetDate.getTime() + offsetMs);
  } catch {
    return null;
  }
}

/**
 * Calculates timezone offset in minutes for eSSL handshake (e.g. Asia/Kolkata -> 330).
 */
export function getTimeZoneOffsetMinutes(timeZone = "Asia/Kolkata"): number {
  try {
    const now = new Date();
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
    const parts = formatter.formatToParts(now);
    const map: Record<string, string> = {};
    for (const p of parts) map[p.type] = p.value;
    const tzDate = new Date(
      `${map.year}-${map.month}-${map.day}T${map.hour === "24" ? "00" : map.hour}:${map.minute}:${map.second}Z`,
    );
    return Math.round((tzDate.getTime() - now.getTime()) / (60 * 1000));
  } catch {
    return 330;
  }
}

/**
 * Parses raw ATTLOG push lines from the eSSL / ZKTeco machine.
 * Example line:
 * 183TBP \t 2026-11-02 14:58:19 \t 0 \t 1 \t 0
 */
export function parseAdmsAttlogBody(
  bodyText: string,
  timeZone = "Asia/Kolkata",
): ParsedAdmsPunch[] {
  const lines = bodyText.split(/\r?\n/);
  const results: ParsedAdmsPunch[] = [];

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;

    // Split on tabs or multi-spaces
    const tokens = line.split(/\t+|\s{2,}/);
    if (tokens.length >= 2) {
      const deviceUserId = tokens[0].trim();
      const deviceLocalTime = tokens[1].trim();

      // tokens[2] is usually InOutMode (0=in, 1=out)
      // tokens[3] is usually VerifyMode (1=fingerprint)
      // tokens[4] is WorkCode
      const inOutMode =
        tokens.length > 2 && !isNaN(Number(tokens[2])) ? parseInt(tokens[2], 10) : 0;
      const verifyMode =
        tokens.length > 3 && !isNaN(Number(tokens[3])) ? parseInt(tokens[3], 10) : 1;
      const workCode = tokens.length > 4 ? tokens[4].trim() : null;

      const punchedAt = parseDeviceTimeToUtc(deviceLocalTime, timeZone);
      if (!punchedAt) continue;

      results.push({
        deviceUserId,
        deviceLocalTime,
        punchedAt,
        inOutMode,
        verifyMode,
        workCode,
        rawLine: line,
      });
    } else {
      // Space separated fallback: "183TBP 2026-11-02 14:58:19 0 1 0"
      const spaceMatch =
        /^(\S+)\s+(\d{4}[-/]\d{1,2}[-/]\d{1,2}\s+\d{1,2}:\d{1,2}:\d{1,2})(?:\s+(\d+))?(?:\s+(\d+))?(?:\s+(\S+))?/.exec(
          line,
        );
      if (spaceMatch) {
        const deviceUserId = spaceMatch[1].trim();
        const deviceLocalTime = spaceMatch[2].trim();
        const inOutMode = spaceMatch[3] !== undefined ? parseInt(spaceMatch[3], 10) : 0;
        const verifyMode = spaceMatch[4] !== undefined ? parseInt(spaceMatch[4], 10) : 1;
        const workCode = spaceMatch[5] ?? null;
        const punchedAt = parseDeviceTimeToUtc(deviceLocalTime, timeZone);
        if (!punchedAt) continue;

        results.push({
          deviceUserId,
          deviceLocalTime,
          punchedAt,
          inOutMode,
          verifyMode,
          workCode,
          rawLine: line,
        });
      }
    }
  }

  return results;
}

/**
 * Checks whether an ID string consists strictly of numeric digits (no letters, spaces, or symbols).
 */
export function isCleanNumeric(str: string | null | undefined): boolean {
  if (!str) return false;
  return /^\d+$/.test(str.trim());
}

/**
 * Builds the plain text options response for GET /iclock/cdata?options=all
 */
export function buildAdmsHandshakeResponse(
  serialNumber: string,
  timeZone = "Asia/Kolkata",
  attlogStamp?: string | null,
  operlogStamp?: string | null,
): string {
  const tzOffset = getTimeZoneOffsetMinutes(timeZone);
  const stamp = attlogStamp && attlogStamp.trim() ? attlogStamp.trim() : "0";
  const opStamp = operlogStamp && operlogStamp.trim() ? operlogStamp.trim() : "0";

  return [
    `GET OPTION FROM: ${serialNumber}`,
    `Stamp=${stamp}`,
    `OpStamp=${opStamp}`,
    `PhotoStamp=0`,
    `TransInterval=1`,
    `TransTimes=00:00;14:05`,
    `TransFlag=1111000000`,
    `Realtime=1`,
    `Encrypt=0`,
    `ServerVersion=3.1.1`,
    `TimeZone=${tzOffset}`,
    ``,
  ].join("\n");
}
