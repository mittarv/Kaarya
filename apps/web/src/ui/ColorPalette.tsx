import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  applyColorScheme,
  inkFor,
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

  useEffect(() => {
    if (!applyToDocument) return;
    applyColorScheme(scheme);
  }, [scheme, applyToDocument]);

  const applyPreset = (preset: Preset) => {
    const next = { ...preset.values };
    onChange(next);
    if (applyToDocument) {
      applyColorScheme(liveScheme(next, catalog));
    }
  };

  const setToken = (key: string, color: string, auto: boolean) => {
    if (auto) {
      onChange({ ...value, [key]: color });
      return;
    }
    const next = { ...value, [key]: color };
    if (!value.surface) {
      delete next.surface;
    }
    onChange(next);
  };

  return (
    <div className="palette">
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
                {["primary", "secondary", "accent"].map((key) => (
                  <i key={`${preset.id}-${key}`} style={{ background: preset.values[key] }} />
                ))}
              </span>
              <span className="palette-preset-name">{preset.name}</span>
            </button>
          );
        })}
      </div>

      <p className="palette-section-label">Fine-tune colors</p>
      <div className="color-grid">
        {catalog.map((token) => {
          const current =
            value[token.key] ||
            scheme.tokens.find((item) => item.key === token.key)?.value ||
            "#0f766e";
          const derived = token.auto && !value[token.key];
          return (
            <ColorField
              key={token.key}
              label={`${token.label}${derived ? " · auto" : ""}`}
              value={current}
              disabled={derived}
              onChange={(color) => setToken(token.key, color, token.auto)}
              action={
                token.auto ? (
                  <button
                    type="button"
                    className="text-btn"
                    onClick={() => {
                      if (value[token.key]) {
                        const next = { ...value };
                        delete next[token.key];
                        onChange(next);
                      } else {
                        onChange({ ...value, [token.key]: current });
                      }
                    }}
                  >
                    {value[token.key] ? "Use auto" : "Override"}
                  </button>
                ) : null
              }
            />
          );
        })}
      </div>
      <PalettePreview scheme={scheme} />
    </div>
  );
}

function ColorField({
  label,
  value,
  disabled,
  onChange,
  action,
}: {
  label: string;
  value: string;
  disabled?: boolean;
  onChange: (color: string) => void;
  action?: ReactNode;
}) {
  const [hex, setHex] = useState(value);

  useEffect(() => {
    setHex(value);
  }, [value]);

  return (
    <div className="color-field">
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
          spellCheck={false}
          aria-label={`${label} hex`}
          size={7}
          maxLength={7}
          onChange={(event) => {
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
      {action}
    </div>
  );
}

function PalettePreview({ scheme }: { scheme: ColorScheme }) {
  const token = (key: string, fallback: string) =>
    scheme.tokens.find((item) => item.key === key)?.value || fallback;
  const primary = token("primary", "#033348");
  const secondary = token("secondary", "#0284c7");
  const accent = token("accent", "#12b9b4");
  const surface = token("surface", "#f4eee6");

  return (
    <div className="brand-live" style={{ background: surface, color: inkFor(surface) }}>
      <div className="brand-live-bar" style={{ background: primary, color: inkFor(primary) }}>
        <span>Preview</span>
        <i style={{ background: accent }} />
      </div>
      <div className="brand-live-body">
        <strong>People</strong>
        <div className="brand-live-pills">
          <span style={{ background: accent, color: inkFor(accent) }}>Leave</span>
          <span style={{ background: secondary, color: inkFor(secondary) }}>Payroll</span>
        </div>
      </div>
    </div>
  );
}
