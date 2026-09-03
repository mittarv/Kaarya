import { useEffect, useMemo, useState } from "react";
import { api, ApiError } from "../lib/api";
import { patchStoredOrg } from "../lib/auth";
import { useAppSnackbar } from "../lib/app-snackbar";
import { applyColorScheme, type ColorScheme } from "../lib/colors";
import { useColorCatalog } from "../lib/catalog";
import type { Organization } from "../lib/types";
import Button from "../ui/Button";
import LoadingMark from "../ui/LoadingMark";
import ColorPalette from "../ui/ColorPalette";
import OrgFieldSensitivityPanel from "../ui/OrgFieldSensitivityPanel";
import SettingsFold from "../ui/SettingsFold";

const mapError = (err: unknown, fallback: string) =>
  err instanceof ApiError ? err.message || fallback : fallback;

const schemeToPicked = (scheme: ColorScheme | null | undefined): Record<string, string> => {
  const next: Record<string, string> = {};
  for (const token of scheme?.tokens || []) {
    if (token.source === "derived" && token.key === "surface") {
      continue;
    }
    next[token.key] = token.value;
  }
  return next;
};

export default function OrgSettingsPage({
  organization,
  onOrganizationChange,
  permissions = [],
}: {
  organization: Organization;
  onOrganizationChange: (organization: Organization) => void;
  permissions?: string[];
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const { catalog, presets, error: catalogError } = useColorCatalog();
  const [colors, setColors] = useState<Record<string, string>>(() =>
    schemeToPicked(organization.colorScheme),
  );
  const [saving, setSaving] = useState(false);

  const baseline = useMemo(
    () => JSON.stringify(schemeToPicked(organization.colorScheme)),
    [organization.colorScheme],
  );
  const dirty = JSON.stringify(colors) !== baseline;

  useEffect(() => {
    setColors(schemeToPicked(organization.colorScheme));
  }, [organization.id, baseline]);

  const onSaveColors = async () => {
    setSaving(true);
    try {
      const body = await api<{ success: true; message: string; data: Organization }>(
        "/api/org/branding",
        {
          method: "PATCH",
          body: JSON.stringify({ colors }),
        },
      );
      patchStoredOrg({ colorScheme: body.data.colorScheme });
      applyColorScheme(body.data.colorScheme);
      onOrganizationChange(body.data);
      showSuccess(body.message || "Organization colors saved.");
    } catch (err) {
      showError(mapError(err, "Could not save organization colors."));
    } finally {
      setSaving(false);
    }
  };

  const onResetColors = () => {
    setColors(schemeToPicked(organization.colorScheme));
    applyColorScheme(organization.colorScheme);
  };

  return (
    <div className="org-stack org-stack-compact">
      <header className="app-hero">
        <p className="eyebrow">Administration</p>
        <h1>Settings</h1>
        <p className="lede">Organization palette and field-sensitivity rules used across HRMS.</p>
      </header>

      <SettingsFold
        title="Brand colors"
        hint="Choose a palette for this organization. Changes apply for everyone here."
      >
        {catalogError ? <p className="error">{catalogError}</p> : null}
        {catalog.length ? (
          <ColorPalette
            catalog={catalog}
            presets={presets}
            value={colors}
            onChange={setColors}
            applyToDocument
          />
        ) : (
          <LoadingMark label="Loading color catalog" />
        )}
        <div className="palette-footer">
          <Button variant="ghost" disabled={!dirty || saving} onClick={onResetColors}>
            Reset
          </Button>
          <Button
            className={saving ? "is-busy" : ""}
            disabled={!dirty || saving}
            onClick={() => void onSaveColors()}
          >
            {saving ? "Saving…" : "Save changes"}
          </Button>
        </div>
      </SettingsFold>

      {permissions.includes("people.read") ? (
        <OrgFieldSensitivityPanel canManage={permissions.includes("sensitivity.manage")} />
      ) : null}
    </div>
  );
}
