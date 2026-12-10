export function readExitJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

export function readExitJsonArray(value: unknown): unknown[] {
  const decoded = readExitJson(value);
  return Array.isArray(decoded) ? decoded : [];
}
