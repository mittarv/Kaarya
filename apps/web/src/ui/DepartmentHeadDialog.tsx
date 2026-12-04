import { useEffect, useId, useState } from "react";
import { api, ApiError } from "../lib/api";
import { saveDepartmentHead } from "../lib/department-edit";
import type { Department, DepartmentHead } from "../lib/types";
import FieldLabel from "./FieldLabel";
import FormModal from "./FormModal";
import Select from "./Select";

type Props = {
  department: Department;
  onClose: () => void;
  onSaved: (department: Department) => void;
};

export default function DepartmentHeadDialog({ department, onClose, onSaved }: Props) {
  const fieldId = useId();
  const currentHead = department.headEmployeeId ?? "";
  const [headId, setHeadId] = useState(currentHead);
  const [heads, setHeads] = useState<DepartmentHead[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    api<{ data: { heads: DepartmentHead[] } }>("/api/org/departments/options", {
      signal: controller.signal,
    })
      .then(({ data }) => {
        if (!controller.signal.aborted) setHeads(data.heads);
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : "Could not load eligible employees.");
        }
      });
    return () => controller.abort();
  }, []);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const { data } = await saveDepartmentHead(department.id, headId || null);
      onSaved(data);
    } catch (err) {
      setError(
        (err instanceof ApiError ? err.fields?.headEmployeeId : null) ||
          (err instanceof Error ? err.message : "Could not save the department head."),
      );
    } finally {
      setSaving(false);
    }
  };

  const options = [
    { value: "", label: "No department head" },
    ...(heads ?? []).map((person) => ({
      value: person.id,
      label: person.title ? `${person.name} — ${person.title}` : person.name,
    })),
  ];
  if (currentHead && !options.some((option) => option.value === currentHead)) {
    options.push({ value: currentHead, label: department.head?.name ?? "Current department head" });
  }

  return (
    <FormModal
      open
      portal
      title={currentHead ? "Change department head" : "Assign department head"}
      description={department.name}
      busy={saving}
      submitLabel="Save changes"
      submitDisabled={!heads || headId === currentHead}
      onClose={onClose}
      onSubmit={save}
    >
      <div className="field-group">
        <FieldLabel htmlFor={fieldId}>Department head</FieldLabel>
        <Select
          id={fieldId}
          value={headId}
          onChange={setHeadId}
          options={options}
          disabled={!heads || saving}
        />
        {!heads && !error ? <p role="status">Loading eligible employees…</p> : null}
        {error ? (
          <p className="field-error-text" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </FormModal>
  );
}
