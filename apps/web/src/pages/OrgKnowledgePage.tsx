import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api, ApiError, getToken } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { submitHandler } from "../lib/catalog";
import type { PeopleOptions } from "../lib/types";
import Button from "../ui/Button";
import FormModal from "../ui/FormModal";
import LoadingMark from "../ui/LoadingMark";
import {
  PolicyAckCompleteView,
  PolicyAckReviewView,
  type PolicyAckActor,
  type PolicyAckItem,
} from "../ui/PolicyAckViews";
import PolicyDocumentModal, { type PolicyDocumentPreview } from "../ui/PolicyDocumentModal";
import Select from "../ui/Select";

type TabId = "policies" | "announcements" | "acknowledgements";

type PolicyVersion = {
  id: string;
  policyId: string;
  versionLabel: string;
  effectiveOn: string | null;
  status: string;
  requiresAcknowledgement: boolean;
  body: string | null;
  hasFile: boolean;
  hasLink?: boolean;
  externalUrl?: string | null;
  fileName: string | null;
  mimeType?: string | null;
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
  canAcknowledge?: boolean;
  inheritanceMode?: string;
  scopeLabel?: string;
  sourceTemplateId?: string | null;
};

type Acknowledgement = {
  id: string;
  policyId: string;
  policyVersionId: string;
  status: string;
  acknowledgedAt: string | null;
};

type TargetType = "organization" | "department" | "designation" | "location";

type Announcement = {
  id: string;
  title: string;
  content: string;
  status: string;
  publishedAt: string | null;
  scheduledFor: string | null;
  targets?: Array<{ targetType: TargetType; targetValue: string }>;
  read?: boolean;
};

type AnnouncementStats = {
  audience: number;
  reads: number;
  readPercent: number;
};

type Compliance = {
  version: {
    id: string;
    versionLabel: string;
    status: string;
    requiresAcknowledgement: boolean;
  };
  summary: {
    applicable: number;
    acknowledged: number;
    pending: number;
    percent: number;
  };
  rows: Array<{ membershipId: string; name: string; email: string; status: string }>;
};

const mapError = (err: unknown, fallback: string) =>
  err instanceof ApiError ? err.message || fallback : fallback;

const has = (permissions: string[], permission: string) => permissions.includes(permission);

const toAckItem = (policy: Policy): PolicyAckItem | null => {
  const version = policy.currentVersion;
  if (!version || !policy.currentVersionId) return null;
  return {
    id: policy.id,
    title: policy.title,
    category: policy.category,
    versionLabel: version.versionLabel,
    scopeLabel: policy.scopeLabel ?? "Entity",
    body: version.body,
    hasFile: version.hasFile,
    externalUrl: version.externalUrl ?? null,
    publishedAt: version.publishedAt,
    versionId: policy.currentVersionId,
  };
};

const policyNeedsAck = (policy: Policy, acks: Acknowledgement[], isEmployed: boolean) =>
  isEmployed &&
  (policy.canAcknowledge ?? true) &&
  Boolean(policy.currentVersion?.requiresAcknowledgement) &&
  policy.currentVersion?.status === "published" &&
  !policy.acknowledged &&
  !acks.some(
    (ack) => ack.policyVersionId === policy.currentVersionId && ack.status === "acknowledged",
  );

type AckFlow =
  | { mode: "review"; policyId: string }
  | { mode: "complete"; policyId: string; acknowledgedAt: string };

