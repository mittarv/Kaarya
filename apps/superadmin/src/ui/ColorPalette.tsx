import { useEffect, useMemo } from "react";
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
    const apply = () => applyColorScheme(scheme);
    apply();
    window.addEventListener("hrms-theme-change", apply);
    return () => window.removeEventListener("hrms-theme-change", apply);
  }, [scheme, applyToDocument]);

  return (
    <div className="palette">
      <div className="palette-layout">
        <div className="palette-controls">
          <div className="preset-row">
            {presets.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={`preset ${preset.values.primary === value.primary ? "is-active" : ""}`}
                onClick={() => onChange({ ...preset.values })}
              >
                <span className="preset-swatches">
                  {Object.values(preset.values).map((color, index) => (
                    <i key={`${preset.id}-${index}`} style={{ background: color }} />
                  ))}
                </span>
                {preset.name}
              </button>
            ))}
          </div>

          <div className="color-grid">
            {catalog.map((token) => {
              const current =
                value[token.key] ||
                scheme.tokens.find((item) => item.key === token.key)?.value ||
                "#0f766e";
              const derived = token.auto && !value[token.key];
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
                      disabled={derived}
                      onChange={(event) => {
                        if (token.auto) {
                          onChange({ ...value, [token.key]: event.target.value });
                          return;
                        }
                        const next = { ...value, [token.key]: event.target.value };
                        if (!value.surface) {
                          delete next.surface;
                        }
                        onChange(next);
                      }}
                    />
                    <code>{current}</code>
                  </span>
                  {token.auto ? (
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
                  ) : null}
                </label>
              );
            })}
          </div>
        </div>
        <div className="palette-preview-wrap">
          <p className="palette-preview-label">Live preview</p>
          <PalettePreview scheme={scheme} />
        </div>
      </div>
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
        <span>demo</span>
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
