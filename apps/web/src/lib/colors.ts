export type ColorTokenDef = {
  key: string;
  label: string;
  required: boolean;
  auto: boolean;
};

export type ColorToken = {
  key: string;
  label: string;
  value: string;
  source: "picked" | "derived";
};

export type ColorScheme = {
  tokens: ColorToken[];
};

const HEX = /^#([0-9a-fA-F]{6})$/;
const clamp = (value: number) => Math.max(0, Math.min(255, Math.round(value)));

const hexToRgb = (hex: string) => {
  const match = HEX.exec(hex);
  if (!match) return { r: 15, g: 118, b: 110 };
  const n = Number.parseInt(match[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
};

const rgbToHex = (r: number, g: number, b: number) =>
  `#${[r, g, b].map((c) => clamp(c).toString(16).padStart(2, "0")).join("")}`;

const luminance = (hex: string) => {
  const { r, g, b } = hexToRgb(hex);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
};

const mix = (hex: string, other: string, amount: number) => {
  const a = hexToRgb(hex);
  const b = hexToRgb(other);
  return rgbToHex(
    a.r + (b.r - a.r) * amount,
    a.g + (b.g - a.g) * amount,
    a.b + (b.b - a.b) * amount,
  );
};

export const deriveSurface = (primary: string) =>
  luminance(primary) > 0.55 ? mix(primary, "#0f172a", 0.14) : mix(primary, "#ffffff", 0.9);

export const inkFor = (background: string) =>
  luminance(background) > 0.55 ? "#0f172a" : "#f8fafc";

export const liveScheme = (
  picked: Record<string, string>,
  catalog: ColorTokenDef[],
): ColorScheme => {
  const tokens: ColorToken[] = catalog.map((def) => {
    const value = picked[def.key];
    if (value) {
      return { key: def.key, label: def.label, value, source: "picked" };
    }
    if (def.auto) {
      return {
        key: def.key,
        label: def.label,
        value: deriveSurface(picked.primary || "#0f766e"),
        source: "derived",
      };
    }
    return { key: def.key, label: def.label, value: "#0f766e", source: "picked" };
  });
  return { tokens };
};

export const resetInstanceTheme = () => {
  const root = document.documentElement;
  [
    "bg",
    "surface",
    "text",
    "muted",
    "accent",
    "primary",
    "on-primary",
    "color-primary",
    "color-secondary",
    "color-accent",
    "color-surface",
  ].forEach((key) => root.style.removeProperty(`--${key}`));
};

export const applyColorScheme = (scheme: ColorScheme | null | undefined) => {
  const root = document.documentElement;
  if (!scheme?.tokens?.length) {
    return;
  }
  for (const token of scheme.tokens) {
    root.style.setProperty(`--color-${token.key}`, token.value);
  }
  const primary = scheme.tokens.find((token) => token.key === "primary")?.value || "#0f766e";
  const surface =
    scheme.tokens.find((token) => token.key === "surface")?.value || deriveSurface(primary);
  const accent = scheme.tokens.find((token) => token.key === "accent")?.value || primary;
  root.style.setProperty("--bg", mix(surface, "#0f172a", 0.35));
  root.style.setProperty("--surface", surface);
  root.style.setProperty("--text", inkFor(surface));
  root.style.setProperty("--muted", mix(inkFor(surface), surface, 0.45));
  root.style.setProperty("--accent", accent);
  root.style.setProperty("--primary", primary);
  root.style.setProperty("--on-primary", inkFor(primary));
};
