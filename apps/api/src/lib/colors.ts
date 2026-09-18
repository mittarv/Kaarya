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
    id: "linen-navy",
    name: "Linen Navy",
    values: {
      primary: "#033348",
      secondary: "#cc3366",
      accent: "#12b9b4",
      surface: "#f4eee6",
    },
  },
  {
    id: "arctic-blue",
    name: "Arctic Blue",
    values: {
      primary: "#245a73",
      secondary: "#dceaf2",
      accent: "#245a73",
      surface: "#f7fafc",
    },
  },
  {
    id: "soft-indigo",
    name: "Soft Indigo",
    values: {
      primary: "#4a568a",
      secondary: "#e0e4f5",
      accent: "#4a568a",
      surface: "#f8f9fd",
    },
  },
  {
    id: "cool-mint",
    name: "Cool Mint",
    values: {
      primary: "#287067",
      secondary: "#d9ece7",
      accent: "#287067",
      surface: "#f5faf8",
    },
  },
  {
    id: "cloud-blue",
    name: "Cloud Blue",
    values: {
      primary: "#35658a",
      secondary: "#dceaf7",
      accent: "#35658a",
      surface: "#fafcff",
    },
  },
  {
    id: "pale-sage",
    name: "Pale Sage",
    values: {
      primary: "#4f6854",
      secondary: "#dde8da",
      accent: "#4f6854",
      surface: "#f8faf7",
    },
  },
  {
    id: "midnight-blue",
    name: "Midnight Blue",
    values: {
      primary: "#172f3d",
      secondary: "#bfd5e2",
      accent: "#172f3d",
      surface: "#f5f8fa",
    },
  },
  {
    id: "slate-ice",
    name: "Slate & Ice",
    values: {
      primary: "#263a44",
      secondary: "#cbd7dd",
      accent: "#263a44",
      surface: "#f6f8f9",
    },
  },
  {
    id: "indigo-night",
    name: "Indigo Night",
    values: {
      primary: "#252b52",
      secondary: "#cdd3eb",
      accent: "#252b52",
      surface: "#f7f8fc",
    },
  },
  {
    id: "deep-teal",
    name: "Deep Teal",
    values: {
      primary: "#163f3d",
      secondary: "#c6deda",
      accent: "#163f3d",
      surface: "#f4f9f8",
    },
  },
  {
    id: "graphite-ocean",
    name: "Graphite Ocean",
    values: {
      primary: "#1d3544",
      secondary: "#c8d8e1",
      accent: "#1d3544",
      surface: "#f7f9fa",
    },
  },
  {
    id: "obsidian-teal",
    name: "Obsidian Teal",
    values: {
      primary: "#5eead4",
      secondary: "#a78bfa",
      accent: "#2dd4bf",
      surface: "#101c22",
    },
  },
  {
    id: "midnight-violet",
    name: "Midnight Violet",
    values: {
      primary: "#c4b5fd",
      secondary: "#f472b6",
      accent: "#8b5cf6",
      surface: "#171526",
    },
  },
  {
    id: "charcoal-copper",
    name: "Charcoal Copper",
    values: {
      primary: "#fbbf24",
      secondary: "#fb7185",
      accent: "#f59e0b",
      surface: "#1d1b17",
    },
  },
];

export const DEFAULT_ORG_COLORS = COLOR_PRESETS[0].values;

export const isColorScheme = (value: unknown): value is ColorScheme => {
  if (!value || typeof value !== "object" || !("tokens" in value)) {
    return false;
  }
  const tokens = (value as ColorScheme).tokens;
  return Array.isArray(tokens) && tokens.length > 0;
};

export const schemeToPicked = (scheme: ColorScheme | null | undefined): Record<string, string> => {
  const next: Record<string, string> = {};
  for (const token of scheme?.tokens || []) {
    if (token.source === "derived" && token.key === "surface") {
      continue;
    }
    next[token.key] = token.value;
  }
  return next;
};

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
