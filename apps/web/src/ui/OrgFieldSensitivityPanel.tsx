import Select from "./Select";
import { useEffect, useState } from "react";
import { Info, X } from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import type { EmployeeCustomFieldDefinition, FieldSensitivityPolicy } from "../lib/types";
import ConfirmDialog from "../ui/ConfirmDialog";
import PagedTable from "./PagedTable";
import FormModal from "../ui/FormModal";
import LoadingMark from "../ui/LoadingMark";

type Row = FieldSensitivityPolicy;
type PolicyEdits = Partial<
  Pick<Row, "sensitive" | "sensitivityLevel" | "maskPattern" | "maskFirstN">
>;

const MASK_OPTIONS = [
  { value: "phone", label: "Last 4 (phone)" },
  { value: "email", label: "Email" },
  { value: "full", label: "Full mask" },
  { value: "last4", label: "Last 4 digits" },
  { value: "firstN", label: "First N visible" },
];

const LEVEL_OPTIONS = [
  { value: "standard", label: "Standard" },
  { value: "sensitive", label: "Sensitive" },
  { value: "highly_sensitive", label: "Highly sensitive" },
];

const PREVIEW_SAMPLE = "9551234567";

const previewMask = (pattern: string, maskFirstN: number | null | undefined) => {
  const raw = PREVIEW_SAMPLE;
  if (pattern === "full") {
    return "*".repeat(Math.min(raw.length, 12));
  }
  if (pattern === "email") {
    return "a********@example.com";
  }
  if (pattern === "phone" || pattern === "last4") {
    return `${"*".repeat(raw.length - 4)}${raw.slice(-4)}`;
  }
  if (pattern === "firstN") {
    const n = Math.max(1, Math.min(Number(maskFirstN) || 2, raw.length - 1));
    return `${raw.slice(0, n)}${"*".repeat(raw.length - n)}`;
  }
  return raw;
};

const FIRST_N_EXAMPLE = previewMask("firstN", 2);
const SENSITIVITY_HINT = `Sensitive employee fields are masked when someone else opens a People record. The employee, the entity admin, and a platform superadmin always see the full values. Everyone else uses reveal. To show the first characters only, set Mask pattern to “First N visible” and set First N — for example First N = 2 turns ${PREVIEW_SAMPLE} into ${FIRST_N_EXAMPLE}. The Phone and Last 4 patterns always keep the last 4 digits.`;

