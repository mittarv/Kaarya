import Select from "./Select";
import { useEffect, useState } from "react";
import { Info, X } from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import type { EmployeeCustomFieldDefinition, FieldSensitivityPolicy } from "../lib/types";
import ConfirmDialog from "../ui/ConfirmDialog";
import PagedTable from "./PagedTable";
import RowActions from "./RowActions";
import TextInput from "./TextInput";
import FormModal from "../ui/FormModal";
import LoadingMark from "../ui/LoadingMark";

type Row = FieldSensitivityPolicy;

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

const labelFor = (options: Array<{ value: string; label: string }>, value: string) =>
  options.find((opt) => opt.value === value)?.label ?? value;

const FIELD_KEY_PATTERN = /^[a-z][a-z0-9_]*$/;

/** passport_number from "Passport number": matches the API's key rule. */
const keyFromLabel = (label: string) =>
  label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^[^a-z]+|_+$/g, "")
    .slice(0, 64);

const EMPTY_CUSTOM_FORM = {
  fieldKey: "",
  keyEdited: false,
  label: "",
  defaultSensitive: true,
  sensitivityLevel: "sensitive",
  maskPattern: "full",
  maskFirstN: "2",
};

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
  const [rows, setRows] = useState<Row[]>([]);
  const [customDefinitions, setCustomDefinitions] = useState<EmployeeCustomFieldDefinition[]>([]);
  const [customModal, setCustomModal] = useState(false);
  const [infoModalOpen, setInfoModalOpen] = useState(false);
  const [customForm, setCustomForm] = useState(EMPTY_CUSTOM_FORM);
  const [customSubmitted, setCustomSubmitted] = useState(false);
  const [pendingDeleteFieldId, setPendingDeleteFieldId] = useState<string | null>(null);
  const [deletingField, setDeletingField] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [baselineRows, setBaselineRows] = useState<Row[]>([]);

  const load = async () => {
    const body = await api<{
      success: true;
      data: { policies: Row[]; customDefinitions: EmployeeCustomFieldDefinition[] };
    }>("/api/org/field-sensitivity");
    setRows(body.data.policies);
    setBaselineRows(body.data.policies);
    setCustomDefinitions(body.data.customDefinitions);
  };

  const onStartEdit = () => {
    setBaselineRows(rows);
    setIsEditing(true);
  };

  const onCancel = () => {
    setRows(baselineRows);
    setIsEditing(false);
  };

  useEffect(() => {
    void load()
      .catch((err) => showError(err instanceof Error ? err.message : "Could not load sensitivity."))
      .finally(() => setLoading(false));
  }, [showError]);

  const setRow = (key: string, patch: Partial<Row>) => {
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));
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
      setRows(body.data.policies);
      setBaselineRows(body.data.policies);
      setIsEditing(false);
      showSuccess(body.message || "Settings changed.");
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not save sensitivity settings.");
    } finally {
      setSaving(false);
    }
  };

  const createCustomField = async () => {
    if (!customForm.label.trim() || !FIELD_KEY_PATTERN.test(customForm.fieldKey)) {
      setCustomSubmitted(true);
      return;
    }
    setSaving(true);
    try {
      const res = await api<{ success: true; message?: string }>(
        "/api/org/field-sensitivity/custom-fields",
        {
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
        },
      );
      await load();
      setCustomModal(false);
      setCustomForm(EMPTY_CUSTOM_FORM);
      setCustomSubmitted(false);
      showSuccess(res.message || "Custom field created.");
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

      <section className="settings-main-card" aria-labelledby="settings-fields-title">
        {/* One header for both states, so Edit never moves the table. */}
        <div className="settings-card-head">
          <div className="settings-card-copy">
            <h2 id="settings-fields-title" className="settings-card-title">
              Employee fields
            </h2>
            <p className="settings-card-desc">
              {isEditing
                ? "Choose which fields are sensitive and how their values are masked."
                : "Sensitive fields are masked for everyone except the employee, entity admins, and platform superadmins."}
            </p>
          </div>
          {canManage ? (
            <div className="settings-card-actions">
              {isEditing ? (
                <>
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={saving}
                    onClick={onCancel}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className={`btn-primary${saving ? " is-busy" : ""}`}
                    disabled={saving}
                    onClick={() => void onSave()}
                  >
                    Save settings
                  </button>
                </>
              ) : (
                <button type="button" className="btn-primary" onClick={onStartEdit}>
                  Edit
                </button>
              )}
            </div>
          ) : null}
        </div>

        <PagedTable
          items={rows}
          resetKey={rows.length}
          itemLabel="fields"
          className="settings-table-wrap"
        >
          {(pageRows) => (
            <table className="settings-table">
              <colgroup>
                <col className="col-field" />
                <col className="col-sensitive" />
                <col className="col-level" />
                <col className="col-pattern" />
                <col className="col-firstn" />
                <col className="col-preview" />
              </colgroup>
              <thead>
                <tr>
                  <th scope="col">Field</th>
                  <th scope="col">Sensitive</th>
                  <th scope="col">Level</th>
                  <th scope="col">Mask pattern</th>
                  <th scope="col">First N</th>
                  <th scope="col">Preview</th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((row) => {
                  const editable = canManage && isEditing;
                  return (
                    <tr key={row.key}>
                      <td>
                        <span className="settings-cell">
                          <span className="settings-field-name">{row.label}</span>
                          {row.custom ? <span className="settings-custom-tag">Custom</span> : null}
                        </span>
                      </td>
                      <td>
                        <span className="settings-cell">
                          {editable ? (
                            <input
                              type="checkbox"
                              className="settings-checkbox"
                              checked={row.sensitive}
                              onChange={(event) =>
                                setRow(row.key, { sensitive: event.target.checked })
                              }
                              aria-label={`${row.label} sensitive`}
                            />
                          ) : (
                            <span className={`settings-flag${row.sensitive ? " is-on" : ""}`}>
                              {row.sensitive ? "Yes" : "No"}
                            </span>
                          )}
                        </span>
                      </td>
                      <td>
                        <span className="settings-cell">
                          {editable ? (
                            <Select
                              className="settings-select"
                              value={row.sensitivityLevel}
                              disabled={!row.sensitive}
                              onChange={(nextValue) =>
                                setRow(row.key, { sensitivityLevel: nextValue })
                              }
                              aria-label={`${row.label} sensitivity level`}
                              options={LEVEL_OPTIONS}
                            />
                          ) : row.sensitive ? (
                            labelFor(LEVEL_OPTIONS, row.sensitivityLevel)
                          ) : (
                            <span className="settings-muted">—</span>
                          )}
                        </span>
                      </td>
                      <td>
                        <span className="settings-cell">
                          {editable ? (
                            <Select
                              className="settings-select"
                              value={row.maskPattern}
                              disabled={!row.sensitive}
                              onChange={(nextValue) =>
                                setRow(row.key, {
                                  maskPattern: nextValue,
                                  maskFirstN: nextValue === "firstN" ? (row.maskFirstN ?? 2) : null,
                                })
                              }
                              aria-label={`${row.label} mask pattern`}
                              options={MASK_OPTIONS}
                            />
                          ) : row.sensitive ? (
                            labelFor(MASK_OPTIONS, row.maskPattern)
                          ) : (
                            <span className="settings-muted">—</span>
                          )}
                        </span>
                      </td>
                      <td>
                        <span className="settings-cell">
                          {editable && row.sensitive && row.maskPattern === "firstN" ? (
                            <input
                              type="text"
                              inputMode="numeric"
                              className="settings-firstn-input"
                              value={row.maskFirstN ?? 2}
                              onChange={(event) => {
                                const next = Number.parseInt(event.target.value, 10);
                                if (!Number.isFinite(next) || next < 1) {
                                  return;
                                }
                                setRow(row.key, { maskFirstN: Math.min(next, 32) });
                              }}
                              aria-label={`${row.label} first N`}
                            />
                          ) : row.sensitive && row.maskPattern === "firstN" ? (
                            (row.maskFirstN ?? 2)
                          ) : (
                            <span className="settings-muted">—</span>
                          )}
                        </span>
                      </td>
                      <td>
                        <span className="settings-cell">
                          <span className="settings-preview-pill">
                            {row.sensitive
                              ? previewMask(row.maskPattern, row.maskFirstN)
                              : "Not masked"}
                          </span>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </PagedTable>
      </section>

      <section className="settings-main-card" aria-labelledby="settings-custom-title">
        <div className="settings-card-head">
          <div className="settings-card-copy">
            <h2 id="settings-custom-title" className="settings-card-title">
              Custom employee fields
            </h2>
            <p className="settings-card-desc">
              Fields your entity adds to every employee profile, under Custom fields. They also
              appear in the table above, where you can change how they are masked.
            </p>
          </div>
          {canManage ? (
            <div className="settings-card-actions">
              <button
                type="button"
                className="btn-secondary"
                disabled={isEditing}
                title={isEditing ? "Save or cancel your field changes first." : undefined}
                onClick={() => setCustomModal(true)}
              >
                Add custom field
              </button>
            </div>
          ) : null}
        </div>
        {customDefinitions.length ? (
          <PagedTable
            items={customDefinitions}
            resetKey={customDefinitions.length}
            itemLabel="custom fields"
            className="settings-table-wrap"
          >
            {(pageRows) => (
              <table className="settings-table">
                <colgroup>
                  <col className="col-field" />
                  <col className="col-key" />
                  <col className="col-level" />
                  <col className="col-pattern" />
                  {canManage ? <col className="col-actions" /> : null}
                </colgroup>
                <thead>
                  <tr>
                    <th scope="col">Field</th>
                    <th scope="col">Key</th>
                    <th scope="col">Default level</th>
                    <th scope="col">Default mask pattern</th>
                    {canManage ? (
                      <th scope="col">
                        <span className="sr-only">Actions</span>
                      </th>
                    ) : null}
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <span className="settings-cell">
                          <span className="settings-field-name">{item.label}</span>
                        </span>
                      </td>
                      <td>
                        <span className="settings-cell">
                          <code className="settings-key-pill">{item.fieldKey}</code>
                        </span>
                      </td>
                      <td>
                        <span className="settings-cell">
                          {labelFor(LEVEL_OPTIONS, item.sensitivityLevel)}
                        </span>
                      </td>
                      <td>
                        <span className="settings-cell">
                          {labelFor(MASK_OPTIONS, item.maskPattern)}
                        </span>
                      </td>
                      {canManage ? (
                        <td>
                          <span className="settings-cell is-end">
                            <RowActions
                              subject={item.label}
                              items={[
                                {
                                  kind: "delete",
                                  onSelect: () => setPendingDeleteFieldId(item.id),
                                },
                              ]}
                            />
                          </span>
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </PagedTable>
        ) : (
          <p className="settings-empty">No custom fields yet.</p>
        )}
      </section>

      {/* Add Custom Field Modal */}
      <FormModal
        open={customModal}
        title="Add custom field"
        busy={saving}
        submitLabel="Create field"
        description="Adds a field to every employee profile. HR fills it in from the employee record."
        onClose={() => {
          if (saving) return;
          setCustomModal(false);
          setCustomForm(EMPTY_CUSTOM_FORM);
          setCustomSubmitted(false);
        }}
        onSubmit={() => void createCustomField()}
      >
        <label className="field">
          Label
          <TextInput
            value={customForm.label}
            onChange={(event) => {
              const label = event.target.value;
              setCustomForm((current) => ({
                ...current,
                label,
                fieldKey: current.keyEdited ? current.fieldKey : keyFromLabel(label),
              }));
            }}
            placeholder="e.g. Passport number"
            maxLength={191}
            required
            aria-describedby="custom-field-label-help"
          />
          <span id="custom-field-label-help" className="field-help">
            Shown on employee profiles.
          </span>
        </label>
        <label className="field">
          Field key
          <TextInput
            value={customForm.fieldKey}
            onChange={(event) =>
              setCustomForm((current) => ({
                ...current,
                fieldKey: event.target.value,
                keyEdited: true,
              }))
            }
            placeholder="e.g. passport_number"
            maxLength={64}
            required
            invalid={customSubmitted && !FIELD_KEY_PATTERN.test(customForm.fieldKey)}
            aria-describedby="custom-field-key-help"
          />
          {customSubmitted && !FIELD_KEY_PATTERN.test(customForm.fieldKey) ? (
            <span id="custom-field-key-help" className="field-error">
              Start with a lowercase letter, then use only lowercase letters, numbers, and
              underscores.
            </span>
          ) : (
            <span id="custom-field-key-help" className="field-help">
              Internal ID, filled in from the label. It can&apos;t be changed after the field is
              created.
            </span>
          )}
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={customForm.defaultSensitive}
            onChange={(event) =>
              setCustomForm((current) => ({ ...current, defaultSensitive: event.target.checked }))
            }
          />
          <span>
            Sensitive
            <small>
              Masked for everyone except the employee, entity admins, and platform superadmins.
            </small>
          </span>
        </label>
        {customForm.defaultSensitive ? (
          <div className="grid-2">
            <div className="field">
              <span>Level</span>
              <Select
                aria-label="Sensitivity level"
                value={customForm.sensitivityLevel}
                onChange={(next) =>
                  setCustomForm((current) => ({ ...current, sensitivityLevel: next }))
                }
                options={LEVEL_OPTIONS}
              />
            </div>
            <div className="field">
              <span>Mask pattern</span>
              <Select
                aria-label="Mask pattern"
                value={customForm.maskPattern}
                onChange={(next) => setCustomForm((current) => ({ ...current, maskPattern: next }))}
                options={MASK_OPTIONS}
              />
            </div>
          </div>
        ) : null}
        {customForm.defaultSensitive ? (
          <p className="field-help">
            Preview: {previewMask(customForm.maskPattern, Number(customForm.maskFirstN) || 2)}
          </p>
        ) : null}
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
