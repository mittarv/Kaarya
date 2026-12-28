export type TimeParts = { hour: string; minute: string; period: string };

const EMPTY: TimeParts = { hour: "", minute: "", period: "" };

/** "18:30" -> 06 / 30 / PM; empty parts for a missing or malformed time. */
export const splitTime = (value: string): TimeParts => {
  const match = /^([01]\d|2[0-3]):([0-5]\d)/.exec(value);
  if (!match) return EMPTY;
  const hours24 = Number(match[1]);
  return {
    hour: String(hours24 % 12 || 12).padStart(2, "0"),
    minute: match[2]!,
    period: hours24 >= 12 ? "PM" : "AM",
  };
};

/** 06 / 30 / PM -> "18:30"; empty until all three are chosen. */
export const joinTime = ({ hour, minute, period }: TimeParts) => {
  if (!hour || !minute || !period) return "";
  const hours24 = (Number(hour) % 12) + (period === "PM" ? 12 : 0);
  return `${String(hours24).padStart(2, "0")}:${minute}`;
};
