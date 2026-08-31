import { useEffect, useMemo, useState } from "react";
import { api, ApiError } from "../lib/api";
import { patchStoredOrg, readUser } from "../lib/auth";
import { useAppSnackbar } from "../lib/app-snackbar";
import { applyColorScheme, type ColorScheme } from "../lib/colors";
import { useColorCatalog } from "../lib/catalog";
import {
  applyThemePreference,
  readThemePreference,
  THEME_OPTIONS,
  type ThemePreference,
} from "../lib/theme";
import type { Organization } from "../lib/types";
import Button from "../ui/Button";
import LoadingMark from "../ui/LoadingMark";
import ColorPalette from "../ui/ColorPalette";

const mapError = (err: unknown, fallback: string) =>
  err instanceof ApiError ? err.message || fallback : fallback;

const schemeToPicked = (scheme: ColorScheme | null | undefined): Record<string, string> => {
  const next: Record<string, string> = {};
  for (const token of scheme?.tokens || []) {
    if (token.source === "derived" && token.key === "surface") {
      continue;
    }
    next[token.key] = token.value;
  }
  return next;
};

export default function OrgSettingsPage({
  organization,
  onOrganizationChange,
}: {
  organization: Organization;
  onOrganizationChange: (organization: Organization) => void;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const { catalog, presets, error: catalogError } = useColorCatalog();
  const [theme, setTheme] = useState<ThemePreference>(() => readThemePreference());
  const [colors, setColors] = useState<Record<string, string>>(() =>
    schemeToPicked(organization.colorScheme),
  );
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setColors(schemeToPicked(organization.colorScheme));
  }, [organization.id, organization.colorScheme]);

  useEffect(() => {
    return () => {
      const user = readUser();
      applyColorScheme(user?.colorScheme || organization.colorScheme);
    };
  }, [organization.colorScheme]);

  const baseline = useMemo(
    () => JSON.stringify(schemeToPicked(organization.colorScheme)),
    [organization.colorScheme],
  );
  const dirty = JSON.stringify(colors) !== baseline;

  const onThemeChange = (next: ThemePreference) => {
    setTheme(next);
    applyThemePreference(next);
    const user = readUser();
    applyColorScheme(user?.colorScheme || organization.colorScheme);
    showSuccess("Theme updated.");
  };

  const onSaveColors = async () => {
    setSaving(true);
    try {
      const body = await api<{ success: true; message: string; data: Organization }>(
        "/api/org/branding",
        {
          method: "PATCH",
          body: JSON.stringify({ colors }),
        },
      );
      patchStoredOrg({ colorScheme: body.data.colorScheme });
      const user = readUser();
      applyColorScheme(user?.colorScheme || body.data.colorScheme);
      onOrganizationChange(body.data);
      showSuccess(body.message || "Organization colors saved.");
    } catch (err) {
      showError(mapError(err, "Could not save organization colors."));
    } finally {
      setSaving(false);
    }
  };

  const onResetColors = () => {
    setColors(schemeToPicked(organization.colorScheme));
    const user = readUser();
    applyColorScheme(user?.colorScheme || organization.colorScheme);
  };

  return (
    <>
      <header className="app-hero">
        <p className="eyebrow">Administration</p>
        <h1>Settings</h1>
        <p className="lede">
          Appearance for this device, and the organization color scheme used across the workspace.
        </p>
      </header>

      <section className="card">
        <h2>Theme</h2>
        <p className="hint">Applies on this browser only. Light is the default appearance.</p>
        <div className="theme-choice-row" role="radiogroup" aria-label="Theme">
          {THEME_OPTIONS.map((option) => (
            <label
              key={option.id}
              className={`theme-choice ${theme === option.id ? "is-active" : ""}`}
            >
              <input
                type="radio"
                name="theme"
                value={option.id}
                checked={theme === option.id}
                onChange={() => onThemeChange(option.id)}
              />
              <strong>{option.label}</strong>
              <span>{option.hint}</span>
            </label>
          ))}
        </div>
      </section>

      <section className="card">
        <div className="company-profile-head">
          <div>
            <h2>Organization colors</h2>
            <p className="hint">
              Brand palette for {organization.name}. Changes apply for everyone in this
              organization.
            </p>
          </div>
          <div className="page-header-actions">
            <Button variant="ghost" disabled={!dirty || saving} onClick={onResetColors}>
              Reset
            </Button>
            <Button
              className={saving ? "is-busy" : ""}
              disabled={!dirty || saving}
              onClick={() => void onSaveColors()}
            >
              {saving ? "Saving…" : "Save colors"}
            </Button>
          </div>
        </div>
        {catalogError ? <p className="error">{catalogError}</p> : null}
        {catalog.length ? (
          <ColorPalette
            catalog={catalog}
            presets={presets}
            value={colors}
            onChange={setColors}
            applyToDocument
          />
        ) : (
          <LoadingMark label="Loading color catalog" />
        )}
      </section>
    </>
  );
}
