export type ThemePreference = "light" | "dark";

const STORAGE_KEY = "hrms_theme";

export const THEME_OPTIONS: Array<{ id: ThemePreference; label: string; hint: string }> = [
  { id: "light", label: "Light", hint: "White background and light appearance." },
  { id: "dark", label: "Dark", hint: "Dark background and reduced glare." },
];

export const readThemePreference = (): ThemePreference => {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (raw === "dark") {
    return "dark";
  }
  if (raw === "light") {
    return "light";
  }
  return "light";
};

export const resolvedTheme = (
  preference: ThemePreference = readThemePreference(),
): "light" | "dark" => {
  if (preference === "dark") {
    return "dark";
  }
  return "light";
};

export const applyThemePreference = (preference: ThemePreference) => {
  const resolved = preference === "dark" ? "dark" : "light";
  localStorage.setItem(STORAGE_KEY, resolved);
  document.documentElement.dataset.theme = resolved;
  document.documentElement.dataset.themePref = resolved;
  window.dispatchEvent(
    new CustomEvent("hrms-theme-change", { detail: { preference: resolved, resolved } }),
  );
  return resolved;
};

export const initTheme = () => {
  const stored = localStorage.getItem(STORAGE_KEY);
  if (stored === "system") {
    localStorage.setItem(STORAGE_KEY, "light");
  }
  applyThemePreference(readThemePreference());
};
