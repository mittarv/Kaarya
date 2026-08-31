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
    "link",
    "eyebrow",
    "heading-accent",
    "focus",
    "color-primary",
    "color-secondary",
    "color-accent",
    "color-surface",
  ].forEach((key) => root.style.removeProperty(`--${key}`));
};

const applySemanticTokens = (primary: string, accent: string) => {
  const root = document.documentElement;
  const link = luminance(accent) > 0.42 ? accent : mix(accent, primary, 0.35);
  root.style.setProperty("--link", link);
  root.style.setProperty("--eyebrow", accent);
  root.style.setProperty("--heading-accent", primary);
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
  const accent = scheme.tokens.find((token) => token.key === "accent")?.value || primary;
  const dark = root.dataset.theme === "dark";
  if (dark) {
    const surface =
      scheme.tokens.find((token) => token.key === "surface" && token.source === "picked")?.value ||
      mix("#0f172a", primary, 0.18);
    const bg = mix("#020617", primary, 0.1);
    root.style.setProperty("--bg", bg);
    root.style.setProperty("--surface", surface);
    root.style.setProperty("--text", inkFor(bg));
    root.style.setProperty("--muted", mix(inkFor(bg), bg, 0.42));
    root.style.setProperty("--line", mix("#1e293b", primary, 0.2));
  } else {
    const surface =
      scheme.tokens.find((token) => token.key === "surface")?.value || deriveSurface(primary);
    const bg = mix(surface, primary, 0.06);
    root.style.setProperty("--bg", bg);
    root.style.setProperty("--surface", "#ffffff");
    root.style.setProperty("--text", inkFor(bg));
    root.style.setProperty("--muted", mix(inkFor(bg), bg, 0.42));
    root.style.setProperty("--line", mix(surface, "#0f172a", 0.14));
  }
  root.style.setProperty("--accent", accent);
  root.style.setProperty("--primary", primary);
  root.style.setProperty("--on-primary", inkFor(primary));
  applySemanticTokens(primary, accent);
};
