import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../lib/api";
import { readUser, refreshSession } from "../../lib/auth";
import { applyColorScheme, type ColorScheme } from "../../lib/colors";
import { useColorCatalog } from "../../lib/catalog";
import { IconCheck } from "../admin/icons";
import { usePlatform } from "../admin/PlatformContext";

const THEME_KEYS = ["primary", "secondary", "accent", "surface"] as const;

type ThemePreset = { id: string; name: string; values: Record<string, string> };

const FIGMA_PRESETS: ThemePreset[] = [
  {
    id: "cloud-blue",
    name: "Cloud blue",
    values: {
      primary: "#35658A",
      secondary: "#E6EEF6",
      accent: "#2E7CB8",
      surface: "#F0F2F5",
    },
  },
  {
    id: "pale-sage",
    name: "Pale sage",
    values: {
      primary: "#4B6C50",
      secondary: "#E0EADE",
      accent: "#709B70",
      surface: "#F0F4F0",
    },
  },
  {
    id: "deep-teal",
    name: "Deep teal",
    values: {
      primary: "#205859",
      secondary: "#D9EDED",
      accent: "#289F91",
      surface: "#EFF7F6",
    },
  },
  {
    id: "soft-indigo",
    name: "Soft indigo",
    values: {
      primary: "#504D8F",
      secondary: "#E6E5F5",
      accent: "#7263CC",
      surface: "#F2F1F8",
    },
  },
];

const sameHex = (left?: string, right?: string) =>
  (left || "").toLowerCase() === (right || "").toLowerCase();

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

const getInitialBranding = () => {
  const user = readUser();
  const picked = schemeToPicked(user?.colorScheme);
  return {
    name: user?.organizationName?.trim() || "",
    scheme: user?.colorScheme ?? null,
    colors: picked.primary ? picked : FIGMA_PRESETS[0].values,
  };
};

function getLuminance(hex: string): number {
  const clean = hex.replace("#", "");
  const rgb =
    clean.length === 6
      ? [
          parseInt(clean.slice(0, 2), 16) / 255,
          parseInt(clean.slice(2, 4), 16) / 255,
          parseInt(clean.slice(4, 6), 16) / 255,
        ]
      : [0.2, 0.2, 0.2];
  const a = rgb.map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2];
}

