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
const LIGHT_INK = "#0f172a";
const DARK_INK = "#f8fafc";
const THEME_KEYS = [
  "bg",
  "surface",
  "text",
  "ink",
  "muted",
  "line",
  "accent",
  "primary",
  "on-primary",
  "primary-hover",
  "primary-pressed",
  "sidebar",
  "on-sidebar",
  "on-surface",
  "link",
  "eyebrow",
  "heading-accent",
  "focus",
  "navy",
  "navy-deep",
  "teal",
  "teal-deep",
  "magenta",
  "cream",
  "muted-ink",
  "color-primary",
  "color-secondary",
  "color-accent",
  "color-surface",
  "secondary",
  "on-secondary",
] as const;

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

const isLight = (hex: string) => luminance(hex) > 0.55;

export const isLightColor = isLight;

const readableOn = (hex: string, dark: boolean) => {
  if (dark && !isLight(hex)) return mix(hex, "#ffffff", 0.42);
  if (!dark && isLight(hex)) return mix(hex, LIGHT_INK, 0.45);
  return hex;
};

const mutedOn = (surface: string) => mix(inkFor(surface), surface, isLight(surface) ? 0.34 : 0.28);

export const deriveSurface = (primary: string) =>
  isLight(primary) ? mix(primary, "#ffffff", 0.78) : mix(primary, "#ffffff", 0.84);

export const inkFor = (background: string) => (isLight(background) ? LIGHT_INK : DARK_INK);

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

let lastScheme: ColorScheme | null | undefined;

const setVar = (root: HTMLElement, key: string, value: string) => {
  root.style.setProperty(`--${key}`, value, "important");
};

export const resetInstanceTheme = () => {
  const root = document.documentElement;
  lastScheme = null;
  THEME_KEYS.forEach((key) => root.style.removeProperty(`--${key}`));
};

const paintScheme = (scheme: ColorScheme | null | undefined) => {
  const root = document.documentElement;
  if (!scheme?.tokens?.length) {
    THEME_KEYS.forEach((key) => root.style.removeProperty(`--${key}`));
    return;
  }
  for (const token of scheme.tokens) {
    setVar(root, `color-${token.key}`, token.value);
  }
  const primary = scheme.tokens.find((token) => token.key === "primary")?.value || "#0f766e";
  const secondary = scheme.tokens.find((token) => token.key === "secondary")?.value || primary;
  const accent = scheme.tokens.find((token) => token.key === "accent")?.value || primary;
  // const dark = root.dataset.theme === "dark";
  const pickedSurface = scheme.tokens.find((token) => token.key === "surface")?.value;
  // const paletteDark = Boolean(pickedSurface && !isLight(pickedSurface));
  // const useDark = dark || paletteDark;
  const useDark = false; // dark mode disabled for now
  const surface = useDark
    ? pickedSurface && !isLight(pickedSurface)
      ? pickedSurface
      : mix("#131d2e", primary, 0.15)
    : pickedSurface && isLight(pickedSurface)
      ? pickedSurface
      : deriveSurface(primary);
  const bg = useDark ? mix("#0b1320", primary, 0.08) : mix(surface, "#ffffff", 0.1);
  const ink = useDark ? DARK_INK : inkFor(surface);
  const muted = useDark ? "#94a3b8" : mutedOn(surface);
  const navy = useDark
    ? mix("#0f2744", primary, 0.2)
    : isLight(primary)
      ? mix(primary, LIGHT_INK, 0.45)
      : primary;
  setVar(root, "bg", bg);
  setVar(root, "surface", surface);
  setVar(root, "text", ink);
  setVar(root, "ink", ink);
  setVar(root, "on-surface", ink);
  setVar(root, "muted", muted);
  setVar(root, "muted-ink", muted);
  setVar(root, "line", useDark ? mix("#223249", primary, 0.25) : mix(surface, LIGHT_INK, 0.18));
  setVar(root, "accent", accent);
  // Match the superadmin preview: actions use the picked accent, the sidebar the picked primary.
  setVar(root, "primary", accent);
  setVar(root, "on-primary", inkFor(accent));
  setVar(
    root,
    "primary-hover",
    isLight(accent) ? mix(accent, LIGHT_INK, 0.12) : mix(accent, "#ffffff", 0.12),
  );
  setVar(root, "primary-pressed", mix(accent, LIGHT_INK, 0.18));
  setVar(root, "sidebar", primary);
  setVar(root, "on-sidebar", inkFor(primary));
  setVar(root, "secondary", secondary);
  setVar(root, "on-secondary", inkFor(secondary));
  setVar(root, "color-secondary", secondary);
  setVar(root, "navy", navy);
  setVar(root, "navy-deep", useDark ? mix(DARK_INK, surface, 0.12) : mix(navy, LIGHT_INK, 0.18));
  setVar(root, "teal", accent);
  setVar(root, "teal-deep", readableOn(accent, useDark));
  setVar(root, "magenta", secondary);
  setVar(root, "cream", surface);
  const linkBase = luminance(accent) > 0.42 ? accent : mix(accent, primary, 0.35);
  setVar(root, "link", readableOn(linkBase, useDark));
  setVar(root, "eyebrow", readableOn(accent, useDark));
  setVar(root, "heading-accent", readableOn(primary, useDark));
  setVar(root, "focus", accent);
};

export const applyColorScheme = (scheme: ColorScheme | null | undefined) => {
  lastScheme = scheme;
  paintScheme(scheme);
};

export const reapplyColorScheme = () => {
  paintScheme(lastScheme);
};
