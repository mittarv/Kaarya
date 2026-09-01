import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import type { EmployeeCustomFieldDefinition, FieldSensitivityPolicy } from "../lib/types";
import Button from "../ui/Button";
import FormModal from "../ui/FormModal";
import LoadingMark from "../ui/LoadingMark";

type Row = FieldSensitivityPolicy;

const MASK_OPTIONS = [
  { value: "full", label: "Full mask" },
  { value: "last4", label: "Last 4" },
  { value: "phone", label: "Phone" },
  { value: "email", label: "Email" },
  { value: "firstN", label: "First N visible" },
];

const LEVEL_OPTIONS = [
  { value: "standard", label: "Standard" },
  { value: "sensitive", label: "Sensitive" },
  { value: "highly_sensitive", label: "Highly sensitive" },
];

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
      const body = await api<{ success: true; message: string }>("/api/org/field-sensitivity", {
        method: "PUT",
        body: JSON.stringify({
          settings: rows.map((row) => ({
            fieldKey: row.key,
            sensitive: row.sensitive,
            sensitivityLevel: row.sensitivityLevel,
            maskPattern: row.maskPattern,
            maskFirstN: row.maskPattern === "firstN" ? (row.maskFirstN ?? 2) : null,
            revealRequiresReason: row.revealRequiresReason,
          })),
        }),
      });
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

  const deleteCustomField = async (id: string) => {
    if (!window.confirm("Delete this custom field and all stored values?")) {
      return;
    }
    try {
      await api(`/api/org/field-sensitivity/custom-fields/${id}`, { method: "DELETE" });
      await load();
      showSuccess("Custom field deleted.");
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not delete custom field.");
    }
  };

  if (loading) {
    return <LoadingMark label="Loading field sensitivity" />;
  }

  return (
    <>
      <section className="card">
        <div className="god-section-head">
          <h2>Data sensitivity &amp; masking</h2>
          <p className="hint">
            Sensitive employee fields are always masked in the directory and employee record. Users
            with reveal permission must explicitly reveal each field; every reveal is audited.
          </p>
        </div>
        <div className="data-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Field</th>
                <th>Sensitive</th>
                <th>Level</th>
                <th>Mask pattern</th>
                <th>First N</th>
                <th>Reason on reveal</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key}>
                  <td>
                    {row.label}
                    {row.custom ? <span className="hint"> · custom</span> : null}
                  </td>
                  <td>
                    <input
                      type="checkbox"
                      checked={row.sensitive}
                      disabled={!canManage}
                      onChange={(event) => setRow(row.key, { sensitive: event.target.checked })}
                    />
                  </td>
                  <td>
                    <select
                      value={row.sensitivityLevel}
                      disabled={!canManage || !row.sensitive}
                      onChange={(event) =>
                        setRow(row.key, { sensitivityLevel: event.target.value })
                      }
                    >
                      {LEVEL_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <select
                      value={row.maskPattern}
                      disabled={!canManage || !row.sensitive}
                      onChange={(event) => setRow(row.key, { maskPattern: event.target.value })}
                    >
                      {MASK_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <input
                      type="number"
                      min={1}
                      max={32}
                      value={row.maskFirstN ?? 2}
                      disabled={!canManage || !row.sensitive || row.maskPattern !== "firstN"}
                      onChange={(event) =>
                        setRow(row.key, {
                          maskFirstN: Number.parseInt(event.target.value, 10) || 2,
                        })
                      }
                    />
                  </td>
                  <td>
                    <input
                      type="checkbox"
                      checked={row.revealRequiresReason}
                      disabled={!canManage || !row.sensitive}
                      onChange={(event) =>
                        setRow(row.key, { revealRequiresReason: event.target.checked })
                      }
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {canManage ? (
          <Button type="button" disabled={saving} onClick={() => void onSave()}>
            {saving ? "Saving…" : "Save sensitivity settings"}
          </Button>
        ) : null}
      </section>

      <section className="card">
        <div className="god-section-head">
          <h2>Custom employee fields</h2>
          <p className="hint">
            Define additional profile fields that participate in the same masking and reveal rules.
          </p>
          {canManage ? (
            <Button type="button" variant="ghost" onClick={() => setCustomModal(true)}>
              Add custom field
            </Button>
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
                          onClick={() => void deleteCustomField(row.id)}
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
      </section>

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
    </>
  );
}
