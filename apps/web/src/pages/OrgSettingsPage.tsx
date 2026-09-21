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
    <div className="org-stack org-stack-compact">
      <header className="app-hero">
        <h1>Settings</h1>
        <p className="lede">Field-sensitivity rules used across this entity.</p>
      </header>

      {permissions.includes("people.read") ? (
        <OrgFieldSensitivityPanel canManage={permissions.includes("sensitivity.manage")} />
      ) : (
        <p className="hint">Ask an administrator if you need to change these rules.</p>
      )}
    </div>
  );
}
