import { useEffect, useId, useMemo, useRef, useState } from "react";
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
import AdminPageHeader from "../admin/AdminPageHeader";
import { usePlatform } from "../admin/PlatformContext";

const THEME_KEYS = ["primary", "secondary", "accent", "surface"] as const;

type ThemePreset = { id: string; name: string; values: Record<string, string> };

const sameHex = (left?: string, right?: string) =>
  (left || "").toLowerCase() === (right || "").toLowerCase();

const presetMatching = (picked: Record<string, string>, presets: ThemePreset[]) =>
  presets.find((preset) => THEME_KEYS.every((key) => sameHex(picked[key], preset.values[key])));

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
  const [themeChoice, setThemeChoice] = useState("custom");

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

  const choosePreset = (preset: ThemePreset) => {
    setThemeChoice(preset.id);
    setColors({ ...preset.values });
  };

  const chooseCustom = () => {
    setThemeChoice("custom");
  };

  const startColorEdit = () => {
    const match = presetMatching(colors, presets);
    setThemeChoice(match?.id ?? "custom");
    setEditingColors(true);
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
                  Pick a ready-made theme, or customize primary, secondary, accent, and surface.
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
                  onClick={startColorEdit}
                >
                  Edit colors
                </Button>
              )}
            </div>
            {catalogError ? <p className="admin-inline-warn">{catalogError}</p> : null}
            {loading ? <p className="admin-loading">Loading color catalog…</p> : null}
            {!loading && !editingColors ? (
              <>
                <BrandPreview colors={previewColors} />
                <BrandSwatches catalog={catalog} colors={colors} />
              </>
            ) : null}
            {!loading && editingColors && catalog.length ? (
              <div className="brand-editor">
                <section className="brand-editor-pick" aria-label="Choose colors">
                  <div>
                    <h3>Choose colors</h3>
                    <p className="admin-help">
                      Select a fixed theme, or choose Customize to set each color yourself. The
                      preview updates with your selection.
                    </p>
                  </div>
                  <ThemeSelect
                    presets={presets}
                    choice={themeChoice}
                    colors={previewColors}
                    onPreset={choosePreset}
                    onCustomize={chooseCustom}
                  />
                  {themeChoice === "custom" ? (
                    <div className="brand-custom-colors">
                      <p className="admin-help">
                        Set primary, secondary, accent, and surface with the color pickers.
                      </p>
                      <div className="color-grid brand-custom-grid">
                        {catalog.map((token) => {
                          const current = previewColors[token.key] || "#0f766e";
                          const derived = token.auto && !colors[token.key];
                          return (
                            <label key={token.key} className="color-field">
                              <span>
                                {token.label}
                                {derived ? " · auto" : ""}
                              </span>
                              <span className="color-input">
                                <input
                                  type="color"
                                  value={current}
                                  aria-label={`${token.label} color`}
                                  onChange={(event) =>
                                    setColors({ ...colors, [token.key]: event.target.value })
                                  }
                                />
                                <code>{current}</code>
                              </span>
                              {token.auto ? (
                                <span className="color-field-foot">
                                  <button
                                    type="button"
                                    className="text-btn color-field-auto-btn"
                                    onClick={() => {
                                      if (colors[token.key]) {
                                        const next = { ...colors };
                                        delete next[token.key];
                                        setColors(next);
                                      } else {
                                        setColors({ ...colors, [token.key]: current });
                                      }
                                    }}
                                  >
                                    {colors[token.key] ? "Use auto" : "Override"}
                                  </button>
                                </span>
                              ) : null}
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <p className="admin-help">
                      This theme sets primary, secondary, accent, and surface together. Choose
                      Customize if you want different colors.
                    </p>
                  )}
                </section>
                <BrandPreview colors={previewColors} />
              </div>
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

function ThemeDots({ colors }: { colors: Record<string, string> }) {
  return (
    <span className="brand-theme-dots" aria-hidden>
      {THEME_KEYS.map((key) => (
        <i key={key} style={{ background: colors[key] || "#ffffff" }} />
      ))}
    </span>
  );
}

function ThemeSelect({
  presets,
  choice,
  colors,
  onPreset,
  onCustomize,
}: {
  presets: ThemePreset[];
  choice: string;
  colors: Record<string, string>;
  onPreset: (preset: ThemePreset) => void;
  onCustomize: () => void;
}) {
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const selected = presets.find((preset) => preset.id === choice);
  const label = selected?.name ?? "Customize";
  const dots = selected?.values ?? colors;

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className={`brand-theme-select${open ? " is-open" : ""}`} ref={rootRef}>
      <span className="brand-theme-field-label" id={`${listId}-label`}>
        Theme
      </span>
      <button
        type="button"
        className="brand-theme-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-labelledby={`${listId}-label`}
        onClick={() => setOpen((current) => !current)}
      >
        <ThemeDots colors={dots} />
        <span>{label}</span>
      </button>
      {open ? (
        <ul
          className="brand-theme-menu"
          id={listId}
          role="listbox"
          aria-labelledby={`${listId}-label`}
        >
          {presets.map((preset) => (
            <li key={preset.id}>
              <button
                type="button"
                role="option"
                aria-selected={preset.id === choice}
                className={`brand-theme-option${preset.id === choice ? " is-on" : ""}`}
                onClick={() => {
                  onPreset(preset);
                  setOpen(false);
                }}
              >
                <ThemeDots colors={preset.values} />
                <span>{preset.name}</span>
              </button>
            </li>
          ))}
          <li className="brand-theme-menu-split">
            <button
              type="button"
              role="option"
              aria-selected={choice === "custom"}
              className={`brand-theme-option${choice === "custom" ? " is-on" : ""}`}
              onClick={() => {
                onCustomize();
                setOpen(false);
              }}
            >
              <ThemeDots colors={colors} />
              <span>
                Customize
                <small>Pick primary, secondary, accent, and surface yourself</small>
              </span>
            </button>
          </li>
        </ul>
      ) : null}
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
  const [pane, setPane] = useState<"overview" | "entities">("overview");
  const primary = colors.primary || "#111111";
  const secondary = colors.secondary || "#ffffff";
  const accent = colors.accent || "#111111";
  const surface = colors.surface || "#f7f3ec";
  const onPrimary = inkOn(primary);
  const onAccent = inkOn(accent);
  return (
    <aside className="brand-preview-block" aria-label="Theme preview">
      <div className="brand-preview-intro">
        <p className="brand-preview-badge">Preview</p>
        <h3>How the app will look</h3>
        <p>
          This is a sample of Organization admin with the theme you selected. It is not your live
          workspace. Navigation, buttons, cards, and the page background update when you pick a
          theme or customize the colors.
        </p>
      </div>
      <div className="brand-live-preview" style={{ background: surface }}>
        <div className="brand-live-sidebar" style={{ background: secondary }} role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={pane === "overview"}
            className={`brand-live-nav${pane === "overview" ? " is-active" : ""}`}
            style={
              pane === "overview"
                ? { background: primary, color: onPrimary }
                : { color: primary, background: "transparent" }
            }
            onClick={() => setPane("overview")}
          >
            Overview
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={pane === "entities"}
            className={`brand-live-nav${pane === "entities" ? " is-active" : ""}`}
            style={
              pane === "entities"
                ? { background: primary, color: onPrimary }
                : { color: primary, background: "transparent" }
            }
            onClick={() => setPane("entities")}
          >
            Entities
          </button>
        </div>
        <div className="brand-live-main" style={{ background: surface }}>
          {pane === "overview" ? (
            <>
              <h3 style={{ color: primary }}>Organization</h3>
              <p className="brand-live-muted">People, leave, and policies use these colors.</p>
              <span className="brand-live-sample" style={{ color: accent }}>
                View entity
              </span>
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
            </>
          ) : (
            <>
              <h3 style={{ color: primary }}>Entities</h3>
              <p className="brand-live-muted">Each entity workspace uses these colors.</p>
              <div className="brand-live-card" style={{ background: secondary }}>
                <strong style={{ color: primary }}>Acme</strong>
                <span className="brand-live-chip" style={{ background: accent, color: onAccent }}>
                  Active entity
                </span>
              </div>
            </>
          )}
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
    </aside>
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
