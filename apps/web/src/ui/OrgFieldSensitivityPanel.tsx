import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import type { EmployeeCustomFieldDefinition, FieldSensitivityPolicy } from "../lib/types";
import Button from "../ui/Button";
import ConfirmDialog from "../ui/ConfirmDialog";
import FormModal from "../ui/FormModal";
import LoadingMark from "../ui/LoadingMark";
import Select from "../ui/Select";
import SettingsFold from "./SettingsFold";

type Row = FieldSensitivityPolicy;

const MASK_OPTIONS = [
  { value: "full", label: "Full mask" },
  { value: "last4", label: "Last 4 digits" },
  { value: "phone", label: "Last 4 (phone)" },
  { value: "email", label: "Email" },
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
    return "a********e@example.com";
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
const SENSITIVITY_HINT = `Sensitive employee fields are masked in People and in Dashboard Profile for identity, bank, and statutory numbers. Your own personal contact details stay visible on Profile so you can keep them current. To show the first characters only, set Mask pattern to “First N visible” and set First N — for example First N = 2 turns ${PREVIEW_SAMPLE} into ${FIRST_N_EXAMPLE}. The Phone and Last 4 patterns always keep the last 4 digits.`;

export default function OrgFieldSensitivityPanel({ canManage }: { canManage: boolean }) {
  const { showError, showSuccess } = useAppSnackbar();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [customDefinitions, setCustomDefinitions] = useState<EmployeeCustomFieldDefinition[]>([]);
  const [customModal, setCustomModal] = useState(false);
  const [customForm, setCustomForm] = useState({
    fieldKey: "",
    label: "",
    defaultSensitive: true,
    sensitivityLevel: "sensitive",
    maskPattern: "full",
    maskFirstN: "2",
    revealRequiresReason: false,
  });
  const [pendingDeleteFieldId, setPendingDeleteFieldId] = useState<string | null>(null);
  const [deletingField, setDeletingField] = useState(false);

  const load = async () => {
    const body = await api<{
      success: true;
      data: { policies: Row[]; customDefinitions: EmployeeCustomFieldDefinition[] };
    }>("/api/org/field-sensitivity");
    setRows(body.data.policies);
    setCustomDefinitions(body.data.customDefinitions);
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
              revealRequiresReason: row.revealRequiresReason,
            };
          }),
        }),
      });
      setRows(body.data.policies);
      showSuccess(body.message);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not save sensitivity settings.");
    } finally {
      setSaving(false);
    }
  };

  const createCustomField = async () => {
    if (!customForm.fieldKey.trim() || !customForm.label.trim()) {
      showError("Key and label are required.");
      return;
    }
    setSaving(true);
    try {
      await api("/api/org/field-sensitivity/custom-fields", {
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
          revealRequiresReason: customForm.revealRequiresReason,
        }),
      });
      await load();
      setCustomModal(false);
      setCustomForm({
        fieldKey: "",
        label: "",
        defaultSensitive: true,
        sensitivityLevel: "sensitive",
        maskPattern: "full",
        maskFirstN: "2",
        revealRequiresReason: false,
      });
      showSuccess("Custom field created.");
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
      await api(`/api/org/field-sensitivity/custom-fields/${id}`, { method: "DELETE" });
      await load();
      showSuccess("Custom field deleted.");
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
      <SettingsFold title="Data sensitivity & masking" hint={SENSITIVITY_HINT}>
        <div className="data-table-wrap sensitivity-table-wrap">
          <table className="data-table sensitivity-table">
            <thead>
              <tr>
                <th>Field</th>
                <th className="is-check">Sensitive</th>
                <th>Level</th>
                <th>Mask pattern</th>
                <th>First N</th>
                <th>Preview</th>
                <th className="is-check">Reason on reveal</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key}>
                  <td>
                    {row.label}
                    {row.custom ? <span className="hint"> · custom</span> : null}
                  </td>
                  <td className="is-check">
                    <input
                      type="checkbox"
                      checked={row.sensitive}
                      disabled={!canManage}
                      onChange={(event) => setRow(row.key, { sensitive: event.target.checked })}
                      aria-label={`${row.label} sensitive`}
                    />
                  </td>
                  <td>
                    <Select
                      compact
                      value={row.sensitivityLevel}
                      disabled={!canManage || !row.sensitive}
                      onChange={(next) => setRow(row.key, { sensitivityLevel: next })}
                      options={LEVEL_OPTIONS}
                    />
                  </td>
                  <td>
                    <Select
                      compact
                      value={row.maskPattern}
                      disabled={!canManage || !row.sensitive}
                      onChange={(next) =>
                        setRow(row.key, {
                          maskPattern: next,
                          maskFirstN: next === "firstN" ? (row.maskFirstN ?? 2) : null,
                        })
                      }
                      options={MASK_OPTIONS}
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      min={1}
                      max={32}
                      value={row.maskPattern === "firstN" ? (row.maskFirstN ?? 2) : ""}
                      placeholder="—"
                      disabled={!canManage || !row.sensitive}
                      onChange={(event) => {
                        const next = Number.parseInt(event.target.value, 10);
                        if (!Number.isFinite(next) || next < 1) {
                          return;
                        }
                        // Editing First N always switches the pattern — otherwise
                        // Phone/Last 4 keep showing the last 4 digits.
                        setRow(row.key, {
                          maskPattern: "firstN",
                          maskFirstN: Math.min(next, 32),
                        });
                      }}
                      aria-label={`${row.label} first N`}
                    />
                  </td>
                  <td>
                    <code className="sensitivity-preview">
                      {row.sensitive ? previewMask(row.maskPattern, row.maskFirstN) : "unmasked"}
                    </code>
                  </td>
                  <td className="is-check">
                    <input
                      type="checkbox"
                      checked={row.revealRequiresReason}
                      disabled={!canManage || !row.sensitive}
                      onChange={(event) =>
                        setRow(row.key, { revealRequiresReason: event.target.checked })
                      }
                      aria-label={`${row.label} reason on reveal`}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="section-head">
          <div className="section-head-copy">
            <h3>Custom employee fields</h3>
            <p className="hint">
              Additional profile fields that use the same masking and reveal rules.
            </p>
          </div>
          {canManage ? (
            <div className="section-head-actions">
              <Button type="button" variant="ghost" onClick={() => setCustomModal(true)}>
                Add custom field
              </Button>
            </div>
          ) : null}
        </div>
        {customDefinitions.length ? (
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Label</th>
                  <th>Key</th>
                  <th>Level</th>
                  <th>Pattern</th>
                  {canManage ? <th /> : null}
                </tr>
              </thead>
              <tbody>
                {customDefinitions.map((row) => (
                  <tr key={row.id}>
                    <td>{row.label}</td>
                    <td>
                      <code>{row.fieldKey}</code>
                    </td>
                    <td>{row.sensitivityLevel.replace(/_/g, " ")}</td>
                    <td>{row.maskPattern}</td>
                    {canManage ? (
                      <td>
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={() => setPendingDeleteFieldId(row.id)}
                        >
                          Delete
                        </Button>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="hint">No custom fields yet.</p>
        )}
        {canManage ? (
          <div className="form-save-actions">
            <Button type="button" disabled={saving} onClick={() => void onSave()}>
              {saving ? "Saving…" : "Save settings"}
            </Button>
          </div>
        ) : null}
      </SettingsFold>

      <FormModal
        open={customModal}
        title="Add custom field"
        busy={saving}
        submitLabel="Create field"
        onClose={() => {
          if (saving) return;
          setCustomModal(false);
        }}
        onSubmit={() => void createCustomField()}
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