function getContrastRatio(hex1: string, hex2: string): number {
  const l1 = getLuminance(hex1);
  const l2 = getLuminance(hex2);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

type BrandingPayload = {
  organizationName?: string;
  colorScheme: ColorScheme;
  colors?: Record<string, string>;
};

export default function BrandingSettingsPage() {
  const { setNotice, setError } = usePlatform();
  const { catalog: _catalog, presets: serverPresets, error: catalogError } = useColorCatalog();

  const presets = useMemo(() => {
    if (serverPresets && serverPresets.length > 0) {
      return serverPresets.map((p) => ({
        id: p.id,
        name: p.name,
        values: {
          primary: p.values.primary || "#5267bf",
          secondary: p.values.secondary || "#f8fafc",
          accent: p.values.accent || "#3b82f6",
          surface: p.values.surface || "#ffffff",
          ...p.values,
        },
      }));
    }
    return FIGMA_PRESETS;
  }, [serverPresets]);

  const initialBranding = useMemo(() => getInitialBranding(), []);
  const [savedScheme, setSavedScheme] = useState<ColorScheme | null>(initialBranding.scheme);
  const [savedName, setSavedName] = useState(initialBranding.name);
  const [organizationName, setOrganizationName] = useState(initialBranding.name);
  const [colors, setColors] = useState<Record<string, string>>(initialBranding.colors);
  const [_loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);

  const baseline = useMemo(
    () => JSON.stringify({ name: savedName, colors: schemeToPicked(savedScheme) }),
    [savedName, savedScheme],
  );
  const dirty = JSON.stringify({ name: organizationName.trim(), colors }) !== baseline;

  useEffect(() => {
    void api<{ success: true; data: BrandingPayload }>("/api/platform/branding")
      .then((body) => {
        const name = body.data.organizationName?.trim() || "";
        setSavedName(name);
        setOrganizationName(name);
        setSavedScheme(body.data.colorScheme);
        const incomingColors = body.data.colors ?? schemeToPicked(body.data.colorScheme);
        if (incomingColors.primary) {
          setColors(incomingColors);
        }
        applyColorScheme(body.data.colorScheme);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "Could not load branding.");
      })
      .finally(() => {
        setLoading(false);
      });
  }, [setError]);

  const onSave = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!editing || !dirty || saving) return;
    if (!organizationName.trim()) {
      setError("Organization name is required.");
      return;
    }
    setSaving(true);
    setError("");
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
      await refreshSession();
      setNotice(body.message || "Branding saved.");
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save branding changes.");
    } finally {
      setSaving(false);
    }
  };

  const onReset = () => {
    setOrganizationName(savedName);
    const restored = schemeToPicked(savedScheme);
    if (restored.primary) {
      setColors(restored);
    } else {
      setColors(FIGMA_PRESETS[0].values);
    }
  };

  const activePreset = useMemo(() => {
    return presets.find((preset) => THEME_KEYS.every((k) => sameHex(colors[k], preset.values[k])));
  }, [colors, presets]);

  const primaryContrast = useMemo(() => {
    const primaryHex = colors.primary || "#35658a";
    return getContrastRatio("#ffffff", primaryHex);
  }, [colors.primary]);

  const primaryLuminancePass = primaryContrast >= 4.5;
  const previewColor = (key: string, fallback: string) =>
    /^#[0-9a-f]{6}$/i.test(colors[key] ?? "") ? colors[key] : fallback;
  const previewPrimary = previewColor("primary", "#4255cb");
  const previewSecondary = previewColor("secondary", "#e8ebfa");
  const previewStatusText =
    getContrastRatio("#ffffff", previewSecondary) >= getContrastRatio("#0f172a", previewSecondary)
      ? "#ffffff"
      : "#0f172a";
  const previewSurface = previewColor("surface", "#ffffff");
  const previewAccent = previewColor("accent", "#2e3d98");

  const colorInputRefs = {
    primary: useRef<HTMLInputElement>(null),
    secondary: useRef<HTMLInputElement>(null),
    accent: useRef<HTMLInputElement>(null),
    surface: useRef<HTMLInputElement>(null),
  };

  const handleColorChange = (key: string, value: string) => {
    setColors((prev) => ({
      ...prev,
      [key]: value,
    }));
  };

  return (
    <div className="figma-branding-dashboard">
      {/* Page Header matching Figma Frame 427320081 */}
      <div className="figma-branding-header">
        <div>
          <h1 className="figma-branding-title">Brand & appearance</h1>
          <p className="figma-branding-subtitle">
            Name and colors shown in Organization admin and every entity workspace.
          </p>
        </div>
        <button
          type="button"
          className={`figma-branding-btn-save${editing ? "" : " is-active"}`}
          disabled={editing}
          onClick={() => setEditing(true)}
        >
          Edit
        </button>
      </div>

      {catalogError ? <p className="admin-inline-warn">{catalogError}</p> : null}

      {/* Main 2-column layout */}
      <div className="figma-branding-grid">
        {/* Left Column (682px) */}
        <div className="figma-branding-left">
          {/* Organization Name Card */}
          <div className="figma-branding-card is-org-name">
            <label className="figma-branding-label" htmlFor="brand-org-name-input">
              Organization name
            </label>
            <input
              id="brand-org-name-input"
              className="figma-branding-input"
              value={organizationName}
              onChange={(e) => setOrganizationName(e.target.value)}
              placeholder="e.g. Acme Corp"
              autoComplete="off"
              disabled={!editing}
            />
          </div>

          {/* Color Theme Card */}
          <div className="figma-branding-card is-color-theme">
            <div className="figma-card-header-copy">
              <h2 className="figma-card-title">Color theme</h2>
              <p className="figma-card-subtitle">Pick a starting palette, then fine-tune below.</p>
            </div>

            {/* 4 Preset Palette Cards */}
            <div className="figma-palette-grid">
              {presets.map((preset) => {
                const isSelected = activePreset?.id === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    className={`figma-palette-card ${isSelected ? "is-selected" : ""}`}
                    disabled={!editing}
                    onClick={() => {
                      if (!editing) return;
                      setColors({ ...preset.values });
                    }}
                    aria-label={`Select ${preset.name} theme`}
                  >
                    {isSelected && (
                      <span
                        className="figma-palette-check-badge"
                        style={{ background: preset.values.primary }}
                      >
                        <IconCheck width={11} height={11} strokeWidth={2.8} />
                      </span>
                    )}
                    <div className="figma-palette-dots">
                      <span
                        className="figma-palette-dot dot-1"
                        style={{ background: preset.values.primary }}
                      />
                      <span
                        className="figma-palette-dot dot-2"
                        style={{ background: preset.values.secondary }}
                      />
                      <span
                        className="figma-palette-dot dot-3"
                        style={{ background: preset.values.accent }}
                      />
                    </div>
                    <span className="figma-palette-name">{preset.name}</span>
                  </button>
                );
              })}
            </div>

            {/* Divider line matching Figma reference */}
            <hr className="figma-color-theme-divider" />

            {/* Fine-tune 2x2 Color Inputs Grid */}
            <div className="figma-color-inputs-grid">
              {THEME_KEYS.map((key) => {
                const label = key.charAt(0).toUpperCase() + key.slice(1);
                const val = colors[key] || "#ffffff";
                return (
                  <div key={key} className="figma-color-field">
                    <label className="figma-color-label">{label}</label>
                    <div
                      className={`figma-color-box${editing ? "" : " is-readonly"}`}
                      onClick={() => {
                        if (!editing) return;
                        colorInputRefs[key]?.current?.click();
                      }}
                    >
                      <span
                        className="figma-color-swatch"
                        style={{ background: val }}
                        title={editing ? "Click to open color picker" : undefined}
                      />
                      <input
                        type="color"
                        ref={colorInputRefs[key]}
                        value={val.startsWith("#") && val.length === 7 ? val : "#35658a"}
                        onChange={(e) => handleColorChange(key, e.target.value)}
                        disabled={!editing}
                        style={{ display: "none" }}
                      />
                      <input
                        type="text"
                        className="figma-color-hex-input"
                        value={val}
                        onChange={(e) => handleColorChange(key, e.target.value)}
                        disabled={!editing}
                        spellCheck={false}
                        autoComplete="off"
                        onClick={(e) => e.stopPropagation()}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Draft colors are scoped to this preview until Save succeeds. */}
        <div className="figma-branding-preview">
          <div className="figma-brand-preview-heading">
            <h2 className="figma-preview-title">Live preview</h2>
            <span>Preview only · not applied</span>
          </div>
          <div className="figma-brand-preview-app" style={{ background: previewSurface }}>
            <aside className="figma-brand-preview-nav" style={{ background: previewPrimary }}>
              <strong>{organizationName.trim() || "Organization name"}</strong>
              <small>Kaarya</small>
              <span className="is-current">Dashboard</span>
              <span>My Requests</span>
              <span>Time &amp; Attendance</span>
              <span>People &amp; Policies</span>
              <span>Pay &amp; benefits</span>
            </aside>
            <div className="figma-brand-preview-content">
              <div className="figma-brand-preview-toolbar">Super admin</div>
              <h3>Dashboard</h3>
              <p>Welcome back to Kaarya</p>
              <div className="figma-brand-preview-stats">
                <div>
                  <small>Employees</small>
                  <strong>—</strong>
                </div>
                <div>
                  <small>Today's attendance</small>
                  <strong>—</strong>
                </div>
              </div>
              <div className="figma-brand-preview-filters">
                <span>Search employees</span>
                <span>All departments ⌄</span>
                <b style={{ background: previewAccent }}>+ Add employee</b>
              </div>
              <div className="figma-brand-preview-table">
                <div>
                  <span>Employee</span>
                  <span>Department</span>
                  <span>Status</span>
                </div>
                <div>
                  <span>Employee profile</span>
                  <span>Engineering</span>
                  <span
                    className="figma-brand-preview-status"
                    style={{ background: previewSecondary, color: previewStatusText }}
                  >
                    Active
                  </span>
                </div>
                <div>
                  <span>Employee profile</span>
                  <span>Finance</span>
                  <span
                    className="figma-brand-preview-status"
                    style={{ background: previewSecondary, color: previewStatusText }}
                  >
                    Active
                  </span>
                </div>
              </div>
            </div>
          </div>
          <p className="figma-preview-contrast-note">
            Palette changes stay in this preview until you save. Text contrast:{" "}
            {primaryLuminancePass ? "pass" : "caution"} ({primaryContrast.toFixed(1)}:1).
          </p>
        </div>
      </div>

      {editing ? (
        <div className="figma-branding-footer">
          <div className="figma-branding-footer-left">
            {dirty ? (
              <>
                <span className="figma-unsaved-dot" />
                <span className="figma-unsaved-text">You have unsaved changes</span>
              </>
            ) : (
              <span className="figma-saved-text">No unsaved changes</span>
            )}
          </div>
          <div className="figma-branding-footer-actions">
            <button
              type="button"
              className="figma-branding-btn-reset"
              onClick={() => {
                onReset();
                setEditing(false);
              }}
              disabled={saving}
            >
              Cancel
            </button>
            <button
              type="button"
              className={`figma-branding-btn-save ${dirty && !saving ? "is-active" : ""}`}
              onClick={() => void onSave()}
              disabled={!dirty || saving}
            >
              {saving ? "Saving…" : "Save changes"}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
