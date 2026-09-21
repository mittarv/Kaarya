import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { api, ApiError, getToken } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { submitHandler } from "../lib/catalog";
import type { PeopleDirectory, PeopleOptions } from "../lib/types";
import Button from "../ui/Button";
import LoadingMark from "../ui/LoadingMark";
import Select from "../ui/Select";

type TabId = "policies" | "announcements" | "directory" | "org-chart";

type PolicyVersion = {
  id: string;
  policyId: string;
  versionLabel: string;
  effectiveOn: string | null;
  status: string;
  requiresAcknowledgement: boolean;
  body: string | null;
  hasFile: boolean;
  fileName: string | null;
  publishedAt: string | null;
  scheduledFor: string | null;
};

type Policy = {
  id: string;
  title: string;
  category: string;
  status: string;
  currentVersionId: string | null;
  currentVersion: PolicyVersion | null;
  versions: PolicyVersion[];
  acknowledged?: boolean;
};

type Acknowledgement = {
  id: string;
  policyId: string;
  policyVersionId: string;
  status: string;
  acknowledgedAt: string | null;
};

type Announcement = {
  id: string;
  title: string;
  content: string;
  status: string;
  publishedAt: string | null;
  scheduledFor: string | null;
  read?: boolean;
};

type Compliance = {
  version: { id: string; versionLabel: string };
  summary: {
    applicable: number;
    acknowledged: number;
    pending: number;
    percent: number;
  };
  rows: Array<{ membershipId: string; name: string; email: string; status: string }>;
};

type OrgChartNode = {
  membershipId: string;
  userId: string;
  name: string;
  email: string;
  department: string | null;
  designation: string | null;
  reportsToMembershipId: string | null;
};

const mapError = (err: unknown, fallback: string) =>
  err instanceof ApiError ? err.message || fallback : fallback;

const has = (permissions: string[], permission: string) => permissions.includes(permission);

