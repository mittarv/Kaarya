import Select from "./Select";
import { useEffect, useState } from "react";
import { Info, X } from "lucide-react";
import Callout from "./Callout";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import type {
  CustomFieldSection,
  CustomFieldType,
  EmployeeCustomFieldDefinition,
  FieldSensitivityPolicy,
} from "../lib/types";
import ConfirmDialog from "../ui/ConfirmDialog";
import PagedTable from "./PagedTable";
import RowActions from "./RowActions";
import TextInput from "./TextInput";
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

const SECTION_OPTIONS: Array<{ value: CustomFieldSection; label: string }> = [
  { value: "personal_basic", label: "Personal details: Basic information" },
  { value: "personal_address", label: "Personal details: Residential address" },
  { value: "personal_permanent", label: "Personal details: Permanent address" },
  { value: "personal_emergency", label: "Personal details: Emergency contact" },
  { value: "identity", label: "Identity details" },
  { value: "bank_account", label: "Bank and statutory: Bank account" },
  { value: "statutory", label: "Bank and statutory: Social security" },
  { value: "job", label: "Job details (HR only)" },
];

const TYPE_OPTIONS: Array<{ value: CustomFieldType; label: string }> = [
  { value: "text", label: "Text" },
  { value: "number", label: "Number" },
  { value: "date", label: "Date" },
  { value: "dropdown", label: "Dropdown" },
  { value: "yes_no", label: "Yes / No" },
];

const MASK_FORMATS = [
  {
    value: "phone",
    label: "Last 4 (phone)",
    help: "Shows only the last four digits. Spaces and symbols are ignored.",
  },
  { value: "email", label: "Email", help: "Shows the first letter and the email domain." },
  { value: "full", label: "Full mask", help: "Hides the entire value." },
  { value: "last4", label: "Last 4 digits", help: "Shows only the last four characters." },
  {
    value: "firstN",
    label: "First N visible",
    help: "Shows the number of leading characters you choose.",
  },
];

type CustomForm = {
  id: string | null;
  fieldKey: string;
  keyEdited: boolean;
  label: string;
  section: CustomFieldSection | "";
  fieldType: CustomFieldType;
  optionsText: string;
  employeeEditable: boolean;
  requiresApproval: boolean;
  defaultSensitive: boolean;
  sensitivityLevel: string;
  maskPattern: string;
  maskFirstN: string;
};

const EMPTY_CUSTOM_FORM: CustomForm = {
  id: null,
  fieldKey: "",
  keyEdited: false,
  label: "",
  section: "",
  fieldType: "text",
  optionsText: "",
  employeeEditable: true,
  requiresApproval: true,
  defaultSensitive: true,
  sensitivityLevel: "sensitive",
  maskPattern: "full",
  maskFirstN: "2",
};

const formFromDefinition = (item: EmployeeCustomFieldDefinition): CustomForm => ({
  ...EMPTY_CUSTOM_FORM,
  id: item.id,
  fieldKey: item.fieldKey,
  keyEdited: true,
  label: item.label,
  section: item.section ?? "",
  fieldType: item.fieldType,
  optionsText: (item.options ?? []).join("\n"),
  employeeEditable: item.employeeEditable,
  requiresApproval: item.requiresApproval,
});

const parseOptions = (text: string) => [
  ...new Set(
    text
      .split("\n")
      .map((row) => row.trim())
      .filter(Boolean),
  ),
];

