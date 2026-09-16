import { readUser } from "../../lib/auth";
import AdminPageHeader from "../admin/AdminPageHeader";
import { usePlatform } from "../admin/PlatformContext";

export default function GeneralSettingsPage() {
  const user = readUser();
  const { loading } = usePlatform();

  return (
    <>
      <AdminPageHeader
        title="Overview"
        description="Overview of this HRMS organization. Organization administrators always sign in with email and password."
        showStats
      />

      <div className="admin-page-body">
        {loading ? <p className="admin-loading">Loading organization details…</p> : null}

        <div className="admin-card admin-form-card">
          <div className="admin-form-section">
            {/* <h2>Instance details</h2> */}
            <h2>Organization details</h2>
            <div className="admin-field-grid">
              <label className="admin-field">
                <span>Signed in as</span>
                <input
                  value={user ? `${user.firstName} ${user.lastName}` : ""}
                  readOnly
                  aria-readonly="true"
                />
              </label>
              <label className="admin-field">
                <span>Email</span>
                <input value={user?.email ?? ""} readOnly aria-readonly="true" />
              </label>
            </div>
          </div>

          <div className="admin-form-section">
            {/* <h2>How this instance is organized</h2> */}
            <h2>How this organization is structured</h2>
            <p className="admin-help">
              {/* An <strong>instance</strong> is the server you are on now. Each{" "}
              <strong>organization</strong> is a tenant with its own admins, employees, and
              settings. Organizations can have multiple <strong>entities</strong> (legal companies)
              under one account. */}
              An <strong>organization</strong> is this HRMS workspace. Each <strong>entity</strong>{" "}
              is a separate tenant with its own people, settings, and administrator. One
              administrator can manage every entity, or each entity can have its own administrator.
            </p>
          </div>
        </div>
      </div>
    </>
  );
}