function OrgChartTree({
  nodes,
  parentId,
  depth = 0,
}: {
  nodes: OrgChartNode[];
  parentId: string | null;
  depth?: number;
}) {
  const children = nodes.filter((node) => node.reportsToMembershipId === parentId);
  const [open, setOpen] = useState<Record<string, boolean>>({});

  if (!children.length) {
    return depth === 0 ? <p className="hint">No reporting hierarchy yet.</p> : null;
  }

  return (
    <ul className="org-chart-list" style={{ marginLeft: depth ? 16 : 0 }}>
      {children.map((node) => {
        const kids = nodes.some((row) => row.reportsToMembershipId === node.membershipId);
        const expanded = open[node.membershipId] ?? depth < 2;
        return (
          <li key={node.membershipId} className="org-chart-node">
            <div className="org-chart-row">
              {kids ? (
                <button
                  type="button"
                  className="text-btn"
                  aria-expanded={expanded}
                  onClick={() =>
                    setOpen((current) => ({
                      ...current,
                      [node.membershipId]: !expanded,
                    }))
                  }
                >
                  {expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                </button>
              ) : (
                <span className="org-chart-spacer" />
              )}
              <div>
                <strong>{node.name}</strong>
                <p className="hint">
                  {[node.designation, node.department].filter(Boolean).join(" · ") || node.email}
                </p>
              </div>
            </div>
            {kids && expanded ? (
              <OrgChartTree nodes={nodes} parentId={node.membershipId} depth={depth + 1} />
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

export default function OrgKnowledgePage({ permissions }: { permissions: string[] }) {
  const { showError, showSuccess } = useAppSnackbar();
  const [searchParams, setSearchParams] = useSearchParams();
  const canViewPolicies = has(permissions, "knowledge.view");
  const canUpload = has(permissions, "knowledge.upload");
  const canConfigure = has(permissions, "knowledge.configure");
  const canArchive = has(permissions, "knowledge.archive");
  const canCompliance = has(permissions, "knowledge.compliance");
  const canRemind = has(permissions, "knowledge.remind");
  const canExport = has(permissions, "knowledge.export");
  const canViewAnnouncements = has(permissions, "announcements.view");
  const canCreateAnnouncement = has(permissions, "announcements.create");
  const canEditAnnouncement = has(permissions, "announcements.edit");
  const canDeleteAnnouncement = has(permissions, "announcements.delete");
  const canViewDirectory = has(permissions, "people.read");

  const tabs = useMemo(() => {
    const rows: Array<{ id: TabId; label: string }> = [];
    if (canViewPolicies) rows.push({ id: "policies", label: "Policies" });
    if (canViewAnnouncements) rows.push({ id: "announcements", label: "Announcements" });
    if (canViewDirectory) {
      rows.push({ id: "directory", label: "Directory" });
      rows.push({ id: "org-chart", label: "Org chart" });
    }
    return rows;
  }, [canViewPolicies, canViewAnnouncements, canViewDirectory]);

  const requestedTab = searchParams.get("tab") as TabId | null;
  const [tab, setTab] = useState<TabId>(
    requestedTab && tabs.some((row) => row.id === requestedTab)
      ? requestedTab
      : (tabs[0]?.id ?? "policies"),
  );
  const [loading, setLoading] = useState(true);
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [acks, setAcks] = useState<Acknowledgement[]>([]);
  const [selectedPolicy, setSelectedPolicy] = useState<Policy | null>(null);
  const [compliance, setCompliance] = useState<Compliance | null>(null);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [unread, setUnread] = useState(0);
  const [selectedAnnouncement, setSelectedAnnouncement] = useState<Announcement | null>(null);
  const [directory, setDirectory] = useState<PeopleDirectory | null>(null);
  const [options, setOptions] = useState<PeopleOptions | null>(null);
  const [search, setSearch] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [designationId, setDesignationId] = useState("");
  const [chartNodes, setChartNodes] = useState<OrgChartNode[]>([]);

  const [policyForm, setPolicyForm] = useState({
    title: "",
    category: "General",
    body: "",
    requiresAcknowledgement: true,
    publish: true,
  });
  const [announcementForm, setAnnouncementForm] = useState({
    title: "",
    content: "",
    publish: true,
  });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (requestedTab && tabs.some((row) => row.id === requestedTab) && requestedTab !== tab) {
      setTab(requestedTab);
      return;
    }
    if (tabs.length && !tabs.some((row) => row.id === tab)) {
      setTab(tabs[0]!.id);
    }
  }, [tabs, tab, requestedTab]);

  const selectTab = (next: TabId) => {
    setTab(next);
    const params = new URLSearchParams(searchParams);
    params.set("tab", next);
    setSearchParams(params, { replace: true });
  };

  const loadPolicies = useCallback(async () => {
    if (!canViewPolicies) return;
    const [list, mine] = await Promise.all([
      api<{ success: true; data: Policy[] }>("/api/org/company-policies"),
      api<{ success: true; data: Acknowledgement[] }>(
        "/api/org/company-policies/me/acknowledgements",
      ),
    ]);
    setPolicies(list.data);
    setAcks(mine.data);
  }, [canViewPolicies]);

  const loadAnnouncements = useCallback(async () => {
    if (!canViewAnnouncements) return;
    const [list, count] = await Promise.all([
      api<{ success: true; data: Announcement[] }>("/api/org/announcements"),
      api<{ success: true; data: { unread: number } }>("/api/org/announcements/unread-count"),
    ]);
    setAnnouncements(list.data);
    setUnread(count.data.unread);
  }, [canViewAnnouncements]);

  const loadDirectory = useCallback(async () => {
    if (!canViewDirectory) return;
    const params = new URLSearchParams({
      page: "1",
      perPage: "50",
      roster: "onboarded",
      sortBy: "name",
      sortOrder: "asc",
    });
    if (search.trim()) params.set("search", search.trim());
    if (departmentId) params.set("departmentId", departmentId);
    if (designationId) params.set("designationId", designationId);
    const [people, opts] = await Promise.all([
      api<{ success: true; data: PeopleDirectory }>(`/api/org/employees?${params}`),
      options
        ? Promise.resolve({ data: options })
        : api<{ success: true; data: PeopleOptions }>("/api/org/employees/options"),
    ]);
    setDirectory(people.data);
    if (!options) setOptions(opts.data);
  }, [canViewDirectory, search, departmentId, designationId, options]);

  const loadChart = useCallback(async () => {
    if (!canViewDirectory) return;
    const body = await api<{ success: true; data: { nodes: OrgChartNode[] } }>(
      "/api/org/org-chart",
    );
    setChartNodes(body.data.nodes);
  }, [canViewDirectory]);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      if (tab === "policies") await loadPolicies();
      if (tab === "announcements") await loadAnnouncements();
      if (tab === "directory") await loadDirectory();
      if (tab === "org-chart") await loadChart();
    } catch (err) {
      showError(mapError(err, "Could not load company knowledge."));
    } finally {
      setLoading(false);
    }
  }, [tab, loadPolicies, loadAnnouncements, loadDirectory, loadChart, showError]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const openPolicy = async (policy: Policy) => {
    try {
      const body = await api<{ success: true; data: Policy }>(
        `/api/org/company-policies/${policy.id}`,
      );
      setSelectedPolicy(body.data);
      setCompliance(null);
      if (canCompliance && body.data.currentVersionId) {
        try {
          const report = await api<{ success: true; data: Compliance }>(
            `/api/org/company-policies/versions/${body.data.currentVersionId}/compliance`,
          );
          setCompliance(report.data);
        } catch {
          /* compliance is optional for viewers without the permission */
        }
      }
    } catch (err) {
      showError(mapError(err, "Could not open policy."));
    }
  };

  const createPolicy = submitHandler(async () => {
    if (!policyForm.title.trim() || !policyForm.category.trim()) {
      showError("Title and category are required.");
      return;
    }
    setBusy(true);
    try {
      await api("/api/org/company-policies", {
        method: "POST",
        body: JSON.stringify({
          title: policyForm.title.trim(),
          category: policyForm.category.trim(),
          body: policyForm.body.trim() || null,
          requiresAcknowledgement: policyForm.requiresAcknowledgement,
          publish: policyForm.publish,
          targets: [{ targetType: "organization", targetValue: "*" }],
        }),
      });
      setPolicyForm({
        title: "",
        category: "General",
        body: "",
        requiresAcknowledgement: true,
        publish: true,
      });
      showSuccess("Policy created.");
      await loadPolicies();
    } finally {
      setBusy(false);
    }
  }, showError);

  const acknowledge = async (versionId: string) => {
    try {
      await api(`/api/org/company-policies/versions/${versionId}/acknowledge`, { method: "POST" });
      showSuccess("Acknowledgement recorded.");
      await loadPolicies();
      if (selectedPolicy) {
        await openPolicy(selectedPolicy);
      }
    } catch (err) {
      showError(mapError(err, "Could not record acknowledgement."));
    }
  };

  const archivePolicy = async (policyId: string) => {
    try {
      await api(`/api/org/company-policies/${policyId}/archive`, { method: "POST" });
      showSuccess("Policy archived.");
      setSelectedPolicy(null);
      await loadPolicies();
    } catch (err) {
      showError(mapError(err, "Could not archive policy."));
    }
  };

  const remindPending = async (versionId: string) => {
    try {
      const body = await api<{ success: true; message: string; data: { reminded: number } }>(
        `/api/org/company-policies/versions/${versionId}/remind`,
        { method: "POST" },
      );
      showSuccess(body.message || `Reminded ${body.data.reminded} people.`);
    } catch (err) {
      showError(mapError(err, "Could not send reminders."));
    }
  };

  const exportCompliance = async (versionId: string) => {
    try {
      const token = getToken();
      const res = await fetch(`/api/org/company-policies/versions/${versionId}/export`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        credentials: "include",
      });
      if (!res.ok) {
        throw new Error("Export failed.");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `policy-acknowledgements-${versionId}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      showError(mapError(err, "Could not export acknowledgements."));
    }
  };

  const downloadVersion = async (versionId: string) => {
    try {
      const token = getToken();
      const res = await fetch(`/api/org/company-policies/versions/${versionId}/download`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        credentials: "include",
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { message?: string } | null;
        throw new Error(body?.message || "Download failed.");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = selectedPolicy?.currentVersion?.fileName || "policy";
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      showError(mapError(err, "Could not download policy."));
    }
  };

  const createAnnouncement = submitHandler(async () => {
    if (!announcementForm.title.trim() || !announcementForm.content.trim()) {
      showError("Title and content are required.");
      return;
    }
    setBusy(true);
    try {
      await api("/api/org/announcements", {
        method: "POST",
        body: JSON.stringify({
          title: announcementForm.title.trim(),
          content: announcementForm.content.trim(),
          publish: announcementForm.publish,
          targets: [{ targetType: "organization", targetValue: "*" }],
        }),
      });
      setAnnouncementForm({ title: "", content: "", publish: true });
      showSuccess("Announcement saved.");
      await loadAnnouncements();
    } finally {
      setBusy(false);
    }
  }, showError);

  const openAnnouncement = async (row: Announcement) => {
    try {
      const body = await api<{ success: true; data: Announcement }>(
        `/api/org/announcements/${row.id}`,
      );
      setSelectedAnnouncement(body.data);
      await loadAnnouncements();
    } catch (err) {
      showError(mapError(err, "Could not open announcement."));
    }
  };

  const recallAnnouncement = async (id: string) => {
    try {
      await api(`/api/org/announcements/${id}`, { method: "DELETE" });
      showSuccess("Announcement recalled.");
      setSelectedAnnouncement(null);
      await loadAnnouncements();
    } catch (err) {
      showError(mapError(err, "Could not recall announcement."));
    }
  };

  if (!tabs.length) {
    return <p className="error">You don't have permission to view Company & Policies.</p>;
  }

  const pendingAcks = policies.filter(
    (policy) =>
      policy.currentVersion?.requiresAcknowledgement &&
      policy.currentVersion.status === "published" &&
      !policy.acknowledged &&
      !acks.some(
        (ack) => ack.policyVersionId === policy.currentVersionId && ack.status === "acknowledged",
      ),
  );

  return (
    <div className="org-stack knowledge-page">
      <header className="people-page-head">
        <div>
          <p className="eyebrow">Company & Policies</p>
          <h1>Stay informed</h1>
          <p className="lede">
            Browse policies, announcements, the employee directory, and reporting hierarchy.
          </p>
        </div>
      </header>

      <section className="card people-module-panel">
        <div className="people-module-tabs" role="tablist" aria-label="Company knowledge">
          {tabs.map((row) => (
            <button
              key={row.id}
              type="button"
              role="tab"
              aria-selected={tab === row.id}
              className={`people-module-tab${tab === row.id ? " is-active" : ""}`}
              onClick={() => selectTab(row.id)}
            >
              {row.label}
              {row.id === "announcements" && unread > 0 ? ` (${unread})` : ""}
            </button>
          ))}
        </div>

        <div className="people-module-body">
          {loading ? <LoadingMark label="Loading" /> : null}

          {!loading && tab === "policies" ? (
            <div className="knowledge-grid">
              {pendingAcks.length ? (
                <CalloutBanner
                  title={`${pendingAcks.length} policy acknowledgement${pendingAcks.length === 1 ? "" : "s"} pending`}
                  body="Open each policy, read it, then confirm you understand it."
                />
              ) : null}

              {canUpload ? (
                <form className="card-compact knowledge-form" onSubmit={createPolicy}>
                  <h2>Create policy</h2>
                  <label>
                    Title
                    <input
                      value={policyForm.title}
                      onChange={(event) =>
                        setPolicyForm({ ...policyForm, title: event.target.value })
                      }
                      required
                      maxLength={191}
                    />
                  </label>
                  <label>
                    Category
                    <input
                      value={policyForm.category}
                      onChange={(event) =>
                        setPolicyForm({ ...policyForm, category: event.target.value })
                      }
                      required
                      maxLength={120}
                    />
                  </label>
                  <label>
                    Body
                    <textarea
                      value={policyForm.body}
                      onChange={(event) =>
                        setPolicyForm({ ...policyForm, body: event.target.value })
                      }
                      rows={5}
                    />
                  </label>
                  <label className="row-check">
                    <input
                      type="checkbox"
                      checked={policyForm.requiresAcknowledgement}
                      onChange={(event) =>
                        setPolicyForm({
                          ...policyForm,
                          requiresAcknowledgement: event.target.checked,
                        })
                      }
                    />
                    Require acknowledgement
                  </label>
                  <label className="row-check">
                    <input
                      type="checkbox"
                      checked={policyForm.publish}
                      onChange={(event) =>
                        setPolicyForm({ ...policyForm, publish: event.target.checked })
                      }
                    />
                    Publish immediately
                  </label>
                  <Button type="submit" disabled={busy}>
                    {busy ? "Saving…" : "Create policy"}
                  </Button>
                </form>
              ) : null}

              <div className="knowledge-list">
                <h2>Policies</h2>
                {!policies.length ? <p className="hint">No policies yet.</p> : null}
                <ul className="plain-list">
                  {policies.map((policy) => {
                    const version = policy.currentVersion;
                    const needsAck =
                      version?.requiresAcknowledgement &&
                      version.status === "published" &&
                      !policy.acknowledged;
                    return (
                      <li key={policy.id}>
                        <button
                          type="button"
                          className="knowledge-list-item"
                          onClick={() => void openPolicy(policy)}
                        >
                          <strong>{policy.title}</strong>
                          <span className="hint">
                            {policy.category}
                            {version ? ` · v${version.versionLabel}` : ""}
                            {version?.effectiveOn ? ` · effective ${version.effectiveOn}` : ""}
                            {needsAck ? " · acknowledgement required" : ""}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>

              {selectedPolicy ? (
                <div className="card-compact knowledge-detail">
                  <div className="row-actions">
                    <h2>{selectedPolicy.title}</h2>
                    <Button type="button" variant="ghost" onClick={() => setSelectedPolicy(null)}>
                      Close
                    </Button>
                  </div>
                  <p className="hint">
                    {selectedPolicy.category}
                    {selectedPolicy.currentVersion
                      ? ` · v${selectedPolicy.currentVersion.versionLabel}`
                      : ""}
                    {selectedPolicy.status === "archived" ? " · archived" : ""}
                  </p>
                  {selectedPolicy.currentVersion?.body ? (
                    <pre className="knowledge-body">{selectedPolicy.currentVersion.body}</pre>
                  ) : (
                    <p className="hint">No body text for the current version.</p>
                  )}
                  <div className="row-actions">
                    {selectedPolicy.currentVersion?.hasFile ? (
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() =>
                          void downloadVersion(selectedPolicy.currentVersionId as string)
                        }
                      >
                        Download
                      </Button>
                    ) : null}
                    {selectedPolicy.currentVersion?.requiresAcknowledgement &&
                    selectedPolicy.currentVersion.status === "published" &&
                    !selectedPolicy.acknowledged ? (
                      <Button
                        type="button"
                        onClick={() => void acknowledge(selectedPolicy.currentVersionId as string)}
                      >
                        I've read and understood this
                      </Button>
                    ) : null}
                    {canArchive && selectedPolicy.status !== "archived" ? (
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => void archivePolicy(selectedPolicy.id)}
                      >
                        Archive
                      </Button>
                    ) : null}
                  </div>
                  {canConfigure && selectedPolicy.versions.length > 1 ? (
                    <div>
                      <h3>Version history</h3>
                      <ul className="plain-list">
                        {selectedPolicy.versions.map((version) => (
                          <li key={version.id} className="hint">
                            v{version.versionLabel} · {version.status}
                            {version.effectiveOn ? ` · ${version.effectiveOn}` : ""}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {compliance ? (
                    <div className="knowledge-compliance">
                      <h3>Compliance · v{selectedPolicy.currentVersion?.versionLabel}</h3>
                      <p>
                        {compliance.summary.acknowledged}/{compliance.summary.applicable}{" "}
                        acknowledged ({compliance.summary.percent}%) · {compliance.summary.pending}{" "}
                        pending
                      </p>
                      <div className="row-actions">
                        {canRemind && compliance.summary.pending > 0 ? (
                          <Button
                            type="button"
                            variant="ghost"
                            onClick={() => void remindPending(compliance.version.id)}
                          >
                            Send reminder
                          </Button>
                        ) : null}
                        {canExport ? (
                          <Button
                            type="button"
                            variant="ghost"
                            onClick={() => void exportCompliance(compliance.version.id)}
                          >
                            Export
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                  {acks.filter((ack) => ack.policyId === selectedPolicy.id).length ? (
                    <div>
                      <h3>Your acknowledgement history</h3>
                      <ul className="plain-list">
                        {acks
                          .filter((ack) => ack.policyId === selectedPolicy.id)
                          .map((ack) => (
                            <li key={ack.id} className="hint">
                              {ack.status}
                              {ack.acknowledgedAt
                                ? ` · ${new Date(ack.acknowledgedAt).toLocaleString()}`
                                : ""}
                            </li>
                          ))}
                      </ul>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          {!loading && tab === "announcements" ? (
            <div className="knowledge-grid">
              {canCreateAnnouncement ? (
                <form className="card-compact knowledge-form" onSubmit={createAnnouncement}>
                  <h2>New announcement</h2>
                  <label>
                    Title
                    <input
                      value={announcementForm.title}
                      onChange={(event) =>
                        setAnnouncementForm({ ...announcementForm, title: event.target.value })
                      }
                      required
                      maxLength={191}
                    />
                  </label>
                  <label>
                    Content
                    <textarea
                      value={announcementForm.content}
                      onChange={(event) =>
                        setAnnouncementForm({ ...announcementForm, content: event.target.value })
                      }
                      required
                      rows={5}
                    />
                  </label>
                  <label className="row-check">
                    <input
                      type="checkbox"
                      checked={announcementForm.publish}
                      onChange={(event) =>
                        setAnnouncementForm({
                          ...announcementForm,
                          publish: event.target.checked,
                        })
                      }
                    />
                    Publish immediately
                  </label>
                  <Button type="submit" disabled={busy}>
                    {busy ? "Saving…" : "Post announcement"}
                  </Button>
                </form>
              ) : null}

              <div className="knowledge-list">
                <h2>Feed {unread ? `(${unread} unread)` : ""}</h2>
                {!announcements.length ? <p className="hint">No announcements yet.</p> : null}
                <ul className="plain-list">
                  {announcements.map((row) => (
                    <li key={row.id}>
                      <button
                        type="button"
                        className="knowledge-list-item"
                        onClick={() => void openAnnouncement(row)}
                      >
                        <strong>
                          {row.read === false ? "• " : ""}
                          {row.title}
                        </strong>
                        <span className="hint">
                          {row.status}
                          {row.publishedAt
                            ? ` · ${new Date(row.publishedAt).toLocaleString()}`
                            : ""}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>

              {selectedAnnouncement ? (
                <div className="card-compact knowledge-detail">
                  <div className="row-actions">
                    <h2>{selectedAnnouncement.title}</h2>
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => setSelectedAnnouncement(null)}
                    >
                      Close
                    </Button>
                  </div>
                  <pre className="knowledge-body">{selectedAnnouncement.content}</pre>
                  {(canEditAnnouncement || canDeleteAnnouncement) &&
                  selectedAnnouncement.status !== "deleted" ? (
                    <div className="row-actions">
                      {canDeleteAnnouncement ? (
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={() => void recallAnnouncement(selectedAnnouncement.id)}
                        >
                          Recall
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          {!loading && tab === "directory" ? (
            <div className="people-directory">
              <p className="hint">
                Read-only directory from Employee Records. Edits stay in Employee Management.
              </p>
              <div className="people-directory-toolbar">
                <label className="people-search-field">
                  Search
                  <input
                    className="people-filter-control"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Name"
                  />
                </label>
                <Select
                  className="people-filter-control"
                  value={departmentId}
                  onChange={setDepartmentId}
                  options={[
                    { value: "", label: "All departments" },
                    ...(options?.departments ?? []).map((row) => ({
                      value: row.id,
                      label: row.name,
                    })),
                  ]}
                />
                <Select
                  className="people-filter-control"
                  value={designationId}
                  onChange={setDesignationId}
                  options={[
                    { value: "", label: "All designations" },
                    ...(options?.designations ?? []).map((row) => ({
                      value: row.id,
                      label: row.name,
                    })),
                  ]}
                />
                <Button type="button" variant="ghost" onClick={() => void loadDirectory()}>
                  Apply
                </Button>
              </div>
              {!directory?.members.length ? <p className="hint">No people found.</p> : null}
              {directory?.members.length ? (
                <table className="data-table people-directory-table">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Department</th>
                      <th>Designation</th>
                      <th>Email</th>
                    </tr>
                  </thead>
                  <tbody>
                    {directory.members.map((member) => (
                      <tr key={member.id}>
                        <td>
                          {[member.firstName, member.lastName].filter(Boolean).join(" ") ||
                            member.email}
                        </td>
                        <td>{member.department || "—"}</td>
                        <td>{member.designation || "—"}</td>
                        <td>{member.email}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : null}
            </div>
          ) : null}

          {!loading && tab === "org-chart" ? (
            <div>
              <p className="hint">
                Generated from each employee's reporting manager. Changes in Employee Records appear
                here automatically.
              </p>
              <OrgChartForest nodes={chartNodes} />
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}

function CalloutBanner({ title, body }: { title: string; body: string }) {
  return (
    <div className="callout" role="status">
      <strong>{title}</strong>
      <p>{body}</p>
    </div>
  );
}

function OrgChartForest({ nodes }: { nodes: OrgChartNode[] }) {
  const ids = new Set(nodes.map((node) => node.membershipId));
  const roots = nodes.filter(
    (node) => !node.reportsToMembershipId || !ids.has(node.reportsToMembershipId),
  );
  if (!nodes.length) {
    return <p className="hint">No reporting hierarchy yet.</p>;
  }
  if (!roots.length) {
    return <p className="hint">No reporting hierarchy yet.</p>;
  }
  return (
    <ul className="org-chart-list">
      {roots.map((root) => (
        <li key={root.membershipId} className="org-chart-node">
          <div className="org-chart-row">
            <span className="org-chart-spacer" />
            <div>
              <strong>{root.name}</strong>
              <p className="hint">
                {[root.designation, root.department].filter(Boolean).join(" · ") || root.email}
              </p>
            </div>
          </div>
          <OrgChartTree nodes={nodes} parentId={root.membershipId} depth={1} />
        </li>
      ))}
    </ul>
  );
}
