import { useEffect, useMemo, useState } from "react";
import {
  applyColorScheme,
  inkFor,
  isLightColor,
  liveScheme,
  type ColorScheme,
  type ColorTokenDef,
} from "../lib/colors";

type Preset = { id: string; name: string; values: Record<string, string> };

type Props = {
  catalog: ColorTokenDef[];
  presets: Preset[];
  value: Record<string, string>;
  onChange: (next: Record<string, string>) => void;
  applyToDocument?: boolean;
};

const HEX6 = /^#([0-9a-fA-F]{6})$/;
const HEX3 = /^#([0-9a-fA-F]{3})$/;

const normalizeHex = (raw: string) => {
  const value = raw.trim();
  if (HEX6.test(value)) {
    return value.toLowerCase();
  }
  const short = HEX3.exec(value);
  if (!short) {
    return null;
  }
  const [r, g, b] = short[1];
  return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
};

const presetMatches = (preset: Preset, value: Record<string, string>) =>
  preset.values.primary === value.primary &&
  preset.values.secondary === value.secondary &&
  preset.values.accent === value.accent;

export default function ColorPalette({
  catalog,
  presets,
  value,
  onChange,
  applyToDocument = false,
}: Props) {
  const scheme = useMemo(() => liveScheme(value, catalog), [value, catalog]);
  const surfaceToken = scheme.tokens.find((item) => item.key === "surface");
  const [manualOverride, setManualOverride] = useState(false);

  useEffect(() => {
    if (!applyToDocument) return;
    applyColorScheme(scheme);
  }, [scheme, applyToDocument]);

  const applyPreset = (preset: Preset) => {
    const next = { ...preset.values };
    const keepSurface = Boolean(next.surface && !isLightColor(next.surface));
    if (!manualOverride && !keepSurface) {
      const { surface: _surface, ...picked } = next;
      onChange(picked);
      if (applyToDocument) {
        applyColorScheme(liveScheme(picked, catalog));
      }
      return;
    }
    onChange(next);
    if (applyToDocument) {
      applyColorScheme(liveScheme(next, catalog));
    }
  };

  const setToken = (key: string, color: string, auto: boolean) => {
    if (!manualOverride) {
      return;
    }
    if (auto) {
      onChange({ ...value, [key]: color });
      return;
    }
    onChange({ ...value, [key]: color });
  };

  const onToggleOverride = () => {
    if (manualOverride) {
      const next = { ...value };
      delete next.surface;
      onChange(next);
      setManualOverride(false);
      return;
    }
    onChange({
      ...value,
      surface: surfaceToken?.value || "#f7fafc",
    });
    setManualOverride(true);
  };

  return (
    <div className="palette">
      <div className="brand-colors-layout">
        <div className="brand-colors-main">
          <p className="palette-section-label">Start from a palette</p>
          <div className="palette-presets" role="listbox" aria-label="Color palettes">
            {presets.map((preset) => {
              const active = presetMatches(preset, value);
              return (
                <button
                  key={preset.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  className={`palette-preset ${active ? "is-active" : ""}`}
                  onClick={() => applyPreset(preset)}
                >
                  <span className="preset-swatches" aria-hidden>
                    {["surface", "secondary", "primary"].map((key) => (
                      <i key={`${preset.id}-${key}`} style={{ background: preset.values[key] }} />
                    ))}
                  </span>
                  <span className="palette-preset-name">{preset.name}</span>
                </button>
              );
            })}
          </div>

          <div className="palette-fine-tune-head">
            <p className="palette-section-label">Fine-tune colors</p>
            <label className="palette-override">
              <span>Manual override</span>
              <input type="checkbox" checked={manualOverride} onChange={onToggleOverride} />
            </label>
          </div>
          <div className="color-grid">
            {catalog.map((token) => {
              const current =
                value[token.key] ||
                scheme.tokens.find((item) => item.key === token.key)?.value ||
                "#245a73";
              const derived = token.auto && !manualOverride;
              return (
                <ColorField
                  key={token.key}
                  label={`${token.label}${derived ? " · auto" : ""}`}
                  value={current}
                  disabled={!manualOverride}
                  onChange={(color) => setToken(token.key, color, token.auto)}
                />
              );
            })}
          </div>
        </div>
        <PalettePreview scheme={scheme} />
      </div>
    </div>
  );
}

function ColorField({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  disabled?: boolean;
  onChange: (color: string) => void;
}) {
  const [hex, setHex] = useState(value);

  useEffect(() => {
    setHex(value);
  }, [value]);

  return (
    <label className={`color-field${disabled ? " is-disabled" : ""}`}>
      <span className="color-field-name">{label}</span>
      <span className="color-input">
        <input
          type="color"
          value={value}
          disabled={disabled}
          aria-label={label}
          onChange={(event) => onChange(event.target.value)}
        />
        <input
          className="color-hex"
          value={hex}
          disabled={disabled}
          readOnly={disabled}
          spellCheck={false}
          aria-label={`${label} hex`}
          size={7}
          maxLength={7}
          onChange={(event) => {
            if (disabled) {
              return;
            }
            const next = event.target.value;
            setHex(next);
            const normalized = normalizeHex(next);
            if (normalized) {
              onChange(normalized);
            }
          }}
          onBlur={() => setHex(value)}
        />
      </span>
    </label>
  );
}

function PalettePreview({ scheme }: { scheme: ColorScheme }) {
  const [previewTheme, setPreviewTheme] = useState<"light" | "dark">("light");
  const token = (key: string, fallback: string) =>
    scheme.tokens.find((item) => item.key === key)?.value || fallback;
  const primary = token("primary", "#245a73");
  const secondary = token("secondary", "#dceaf2");
  const accent = token("accent", "#245a73");
  const surface = token("surface", "#f7fafc");
  const isDark = previewTheme === "dark";
  const frameBg = isDark ? `color-mix(in srgb, #121820 84%, ${primary})` : surface;
  const frameInk = isDark ? "#f8fafc" : inkFor(surface);
  const muted = isDark ? "color-mix(in srgb, #f8fafc 55%, transparent)" : undefined;
  const searchBg = isDark
    ? `color-mix(in srgb, #0b1016 70%, ${primary})`
    : "color-mix(in srgb, #ffffff 82%, transparent)";

  return (
    <aside className="brand-live">
      <div className="brand-live-head">
        <p className="brand-live-kicker">Live preview</p>
        <div className="brand-live-theme" role="group" aria-label="Preview appearance">
          <button
            type="button"
            className={previewTheme === "light" ? "is-on" : ""}
            aria-pressed={previewTheme === "light"}
            onClick={() => setPreviewTheme("light")}
          >
            Light
          </button>
          <button
            type="button"
            className={previewTheme === "dark" ? "is-on" : ""}
            aria-pressed={previewTheme === "dark"}
            onClick={() => setPreviewTheme("dark")}
          >
            Dark
          </button>
        </div>
      </div>
      <div className="brand-live-frame" style={{ background: frameBg, color: frameInk }}>
        <div className="brand-live-bar" style={{ background: primary, color: inkFor(primary) }}>
          <span>People directory</span>
          <i style={{ background: secondary }} />
        </div>
        <div className="brand-live-body">
          <span
            className="brand-live-search"
            style={{ borderColor: secondary, background: searchBg, color: frameInk }}
          >
            Search people
          </span>
          <div className="brand-live-person">
            <b style={{ background: accent, color: inkFor(accent) }}>AE</b>
            <span>
              <strong>Jordan Lee</strong>
              <small style={muted ? { color: muted } : undefined}>Team member</small>
            </span>
            <em style={{ background: secondary, color: inkFor(secondary) }}>Active</em>
          </div>
          <div className="brand-live-person">
            <b style={{ background: secondary, color: inkFor(secondary) }}>MS</b>
            <span>
              <strong>Morgan Shah</strong>
              <small style={muted ? { color: muted } : undefined}>Analyst</small>
            </span>
            <em style={{ background: accent, color: inkFor(accent) }}>Leave</em>
          </div>
          <div className="brand-live-person">
            <b style={{ background: primary, color: inkFor(primary) }}>RK</b>
            <span>
              <strong>Riley Khan</strong>
              <small style={muted ? { color: muted } : undefined}>People partner</small>
            </span>
            <em style={{ background: secondary, color: inkFor(secondary) }}>Active</em>
          </div>
          <span className="brand-live-cta" style={{ background: primary, color: inkFor(primary) }}>
            Add person
          </span>
        </div>
      </div>
    </aside>
  );
}
