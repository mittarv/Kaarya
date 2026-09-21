import { useEffect, useMemo, useState } from "react";
import { api } from "../../lib/api";
import { platformSettingsUrl } from "../../lib/paths";

export type HandbookPolicyOption = {
  id: string;
  title: string;
  category: string;
  status: string;
};

type Props = {
  selectedIds: string[];
  onChange: (ids: string[]) => void;
  attachedOptions?: HandbookPolicyOption[];
  hideLabel?: boolean;
};

export default function HandbookPolicyMultiSelect({
  selectedIds,
  onChange,
  attachedOptions = [],
  hideLabel = false,
}: Props) {
  const [options, setOptions] = useState<HandbookPolicyOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError("");
    void api<{ success: true; data: HandbookPolicyOption[] }>(
      "/api/platform/handbook-policies?status=active",
    )
      .then((body) => {
        if (!cancelled) setOptions(body.data);
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : "Could not load handbook policies.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const mergedOptions = useMemo(() => {
    const byId = new Map<string, HandbookPolicyOption>();
    for (const row of options) byId.set(row.id, row);
    for (const row of attachedOptions) {
      if (!byId.has(row.id)) byId.set(row.id, row);
    }
    return [...byId.values()].toSorted(
      (a, b) => a.category.localeCompare(b.category) || a.title.localeCompare(b.title),
    );
  }, [options, attachedOptions]);

  const toggle = (id: string) => {
    if (selectedIds.includes(id)) {
      onChange(selectedIds.filter((item) => item !== id));
      return;
    }
    onChange([...selectedIds, id]);
  };

  const hasPolicies = !loading && !loadError && mergedOptions.length > 0;
  const policiesHref = platformSettingsUrl("policies");

  return (
    <div className="org-calendar-select">
      {hideLabel ? null : <p className="org-calendar-label">Organization policies</p>}
      {hideLabel ? null : (
        <p className="admin-hint">
          Published Organization policies apply to all entities by default. Uncheck to exclude this
          entity (entity overrides are kept).
        </p>
      )}
      {loading ? <p className="admin-loading">Loading organization policies…</p> : null}
      {loadError ? (
        <p className="admin-error">
          Could not load organization policies.{" "}
          <a href={policiesHref}>Open Organization policies</a>
        </p>
      ) : null}
      {!loading && !loadError && mergedOptions.length === 0 ? (
        <p className="admin-hint">
          No organization policies yet.{" "}
          <a href={policiesHref}>Create Organization policies</a>
        </p>
      ) : null}
      {hasPolicies ? (
        <ul className="org-calendar-list">
          {mergedOptions.map((row) => {
            const checked = selectedIds.includes(row.id);
            return (
              <li key={row.id}>
                <label className="org-calendar-option">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggle(row.id)}
                  />
                  <span>
                    <strong>{row.title}</strong>
                    <span className="hint">
                      {" "}
                      · {row.category}
                      {row.status !== "active" ? ` · ${row.status}` : ""}
                    </span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