const accessLabel = (item: EmployeeCustomFieldDefinition) =>
  item.section === "job" || !item.employeeEditable
    ? "HR only"
    : item.requiresApproval
      ? "Employee, HR approval"
      : "Employee, saves directly";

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
  const [customForm, setCustomForm] = useState(EMPTY_CUSTOM_FORM);
  const [customSubmitted, setCustomSubmitted] = useState(false);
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

  const isEditingField = Boolean(customForm.id);
  const customOptions = parseOptions(customForm.optionsText);
  const customErrors = {
    label: customForm.label.trim() ? "" : "Enter a display label.",
    fieldKey: FIELD_KEY_PATTERN.test(customForm.fieldKey)
      ? ""
      : "Start with a lowercase letter, then use only lowercase letters, numbers and underscores.",
    section: customForm.section || isEditingField ? "" : "Choose where this field appears.",
    options:
      customForm.fieldType === "dropdown" && customOptions.length === 0
        ? "Add at least one option."
        : "",
  };
  const showCustomError = (key: keyof typeof customErrors) =>
    customSubmitted && customErrors[key] ? customErrors[key] : "";

  const closeCustomModal = () => {
    if (saving) return;
    setCustomModal(false);
    setCustomForm(EMPTY_CUSTOM_FORM);
    setCustomSubmitted(false);
  };

  const saveCustomField = async () => {
    if (Object.values(customErrors).some(Boolean)) {
      setCustomSubmitted(true);
      return;
    }
    const placement = {
      label: customForm.label.trim(),
      section: customForm.section || null,
      fieldType: customForm.fieldType,
      options: customForm.fieldType === "dropdown" ? customOptions : [],
      employeeEditable: customForm.employeeEditable,
      requiresApproval: customForm.requiresApproval,
    };
    setSaving(true);
    try {
      const res = await api<{ success: true; message?: string }>(
        isEditingField
          ? `/api/org/field-sensitivity/custom-fields/${customForm.id}`
          : "/api/org/field-sensitivity/custom-fields",
        {
          method: isEditingField ? "PATCH" : "POST",
          body: JSON.stringify(
            isEditingField
              ? placement
              : {
                  ...placement,
                  fieldKey: customForm.fieldKey.trim(),
                  defaultSensitive: customForm.defaultSensitive,
                  sensitivityLevel: customForm.sensitivityLevel,
                  maskPattern: customForm.maskPattern,
                  maskFirstN:
                    customForm.maskPattern === "firstN"
                      ? Math.max(1, Math.min(Number.parseInt(customForm.maskFirstN, 10) || 2, 32))
                      : null,
                },
          ),
        },
      );
      await load();
      setCustomModal(false);
      setCustomForm(EMPTY_CUSTOM_FORM);
      setCustomSubmitted(false);
      showSuccess(
        res.message || (isEditingField ? "Custom field updated." : "Custom field created."),
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not save the custom field.");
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
              Additional fields shown in the profile section you choose. A field without a section
              stays hidden. Masking for these fields is managed in the table above.
            </p>
          </div>
          {canManage ? (
            <div className="settings-card-actions">
              <button
                type="button"
                className="btn-secondary"
                disabled={isEditing}
                title={isEditing ? "Save or cancel your field changes first." : undefined}
                onClick={() => {
                  setCustomForm(EMPTY_CUSTOM_FORM);
                  setCustomModal(true);
                }}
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
                  <col className="col-placement" />
                  <col className="col-level" />
                  <col className="col-pattern" />
                  {canManage ? <col className="col-actions" /> : null}
                </colgroup>
                <thead>
                  <tr>
                    <th scope="col">Field</th>
                    <th scope="col">Shown in</th>
                    <th scope="col">Type</th>
                    <th scope="col">Who can edit</th>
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
                        <span className="settings-cell is-stacked">
                          <span className="settings-field-name">{item.label}</span>
                          <code className="settings-key-pill">{item.fieldKey}</code>
                        </span>
                      </td>
                      <td>
                        <span className="settings-cell">
                          {item.section ? (
                            labelFor(SECTION_OPTIONS, item.section)
                          ) : (
                            <span className="settings-flag">Not shown</span>
                          )}
                        </span>
                      </td>
                      <td>
                        <span className="settings-cell">
                          {labelFor(TYPE_OPTIONS, item.fieldType)}
                        </span>
                      </td>
                      <td>
                        <span className="settings-cell">{accessLabel(item)}</span>
                      </td>
                      {canManage ? (
                        <td>
                          <span className="settings-cell is-end">
                            <RowActions
                              subject={item.label}
                              items={[
                                {
                                  kind: "edit",
                                  onSelect: () => {
                                    setCustomForm(formFromDefinition(item));
                                    setCustomSubmitted(false);
                                    setCustomModal(true);
                                  },
                                },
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

      <FormModal
        open={customModal}
        title={isEditingField ? "Edit custom field" : "Add custom field"}
        busy={saving}
        submitLabel={isEditingField ? "Save changes" : "Create field"}
        className="guide-modal-wide custom-field-dialog"
        description={
          isEditingField
            ? "Change where this field appears and who can update it."
            : "Collect additional employee information in the profile section of your choice."
        }
        onClose={closeCustomModal}
        onSubmit={() => void saveCustomField()}
      >
        <section className="custom-field-group" aria-labelledby="cf-details">
          <h3 id="cf-details">Field details</h3>
          <div className="grid-2">
            <label className="field">
              Display label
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
                invalid={Boolean(showCustomError("label"))}
                aria-describedby="custom-field-label-help"
              />
              <span
                id="custom-field-label-help"
                className={showCustomError("label") ? "field-error" : "field-help"}
              >
                {showCustomError("label") || "The name employees and HR see on the profile."}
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
                readOnly={isEditingField}
                invalid={Boolean(showCustomError("fieldKey"))}
                aria-describedby="custom-field-key-help"
              />
              <span
                id="custom-field-key-help"
                className={showCustomError("fieldKey") ? "field-error" : "field-help"}
              >
                {showCustomError("fieldKey") ||
                  (isEditingField
                    ? "The field key cannot be changed."
                    : "Generated from the display label.")}
              </span>
            </label>
          </div>
          <Callout tone="info" title="What is a field key?" dismissible={false}>
            The field key is the permanent system name for this field. Reports, exports and
            integrations use it to identify the data. Employees never see it, and it cannot be
            changed after the field is created. Use lowercase letters, numbers and underscores, for
            example passport_number.
          </Callout>
        </section>

        <section className="custom-field-group" aria-labelledby="cf-placement">
          <h3 id="cf-placement">Placement and input</h3>
          <div className="grid-2">
            <div className="field">
              <span>Profile section</span>
              <Select
                aria-label="Profile section"
                value={customForm.section}
                placeholder="Select a section"
                onChange={(next) =>
                  setCustomForm((current) => ({
                    ...current,
                    section: next as CustomFieldSection | "",
                  }))
                }
                options={
                  isEditingField
                    ? [{ value: "", label: "Not shown on profiles" }, ...SECTION_OPTIONS]
                    : SECTION_OPTIONS
                }
              />
              {showCustomError("section") ? (
                <span className="field-error">{showCustomError("section")}</span>
              ) : null}
            </div>
            <div className="field">
              <span>Field type</span>
              <Select
                aria-label="Field type"
                value={customForm.fieldType}
                onChange={(next) =>
                  setCustomForm((current) => ({ ...current, fieldType: next as CustomFieldType }))
                }
                options={TYPE_OPTIONS}
              />
            </div>
          </div>
          {customForm.fieldType === "dropdown" ? (
            <label className="field">
              Dropdown options
              <textarea
                value={customForm.optionsText}
                onChange={(event) =>
                  setCustomForm((current) => ({ ...current, optionsText: event.target.value }))
                }
                placeholder={"Small\nMedium\nLarge"}
                aria-invalid={Boolean(showCustomError("options")) || undefined}
                aria-describedby="custom-field-options-help"
              />
              <span
                id="custom-field-options-help"
                className={showCustomError("options") ? "field-error" : "field-help"}
              >
                {showCustomError("options") || "Enter one option per line."}
              </span>
            </label>
          ) : null}
        </section>

        <section className="custom-field-group" aria-labelledby="cf-access">
          <h3 id="cf-access">Access</h3>
          {customForm.section === "job" ? (
            <p className="field-help">Job details are maintained by HR only.</p>
          ) : (
            <>
              <div className="custom-field-choices" role="radiogroup" aria-label="Edit access">
                <span className="custom-field-choices-label">Edit access</span>
                <label className="check">
                  <input
                    type="radio"
                    name="custom-field-access"
                    checked={customForm.employeeEditable}
                    onChange={() =>
                      setCustomForm((current) => ({ ...current, employeeEditable: true }))
                    }
                  />
                  <span>
                    Employee and HR
                    <small>Employees can fill in this field on their own profile.</small>
                  </span>
                </label>
                <label className="check">
                  <input
                    type="radio"
                    name="custom-field-access"
                    checked={!customForm.employeeEditable}
                    onChange={() =>
                      setCustomForm((current) => ({ ...current, employeeEditable: false }))
                    }
                  />
                  <span>
                    HR only
                    <small>Employees can view the value but cannot change it.</small>
                  </span>
                </label>
              </div>
              {customForm.employeeEditable ? (
                <div
                  className="custom-field-choices"
                  role="radiogroup"
                  aria-label="Employee updates"
                >
                  <span className="custom-field-choices-label">Employee updates</span>
                  <label className="check">
                    <input
                      type="radio"
                      name="custom-field-approval"
                      checked={customForm.requiresApproval}
                      onChange={() =>
                        setCustomForm((current) => ({ ...current, requiresApproval: true }))
                      }
                    />
                    <span>
                      Require HR approval
                      <small>Changes appear in the Approvals queue before they are saved.</small>
                    </span>
                  </label>
                  <label className="check">
                    <input
                      type="radio"
                      name="custom-field-approval"
                      checked={!customForm.requiresApproval}
                      onChange={() =>
                        setCustomForm((current) => ({ ...current, requiresApproval: false }))
                      }
                    />
                    <span>
                      Apply immediately
                      <small>Changes are saved as soon as the employee submits them.</small>
                    </span>
                  </label>
                </div>
              ) : null}
            </>
          )}
        </section>

        <section className="custom-field-group" aria-labelledby="cf-protection">
          <h3 id="cf-protection">Data protection</h3>
          {isEditingField ? (
            <p className="field-help">
              Change masking for this field in the Employee fields table on this page.
            </p>
          ) : (
            <>
              <label className="check">
                <input
                  type="checkbox"
                  checked={customForm.defaultSensitive}
                  onChange={(event) =>
                    setCustomForm((current) => ({
                      ...current,
                      defaultSensitive: event.target.checked,
                    }))
                  }
                />
                <span>
                  Treat as sensitive data
                  <small>
                    Values are masked for everyone except the employee, entity administrators and
                    platform superadmins. Authorised users can reveal a value, and every reveal is
                    recorded in the Activity Log.
                  </small>
                </span>
              </label>
              {customForm.defaultSensitive ? (
                <>
                  <div className="grid-2">
                    <div className="field">
                      <span>Sensitivity level</span>
                      <Select
                        aria-label="Sensitivity level"
                        value={customForm.sensitivityLevel}
                        onChange={(next) =>
                          setCustomForm((current) => ({ ...current, sensitivityLevel: next }))
                        }
                        options={LEVEL_OPTIONS}
                      />
                    </div>
                    {customForm.maskPattern === "firstN" ? (
                      <label className="field">
                        Visible characters
                        <TextInput
                          type="number"
                          min={1}
                          max={32}
                          value={customForm.maskFirstN}
                          onChange={(event) =>
                            setCustomForm((current) => ({
                              ...current,
                              maskFirstN: event.target.value,
                            }))
                          }
                        />
                      </label>
                    ) : null}
                  </div>
                  <div
                    className="custom-field-choices"
                    role="radiogroup"
                    aria-label="Masking format"
                  >
                    <span className="custom-field-choices-label">Masking format</span>
                    {MASK_FORMATS.map((format) => (
                      <label key={format.value} className="check custom-field-mask">
                        <input
                          type="radio"
                          name="custom-field-mask"
                          checked={customForm.maskPattern === format.value}
                          onChange={() =>
                            setCustomForm((current) => ({ ...current, maskPattern: format.value }))
                          }
                        />
                        <span>
                          {format.label}
                          <small>{format.help}</small>
                        </span>
                        <code className="settings-key-pill">
                          {previewMask(format.value, Number(customForm.maskFirstN) || 2)}
                        </code>
                      </label>
                    ))}
                  </div>
                </>
              ) : null}
            </>
          )}
        </section>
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
