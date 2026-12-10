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

const ensureAppearance = (hex: string, dark: boolean) => {
  if (dark && isLight(hex)) return mix("#0f172a", hex, 0.22);
  if (!dark && !isLight(hex)) return mix(hex, "#ffffff", 0.88);
  return hex;
};

const readableOn = (hex: string, dark: boolean) => {
  if (dark && !isLight(hex)) return mix(hex, "#ffffff", 0.42);
  if (!dark && isLight(hex)) return mix(hex, LIGHT_INK, 0.45);
  return hex;
};

const mutedOn = (surface: string) => mix(inkFor(surface), surface, isLight(surface) ? 0.34 : 0.28);

export const deriveSurface = (primary: string) =>
  isLight(primary) ? mix(primary, "#0f172a", 0.14) : mix(primary, "#ffffff", 0.9);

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

export const resetInstanceTheme = () => {
  const root = document.documentElement;
  [
    "bg",
    "surface",
    "text",
    "ink",
    "muted",
    "line",
    "accent",
    "primary",
    "on-primary",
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
    "admin-primary",
    "admin-primary-hover",
    "admin-primary-light",
    "admin-sidebar-gradient",
    "admin-avatar-gradient",
    "primary-70",
    "admin-surface",
    "admin-bg",
    "admin-text",
    "admin-muted",
    "admin-border",
    "admin-active",
    "admin-active-text",
  ].forEach((key) => root.style.removeProperty(`--${key}`));
};

const applySemanticTokens = (primary: string, accent: string, dark: boolean) => {
  const root = document.documentElement;
  const linkBase = luminance(accent) > 0.42 ? accent : mix(accent, primary, 0.35);
  root.style.setProperty("--link", readableOn(linkBase, dark));
  root.style.setProperty("--eyebrow", readableOn(accent, dark));
  root.style.setProperty("--heading-accent", readableOn(primary, dark));
  root.style.setProperty("--focus", accent);
};

export const applyColorScheme = (scheme: ColorScheme | null | undefined) => {
  const root = document.documentElement;
  if (!scheme?.tokens?.length) {
    resetInstanceTheme();
    return;
  }
  for (const token of scheme.tokens) {
    root.style.setProperty(`--color-${token.key}`, token.value);
  }
  const primary = scheme.tokens.find((token) => token.key === "primary")?.value || "#0f766e";
  const secondary = scheme.tokens.find((token) => token.key === "secondary")?.value || primary;
  const accent = scheme.tokens.find((token) => token.key === "accent")?.value || primary;
  // Dark mode disabled
  // const dark = root.dataset.theme === "dark";
  const dark = false;
  const pickedSurface = scheme.tokens.find((token) => token.key === "surface")?.value;
  const surface = ensureAppearance(pickedSurface || deriveSurface(primary), dark);
  const bg = dark ? mix("#0b1220", primary, 0.1) : mix(surface, "#ffffff", 0.1);
  const ink = dark ? DARK_INK : inkFor(surface);
  const muted = dark ? "#e2e8f0" : mutedOn(surface);
  const navy = dark
    ? mix("#020617", primary, 0.2)
    : isLight(primary)
      ? mix(primary, LIGHT_INK, 0.5)
      : primary;
  root.style.setProperty("--bg", bg);
  root.style.setProperty("--surface", surface);
  root.style.setProperty("--text", ink);
  root.style.setProperty("--ink", ink);
  root.style.setProperty("--on-surface", ink);
  root.style.setProperty("--muted", muted);
  root.style.setProperty("--muted-ink", muted);
  root.style.setProperty(
    "--line",
    dark ? mix("#1e293b", primary, 0.28) : mix(surface, LIGHT_INK, 0.16),
  );
  root.style.setProperty("--accent", accent);
  root.style.setProperty("--primary", primary);
  root.style.setProperty("--on-primary", inkFor(primary));
  root.style.setProperty("--navy", navy);
  root.style.setProperty(
    "--navy-deep",
    dark ? mix(DARK_INK, surface, 0.12) : mix(navy, LIGHT_INK, 0.18),
  );
  root.style.setProperty("--teal", accent);
  root.style.setProperty("--teal-deep", readableOn(accent, dark));
  root.style.setProperty("--magenta", secondary);
  root.style.setProperty("--cream", surface);
  applySemanticTokens(primary, accent, dark);
  applyAdminShellTokens(primary, accent, surface, ink, muted, root);
};

const applyAdminShellTokens = (
  primary: string,
  accent: string,
  surface: string,
  ink: string,
  muted: string,
  root: HTMLElement,
) => {
  root.style.setProperty("--admin-primary", primary);
  root.style.setProperty("--primary-70", primary);
  root.style.setProperty(
    "--admin-primary-hover",
    mix(primary, "#000000", isLight(primary) ? 0.14 : 0.08),
  );
  root.style.setProperty("--admin-primary-light", mix(primary, "#ffffff", 0.88));
  root.style.setProperty(
    "--admin-sidebar-gradient",
    `linear-gradient(180deg, ${primary} 0%, ${mix(primary, "#ffffff", 0.12)} 50%, ${mix(primary, "#000000", 0.08)} 100%)`,
  );
  root.style.setProperty(
    "--admin-avatar-gradient",
    `linear-gradient(135deg, ${primary} 0%, ${mix(primary, "#000000", 0.18)} 100%)`,
  );
  root.style.setProperty("--admin-surface", surface);
  root.style.setProperty("--admin-bg", mix(surface, primary, isLight(surface) ? 0.06 : 0.12));
  root.style.setProperty("--admin-text", ink);
  root.style.setProperty("--admin-muted", muted);
  root.style.setProperty("--admin-border", mix(surface, ink, isLight(surface) ? 0.16 : 0.28));
  root.style.setProperty("--admin-active", mix(surface, primary, isLight(surface) ? 0.1 : 0.18));
  root.style.setProperty("--admin-active-text", ink);
  root.style.setProperty("--focus", accent);
};
