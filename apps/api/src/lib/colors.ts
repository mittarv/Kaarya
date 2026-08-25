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

export const COLOR_CATALOG: ColorTokenDef[] = [
  { key: "primary", label: "Primary", required: true, auto: false },
  { key: "secondary", label: "Secondary", required: true, auto: false },
  { key: "accent", label: "Accent", required: true, auto: false },
  { key: "surface", label: "Surface", required: false, auto: true },
];

export const MIN_PICKED_COLORS = 3;
export const MAX_PICKED_COLORS = 4;

export const COLOR_PRESETS: { id: string; name: string; values: Record<string, string> }[] = [
  {
    id: "ocean",
    name: "Ocean",
    values: { primary: "#0f766e", secondary: "#0284c7", accent: "#36d399" },
  },
  {
    id: "indigo",
    name: "Indigo",
    values: { primary: "#3730a3", secondary: "#4f46e5", accent: "#22d3ee" },
  },
  {
    id: "ember",
    name: "Ember",
    values: { primary: "#9a3412", secondary: "#ea580c", accent: "#fbbf24" },
  },
  {
    id: "forest",
    name: "Forest",
    values: { primary: "#14532d", secondary: "#15803d", accent: "#84cc16" },
  },
];

const HEX = /^#([0-9a-fA-F]{6})$/;

const clamp = (value: number) => Math.max(0, Math.min(255, Math.round(value)));

const hexToRgb = (hex: string) => {
  const match = HEX.exec(hex);
  if (!match) {
    throw new Error(`Invalid color ${hex}. Use #RRGGBB.`);
  }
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

export const buildColorScheme = (picked: Record<string, string>): ColorScheme => {
  const tokens: ColorToken[] = [];

  for (const def of COLOR_CATALOG) {
    const raw = picked[def.key]?.trim();
    if (raw) {
      hexToRgb(raw);
      tokens.push({
        key: def.key,
        label: def.label,
        value: raw.toLowerCase(),
        source: "picked",
      });
      continue;
    }

    if (def.auto) {
      const primary = picked.primary || tokens.find((token) => token.key === "primary")?.value;
      if (!primary) {
        throw new Error("Primary color is required to auto-build the palette.");
      }
      tokens.push({
        key: def.key,
        label: def.label,
        value: deriveSurface(primary),
        source: "derived",
      });
      continue;
    }

    if (def.required) {
      throw new Error(`${def.label} color is required.`);
    }
  }

  const pickedCount = tokens.filter((token) => token.source === "picked").length;
  if (pickedCount < MIN_PICKED_COLORS) {
    throw new Error(`Pick at least ${MIN_PICKED_COLORS} colors.`);
  }
  if (pickedCount > MAX_PICKED_COLORS) {
    throw new Error(`Pick at most ${MAX_PICKED_COLORS} colors.`);
  }

  return { tokens };
};

export const schemeToCssVars = (scheme: ColorScheme) =>
  Object.fromEntries(scheme.tokens.map((token) => [`--color-${token.key}`, token.value]));
