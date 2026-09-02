export const ELEGANT_COLOR_PRESETS: {
  id: string;
  name: string;
  values: Record<string, string>;
}[] = [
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
];

const CURRENT_PRESET_IDS = new Set(ELEGANT_COLOR_PRESETS.map((preset) => preset.id));

export const resolveColorPresets = (
  presets: { id: string; name: string; values: Record<string, string> }[],
) => {
  if (!presets.length || presets.some((preset) => !CURRENT_PRESET_IDS.has(preset.id))) {
    return ELEGANT_COLOR_PRESETS;
  }
  return presets;
};
