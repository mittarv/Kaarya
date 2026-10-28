import { useMemo } from "react";
import type { HrmsModule } from "../../lib/types";

type Props = {
  modules: HrmsModule[];
  selectedIds: string[];
  onChange: (selectedIds: string[]) => void;
  disabled?: boolean;
};

export default function EntityModulesSelector({
  modules,
  selectedIds,
  onChange,
  disabled = false,
}: Props) {
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  // Separate core modules from configurable modules
  const { coreModules, configurableModules } = useMemo(() => {
    const core: HrmsModule[] = [];
    const configurable: HrmsModule[] = [];
    for (const module of modules) {
      if (module.core) {
        core.push(module);
      } else {
        configurable.push(module);
      }
    }
    return { coreModules: core, configurableModules: configurable };
  }, [modules]);

  const toggleModule = (id: string, isCore: boolean) => {
    if (disabled || isCore) return;
    if (selectedSet.has(id)) {
      onChange(selectedIds.filter((item) => item !== id));
    } else {
      onChange([...selectedIds, id]);
    }
  };

  const selectAll = () => {
    if (disabled) return;
    const allIds = new Set(selectedIds);
    for (const mod of configurableModules) {
      allIds.add(mod.id);
    }
    for (const mod of coreModules) {
      allIds.add(mod.id);
    }
    onChange(Array.from(allIds));
  };

  const deselectOptional = () => {
    if (disabled) return;
    // Keep only core modules
    const coreIds = coreModules.map((mod) => mod.id);
    onChange(coreIds);
  };

  const resetToDefaults = () => {
    if (disabled) return;
    const defaults = modules.filter((m) => m.core || m.defaultEnabled).map((m) => m.id);
    onChange(defaults);
  };

  const activeCount = configurableModules.filter((m) => selectedSet.has(m.id)).length;

  return (
    <div className="entity-modules-selector">
      <div className="entity-modules-header">
        <div>
          <h4 className="entity-modules-title">Features & Capabilities</h4>
          <p className="entity-modules-subtitle">
            Select the features to enable for this entity. These directly control the side panel
            tools and workspaces available to its employees and administrators.
          </p>
        </div>
        <div className="entity-modules-actions">
          <span className="entity-modules-counter">
            {activeCount} of {configurableModules.length} enabled
          </span>
          <button
            type="button"
            className="entity-modules-btn"
            onClick={selectAll}
            disabled={disabled || activeCount === configurableModules.length}
          >
            Select all
          </button>
          <button
            type="button"
            className="entity-modules-btn"
            onClick={deselectOptional}
            disabled={disabled || activeCount === 0}
          >
            Deselect all
          </button>
          <button
            type="button"
            className="entity-modules-btn"
            onClick={resetToDefaults}
            disabled={disabled}
            title="Reset to recommended defaults"
          >
            Defaults
          </button>
        </div>
      </div>

      <div className="entity-modules-grid">
        {configurableModules.map((module) => {
          const isChecked = selectedSet.has(module.id);
          return (
            <div
              key={module.id}
              className={`entity-module-card ${isChecked ? "is-active" : "is-inactive"} ${
                disabled ? "is-disabled" : ""
              }`}
              onClick={() => toggleModule(module.id, false)}
              role="checkbox"
              aria-checked={isChecked}
              tabIndex={disabled ? -1 : 0}
              onKeyDown={(e) => {
                if (e.key === " " || e.key === "Enter") {
                  e.preventDefault();
                  toggleModule(module.id, false);
                }
              }}
            >
              <div className="entity-module-checkbox-wrapper">
                <input
                  type="checkbox"
                  id={`module-toggle-${module.id}`}
                  checked={isChecked}
                  disabled={disabled}
                  onChange={() => toggleModule(module.id, false)}
                  onClick={(e) => e.stopPropagation()}
                />
              </div>
              <div className="entity-module-info">
                <div className="entity-module-name-row">
                  <span className="entity-module-name">{module.name}</span>
                  {isChecked ? <span className="entity-module-badge is-active">Active</span> : null}
                </div>
                <p className="entity-module-desc">{module.description}</p>
              </div>
            </div>
          );
        })}
      </div>

      {coreModules.length > 0 ? (
        <div className="entity-modules-core-footer">
          <span className="entity-modules-core-label">Core features (always included):</span>{" "}
          {coreModules.map((m) => m.name).join(", ")}
        </div>
      ) : null}
    </div>
  );
}
