type DateToken = { value: string; index: number; endIndex: number; explicitYear?: boolean };

export type EmailLeaveType = {
  id: string;
  name: string;
  status: string;
  compOff: boolean;
  code?: string;
  paid?: boolean;
  minNoticeDays?: number;
  halfDayAllowed?: boolean;
};

const normalizeWords = (value: string) =>
  value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");

const mentionsPhrase = (text: string, phrase: string) => {
  const normalizedPhrase = normalizeWords(phrase);
  return Boolean(normalizedPhrase && ` ${normalizeWords(text)} `.includes(` ${normalizedPhrase} `));
};

export type EmailLeaveTypeResolution =
  | { status: "selected"; leaveType: EmailLeaveType }
  | { status: "unpaid" }
  | { status: "requested-unpaid" }
  | { status: "ambiguous" }
  | { status: "inactive"; leaveTypeName: string };

const asksForUnpaidLeave = (text: string) =>
  mentionsPhrase(text, "unpaid") ||
  mentionsPhrase(text, "loss of pay") ||
  mentionsPhrase(text, "leave without pay") ||
  mentionsPhrase(text, "lop");

const isEmailUnpaidLeaveType = (leaveType: EmailLeaveType) =>
  leaveType.paid === false ||
  leaveType.code === "EMAIL_LOP" ||
  mentionsPhrase(leaveType.name, "unpaid") ||
  mentionsPhrase(leaveType.name, "lop") ||
  mentionsPhrase(leaveType.name, "loss of pay") ||
  mentionsPhrase(leaveType.name, "leave without pay");

const selectNamedLeaveType = (matches: EmailLeaveType[]): EmailLeaveTypeResolution | null => {
  if (!matches.length) return null;
  const longest = Math.max(...matches.map((leaveType) => normalizeWords(leaveType.name).length));
  const mostSpecificNames = new Set(
    matches
      .map((leaveType) => normalizeWords(leaveType.name))
      .filter((name) => name.length === longest),
  );
  if (mostSpecificNames.size !== 1) return { status: "ambiguous" };
  const matchedName = [...mostSpecificNames][0];
  const matchingTypes = matches.filter(
    (leaveType) => normalizeWords(leaveType.name) === matchedName,
  );
  const firstMatch = matchingTypes[0];
  if (!firstMatch) return { status: "ambiguous" };
  const requestableTypes = matchingTypes.filter(
    (leaveType) => leaveType.status === "active" && !leaveType.compOff,
  );
  if (requestableTypes.length > 1) return { status: "ambiguous" };
  const requestableType = requestableTypes[0];
  if (requestableType) {
    return { status: "selected", leaveType: requestableType };
  }
  return { status: "inactive", leaveTypeName: firstMatch.name };
};

/** Match a named active type. No named type stays unresolved so the message is not filed. */
export const resolveEmailLeaveType = (
  text: string,
  leaveTypes: EmailLeaveType[],
): EmailLeaveTypeResolution => {
  const availableTypes = leaveTypes
    .filter((leaveType) => leaveType.status === "active" && !leaveType.compOff)
    .sort((a, b) => a.name.localeCompare(b.name, "en") || a.id.localeCompare(b.id));
  const aliases: Record<string, string> = {
    casual: "casual leave",
    optional: "optional leave",
    sick: "sick leave",
  };
  const named = Object.entries(aliases)
    .filter(([alias]) => mentionsPhrase(text, alias))
    .map(([, name]) => name);
  if (new Set(named).size > 1) return { status: "ambiguous" };
  const matches = availableTypes.filter(
    (leaveType) =>
      mentionsPhrase(text, leaveType.name) ||
      named.some((name) => mentionsPhrase(leaveType.name, name.split(" ")[0])),
  );
  const namedMatch = selectNamedLeaveType(matches);
  if (namedMatch) return namedMatch;

  if (named.length) return { status: "inactive", leaveTypeName: named[0] };
  if (!asksForUnpaidLeave(text)) return { status: "unpaid" };

  const unpaidTypes = availableTypes.filter(isEmailUnpaidLeaveType);
  const namedUnpaid = selectNamedLeaveType(
    unpaidTypes.filter((leaveType) => mentionsPhrase(text, leaveType.name)),
  );
  if (namedUnpaid) return namedUnpaid;
  const configuredUnpaid = unpaidTypes.filter((leaveType) => leaveType.code !== "EMAIL_LOP");
  const pool = configuredUnpaid.length ? configuredUnpaid : unpaidTypes;
  if (pool.length === 1 && pool[0]) return { status: "selected", leaveType: pool[0] };
  if (pool.length > 1) return { status: "ambiguous" };
  return { status: "requested-unpaid" };
};

