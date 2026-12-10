import type { Organization } from "../lib/types";
import OrgFieldSensitivityPanel from "../ui/OrgFieldSensitivityPanel";

export default function OrgSettingsPage({
  permissions = [],
}: {
  organization: Organization;
  onOrganizationChange: (organization: Organization) => void;
  permissions?: string[];
}) {
  return (
    <div className="settings-page-layout">
      {permissions.includes("people.read") ? (
        <OrgFieldSensitivityPanel canManage={permissions.includes("sensitivity.manage")} />
      ) : (
        <div className="settings-main-card" style={{ padding: "2rem" }}>
          <h1 className="settings-page-title">Fields and Privacy</h1>
          <p className="hint">Ask an administrator if you need to change these rules.</p>
        </div>
      )}
    </div>
  );
}
