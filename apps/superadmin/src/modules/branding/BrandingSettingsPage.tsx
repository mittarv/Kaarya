import { useEffect, useMemo, useState } from "react";
import { api } from "../../lib/api";
import { refreshSession } from "../../lib/auth";
import { applyColorScheme, type ColorScheme } from "../../lib/colors";
import { submitHandler, useColorCatalog } from "../../lib/catalog";
import Button from "../../ui/Button";
import ColorPalette from "../../ui/ColorPalette";
import AdminPageHeader from "../admin/AdminPageHeader";
import { usePlatform } from "../admin/PlatformContext";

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

type BrandingPayload = {
  colorScheme: ColorScheme;
  colors?: Record<string, string>;
};

export default function BrandingSettingsPage() {
  const { setNotice, setError } = usePlatform();
  const { catalog, presets, error: catalogError } = useColorCatalog();
  const [savedScheme, setSavedScheme] = useState<ColorScheme | null>(null);
  const [colors, setColors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const baseline = useMemo(() => JSON.stringify(schemeToPicked(savedScheme)), [savedScheme]);
  const dirty = JSON.stringify(colors) !== baseline;

  useEffect(() => {
    void api<{ success: true; data: BrandingPayload }>("/api/platform/branding")
      .then((body) => {
        setSavedScheme(body.data.colorScheme);
        setColors(body.data.colors ?? schemeToPicked(body.data.colorScheme));
        applyColorScheme(body.data.colorScheme);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "Could not load platform colors.");
      })
      .finally(() => setLoading(false));
  }, [setError]);

  const onSave = submitHandler(async () => {
    if (!dirty) {
      return;
    }
    setSaving(true);
    try {
      const body = await api<{ success: true; message: string; data: BrandingPayload }>(
        "/api/platform/branding",
        {
          method: "PATCH",
          body: JSON.stringify({ colors }),
        },
      );
      setSavedScheme(body.data.colorScheme);
      setColors(body.data.colors ?? schemeToPicked(body.data.colorScheme));
      applyColorScheme(body.data.colorScheme);
      await refreshSession();
      setNotice(body.message || "Platform colors saved.");
    } finally {
      setSaving(false);
    }
  }, setError);

  const onReset = () => {
    setColors(schemeToPicked(savedScheme));
    applyColorScheme(savedScheme);
  };

  return (
    <div className="branding-settings">
      <AdminPageHeader
        title="Branding"
        description="Configure once here for the superadmin console and every entity workspace. Entity admins cannot change these colors."
      />

      <div className="admin-page-body">
        <form className="admin-card admin-form-card" onSubmit={onSave}>
          <div className="admin-form-section">
            <h2>Brand colors</h2>
            <p className="admin-help">
              Changes apply platform-wide, including all entity workspaces.
            </p>
            {catalogError ? <p className="admin-inline-warn">{catalogError}</p> : null}
            {loading ? <p className="admin-loading">Loading color catalog…</p> : null}
            {!loading && catalog.length ? (
              <ColorPalette
                catalog={catalog}
                presets={presets}
                value={colors}
                onChange={setColors}
                applyToDocument
              />
            ) : null}
          </div>
          <div className="admin-form-footer">
            <Button type="button" variant="ghost" disabled={!dirty || saving} onClick={onReset}>
              Reset
            </Button>
            <Button type="submit" className="admin-btn-primary" disabled={!dirty || saving}>
              {saving ? "Saving…" : "Save changes"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
