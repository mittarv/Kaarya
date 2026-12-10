export type SegmentClock = {
  checkIn: Date | string;
  checkOut: Date | string | null;
};

/** Milliseconds worked across sessions. Gaps between a checkout and the next check-in are excluded. */
export const segmentWorkedMs = (
  segments: readonly SegmentClock[],
  nowMs = Date.now(),
  includeOpen = true,
) => {
  let total = 0;
  for (const segment of segments) {
    if (segment.checkOut === null && !includeOpen) continue;
    const start = new Date(segment.checkIn).getTime();
    const end = segment.checkOut === null ? nowMs : new Date(segment.checkOut).getTime();
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) continue;
    total += end - start;
  }
  return total;
};

export const segmentWorkedMinutes = (
  segments: readonly SegmentClock[],
  nowMs = Date.now(),
  includeOpen = true,
) => Math.floor(segmentWorkedMs(segments, nowMs, includeOpen) / 60_000);

/**
 * Day-level clocks derived from segments.
 * checkIn is the first arrival. checkOut is null while a segment is open, otherwise the latest departure.
 */
export const parentClocksFromSegments = (segments: readonly SegmentClock[]) => {
  if (!segments.length) return { checkIn: null as Date | null, checkOut: null as Date | null };

  let checkIn = new Date(segments[0]!.checkIn);
  let latestOut: Date | null = null;
  let open = false;
  for (const segment of segments) {
    const start = new Date(segment.checkIn);
    if (start < checkIn) checkIn = start;
    if (segment.checkOut === null) {
      open = true;
      continue;
    }
    const end = new Date(segment.checkOut);
    if (!latestOut || end > latestOut) latestOut = end;
  }
  return { checkIn, checkOut: open ? null : latestOut };
};
