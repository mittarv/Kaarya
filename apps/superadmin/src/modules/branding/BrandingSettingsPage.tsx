import { useEffect, useMemo, useState } from "react";
import { api } from "../../lib/api";
import { refreshSession } from "../../lib/auth";
import {
  applyColorScheme,
  liveScheme,
  type ColorScheme,
  type ColorTokenDef,
} from "../../lib/colors";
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
  organizationName?: string;
  colorScheme: ColorScheme;
  colors?: Record<string, string>;
};

export default function BrandingSettingsPage() {
  const { setNotice, setError } = usePlatform();
  const { catalog, presets, error: catalogError } = useColorCatalog();
  const [savedScheme, setSavedScheme] = useState<ColorScheme | null>(null);
  const [savedName, setSavedName] = useState("");
  const [organizationName, setOrganizationName] = useState("");
  const [colors, setColors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editingColors, setEditingColors] = useState(false);

  const baseline = useMemo(
    () => JSON.stringify({ name: savedName, colors: schemeToPicked(savedScheme) }),
    [savedName, savedScheme],
  );
  const dirty = JSON.stringify({ name: organizationName.trim(), colors }) !== baseline;
  const previewColors = useMemo(() => {
    if (!catalog.length) return colors;
    return Object.fromEntries(
      liveScheme(colors, catalog).tokens.map((token) => [token.key, token.value]),
    );
  }, [catalog, colors]);

  useEffect(() => {
    void api<{ success: true; data: BrandingPayload }>("/api/platform/branding")
      .then((body) => {
        const name = body.data.organizationName?.trim() || "";
        setSavedName(name);
        setOrganizationName(name);
        setSavedScheme(body.data.colorScheme);
        setColors(body.data.colors ?? schemeToPicked(body.data.colorScheme));
        applyColorScheme(body.data.colorScheme);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "Could not load branding.");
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
          body: JSON.stringify({ organizationName: organizationName.trim(), colors }),
        },
      );
      const name = body.data.organizationName?.trim() || organizationName.trim();
      setSavedName(name);
      setOrganizationName(name);
      setSavedScheme(body.data.colorScheme);
      setColors(body.data.colors ?? schemeToPicked(body.data.colorScheme));
      applyColorScheme(body.data.colorScheme);
      setEditingColors(false);
      await refreshSession();
      setNotice(body.message || "Branding saved.");
    } finally {
      setSaving(false);
    }
  }, setError);

  const restoreSavedColors = () => {
    setColors(schemeToPicked(savedScheme));
    applyColorScheme(savedScheme);
  };

  const onReset = () => {
    setOrganizationName(savedName);
    restoreSavedColors();
    setEditingColors(false);
  };

  const cancelColorEdit = () => {
    restoreSavedColors();
    setEditingColors(false);
  };

  return (
    <div className="branding-settings">
      <AdminPageHeader title="Brand & Appearance" />

      <div className="admin-page-body">
        <form className="admin-card admin-form-card" onSubmit={onSave}>
          <div className="admin-form-section">
            <h2>Organization</h2>
            <p className="admin-help">This name appears in Organization admin, including login.</p>
            <label className="admin-field">
              <span>Organization name</span>
              <input
                value={organizationName}
                onChange={(event) => setOrganizationName(event.target.value)}
                required
                minLength={2}
                maxLength={100}
                autoComplete="organization"
                placeholder="Acme"
              />
            </label>
          </div>
          <div className="admin-form-section">
            <div className="brand-colors-head">
              <div>
                <h2>Brand colors</h2>
                <p className="admin-help">
                  Changes apply organization-wide, including all entity workspaces.
                </p>
              </div>
              {editingColors ? (
                <Button type="button" variant="ghost" disabled={saving} onClick={cancelColorEdit}>
                  Cancel
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={loading || saving}
                  onClick={() => setEditingColors(true)}
                >
                  Edit colors
                </Button>
              )}
            </div>
            <BrandPreview colors={previewColors} />
            {catalogError ? <p className="admin-inline-warn">{catalogError}</p> : null}
            {loading ? <p className="admin-loading">Loading color catalog…</p> : null}
            {!loading && !editingColors ? (
              <BrandSwatches catalog={catalog} colors={colors} />
            ) : null}
            {!loading && editingColors && catalog.length ? (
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

function inkOn(hex: string) {
  const raw = hex.replace("#", "");
  if (!/^[0-9a-fA-F]{6}$/.test(raw)) return "#111111";
  const r = Number.parseInt(raw.slice(0, 2), 16);
  const g = Number.parseInt(raw.slice(2, 4), 16);
  const b = Number.parseInt(raw.slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 > 160 ? "#111111" : "#ffffff";
}

function BrandPreview({ colors }: { colors: Record<string, string> }) {
  const primary = colors.primary || "#111111";
  const secondary = colors.secondary || "#ffffff";
  const accent = colors.accent || "#111111";
  const surface = colors.surface || "#f7f3ec";
  const onPrimary = inkOn(primary);
  const onAccent = inkOn(accent);
  return (
    <div className="brand-preview-block">
      <p className="brand-preview-label">Preview</p>
      <div className="brand-live-preview" style={{ background: surface }} aria-label="Preview">
        <div className="brand-live-sidebar" style={{ background: secondary }}>
          <span
            className="brand-live-nav is-active"
            style={{ background: primary, color: onPrimary }}
          >
            Overview
          </span>
          <span className="brand-live-nav" style={{ color: primary }}>
            Entities
          </span>
        </div>
        <div className="brand-live-main" style={{ background: surface }}>
          <h3 style={{ color: primary }}>Organization</h3>
          <p className="brand-live-muted">People, leave, and policies use these colors.</p>
          <a
            href="#brand-preview"
            style={{ color: accent }}
            onClick={(event) => event.preventDefault()}
          >
            View entity
          </a>
          <div className="brand-live-card" style={{ background: secondary }}>
            <strong style={{ color: primary }}>Acme</strong>
            <span className="brand-live-chip" style={{ background: accent, color: onAccent }}>
              Accent
            </span>
          </div>
          <button
            type="button"
            className="brand-live-btn"
            style={{ background: primary, color: onPrimary }}
          >
            Primary action
          </button>
        </div>
      </div>
      <ul className="brand-preview-legend">
        <li>
          <i style={{ background: primary }} />
          Primary — navigation and buttons
        </li>
        <li>
          <i style={{ background: secondary }} />
          Secondary — sidebar and cards
        </li>
        <li>
          <i style={{ background: accent }} />
          Accent — links and badges
        </li>
        <li>
          <i style={{ background: surface }} />
          Surface — page background
        </li>
      </ul>
    </div>
  );
}

function BrandSwatches({
  catalog,
  colors,
}: {
  catalog: ColorTokenDef[];
  colors: Record<string, string>;
}) {
  const tokens = catalog.length
    ? catalog
    : [
        { key: "primary", label: "Primary" },
        { key: "secondary", label: "Secondary" },
        { key: "accent", label: "Accent" },
        { key: "surface", label: "Surface" },
      ];
  const scheme = catalog.length ? liveScheme(colors, catalog) : null;
  const colorFor = (key: string) =>
    scheme?.tokens.find((token) => token.key === key)?.value || colors[key] || "transparent";
  return (
    <div className="brand-swatches">
      {tokens.map((token) => (
        <div key={token.key} className="brand-swatch">
          <i style={{ background: colorFor(token.key) }} />
          <span>{token.label}</span>
        </div>
      ))}
    </div>
  );
}