export default function OrgFieldSensitivityPanel({ canManage }: { canManage: boolean }) {
  const { showError, showSuccess } = useAppSnackbar();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedRows, setSavedRows] = useState<Row[]>([]);
  const [draftEdits, setDraftEdits] = useState<Record<string, PolicyEdits>>({});
  const [customDefinitions, setCustomDefinitions] = useState<EmployeeCustomFieldDefinition[]>([]);
  const [customModal, setCustomModal] = useState(false);
  const [infoModalOpen, setInfoModalOpen] = useState(false);
  const [customForm, setCustomForm] = useState({
    fieldKey: "",
    label: "",
    defaultSensitive: true,
    sensitivityLevel: "sensitive",
    maskPattern: "full",
    maskFirstN: "2",
  });
  const [pendingDeleteFieldId, setPendingDeleteFieldId] = useState<string | null>(null);
  const [deletingField, setDeletingField] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const rows = savedRows.map((row) => {
    const draft = draftEdits[row.key];
    return draft ? Object.assign({}, row, draft) : row;
  });

  const load = async () => {
    const body = await api<{
      success: true;
      data: { policies: Row[]; customDefinitions: EmployeeCustomFieldDefinition[] };
    }>("/api/org/field-sensitivity");
    setSavedRows(body.data.policies);
    setCustomDefinitions(body.data.customDefinitions);
  };

  const onStartEdit = () => {
    setIsEditing(true);
  };

  const onCancel = () => {
    setCustomModal(false);
    setDraftEdits({});
    setIsEditing(false);
  };

  useEffect(() => {
    void load()
      .catch((err) => showError(err instanceof Error ? err.message : "Could not load sensitivity."))
      .finally(() => setLoading(false));
  }, [showError]);

  const setRow = (key: string, patch: PolicyEdits) => {
    setDraftEdits((current) => ({ ...current, [key]: { ...current[key], ...patch } }));
  };

  const onSave = async () => {
    setSaving(true);
    try {
      const body = await api<{
        success: true;
        message: string;
        data: { policies: Row[] };
      }>("/api/org/field-sensitivity", {
        method: "PUT",
        body: JSON.stringify({
          settings: rows.map((row) => {
            const firstN =
              row.maskPattern === "firstN"
                ? Math.max(1, Math.min(Number(row.maskFirstN) || 2, 32))
                : null;
            return {
              fieldKey: row.key,
              sensitive: row.sensitive,
              sensitivityLevel: row.sensitivityLevel,
              maskPattern: row.maskPattern,
              maskFirstN: firstN,
            };
          }),
        }),
      });
      setSavedRows(body.data.policies);
      setDraftEdits({});
      setIsEditing(false);
      showSuccess(body.message || "Settings changed.");
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not save sensitivity settings.");
    } finally {
      setSaving(false);
    }
  };

  const createCustomField = async () => {
    if (!canManage || !isEditing || saving) return;

    if (!customForm.fieldKey.trim() || !customForm.label.trim()) {
      showError("Key and label are required.");
      return;
    }
    setSaving(true);
    try {
      const res = await api<{
        success: true;
        message?: string;
        data: EmployeeCustomFieldDefinition;
      }>("/api/org/field-sensitivity/custom-fields", {
        method: "POST",
        body: JSON.stringify({
          fieldKey: customForm.fieldKey.trim(),
          label: customForm.label.trim(),
          defaultSensitive: customForm.defaultSensitive,
          sensitivityLevel: customForm.sensitivityLevel,
          maskPattern: customForm.maskPattern,
          maskFirstN:
            customForm.maskPattern === "firstN"
              ? Number.parseInt(customForm.maskFirstN, 10) || 2
              : null,
        }),
      });
      setCustomModal(false);
      setCustomForm({
        fieldKey: "",
        label: "",
        defaultSensitive: true,
        sensitivityLevel: "sensitive",
        maskPattern: "full",
        maskFirstN: "2",
      });
      await load().then(
        () => showSuccess(res.message || "Custom field created."),
        () => {
          setCustomDefinitions((current) => [...current, res.data]);
          showError("Custom field was created, but the field list could not refresh.");
        },
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not create custom field.");
    } finally {
      setSaving(false);
    }
  };

  const deleteCustomField = async () => {
    if (!pendingDeleteFieldId || deletingField) {
      return;
    }
    const id = pendingDeleteFieldId;
    setDeletingField(true);
    try {
      const res = await api<{ success: true; message?: string }>(
        `/api/org/field-sensitivity/custom-fields/${id}`,
        { method: "DELETE" },
      );
      setIsEditing(false);
      setDraftEdits({});
      await load();
      showSuccess(res.message || "Custom field deleted.");
      setPendingDeleteFieldId(null);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not delete custom field.");
    } finally {
      setDeletingField(false);
    }
  };

  if (loading) {
    return <LoadingMark label="Loading field sensitivity" />;
  }

  return (
    <>
      {/* Top Header Row with Title and Circular Info Button */}
      <div className="settings-page-header">
        <h1 className="settings-page-title">Fields and Privacy</h1>
        <button
          type="button"
          className="settings-info-trigger-btn"
          onClick={() => setInfoModalOpen(true)}
          aria-label="Data sensitivity & masking explanation"
          title="Data sensitivity & masking"
        >
          <Info size={19} strokeWidth={2.2} />
        </button>
      </div>

      {/* Info Modal Popup (Screenshot 3) */}
      {infoModalOpen ? (
        <div
          className="settings-info-modal-overlay"
          onClick={() => setInfoModalOpen(false)}
          role="presentation"
        >
          <div
            className="settings-info-modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="settings-info-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="settings-info-modal-header">
              <h2 id="settings-info-title" className="settings-info-modal-title">
                Data sensitivity &amp; masking
              </h2>
              <button
                type="button"
                className="settings-info-modal-close-btn"
                onClick={() => setInfoModalOpen(false)}
                aria-label="Close"
              >
                <X size={20} strokeWidth={2.2} />
              </button>
            </div>
            <p className="settings-info-modal-body">{SENSITIVITY_HINT}</p>
          </div>
        </div>
      ) : null}

      {/* Main Settings Card Container (Screenshot 1 & 2) */}
      <div className="settings-main-card">
        {/* Custom employee fields section at top */}
        <div className="settings-custom-fields-header">
          <div className="settings-custom-fields-meta">
            <div className="settings-custom-fields-header-line">
              <span className="settings-custom-fields-title">Custom employee fields</span>
              <span className="settings-custom-fields-desc">
                Additional profile fields that use the same masking and reveal rules.
              </span>
            </div>
            {!customDefinitions.length ? (
              <div className="settings-custom-fields-empty">No custom fields yet.</div>
            ) : null}
          </div>

          {canManage ? (
            <div className="settings-card-actions">
              {isEditing ? (
                <button
                  type="button"
                  className="settings-btn-outline"
                  disabled={saving}
                  onClick={() => setCustomModal(true)}
                >
                  + Add custom field
                </button>
              ) : (
                <button type="button" className="settings-btn-primary" onClick={onStartEdit}>
                  Edit
                </button>
              )}
            </div>
          ) : null}
        </div>

        {/* Existing Custom Field Definitions (if any) */}
        {customDefinitions.length ? (
          <PagedTable
            items={customDefinitions}
            resetKey={customDefinitions.length}
            itemLabel="custom fields"
            className="settings-custom-table-wrapper"
          >
            {(pageRows) => (
              <table className="settings-table settings-custom-table">
                <thead>
                  <tr>
                    <th>Custom field</th>
                    <th>Key</th>
                    <th>Level</th>
                    <th>Mask pattern</th>
                    {canManage ? <th className="text-right">Action</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <span className="settings-field-name">{item.label}</span>
                      </td>
                      <td>
                        <code className="settings-key-pill">{item.fieldKey}</code>
                      </td>
                      <td>
                        <span className="settings-level-pill">
                          {item.sensitivityLevel.replace(/_/g, " ")}
                        </span>
                      </td>
                      <td>{item.maskPattern}</td>
                      {canManage ? (
                        <td className="text-right">
                          <button
                            type="button"
                            className="settings-btn-delete"
                            disabled={saving || deletingField}
                            onClick={() => setPendingDeleteFieldId(item.id)}
                          >
                            Delete
                          </button>
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </PagedTable>
        ) : null}

        <PagedTable
          items={rows}
          resetKey={rows.length}
          itemLabel="fields"
          className="settings-table-wrapper"
        >
          {(pageRows) => (
            <table className="settings-table">
              <thead>
                <tr>
                  <th className="col-field">Field</th>
                  <th className="col-sensitive text-center">Sensitive</th>
                  <th className="col-level">Level</th>
                  <th className="col-pattern">Mask pattern</th>
                  <th className="col-firstn text-center">First N</th>
                  <th className="col-preview">Preview</th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((row) => (
                  <tr key={row.key}>
                    <td className="col-field">
                      <span className="settings-field-name">
                        {row.label}
                        {row.custom ? <span className="settings-custom-tag">Custom</span> : null}
                      </span>
                    </td>
                    <td className="col-sensitive text-center">
                      <input
                        type="checkbox"
                        className="settings-checkbox"
                        checked={row.sensitive}
                        disabled={!canManage || !isEditing}
                        onChange={(event) => setRow(row.key, { sensitive: event.target.checked })}
                        aria-label={`${row.label} sensitive`}
                      />
                    </td>
                    <td className="col-level">
                      <Select
                        className="settings-select"
                        value={row.sensitivityLevel}
                        disabled={!canManage || !isEditing || !row.sensitive}
                        onChange={(nextValue) => setRow(row.key, { sensitivityLevel: nextValue })}
                        aria-label={`${row.label} sensitivity level`}
                        options={LEVEL_OPTIONS.map((opt) => ({
                          value: opt.value,
                          label: opt.label,
                        }))}
                      />
                    </td>
                    <td className="col-pattern">
                      <Select
                        className="settings-select"
                        value={row.maskPattern}
                        disabled={!canManage || !isEditing || !row.sensitive}
                        onChange={(nextValue) =>
                          setRow(row.key, {
                            maskPattern: nextValue,
                            maskFirstN: nextValue === "firstN" ? (row.maskFirstN ?? 2) : null,
                          })
                        }
                        aria-label={`${row.label} mask pattern`}
                        options={MASK_OPTIONS.map((opt) => ({
                          value: opt.value,
                          label: opt.label,
                        }))}
                      />
                    </td>
                    <td className="col-firstn text-center">
                      <input
                        type="text"
                        inputMode="numeric"
                        className="settings-firstn-input"
                        value={row.maskPattern === "firstN" ? (row.maskFirstN ?? 2) : ""}
                        placeholder="-"
                        disabled={!canManage || !isEditing || !row.sensitive}
                        onChange={(event) => {
                          const next = Number.parseInt(event.target.value, 10);
                          if (!Number.isFinite(next) || next < 1) {
                            return;
                          }
                          setRow(row.key, {
                            maskPattern: "firstN",
                            maskFirstN: Math.min(next, 32),
                          });
                        }}
                        aria-label={`${row.label} first N`}
                      />
                    </td>
                    <td className="col-preview">
                      <span className="settings-preview-pill">
                        {row.sensitive ? previewMask(row.maskPattern, row.maskFirstN) : "unmasked"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </PagedTable>

        {/* Bottom Toolbar: Save settings */}
        {canManage && isEditing ? (
          <div className="settings-card-footer">
            <div className="settings-card-actions">
              <button
                type="button"
                className="settings-btn-outline"
                disabled={saving}
                onClick={onCancel}
              >
                Cancel
              </button>
              <button
                type="button"
                className="settings-btn-primary"
                disabled={saving}
                onClick={() => void onSave()}
              >
                {saving ? "Saving…" : "Save settings"}
              </button>
            </div>
          </div>
        ) : null}
      </div>

      {/* Add Custom Field Modal */}
      <FormModal
        open={canManage && isEditing && customModal}
        title="Add custom field"
        busy={saving}
        submitLabel="Create field"
        onClose={() => {
          if (saving) return;
          setCustomModal(false);
        }}
        onSubmit={createCustomField}
      >
        <div className="grid-2">
          <label>
            Field key
            <input
              value={customForm.fieldKey}
              onChange={(event) =>
                setCustomForm((current) => ({ ...current, fieldKey: event.target.value }))
              }
              placeholder="passport_number"
              required
            />
          </label>
          <label>
            Label
            <input
              value={customForm.label}
              onChange={(event) =>
                setCustomForm((current) => ({ ...current, label: event.target.value }))
              }
              placeholder="Passport number"
              required
            />
          </label>
        </div>
        <label>
          <input
            type="checkbox"
            checked={customForm.defaultSensitive}
            onChange={(event) =>
              setCustomForm((current) => ({ ...current, defaultSensitive: event.target.checked }))
            }
          />{" "}
          Mark as sensitive by default
        </label>
      </FormModal>

      {/* Delete Custom Field Confirmation Dialog */}
      <ConfirmDialog
        open={Boolean(pendingDeleteFieldId)}
        title="Delete custom field?"
        description="This custom field and all stored values will be permanently deleted."
        confirmLabel="Delete field"
        danger
        busy={deletingField}
        onClose={() => !deletingField && setPendingDeleteFieldId(null)}
        onConfirm={() => void deleteCustomField()}
      />
    </>
  );
}
