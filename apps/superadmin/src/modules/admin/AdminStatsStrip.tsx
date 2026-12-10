import { usePlatform } from "./PlatformContext";

export default function AdminStatsStrip() {
  const { orgs, pendingInvites, modules, loading } = usePlatform();
  void modules;

  if (loading) {
    return null;
  }

  return (
    <div className="admin-stats-strip" aria-label="Organization summary">
      <div className="admin-stats-strip-cell">
        {/* <span className="admin-stats-strip-label">Organizations</span> */}
        <span className="admin-stats-strip-label">Entities</span>
        <strong>{orgs.length}</strong>
      </div>
      <div className="admin-stats-strip-cell">
        <span className="admin-stats-strip-label">Pending invites</span>
        <strong>{pendingInvites}</strong>
      </div>
      {/* Modules in Catalog — commented, do not delete
      <div className="admin-stats-strip-cell">
        <span className="admin-stats-strip-label">Modules in catalog</span>
        <strong>{modules.length}</strong>
      </div>
      */}
    </div>
  );
}