export default function OrgKnowledgePage({
  permissions,
  isEmployed = true,
  actor,
  surface = "all",
}: {
  permissions: string[];
  isEmployed?: boolean;
  actor?: PolicyAckActor;
  surface?: "all" | "policies" | "announcements";
}) {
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
  const canTargetAnnouncement = has(permissions, "announcements.target");
  const canScheduleAnnouncement = has(permissions, "announcements.schedule");
  const canAnnouncementStats = has(permissions, "announcements.stats");

  const tabs = useMemo(() => {
    const rows: Array<{ id: TabId; label: string }> = [];
    if (surface !== "announcements" && canViewPolicies) {
      rows.push({ id: "policies", label: "Policies" });
      rows.push({ id: "acknowledgements", label: "Policy Acknowledgement" });
    }
    if (surface !== "policies" && canViewAnnouncements) {
      rows.push({ id: "announcements", label: "Announcements" });
    }
    return rows;
  }, [canViewPolicies, canViewAnnouncements, surface]);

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
  const [announcementStats, setAnnouncementStats] = useState<AnnouncementStats | null>(null);
  const [options, setOptions] = useState<PeopleOptions | null>(null);
  const [categoryFilter, setCategoryFilter] = useState("");
  const [scopeFilter, setScopeFilter] = useState("");
  const [showCreatePolicy, setShowCreatePolicy] = useState(false);
  const [documentPreview, setDocumentPreview] = useState<PolicyDocumentPreview | null>(null);
  const [ackFlow, setAckFlow] = useState<AckFlow | null>(null);
  const [ackBusy, setAckBusy] = useState(false);
  const optionsRef = useRef<PeopleOptions | null>(null);
  const resolvedActor: PolicyAckActor = actor ?? {
    name: "You",
    role: "Member",
    entityName: "Entity",
  };

  const [policyForm, setPolicyForm] = useState({
    title: "",
    category: "",
    body: "",
    externalUrl: "",
    effectiveOn: "",
    requiresAcknowledgement: true,
    publish: true,
    file: null as File | null,
  });
  const emptyVersionForm = () => ({
    body: "",
    externalUrl: "",
    effectiveOn: "",
    requiresAcknowledgement: true,
    publish: true,
    file: null as File | null,
  });
  const [versionForm, setVersionForm] = useState(emptyVersionForm);
  const [versionFileKey, setVersionFileKey] = useState(0);
  const [announcementForm, setAnnouncementForm] = useState({
    title: "",
    content: "",
    scheduledFor: "",
    targetType: "organization" as TargetType,
    targetValue: "*",
  });
  const [editingAnnouncementId, setEditingAnnouncementId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reminding, setReminding] = useState(false);

  const resetAnnouncementForm = () => {
    setAnnouncementForm({
      title: "",
      content: "",
      scheduledFor: "",
      targetType: "organization",
      targetValue: "*",
    });
    setEditingAnnouncementId(null);
  };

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

  const loadOptions = useCallback(async () => {
    if (optionsRef.current) return optionsRef.current;
    const body = await api<{ success: true; data: PeopleOptions }>("/api/org/employees/options");
    optionsRef.current = body.data;
    setOptions(body.data);
    return body.data;
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      if (tab === "policies" || tab === "acknowledgements") await loadPolicies();
      if (tab === "announcements") {
        await loadAnnouncements();
        if (canCreateAnnouncement || canTargetAnnouncement) await loadOptions();
      }
    } catch (err) {
      showError(mapError(err, "Could not load entity policies."));
    } finally {
      setLoading(false);
    }
  }, [
    tab,
    loadPolicies,
    loadAnnouncements,
    loadOptions,
    canCreateAnnouncement,
    canTargetAnnouncement,
    showError,
  ]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const closeDocumentPreview = () => {
    setDocumentPreview((current) => {
      if (current?.blobUrl) URL.revokeObjectURL(current.blobUrl);
      return null;
    });
  };

  const downloadPreviewFile = () => {
    if (!documentPreview?.blobUrl) return;
    const link = document.createElement("a");
    link.href = documentPreview.blobUrl;
    link.download = documentPreview.fileName || "policy";
    link.click();
  };

  const openVersionDocument = async (
    versionId: string,
    meta?: {
      title?: string;
      fileName?: string | null;
      mimeType?: string | null;
      body?: string | null;
      externalUrl?: string | null;
    },
  ) => {
    try {
      if (meta?.externalUrl && !meta.fileName) {
        setDocumentPreview({
          title: meta.title || selectedPolicy?.title || "Policy document",
          fileName: null,
          mimeType: null,
          blobUrl: null,
          externalUrl: meta.externalUrl,
          bodyText: null,
        });
        return;
      }
      if (meta?.body && !meta.fileName && !meta.externalUrl) {
        setDocumentPreview({
          title: meta.title || selectedPolicy?.title || "Policy document",
          fileName: null,
          mimeType: "text/plain",
          blobUrl: null,
          externalUrl: null,
          bodyText: meta.body,
        });
        return;
      }

      const token = getToken();
      const headers = new Headers();
      if (token) headers.set("Authorization", `Bearer ${token}`);
      const organizationId = localStorage.getItem("hrms_org");
      if (organizationId) headers.set("x-organization-id", organizationId);
      const res = await fetch(`/api/org/company-policies/versions/${versionId}/download`, {
        headers,
        credentials: "include",
        cache: "no-store",
      });
      const contentType = res.headers.get("content-type") || "";
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { message?: string } | null;
        throw new Error(body?.message || "Could not open policy document.");
      }
      if (contentType.includes("application/json")) {
        const body = (await res.json()) as {
          data?: { kind?: string; url?: string };
        };
        if (body.data?.url) {
          setDocumentPreview({
            title: meta?.title || selectedPolicy?.title || "Policy document",
            fileName: null,
            mimeType: null,
            blobUrl: null,
            externalUrl: body.data.url,
            bodyText: null,
          });
          return;
        }
        throw new Error("No document available for this policy.");
      }
      const blob = await res.blob();
      const disposition = res.headers.get("content-disposition") || "";
      const matched = /filename="([^"]+)"/.exec(disposition);
      const fileName =
        matched?.[1] || meta?.fileName || selectedPolicy?.currentVersion?.fileName || "policy";
      const blobUrl = URL.createObjectURL(blob);
      setDocumentPreview((current) => {
        if (current?.blobUrl) URL.revokeObjectURL(current.blobUrl);
        return {
          title: meta?.title || selectedPolicy?.title || "Policy document",
          fileName,
          mimeType: meta?.mimeType || contentType || blob.type || null,
          blobUrl,
          externalUrl: null,
          bodyText: null,
        };
      });
    } catch (err) {
      showError(mapError(err, "Could not open policy document."));
    }
  };

  const resetVersionForm = () => {
    setVersionForm(emptyVersionForm());
    setVersionFileKey((key) => key + 1);
  };

  const openPolicy = async (policy: Policy) => {
    try {
      resetVersionForm();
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
    if (!policyForm.title.trim()) {
      showError("Policy name is required.");
      return;
    }
    if (!policyForm.file && !policyForm.body.trim() && !policyForm.externalUrl.trim()) {
      showError("Add a file, a link, or a description before publishing.");
      return;
    }
    if (
      policyForm.file &&
      (policyForm.file.size < 1024 || policyForm.file.size > 10 * 1024 * 1024)
    ) {
      showError("File must be 1 KB – 10 MB.");
      return;
    }
    if (policyForm.externalUrl.trim() && !/^https?:\/\//i.test(policyForm.externalUrl.trim())) {
      showError("Link must start with http:// or https://");
      return;
    }
    if (!policyForm.effectiveOn) {
      showError("Effective date is required.");
      return;
    }
    setBusy(true);
    try {
      const form = new FormData();
      form.append("title", policyForm.title.trim());
      form.append("category", policyForm.category.trim());
      form.append("body", policyForm.body.trim());
      if (policyForm.externalUrl.trim()) {
        form.append("externalUrl", policyForm.externalUrl.trim());
      }
      form.append("effectiveOn", policyForm.effectiveOn);
      form.append("requiresAcknowledgement", String(policyForm.requiresAcknowledgement));
      form.append("publish", "true");
      form.append("targets", JSON.stringify([{ targetType: "organization", targetValue: "*" }]));
      if (policyForm.file) form.append("file", policyForm.file, policyForm.file.name);
      await api("/api/org/company-policies", { method: "POST", body: form });
      setPolicyForm({
        title: "",
        category: "",
        body: "",
        externalUrl: "",
        effectiveOn: "",
        requiresAcknowledgement: true,
        publish: true,
        file: null,
      });
      setShowCreatePolicy(false);
      showSuccess("Entity policy created. It applies to this entity only.");
      await loadPolicies();
    } finally {
      setBusy(false);
    }
  }, showError);

  const addPolicyVersion = submitHandler(async () => {
    if (!selectedPolicy) return;
    if (!versionForm.file && !versionForm.body.trim() && !versionForm.externalUrl.trim()) {
      showError("Add a file, a link, or a description before publishing.");
      return;
    }
    if (
      versionForm.file &&
      (versionForm.file.size < 1024 || versionForm.file.size > 10 * 1024 * 1024)
    ) {
      showError("File must be 1 KB – 10 MB.");
      return;
    }
    if (versionForm.externalUrl.trim() && !/^https?:\/\//i.test(versionForm.externalUrl.trim())) {
      showError("Link must start with http:// or https://");
      return;
    }
    if (!versionForm.effectiveOn) {
      showError("Effective date is required.");
      return;
    }
    setBusy(true);
    try {
      const form = new FormData();
      form.append("body", versionForm.body.trim());
      if (versionForm.externalUrl.trim()) {
        form.append("externalUrl", versionForm.externalUrl.trim());
      }
      form.append("effectiveOn", versionForm.effectiveOn);
      form.append("requiresAcknowledgement", String(versionForm.requiresAcknowledgement));
      form.append("publish", "true");
      if (versionForm.file) form.append("file", versionForm.file, versionForm.file.name);
      const body = await api<{ success: true; message?: string }>(
        `/api/org/company-policies/${selectedPolicy.id}/versions`,
        {
          method: "POST",
          body: form,
        },
      );
      resetVersionForm();
      showSuccess(body.message || "Version saved for this entity only.");
      await openPolicy(selectedPolicy);
      await loadPolicies();
    } finally {
      setBusy(false);
    }
  }, showError);

  const startPolicyReview = (policyId: string) => {
    setAckFlow({ mode: "review", policyId });
    setSelectedPolicy(null);
    setCompliance(null);
  };

  const acknowledgeFromReview = async (policy: PolicyAckItem) => {
    setAckBusy(true);
    try {
      await api(`/api/org/company-policies/versions/${policy.versionId}/acknowledge`, {
        method: "POST",
      });
      const acknowledgedAt = new Date().toISOString();
      showSuccess("Acknowledgement recorded.");
      await loadPolicies();
      setAckFlow({ mode: "complete", policyId: policy.id, acknowledgedAt });
    } catch (err) {
      showError(mapError(err, "Could not record acknowledgement."));
    } finally {
      setAckBusy(false);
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

  const overridePolicy = async (policyId: string) => {
    try {
      const body = await api<{ success: true; data: Policy; message?: string }>(
        `/api/org/company-policies/${policyId}/override`,
        { method: "POST" },
      );
      showSuccess(body.message || "Policy unlocked for entity edits.");
      setSelectedPolicy(body.data);
      await loadPolicies();
    } catch (err) {
      showError(mapError(err, "Could not customize this policy."));
    }
  };

  const remindPending = async (versionId: string) => {
    setReminding(true);
    try {
      const body = await api<{ success: true; message?: string }>(
        `/api/org/company-policies/versions/${versionId}/remind`,
        { method: "POST" },
      );
      showSuccess(body.message || "Reminder sent.");
    } catch (err) {
      showError(mapError(err, "Could not send reminders."));
    } finally {
      setReminding(false);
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

  const saveAnnouncement = async (mode: "draft" | "publish") => {
    const title = announcementForm.title.trim();
    const content = announcementForm.content.trim();
    if (mode === "draft") {
      if (!title && !content) {
        showError("Add a title or body before saving a draft.");
        return;
      }
    } else if (!title || !content) {
      showError("Title and body are required to publish.");
      return;
    }
    if (announcementForm.targetType !== "organization" && !announcementForm.targetValue.trim()) {
      showError("Select a target audience.");
      return;
    }
    setBusy(true);
    try {
      const scheduledFor =
        mode === "publish" && canScheduleAnnouncement && announcementForm.scheduledFor
          ? new Date(announcementForm.scheduledFor).toISOString()
          : null;
      const targetType = canTargetAnnouncement ? announcementForm.targetType : "organization";
      const targetValue = targetType === "organization" ? "*" : announcementForm.targetValue.trim();
      const payload = {
        title: title || "Untitled draft",
        content,
        publish: mode === "publish" && !scheduledFor,
        scheduledFor: mode === "publish" ? scheduledFor : null,
        targets: [{ targetType, targetValue }],
        ...(editingAnnouncementId
          ? {
              status:
                mode === "draft"
                  ? ("draft" as const)
                  : scheduledFor
                    ? ("scheduled" as const)
                    : ("published" as const),
            }
          : {}),
      };
      if (editingAnnouncementId) {
        if (!canEditAnnouncement) {
          showError("You do not have permission to edit announcements.");
          return;
        }
        await api(`/api/org/announcements/${editingAnnouncementId}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
      } else {
        await api("/api/org/announcements", {
          method: "POST",
          body: JSON.stringify(payload),
        });
      }
      resetAnnouncementForm();
      setSelectedAnnouncement(null);
      showSuccess(mode === "draft" ? "Draft saved." : "Announcement published.");
      await loadAnnouncements();
    } finally {
      setBusy(false);
    }
  };

  const createAnnouncement = submitHandler(async () => {
    await saveAnnouncement("publish");
  }, showError);

  const openAnnouncement = async (row: Announcement) => {
    try {
      const body = await api<{ success: true; data: Announcement }>(
        `/api/org/announcements/${row.id}`,
      );
      const data = body.data;
      setSelectedAnnouncement(data);
      setAnnouncementStats(null);
      if (canEditAnnouncement && (data.status === "draft" || data.status === "scheduled")) {
        const primary = data.targets?.[0];
        setEditingAnnouncementId(data.id);
        setAnnouncementForm({
          title: data.title,
          content: data.content,
          scheduledFor:
            data.scheduledFor && !Number.isNaN(Date.parse(data.scheduledFor))
              ? new Date(data.scheduledFor).toISOString().slice(0, 16)
              : "",
          targetType: (primary?.targetType as TargetType) || "organization",
          targetValue: primary?.targetValue || "*",
        });
      }
      if (canAnnouncementStats && data.status === "published") {
        try {
          const stats = await api<{ success: true; data: AnnouncementStats }>(
            `/api/org/announcements/${row.id}/stats`,
          );
          setAnnouncementStats(stats.data);
        } catch {
          /* stats are optional */
        }
      }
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
    return (
      <p className="error">
        You don't have permission to view{" "}
        {surface === "announcements" ? "Announcements" : "Entity Policies"}.
      </p>
    );
  }

  const showTabs = surface !== "announcements" && tabs.length > 1;

  const pendingAcks = policies.filter((policy) => policyNeedsAck(policy, acks, isEmployed));
  const requiredAckPolicies = policies.filter(
    (policy) =>
      isEmployed &&
      (policy.canAcknowledge ?? true) &&
      policy.currentVersion?.requiresAcknowledgement &&
      policy.currentVersion.status === "published",
  );
  const reviewedAckCount = requiredAckPolicies.filter(
    (policy) =>
      policy.acknowledged ||
      acks.some(
        (ack) => ack.policyVersionId === policy.currentVersionId && ack.status === "acknowledged",
      ),
  ).length;
  const categories = Array.from(
    new Set(policies.map((policy) => policy.category.trim()).filter(Boolean)),
  ).sort();
  const filteredPolicies = policies.filter((policy) => {
    if (categoryFilter && policy.category !== categoryFilter) return false;
    if (scopeFilter && (policy.inheritanceMode ?? "entity_local") !== scopeFilter) return false;
    return true;
  });

  if (ackFlow && !loading) {
    const flowPolicy = policies.find((policy) => policy.id === ackFlow.policyId);
    const flowItem = flowPolicy ? toAckItem(flowPolicy) : null;
    if (flowItem && ackFlow.mode === "review") {
      const queueItems = pendingAcks
        .map(toAckItem)
        .filter((item): item is PolicyAckItem => Boolean(item));
      const queue = queueItems.some((item) => item.id === flowItem.id)
        ? queueItems
        : [flowItem, ...queueItems];
      return (
        <div className="org-stack knowledge-page">
          <PolicyAckReviewView
            policy={flowItem}
            queue={queue}
            reviewedCount={reviewedAckCount}
            totalCount={requiredAckPolicies.length || queue.length}
            acknowledging={ackBusy}
            onBack={() => setAckFlow(null)}
            onAcknowledge={() => void acknowledgeFromReview(flowItem)}
            onPreviewDownload={() =>
              void openVersionDocument(flowItem.versionId, {
                title: flowItem.title,
                fileName: flowPolicy?.currentVersion?.fileName,
                mimeType: flowPolicy?.currentVersion?.mimeType,
              })
            }
            onOpenLink={() => {
              if (flowItem.externalUrl) {
                window.open(flowItem.externalUrl, "_blank", "noopener,noreferrer");
              }
            }}
          />
          {documentPreview ? (
            <PolicyDocumentModal
              document={documentPreview}
              onClose={closeDocumentPreview}
              onDownload={downloadPreviewFile}
            />
          ) : null}
        </div>
      );
    }
    if (flowItem && ackFlow.mode === "complete") {
      const remaining = pendingAcks
        .map(toAckItem)
        .filter((item): item is PolicyAckItem => Boolean(item));
      return (
        <div className="org-stack knowledge-page">
          <PolicyAckCompleteView
            policy={flowItem}
            acknowledgedAt={ackFlow.acknowledgedAt}
            remaining={remaining}
            actor={resolvedActor}
            onBack={() => setAckFlow(null)}
            onReviewNext={(policyId) => startPolicyReview(policyId)}
          />
        </div>
      );
    }
  }

  return (
    <div className="org-stack knowledge-page">
      <header className="people-page-head">
        <div>
          <h1>
            {surface === "announcements"
              ? "Announcements"
              : tab === "acknowledgements"
                ? "Policy Acknowledgement"
                : "Entity Policies"}
          </h1>
          <p className="lede">
            {surface === "announcements"
              ? "Share news and notices with people in this entity."
              : "Policies and notices that apply to people in this entity."}
          </p>
        </div>
      </header>

      {showTabs ? (
        <div className="knowledge-tabs" role="tablist" aria-label="Entity Policies sections">
          {tabs.map((row) => (
            <button
              key={row.id}
              type="button"
              role="tab"
              aria-selected={tab === row.id}
              className={`knowledge-tab${tab === row.id ? " is-active" : ""}`}
              onClick={() => selectTab(row.id)}
            >
              {row.label}
              {row.id === "announcements" && unread > 0 ? ` (${unread})` : ""}
            </button>
          ))}
        </div>
      ) : null}

      <section className="knowledge-panel" aria-live="polite">
        <div className="knowledge-panel-body">
          {loading ? <LoadingMark label="Loading" /> : null}

          {!loading && tab === "policies" ? (
            <div className="entity-policies">
              <div className="entity-policies-toolbar">
                {canUpload ? (
                  <Button type="button" onClick={() => setShowCreatePolicy(true)}>
                    Add entity policy
                  </Button>
                ) : null}
              </div>

              {pendingAcks.length ? (
                <CalloutBanner
                  title={
                    canUpload
                      ? `${pendingAcks.length} acknowledgement${pendingAcks.length === 1 ? "" : "s"} still needed from you`
                      : `${pendingAcks.length} policy acknowledgement${pendingAcks.length === 1 ? "" : "s"} pending`
                  }
                  body={
                    canUpload
                      ? "You are also on the employee roster for this policy. Open it below, read it, then confirm."
                      : "Open each policy, read it, then confirm you understand it."
                  }
                />
              ) : null}

              <div className="entity-policies-board">
                <div className="entity-policies-list panel">
                  <div className="entity-policies-list-head">
                    <div>
                      <h2>Policies</h2>
                      <p className="hint">
                        {filteredPolicies.length} shown
                        {policies.length !== filteredPolicies.length
                          ? ` of ${policies.length}`
                          : ""}
                      </p>
                    </div>
                    {policies.length ? (
                      <div className="entity-policies-filters">
                        <label>
                          Category
                          <Select
                            value={categoryFilter}
                            onChange={setCategoryFilter}
                            options={[
                              { value: "", label: "All" },
                              ...categories.map((category) => ({
                                value: category,
                                label: category,
                              })),
                            ]}
                          />
                        </label>
                        <label>
                          Scope
                          <Select
                            value={scopeFilter}
                            onChange={setScopeFilter}
                            options={[
                              { value: "", label: "All" },
                              { value: "org_default", label: "Organization" },
                              { value: "entity_override", label: "Entity override" },
                              { value: "entity_local", label: "Entity" },
                            ]}
                          />
                        </label>
                      </div>
                    ) : null}
                  </div>
                  <datalist id="policy-category-options">
                    {categories.map((category) => (
                      <option key={category} value={category} />
                    ))}
                  </datalist>
                  {!filteredPolicies.length ? (
                    <div className="entity-policies-empty">
                      <h3>No policies yet</h3>
                      <p>
                        {canUpload
                          ? "Add an entity policy to get started."
                          : "No policies are available for you yet."}
                      </p>
                    </div>
                  ) : (
                    <ul className="entity-policy-cards">
                      {filteredPolicies.map((policy) => {
                        const version = policy.currentVersion;
                        const mode = policy.inheritanceMode ?? "entity_local";
                        const needsAck = policyNeedsAck(policy, acks, isEmployed);
                        const selected = selectedPolicy?.id === policy.id;
                        return (
                          <li key={policy.id}>
                            <button
                              type="button"
                              className={`entity-policy-card${selected ? " is-selected" : ""}${needsAck ? " needs-ack" : ""}`}
                              onClick={() => {
                                if (needsAck && !canUpload) {
                                  startPolicyReview(policy.id);
                                  return;
                                }
                                void openPolicy(policy);
                              }}
                            >
                              <div className="entity-policy-card-top">
                                <strong>{policy.title}</strong>
                                <span
                                  className={`policy-scope-pill${
                                    mode === "org_default"
                                      ? " is-org"
                                      : mode === "entity_override"
                                        ? " is-override"
                                        : " is-entity"
                                  }`}
                                >
                                  {policy.scopeLabel ?? "Entity"}
                                </span>
                              </div>
                              <span className="entity-policy-card-meta">
                                {policy.category.trim() || "—"}
                                {version ? ` · v${version.versionLabel}` : ""}
                                {version?.effectiveOn ? ` · ${version.effectiveOn}` : ""}
                              </span>
                              {needsAck ? (
                                <span className="entity-policy-ack-flag">Acknowledgement due</span>
                              ) : null}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>

                {selectedPolicy ? (
                  <div className="entity-policy-detail panel">
                    <div className="entity-policy-detail-head">
                      <div>
                        <h2>{selectedPolicy.title}</h2>
                        <div className="entity-policy-detail-meta">
                          <span
                            className={`policy-scope-pill${
                              selectedPolicy.inheritanceMode === "org_default"
                                ? " is-org"
                                : selectedPolicy.inheritanceMode === "entity_override"
                                  ? " is-override"
                                  : " is-entity"
                            }`}
                          >
                            {selectedPolicy.scopeLabel ?? "Entity"}
                          </span>
                          <span>
                            {selectedPolicy.category.trim() || "—"}
                            {selectedPolicy.currentVersion
                              ? ` · v${selectedPolicy.currentVersion.versionLabel}`
                              : ""}
                            {selectedPolicy.status === "archived" ? " · archived" : ""}
                          </span>
                        </div>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => {
                          resetVersionForm();
                          setSelectedPolicy(null);
                          setCompliance(null);
                        }}
                      >
                        Close
                      </Button>
                    </div>

                    <section className="entity-policy-section">
                      <h3>Document</h3>
                      {selectedPolicy.currentVersion?.body ? (
                        <pre className="knowledge-body">{selectedPolicy.currentVersion.body}</pre>
                      ) : !selectedPolicy.currentVersion?.hasFile &&
                        !selectedPolicy.currentVersion?.externalUrl ? (
                        <p className="hint">No description for the current version.</p>
                      ) : (
                        <p className="hint">Open the file or link below to read this policy.</p>
                      )}
                      <div className="entity-policy-actions">
                        {selectedPolicy.currentVersion?.hasFile ? (
                          <Button
                            type="button"
                            variant="ghost"
                            onClick={() =>
                              void openVersionDocument(selectedPolicy.currentVersionId as string, {
                                title: selectedPolicy.title,
                                fileName: selectedPolicy.currentVersion?.fileName,
                                mimeType: selectedPolicy.currentVersion?.mimeType,
                              })
                            }
                          >
                            Preview / download
                          </Button>
                        ) : null}
                        {selectedPolicy.currentVersion?.externalUrl ? (
                          <Button
                            type="button"
                            variant="ghost"
                            onClick={() =>
                              window.open(
                                selectedPolicy.currentVersion!.externalUrl!,
                                "_blank",
                                "noopener,noreferrer",
                              )
                            }
                          >
                            Open link
                          </Button>
                        ) : null}
                        {isEmployed &&
                        (selectedPolicy.canAcknowledge ?? true) &&
                        selectedPolicy.currentVersion?.requiresAcknowledgement &&
                        selectedPolicy.currentVersion.status === "published" &&
                        !selectedPolicy.acknowledged ? (
                          <Button
                            type="button"
                            onClick={() => startPolicyReview(selectedPolicy.id)}
                          >
                            Review policy
                          </Button>
                        ) : null}
                        {!isEmployed &&
                        selectedPolicy.currentVersion?.requiresAcknowledgement &&
                        selectedPolicy.currentVersion.status === "published" ? (
                          <p className="hint">
                            Acknowledgement is for employed members. Your admin account is
                            operator-only, so this action does not apply to you.
                          </p>
                        ) : null}
                        {canUpload && selectedPolicy.inheritanceMode === "org_default" ? (
                          <Button
                            type="button"
                            variant="ghost"
                            onClick={() => void overridePolicy(selectedPolicy.id)}
                          >
                            Mark as entity override
                          </Button>
                        ) : null}
                        {canArchive &&
                        selectedPolicy.status !== "archived" &&
                        selectedPolicy.inheritanceMode !== "org_default" ? (
                          <Button
                            type="button"
                            variant="ghost"
                            onClick={() => void archivePolicy(selectedPolicy.id)}
                          >
                            Archive
                          </Button>
                        ) : null}
                      </div>
                    </section>

                    {canUpload ? (
                      <section className="entity-policy-section">
                        <form
                          className="knowledge-form entity-policy-version-form"
                          onSubmit={addPolicyVersion}
                        >
                          <h3>
                            {selectedPolicy.inheritanceMode === "org_default"
                              ? "New version (this entity only)"
                              : "New version"}
                          </h3>
                          <fieldset className="knowledge-attach">
                            <legend>Document</legend>
                            <label>
                              Upload file
                              <input
                                key={`version-file-${selectedPolicy.id}-${versionFileKey}`}
                                type="file"
                                accept=".pdf,.docx,.png,.jpg,.jpeg,application/pdf"
                                onChange={(event) =>
                                  setVersionForm({
                                    ...versionForm,
                                    file: event.target.files?.[0] ?? null,
                                  })
                                }
                              />
                              <small className="hint">Minimum 1 KB. Maximum 10 MB.</small>
                              {versionForm.file ? (
                                <small className="hint">Selected: {versionForm.file.name}</small>
                              ) : null}
                            </label>
                            <label>
                              Attach link
                              <input
                                type="url"
                                inputMode="url"
                                name="versionExternalUrl"
                                autoComplete="off"
                                value={versionForm.externalUrl}
                                onChange={(event) =>
                                  setVersionForm({
                                    ...versionForm,
                                    externalUrl: event.target.value,
                                  })
                                }
                                placeholder="https://…"
                                maxLength={2000}
                              />
                            </label>
                          </fieldset>
                          <div className="entity-policy-form-grid">
                            <label>
                              Effective date
                              <input
                                type="date"
                                value={versionForm.effectiveOn}
                                onChange={(event) =>
                                  setVersionForm({
                                    ...versionForm,
                                    effectiveOn: event.target.value,
                                  })
                                }
                                required
                              />
                            </label>
                          </div>
                          <label>
                            Description
                            <textarea
                              value={versionForm.body}
                              onChange={(event) =>
                                setVersionForm({ ...versionForm, body: event.target.value })
                              }
                              rows={4}
                            />
                          </label>
                          <div className="entity-policy-checks">
                            <label className="row-check">
                              <input
                                type="checkbox"
                                checked={versionForm.requiresAcknowledgement}
                                onChange={(event) =>
                                  setVersionForm({
                                    ...versionForm,
                                    requiresAcknowledgement: event.target.checked,
                                  })
                                }
                              />
                              Requires acknowledgement
                            </label>
                          </div>
                          <Button type="submit" disabled={busy}>
                            {busy ? "Publishing…" : "Publish"}
                          </Button>
                        </form>
                      </section>
                    ) : null}

                    {(canUpload || canConfigure) && selectedPolicy.versions.length ? (
                      <section className="entity-policy-section">
                        <h3>Version history</h3>
                        <ul className="entity-policy-version-list">
                          {selectedPolicy.versions.map((version) => (
                            <li key={version.id}>
                              v{version.versionLabel} · {version.status}
                              {version.effectiveOn ? ` · ${version.effectiveOn}` : ""}
                            </li>
                          ))}
                        </ul>
                      </section>
                    ) : null}

                    {compliance ? (
                      <section className="entity-policy-section knowledge-compliance">
                        <h3>Compliance · v{selectedPolicy.currentVersion?.versionLabel}</h3>
                        <p className="entity-policy-compliance-summary">
                          Applicable: {compliance.summary.applicable} · Acknowledged:{" "}
                          {compliance.summary.acknowledged} · Pending: {compliance.summary.pending}{" "}
                          · Compliance: {compliance.summary.percent}%
                        </p>
                        <div className="entity-policy-actions">
                          {canRemind &&
                          compliance.summary.pending > 0 &&
                          compliance.version.status === "published" &&
                          compliance.version.requiresAcknowledgement ? (
                            <Button
                              type="button"
                              variant="ghost"
                              disabled={reminding}
                              onClick={() => void remindPending(compliance.version.id)}
                            >
                              {reminding
                                ? "Sending…"
                                : `Remind ${compliance.summary.pending} pending`}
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
                        {compliance.rows.length ? (
                          <div className="entity-policy-table-wrap">
                            <table className="data-table">
                              <thead>
                                <tr>
                                  <th>Employee</th>
                                  <th>Email</th>
                                  <th>Status</th>
                                </tr>
                              </thead>
                              <tbody>
                                {compliance.rows.map((row) => (
                                  <tr key={row.membershipId}>
                                    <td>{row.name}</td>
                                    <td>{row.email}</td>
                                    <td>{row.status}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        ) : null}
                      </section>
                    ) : null}

                    {acks.filter((ack) => ack.policyId === selectedPolicy.id).length ? (
                      <section className="entity-policy-section">
                        <h3>Your acknowledgement history</h3>
                        <ul className="entity-policy-version-list">
                          {acks
                            .filter((ack) => ack.policyId === selectedPolicy.id)
                            .map((ack) => (
                              <li key={ack.id}>
                                {ack.status}
                                {ack.acknowledgedAt
                                  ? ` · ${new Date(ack.acknowledgedAt).toLocaleString()}`
                                  : ""}
                              </li>
                            ))}
                        </ul>
                      </section>
                    ) : null}
                  </div>
                ) : policies.length > 0 ? (
                  <div className="entity-policy-detail panel entity-policy-detail-empty">
                    <h2>Policy details</h2>
                    <p className="hint">Select a policy to view its details.</p>
                  </div>
                ) : null}
              </div>

              <FormModal
                open={showCreatePolicy}
                title="Add entity policy"
                description="Create a policy for this entity."
                busy={busy}
                pinned
                submitLabel={busy ? "Publishing…" : "Publish"}
                onClose={() => setShowCreatePolicy(false)}
                onSubmit={async () => {
                  await createPolicy({ preventDefault() {} } as React.FormEvent);
                }}
              >
                <label>
                  Policy name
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
                    list="policy-category-options"
                    value={policyForm.category}
                    onChange={(event) =>
                      setPolicyForm({ ...policyForm, category: event.target.value })
                    }
                    maxLength={120}
                    placeholder="Optional"
                  />
                </label>
                <fieldset className="knowledge-attach">
                  <legend>Document</legend>
                  <label>
                    Upload file
                    <input
                      type="file"
                      accept=".pdf,.docx,.png,.jpg,.jpeg,application/pdf"
                      onChange={(event) =>
                        setPolicyForm({
                          ...policyForm,
                          file: event.target.files?.[0] ?? null,
                        })
                      }
                    />
                    <small className="hint">Minimum 1 KB. Maximum 10 MB.</small>
                  </label>
                  <label>
                    Attach link
                    <input
                      type="url"
                      inputMode="url"
                      value={policyForm.externalUrl}
                      onChange={(event) =>
                        setPolicyForm({ ...policyForm, externalUrl: event.target.value })
                      }
                      placeholder="https://…"
                      maxLength={2000}
                    />
                  </label>
                </fieldset>
                <label>
                  Effective date
                  <input
                    type="date"
                    value={policyForm.effectiveOn}
                    onChange={(event) =>
                      setPolicyForm({ ...policyForm, effectiveOn: event.target.value })
                    }
                    required
                  />
                </label>
                <label>
                  Description
                  <textarea
                    value={policyForm.body}
                    onChange={(event) => setPolicyForm({ ...policyForm, body: event.target.value })}
                    rows={3}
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
                  Requires acknowledgement
                </label>
              </FormModal>
            </div>
          ) : null}

          {!loading && tab === "acknowledgements" ? (
            <div className="entity-policies">
              <section className="entity-policy-section">
                <h2>Pending</h2>
                {pendingAcks.length ? (
                  <ul className="entity-policy-version-list">
                    {pendingAcks.map((policy) => (
                      <li key={policy.id}>
                        <strong>{policy.title}</strong>
                        <div className="row-actions">
                          <Button
                            type="button"
                            onClick={() => setAckFlow({ mode: "review", policyId: policy.id })}
                          >
                            Review
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="hint">No policies are waiting for your acknowledgement.</p>
                )}
              </section>
              <section className="entity-policy-section">
                <h2>Acknowledged</h2>
                {acks.some((ack) => ack.status === "acknowledged") ? (
                  <ul className="entity-policy-version-list">
                    {acks
                      .filter((ack) => ack.status === "acknowledged")
                      .map((ack) => {
                        const policy = policies.find((row) => row.id === ack.policyId);
                        return (
                          <li key={ack.id}>
                            <strong>{policy?.title || "Policy"}</strong>
                            <p className="hint">
                              Acknowledged
                              {ack.acknowledgedAt
                                ? ` · ${new Date(ack.acknowledgedAt).toLocaleString()}`
                                : ""}
                            </p>
                          </li>
                        );
                      })}
                  </ul>
                ) : (
                  <p className="hint">You have not acknowledged a policy yet.</p>
                )}
              </section>
            </div>
          ) : null}

          {!loading && tab === "announcements" ? (
            <div className="knowledge-grid">
              {canCreateAnnouncement || (canEditAnnouncement && editingAnnouncementId) ? (
                <form
                  className="card-compact knowledge-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void createAnnouncement(event);
                  }}
                >
                  <div className="row-actions">
                    <h2>{editingAnnouncementId ? "Edit announcement" : "New announcement"}</h2>
                    {editingAnnouncementId ? (
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => {
                          resetAnnouncementForm();
                          setSelectedAnnouncement(null);
                        }}
                      >
                        Clear
                      </Button>
                    ) : null}
                  </div>
                  <label>
                    Title
                    <input
                      value={announcementForm.title}
                      onChange={(event) =>
                        setAnnouncementForm({ ...announcementForm, title: event.target.value })
                      }
                      maxLength={191}
                      placeholder="Announcement title"
                    />
                  </label>
                  <label>
                    Body
                    <textarea
                      value={announcementForm.content}
                      onChange={(event) =>
                        setAnnouncementForm({ ...announcementForm, content: event.target.value })
                      }
                      rows={5}
                      placeholder="Write the announcement…"
                    />
                  </label>
                  {canTargetAnnouncement ? (
                    <>
                      <label>
                        Target audience
                        <Select
                          value={announcementForm.targetType}
                          onChange={(value) => {
                            const targetType = value as TargetType;
                            setAnnouncementForm({
                              ...announcementForm,
                              targetType,
                              targetValue: targetType === "organization" ? "*" : "",
                            });
                          }}
                          options={[
                            { value: "organization", label: "Entity-wide" },
                            { value: "department", label: "Department" },
                            { value: "designation", label: "Job role" },
                            { value: "location", label: "Location" },
                          ]}
                        />
                      </label>
                      {announcementForm.targetType === "department" ? (
                        <label>
                          Department
                          <Select
                            value={announcementForm.targetValue}
                            onChange={(value) =>
                              setAnnouncementForm({
                                ...announcementForm,
                                targetValue: value,
                              })
                            }
                            options={[
                              { value: "", label: "Select department" },
                              ...(options?.departments ?? []).map((department) => ({
                                value: department.id,
                                label: department.name,
                              })),
                            ]}
                          />
                        </label>
                      ) : null}
                      {announcementForm.targetType === "designation" ? (
                        <label>
                          Job role
                          <Select
                            value={announcementForm.targetValue}
                            onChange={(value) =>
                              setAnnouncementForm({
                                ...announcementForm,
                                targetValue: value,
                              })
                            }
                            options={[
                              { value: "", label: "Select job role" },
                              ...(options?.designations ?? []).map((designation) => ({
                                value: designation.id,
                                label: designation.name,
                              })),
                            ]}
                          />
                        </label>
                      ) : null}
                      {announcementForm.targetType === "location" ? (
                        <label>
                          Location
                          <input
                            value={announcementForm.targetValue}
                            onChange={(event) =>
                              setAnnouncementForm({
                                ...announcementForm,
                                targetValue: event.target.value,
                              })
                            }
                            maxLength={191}
                            placeholder="e.g. Hyderabad"
                          />
                        </label>
                      ) : null}
                    </>
                  ) : null}
                  {canScheduleAnnouncement ? (
                    <label>
                      Schedule publish (optional)
                      <input
                        type="datetime-local"
                        value={announcementForm.scheduledFor}
                        onChange={(event) =>
                          setAnnouncementForm({
                            ...announcementForm,
                            scheduledFor: event.target.value,
                          })
                        }
                      />
                    </label>
                  ) : null}
                  <div className="row-actions">
                    {(canCreateAnnouncement || canEditAnnouncement) &&
                    (!editingAnnouncementId || canEditAnnouncement) ? (
                      <Button
                        type="button"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => void saveAnnouncement("draft").catch(showError)}
                      >
                        {busy ? "Saving…" : "Save as Draft"}
                      </Button>
                    ) : null}
                    {(canCreateAnnouncement || canEditAnnouncement) &&
                    (!editingAnnouncementId || canEditAnnouncement) ? (
                      <Button type="submit" disabled={busy}>
                        {busy
                          ? "Saving…"
                          : announcementForm.scheduledFor
                            ? "Schedule"
                            : editingAnnouncementId
                              ? "Publish"
                              : "Post announcement"}
                      </Button>
                    ) : null}
                  </div>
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
                          {row.title || "Untitled draft"}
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

              {selectedAnnouncement && selectedAnnouncement.status === "published" ? (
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
                  {announcementStats ? (
                    <p className="hint">
                      Read: {announcementStats.reads}/{announcementStats.audience} (
                      {announcementStats.readPercent}%) · Unread:{" "}
                      {Math.max(0, announcementStats.audience - announcementStats.reads)}
                    </p>
                  ) : null}
                  {canDeleteAnnouncement ? (
                    <div className="row-actions">
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => void recallAnnouncement(selectedAnnouncement.id)}
                      >
                        Recall
                      </Button>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </section>

      {documentPreview ? (
        <PolicyDocumentModal
          document={documentPreview}
          onClose={closeDocumentPreview}
          onDownload={downloadPreviewFile}
        />
      ) : null}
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