const MONTHS = new Map([
  ["jan", 1],
  ["january", 1],
  ["feb", 2],
  ["february", 2],
  ["mar", 3],
  ["march", 3],
  ["apr", 4],
  ["april", 4],
  ["may", 5],
  ["jun", 6],
  ["june", 6],
  ["jul", 7],
  ["july", 7],
  ["aug", 8],
  ["august", 8],
  ["sep", 9],
  ["sept", 9],
  ["september", 9],
  ["oct", 10],
  ["october", 10],
  ["nov", 11],
  ["november", 11],
  ["dec", 12],
  ["december", 12],
]);

const dateKey = (year: number, month: number, day: number) => {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
};

const dateInZone = (value: Date, timeZone: string) => {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(value);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return dateKey(get("year"), get("month"), get("day"))!;
};

const addDays = (value: string, count: number) => {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
};

const explicitDates = (text: string): DateToken[] => {
  const found: DateToken[] = [];
  const patterns: Array<{ regex: RegExp; parse: (match: RegExpExecArray) => string | null }> = [
    {
      regex: /\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/g,
      parse: (m) => dateKey(Number(m[1]), Number(m[2]), Number(m[3])),
    },
    {
      // Numeric dates use the day/month/year order common in the app's primary market.
      regex: /\b(\d{1,2})[./-](\d{1,2})[./-](20\d{2})\b/g,
      parse: (m) => dateKey(Number(m[3]), Number(m[2]), Number(m[1])),
    },
    {
      regex: /\b(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+)\.?[,]?\s+(20\d{2})\b/gi,
      parse: (m) => {
        const month = MONTHS.get(m[2].toLowerCase());
        return month ? dateKey(Number(m[3]), month, Number(m[1])) : null;
      },
    },
    {
      regex: /\b([a-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?[,]?\s+(20\d{2})\b/gi,
      parse: (m) => {
        const month = MONTHS.get(m[1].toLowerCase());
        return month ? dateKey(Number(m[3]), month, Number(m[2])) : null;
      },
    },
  ];

  for (const { regex, parse } of patterns) {
    for (const match of text.matchAll(regex)) {
      const value = parse(match);
      if (value && match.index !== undefined) {
        found.push({
          value,
          index: match.index,
          endIndex: match.index + match[0].length,
          explicitYear: true,
        });
      }
    }
  }
  return found;
};

export const parseLeaveEmailDates = (
  text: string,
  receivedAt: Date,
  timeZone: string,
  inheritedMonth?: { year: number; month: number } | null,
): {
  startDate: string;
  endDate: string;
  ranges: Array<{ startDate: string; endDate: string }>;
  usedTodayFallback: boolean;
  /** A day span such as “17-21” or “17 to 21” had no month, and none was inherited. */
  missingMonth: boolean;
} => {
  const tokens = explicitDates(text);
  let missingMonth = false;
  const today = dateInZone(receivedAt, timeZone);
  const inEmailYear = (month: number, day: number) =>
    dateKey(Number(today.slice(0, 4)), month, day);
  // A month name or day/month without a year uses the year of the email, including days already passed.
  for (const match of text.matchAll(
    /\b(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+)\.?(?!\s*,?\s*20\d{2}\b)/gi,
  )) {
    const month = MONTHS.get(match[2].toLowerCase());
    if (!month || match.index === undefined) continue;
    const value = inEmailYear(month, Number(match[1]));
    if (value) {
      tokens.push({ value, index: match.index, endIndex: match.index + match[0].length });
    }
  }
  for (const match of text.matchAll(
    /\b([a-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?!\d)(?!\s*,?\s*20\d{2}\b)/gi,
  )) {
    const month = MONTHS.get(match[1].toLowerCase());
    if (!month || match.index === undefined) continue;
    const value = inEmailYear(month, Number(match[2]));
    if (value) {
      tokens.push({ value, index: match.index, endIndex: match.index + match[0].length });
    }
  }
  for (const match of text.matchAll(
    /(?<!\d)(?<!\d[./-])(\d{1,2})[./-](\d{1,2})(?!\d)(?![./-]\d)/g,
  )) {
    if (match.index === undefined) continue;
    const value = inEmailYear(Number(match[2]), Number(match[1]));
    if (value) {
      tokens.push({ value, index: match.index, endIndex: match.index + match[0].length });
    }
  }
  // “from 18 to 23” keeps the month of an earlier date. With no month anywhere, it is not guessed.
  for (const match of text.matchAll(
    /\bfrom\s+(\d{1,2})(?:st|nd|rd|th)?\s*(?:-|–|—|to|through|until|till)\s*(\d{1,2})(?:st|nd|rd|th)?\b/gi,
  )) {
    if (match.index === undefined) continue;
    const startDay = Number(match[1]);
    const endDay = Number(match[2]);
    if (startDay < 1 || startDay > 31 || endDay < 1 || endDay > 31) continue;
    const prior = tokens
      .filter((token) => token.index < match.index!)
      .toSorted((a, b) => b.index - a.index)[0];
    const trailing = text
      .slice(match.index + match[0].length)
      .match(/^\s*([a-z]+)\.?,?(?:\s+(20\d{2}))?/i);
    const trailingMonth = trailing ? MONTHS.get(trailing[1].toLowerCase()) : undefined;
    const anchored =
      prior?.value ??
      (inheritedMonth ? dateKey(inheritedMonth.year, inheritedMonth.month, 1) : null);
    if (!trailingMonth && !anchored) {
      missingMonth = true;
      continue;
    }
    const base = trailingMonth ? today : anchored!;
    const year = trailingMonth
      ? Number(trailing?.[2] ?? today.slice(0, 4))
      : Number(base.slice(0, 4));
    const month = trailingMonth ?? Number(base.slice(5, 7));
    const start = dateKey(year, month, startDay);
    let endYear = year;
    let endMonth = month;
    if (endDay < startDay) {
      endMonth += 1;
      if (endMonth === 13) {
        endMonth = 1;
        endYear += 1;
      }
    }
    const end = dateKey(endYear, endMonth, endDay);
    if (!start || !end) continue;
    const startIndex = match.index + match[0].search(/\d/);
    const endTokenIndex = match.index + match[0].lastIndexOf(match[2]);
    const spanEnd =
      match.index + match[0].length + (trailingMonth && trailing ? trailing[0].length : 0);
    for (let index = tokens.length - 1; index >= 0; index -= 1) {
      const token = tokens[index];
      if (token && token.index >= match.index && token.index < spanEnd) tokens.splice(index, 1);
    }
    const yearWasWritten = Boolean(trailingMonth && trailing?.[2]);
    tokens.push({
      value: start,
      index: startIndex,
      endIndex: startIndex + match[1].length,
      explicitYear: yearWasWritten,
    });
    tokens.push({
      value: end,
      index: endTokenIndex,
      endIndex: endTokenIndex + match[2].length,
      explicitYear: yearWasWritten,
    });
  }
  // “17-21” cannot be a day/month date. Without a month name or an earlier month, do not guess.
  for (const match of text.matchAll(/\b(\d{1,2})\s*[-–—]\s*(\d{1,2})\b(?!\s*[./-]\d)/g)) {
    if (match.index === undefined) continue;
    if (tokens.some((token) => match.index! >= token.index && match.index! < token.endIndex)) {
      continue;
    }
    if (/\bfrom\s*$/i.test(text.slice(Math.max(0, match.index - 6), match.index))) continue;
    const startDay = Number(match[1]);
    const endDay = Number(match[2]);
    if (startDay < 1 || startDay > 31 || endDay < 13 || endDay > 31) continue;
    const prior = tokens
      .filter((token) => token.index < match.index!)
      .toSorted((a, b) => b.index - a.index)[0];
    const base =
      prior?.value ??
      (inheritedMonth ? dateKey(inheritedMonth.year, inheritedMonth.month, 1) : null);
    if (!base) {
      missingMonth = true;
      continue;
    }
    const year = Number(base.slice(0, 4));
    const month = Number(base.slice(5, 7));
    const start = dateKey(year, month, startDay);
    let endYear = year;
    let endMonth = month;
    if (endDay < startDay) {
      endMonth += 1;
      if (endMonth === 13) {
        endMonth = 1;
        endYear += 1;
      }
    }
    const end = dateKey(endYear, endMonth, endDay);
    if (!start || !end) continue;
    const endTokenIndex = match.index + match[0].lastIndexOf(match[2]);
    tokens.push({
      value: start,
      index: match.index,
      endIndex: match.index + match[1].length,
    });
    tokens.push({
      value: end,
      index: endTokenIndex,
      endIndex: endTokenIndex + match[2].length,
    });
  }
  // “1st to 10th” uses a month written after the span, or a month already named in this email.
  for (const match of text.matchAll(
    /\b(?:from\s+)?(\d{1,2})(?:st|nd|rd|th)\s+(?:to|through|until|till)\s+(\d{1,2})(?:st|nd|rd|th)\b/gi,
  )) {
    if (match.index === undefined) continue;
    const startDay = Number(match[1]);
    const endDay = Number(match[2]);
    if (startDay < 1 || startDay > 31 || endDay < 1 || endDay > 31) continue;
    const trailing = text
      .slice(match.index + match[0].length)
      .match(/^\s*([a-z]+)\.?,?(?:\s+(20\d{2}))?/i);
    const trailingMonth = trailing ? MONTHS.get(trailing[1].toLowerCase()) : undefined;
    const prior = tokens
      .filter((token) => token.index < match.index!)
      .toSorted((a, b) => b.index - a.index)[0];
    const anchored =
      prior?.value ??
      (inheritedMonth ? dateKey(inheritedMonth.year, inheritedMonth.month, 1) : null);
    if (!trailingMonth && !anchored) {
      missingMonth = true;
      continue;
    }
    const base = trailingMonth ? today : anchored!;
    const year = trailingMonth
      ? Number(trailing?.[2] ?? today.slice(0, 4))
      : Number(base.slice(0, 4));
    const month = trailingMonth ?? Number(base.slice(5, 7));
    const start = dateKey(year, month, startDay);
    let endYear = year;
    let endMonth = month;
    if (endDay < startDay) {
      endMonth += 1;
      if (endMonth === 13) {
        endMonth = 1;
        endYear += 1;
      }
    }
    const end = dateKey(endYear, endMonth, endDay);
    if (!start || !end) continue;
    const startIndex = match.index + match[0].indexOf(match[1]);
    const endTokenIndex = match.index + match[0].lastIndexOf(match[2]);
    const spanEnd =
      match.index + match[0].length + (trailingMonth && trailing ? trailing[0].length : 0);
    for (let index = tokens.length - 1; index >= 0; index -= 1) {
      const token = tokens[index];
      if (token && token.index >= startIndex && token.index < spanEnd) tokens.splice(index, 1);
    }
    const yearWasWritten = Boolean(trailingMonth && trailing?.[2]);
    tokens.push({
      value: start,
      index: startIndex,
      endIndex: startIndex + match[1].length,
      explicitYear: yearWasWritten,
    });
    tokens.push({
      value: end,
      index: endTokenIndex,
      endIndex: endTokenIndex + match[2].length,
      explicitYear: yearWasWritten,
    });
  }
  const relative: DateToken[] = [];
  for (const match of text.matchAll(/\b(today|tomorrow)\b/gi)) {
    if (match.index === undefined) continue;
    relative.push({
      value: addDays(today, match[1].toLowerCase() === "tomorrow" ? 1 : 0),
      index: match.index,
      endIndex: match.index + match[0].length,
    });
  }

  const dates = [...tokens, ...relative]
    .toSorted((a, b) => a.index - b.index)
    .map(({ value }) => value)
    .filter((value, index, values) => index === 0 || value !== values[index - 1]);

  if (!dates.length) {
    return {
      startDate: today,
      endDate: today,
      ranges: missingMonth ? [] : [{ startDate: today, endDate: today }],
      usedTodayFallback: !missingMonth,
      missingMonth,
    };
  }

  const seenDates = new Set<string>();
  const ordered = [...tokens, ...relative]
    .toSorted((a, b) => a.index - b.index)
    .filter((token) => {
      if (seenDates.has(token.value)) return false;
      seenDates.add(token.value);
      return true;
    });
  const ranges: Array<{ startDate: string; endDate: string }> = [];
  let previousToken: DateToken | undefined;
  for (const token of ordered) {
    const current = ranges.at(-1);
    const connector = previousToken ? text.slice(previousToken.endIndex, token.index) : "";
    const isNextDay = current && token.value === addDays(current.endDate, 1);
    const explicitRange = /\b(?:to|through|thru|until|till)\b|[-–—]/i.test(connector);
    if (current && explicitRange) {
      const startYear = Number(current.startDate.slice(0, 4));
      const startMonth = Number(current.startDate.slice(5, 7));
      const endMonth = Number(token.value.slice(5, 7));
      const endDay = Number(token.value.slice(8, 10));
      // An omitted end year follows the start year. Only a later month that
      // lands before the start, such as December to January, moves forward.
      const year = token.explicitYear
        ? Number(token.value.slice(0, 4))
        : startYear + (endMonth < startMonth ? 1 : 0);
      current.endDate = dateKey(year, endMonth, endDay) ?? token.value;
    } else if (current && isNextDay) current.endDate = token.value;
    else ranges.push({ startDate: token.value, endDate: token.value });
    previousToken = token;
  }
  const sortedDates = ranges.flatMap((range) => [range.startDate, range.endDate]).toSorted();
  return {
    startDate: sortedDates[0],
    endDate: ranges
      .map((range) => range.endDate)
      .toSorted()
      .at(-1)!,
    ranges,
    usedTodayFallback: false,
    missingMonth,
  };
};

const NOTE_LABEL = /^(reason|description)\s*[:-]\s*(.*)$/i;
const OTHER_LABEL = /^(leave type|dates|date|subject|from|to|cc)\s*[:-]/i;

/** Text after a Reason or Description line. Continuation lines stay with that field. */
export const parseLeaveEmailNote = (text: string): string | null => {
  const buckets = { reason: [] as string[], description: [] as string[] };
  let capture: "reason" | "description" | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const labeled = NOTE_LABEL.exec(line);
    if (labeled) {
      capture = labeled[1].toLowerCase() === "description" ? "description" : "reason";
      if (labeled[2].trim()) buckets[capture].push(labeled[2].trim());
      continue;
    }
    if (OTHER_LABEL.test(line)) {
      capture = null;
      continue;
    }
    if (capture && line) buckets[capture].push(line);
    else if (capture && !line) capture = null;
  }
  const reason = buckets.reason.join(" ").replace(/\s+/g, " ").trim();
  const description = buckets.description.join(" ").replace(/\s+/g, " ").trim();
  if (reason && description && reason.toLowerCase() !== description.toLowerCase()) {
    return `${reason}\n${description}`;
  }
  return reason || description || null;
};

/** Stored on the leave request. Only the reason or description written in the email. */
export const leaveEmailRequestReason = (note: string | null) => {
  const text = note?.trim() ?? "";
  if (!text) return null;
  return text.slice(0, 2000);
};

export type EmailHalfDay = "am" | "pm";

/** A half day in the email. First half is morning; an unspecified half day is the first half. */
export const parseLeaveEmailHalfDay = (text: string): EmailHalfDay | null => {
  const normalized = ` ${normalizeWords(text)} `;
  const mentioned =
    normalized.includes(" half day ") ||
    normalized.includes(" half days ") ||
    normalized.includes(" halfday ") ||
    normalized.includes(" first half ") ||
    normalized.includes(" 1st half ") ||
    normalized.includes(" second half ") ||
    normalized.includes(" 2nd half ");
  if (!mentioned) return null;
  if (
    normalized.includes(" second half ") ||
    normalized.includes(" 2nd half ") ||
    normalized.includes(" afternoon ") ||
    normalized.includes(" evening ")
  ) {
    return "pm";
  }
  return "am";
};

export type LeaveEmailSegment = {
  dates: ReturnType<typeof parseLeaveEmailDates>;
  resolution: EmailLeaveTypeResolution;
  halfDay: EmailHalfDay | null;
};

/** One email can name a type for each date range, split on “and”. */
export const parseLeaveEmailSegments = (
  text: string,
  receivedAt: Date,
  timeZone: string,
  leaveTypes: EmailLeaveType[],
): LeaveEmailSegment[] => {
  const pieces = text
    .split(/\s+\band\b\s+/i)
    .map((piece) => piece.trim())
    .filter(Boolean);
  const chunks = pieces.length ? pieces : [text];
  let inherited: { year: number; month: number } | null = null;
  let inheritedType: EmailLeaveType | null = null;
  let inheritedUnpaid = false;
  const segments: LeaveEmailSegment[] = [];
  for (const chunk of chunks) {
    const dates = parseLeaveEmailDates(chunk, receivedAt, timeZone, inherited);
    if (!dates.usedTodayFallback && !dates.missingMonth && dates.ranges.length) {
      const last = dates.ranges.at(-1)!.endDate;
      inherited = { year: Number(last.slice(0, 4)), month: Number(last.slice(5, 7)) };
    }
    if (dates.usedTodayFallback && chunks.length > 1) continue;
    let resolution = resolveEmailLeaveType(chunk, leaveTypes);
    if (resolution.status === "unpaid" && inheritedType) {
      resolution = { status: "selected", leaveType: inheritedType };
    } else if (resolution.status === "unpaid" && inheritedUnpaid) {
      resolution = { status: "requested-unpaid" };
    } else if (resolution.status === "selected") {
      inheritedType = resolution.leaveType;
      inheritedUnpaid = false;
    } else if (resolution.status === "requested-unpaid") {
      inheritedType = null;
      inheritedUnpaid = true;
    }
    segments.push({ dates, resolution, halfDay: parseLeaveEmailHalfDay(chunk) });
  }
  if (!segments.length) {
    segments.push({
      dates: parseLeaveEmailDates(text, receivedAt, timeZone),
      resolution: resolveEmailLeaveType(text, leaveTypes),
      halfDay: parseLeaveEmailHalfDay(text),
    });
  }
  return segments;
};
