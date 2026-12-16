import { useMemo, useState } from "react";
import type { HrmsModule } from "../../lib/types";
import AdminModal from "../../ui/AdminModal";
import Button from "../../ui/Button";

type Props = {
  modules: HrmsModule[];
  selectedIds: string[];
  onChange: (selectedIds: string[]) => void;
  disabled?: boolean;
};

const SYSTEM_INFRA_MODULE_IDS = new Set(["identity", "organization"]);

export default function EntityModulesSelector({
  modules,
  selectedIds,
  onChange,
  disabled = false,
}: Props) {
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const [pendingSelection, setPendingSelection] = useState<string[] | null>(null);

  // Separate background system infra (Identity, Entity) from user-facing feature modules
  const { systemModules, visibleModules, selectableModules } = useMemo(() => {
    const system: HrmsModule[] = [];
    const visible: HrmsModule[] = [];
    const selectable: HrmsModule[] = [];
    for (const module of modules) {
      if (SYSTEM_INFRA_MODULE_IDS.has(module.id)) {
        system.push(module);
      } else {
        visible.push(module);
        if (!module.core) {
          selectable.push(module);
        }
      }
    }
    return { systemModules: system, visibleModules: visible, selectableModules: selectable };
  }, [modules]);

  const toggleModule = (id: string, isLocked: boolean) => {
    if (disabled || isLocked) return;
    if (selectedSet.has(id)) {
      onChange(selectedIds.filter((item) => item !== id));
    } else {
      const next = [...selectedIds, id];
      if (id === "leave_by_email") setPendingSelection(next);
      else onChange(next);
    }
  };

  const selectAll = () => {
    if (disabled) return;
    const allIds = new Set(selectedIds);
    for (const mod of modules) {
      allIds.add(mod.id);
    }
    const next = Array.from(allIds);
    if (!selectedSet.has("leave_by_email") && allIds.has("leave_by_email")) {
      setPendingSelection(next);
    } else {
      onChange(next);
    }
  };

  const deselectOptional = () => {
    if (disabled) return;
    // Keep only core modules (Identity, Entity, UAM)
    const coreIds = modules.filter((mod) => mod.core).map((mod) => mod.id);
    onChange(coreIds);
  };

  const resetToDefaults = () => {
    if (disabled) return;
    const defaults = modules.filter((m) => m.core || m.defaultEnabled).map((m) => m.id);
    onChange(defaults);
  };

  const activeCount = selectableModules.filter((m) => selectedSet.has(m.id)).length;

  return (
    <>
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
              {activeCount} of {selectableModules.length} optional enabled
            </span>
            <button
              type="button"
              className="entity-modules-btn"
              onClick={selectAll}
              disabled={disabled || activeCount === selectableModules.length}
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
          {visibleModules.map((module) => {
            const isLocked = Boolean(module.core);
            const isChecked = isLocked || selectedSet.has(module.id);
            return (
              <div
                key={module.id}
                className={`entity-module-card ${isChecked ? "is-active" : "is-inactive"} ${
                  isLocked ? "is-locked" : ""
                } ${disabled ? "is-disabled" : ""}`}
                onClick={() => toggleModule(module.id, isLocked)}
                role="checkbox"
                aria-checked={isChecked}
                tabIndex={disabled || isLocked ? -1 : 0}
                onKeyDown={(e) => {
                  if (e.key === " " || e.key === "Enter") {
                    e.preventDefault();
                    toggleModule(module.id, isLocked);
                  }
                }}
              >
                <div className="entity-module-checkbox-wrapper">
                  <input
                    type="checkbox"
                    id={`module-toggle-${module.id}`}
                    checked={isChecked}
                    disabled={disabled || isLocked}
                    onChange={() => toggleModule(module.id, isLocked)}
                    onClick={(e) => e.stopPropagation()}
                    aria-disabled={isLocked || undefined}
                  />
                </div>
                <div className="entity-module-info">
                  <div className="entity-module-name-row">
                    <span className="entity-module-name">{module.name}</span>
                    {isLocked ? (
                      <span
                        className="entity-module-badge is-locked"
                        title="Required system feature"
                      >
                        Required
                      </span>
                    ) : isChecked ? (
                      <span className="entity-module-badge is-active">Active</span>
                    ) : null}
                  </div>
                  <p className="entity-module-desc">{module.description}</p>
                </div>
              </div>
            );
          })}
        </div>

        {systemModules.length > 0 ? (
          <div className="entity-modules-core-footer">
            <span className="entity-modules-core-label">
              System infrastructure (always included):
            </span>{" "}
            {systemModules.map((m) => m.name).join(", ")}
          </div>
        ) : null}
      </div>
      {pendingSelection ? (
        <AdminModal
          title="Before enabling Leave by email"
          subtitle="After enabling, connect the mailbox (or group-member inbox) that receives leave requests."
          onClose={() => setPendingSelection(null)}
          size="md"
          footer={
            <>
              <Button type="button" variant="ghost" onClick={() => setPendingSelection(null)}>
                Cancel
              </Button>
              <Button
                type="button"
                className="admin-btn-primary"
                onClick={() => {
                  onChange(pendingSelection);
                  setPendingSelection(null);
                }}
              >
                Enable feature
              </Button>
            </>
          }
        >
          <div className="entity-modules-subtitle leave-email-guide">
            <p>
              Employees email your leave address or Google Group. Kaarya checks the connected
              mailbox at the one or two times chosen for the entity (11:00 and 23:00 if none are
              chosen), verifies the sender, and creates the leave request. A missed minute is
              checked on the next pass.
            </p>
            <ol className="leave-email-guide-steps">
              <li>
                <strong>Use an existing mailbox + App Password</strong>
                <span>
                  If employees email a Google Group (like <code>leaves@company.com</code>), make
                  sure an existing inbox (or HR group) receives a copy, then generate an App
                  Password for that inbox. No DNS or server changes are needed.
                </span>
              </li>
              <li>
                <strong>Open Configure Leave by email</strong>
                <span>
                  Enter the address employees write to, the IMAP server (e.g.{" "}
                  <code>imap.gmail.com</code>), mailbox login, optional folder/label, and App
                  Password. Kaarya tests the connection before saving.
                </span>
              </li>
              <li>
                <strong>Share the format with employees</strong>
                <span>
                  Subject <code>Leave request</code>; body <code>Leave type: Casual Leave</code> and{" "}
                  <code>Dates: 01/12/2026 to 10/12/2026</code> (<code>today</code> /{" "}
                  <code>tomorrow</code> also work). Sender must match the employee’s work email. The
                  month and leave type are required. If either is missing, nothing is added and the
                  employee is asked to resend the email.
                </span>
              </li>
            </ol>
          </div>
        </AdminModal>
      ) : null}
    </>
  );
}
