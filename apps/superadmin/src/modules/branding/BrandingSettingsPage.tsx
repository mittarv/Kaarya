import { useEffect, useId, useMemo, useRef, useState } from "react";
import { api } from "../../lib/api";
import { refreshSession } from "../../lib/auth";
import { applyColorScheme, liveScheme, type ColorScheme } from "../../lib/colors";
import { submitHandler, useColorCatalog } from "../../lib/catalog";
import Button from "../../ui/Button";
import SaveBar from "../../ui/SaveBar";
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

  const startEdit = () => {
    const match = presetMatching(colors, presets);
    setThemeChoice(match?.id ?? "custom");
    setEditingColors(true);
  };

  const currentThemeName = presetMatching(colors, presets)?.name ?? "Custom";

  const choosePreset = (preset: ThemePreset) => {
    setThemeChoice(preset.id);
    setColors({ ...preset.values });
  };

  const chooseCustom = () => {
    setThemeChoice("custom");
  };

  return (
    <div className="branding-settings">
      <AdminPageHeader title="Brand & appearance" />

      <div className="admin-page-body">
        <form className="admin-card admin-form-card" onSubmit={onSave}>
          <div className="admin-form-section">
            <h2>Organization</h2>
            {editingColors ? (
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
            ) : (
              <p className="brand-org-name">{organizationName || "—"}</p>
            )}
          </div>
          <div className="admin-form-section">
            <div className="brand-colors-head">
              <div>
                <h2>Brand colors</h2>
                {!loading ? (
                  <p className="brand-current-theme">
                    Current theme — <strong>{currentThemeName}</strong>
                  </p>
                ) : null}
              </div>
              {!loading && !editingColors ? (
                <Button type="button" className="admin-btn-primary" onClick={startEdit}>
                  Edit
                </Button>
              ) : null}
              {editingColors ? (
                <Button type="button" variant="ghost" disabled={saving} onClick={onReset}>
                  Back
                </Button>
              ) : null}
            </div>
            {catalogError ? <p className="admin-inline-warn">{catalogError}</p> : null}
            {loading ? <p className="admin-loading">Loading color catalog…</p> : null}
            {!loading && !editingColors ? (
              <div className="brand-swatches" aria-label="Current theme colors">
                {THEME_KEYS.map((key) => (
                  <div className="brand-swatch" key={key}>
                    <i style={{ background: previewColors[key] || "#ffffff" }} />
                    <span>{key.charAt(0).toUpperCase() + key.slice(1)}</span>
                  </div>
                ))}
              </div>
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
          {editingColors ? (
            <SaveBar
              dirty={dirty}
              saving={saving}
              onDiscard={onReset}
              saveType="submit"
              discardLabel="Cancel"
            />
          ) : null}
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
  const [appearance, setAppearance] = useState<"light" | "dark">("light");
  const primary = colors.primary || "#111111";
  const secondary = colors.secondary || "#ffffff";
  const accent = colors.accent || "#111111";
  const surface = colors.surface || "#f7f3ec";
  const dark = appearance === "dark";
  const pageBg = dark ? "#12161c" : surface;
  const sideBg = dark ? "#1c2430" : secondary;
  const cardBg = dark ? "#243040" : secondary;
  const heading = dark ? "#f4f7fb" : primary;
  const muted = dark ? "#b7c0cc" : undefined;
  const onPrimary = inkOn(primary);
  const onAccent = inkOn(accent);
  return (
    <aside className="brand-preview-block" aria-label="Theme preview">
      <div className="brand-preview-intro">
        <div className="brand-preview-intro-row">
          <p className="brand-preview-badge">Preview</p>
          <div className="sa-seg" role="group" aria-label="Preview appearance">
            <button
              type="button"
              aria-pressed={appearance === "light"}
              onClick={() => setAppearance("light")}
            >
              Light
            </button>
            <button
              type="button"
              aria-pressed={appearance === "dark"}
              onClick={() => setAppearance("dark")}
            >
              Dark
            </button>
          </div>
        </div>
        <h3>How the app will look</h3>
      </div>
      <div className="brand-live-preview" style={{ background: pageBg }}>
        <div className="brand-live-sidebar" style={{ background: sideBg }} role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={pane === "overview"}
            className={`brand-live-nav${pane === "overview" ? " is-active" : ""}`}
            style={
              pane === "overview"
                ? { background: primary, color: onPrimary }
                : { color: heading, background: "transparent" }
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
                : { color: heading, background: "transparent" }
            }
            onClick={() => setPane("entities")}
          >
            Entities
          </button>
        </div>
        <div className="brand-live-main" style={{ background: pageBg }}>
          {pane === "overview" ? (
            <>
              <h3 style={{ color: heading }}>Organization</h3>
              <p className="brand-live-muted" style={muted ? { color: muted } : undefined}>
                People, leave, and policies use these colors.
              </p>
              <span className="brand-live-sample" style={{ color: accent }}>
                View entity
              </span>
              <div className="brand-live-card" style={{ background: cardBg }}>
                <strong style={{ color: heading }}>Acme</strong>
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
              <h3 style={{ color: heading }}>Entities</h3>
              <p className="brand-live-muted" style={muted ? { color: muted } : undefined}>
                Each entity workspace uses these colors.
              </p>
              <div className="brand-live-card" style={{ background: cardBg }}>
                <strong style={{ color: heading }}>Acme</strong>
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
