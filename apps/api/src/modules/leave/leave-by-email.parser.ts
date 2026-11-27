type DateToken = { value: string; index: number };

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
      if (value && match.index !== undefined) found.push({ value, index: match.index });
    }
  }
  return found;
};

export const parseLeaveEmailDates = (
  text: string,
  receivedAt: Date,
  timeZone: string,
): {
  startDate: string;
  endDate: string;
  ranges: Array<{ startDate: string; endDate: string }>;
  usedTodayFallback: boolean;
} => {
  const tokens = explicitDates(text);
  const today = dateInZone(receivedAt, timeZone);
  const relative: DateToken[] = [];
  for (const match of text.matchAll(/\b(today|tomorrow)\b/gi)) {
    if (match.index === undefined) continue;
    relative.push({
      value: addDays(today, match[1].toLowerCase() === "tomorrow" ? 1 : 0),
      index: match.index,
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
      ranges: [{ startDate: today, endDate: today }],
      usedTodayFallback: true,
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
    const connector = previousToken ? text.slice(previousToken.index, token.index) : "";
    const isNextDay = current && token.value === addDays(current.endDate, 1);
    const explicitRange = /\b(?:to|through|thru|until|till)\b/i.test(connector);
    if (current && (isNextDay || explicitRange)) current.endDate = token.value;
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
  };
};
