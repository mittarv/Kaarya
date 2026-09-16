export function relativeUpdated(value?: number | null): string | null {
  if (!value) {
    return null;
  }
  const delta = Date.now() - value;
  if (delta < 60_000) {
    return "just now";
  }
  if (delta < 3_600_000) {
    const mins = Math.max(1, Math.round(delta / 60_000));
    return `${mins} min ago`;
  }
  if (delta < 86_400_000) {
    const hours = Math.max(1, Math.round(delta / 3_600_000));
    return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  }
  return new Date(value).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function lastUpdatedLabel(value?: number | null): string {
  const stamp = relativeUpdated(value);
  return stamp ? ` · Last updated ${stamp}` : "";
}
