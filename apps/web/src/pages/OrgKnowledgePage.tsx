import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Eye,
  FileText,
  History,
  Info,
  Paperclip,
  Plus,
  Search,
  Shield,
  Trash2,
  User,
  Users,
  X,
} from "lucide-react";
import { api, ApiError, getToken } from "../lib/api";
import { readStoredOrganizationId } from "../lib/org-routes";
import { useAppSnackbar } from "../lib/app-snackbar";
import { submitHandler } from "../lib/catalog";
import type { PeopleOptions } from "../lib/types";
import Button from "../ui/Button";
import ConfirmDialog from "../ui/ConfirmDialog";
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

const emptyVersionForm = () => ({
  body: "",
  externalUrl: "",
  effectiveOn: "",
  requiresAcknowledgement: true,
  publish: true,
  file: null as File | null,
});

const getPolicyIconData = (title: string, category: string) => {
  const text = `${title} ${category}`.toLowerCase();
  if (
    text.includes("leave") ||
    text.includes("holiday") ||
    text.includes("vacation") ||
    text.includes("time off")
  ) {
    return { icon: Calendar, boxClass: "is-green" };
  }
  if (
    text.includes("posh") ||
    text.includes("gender") ||
    text.includes("conduct") ||
    text.includes("security") ||
    text.includes("safety") ||
    text.includes("harassment") ||
    text.includes("shield")
  ) {
    return { icon: Shield, boxClass: "is-orange" };
  }
  return { icon: FileText, boxClass: "is-blue" };
};

const formatPolicyDate = (val?: string | null) => {
  if (!val) return "—";
  if (typeof val === "string" && /^\d{4}-\d{2}-\d{2}/.test(val)) {
    return val.slice(0, 10);
  }
  try {
    const d = new Date(val);
    if (Number.isNaN(d.getTime())) return String(val).slice(0, 10);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  } catch {
    return String(val).slice(0, 10);
  }
};

type AckFlow =
  | { mode: "review"; policyId: string }
  | { mode: "complete"; policyId: string; acknowledgedAt: string };

const POLICY_NAME_SUGGESTIONS = [
  "Leave & Attendance Policy",
  "Work From Home Policy",
  "POSH and Gender Policy",
  "Code of Conduct",
  "Information Security Policy",
  "Travel and Expense Policy",
  "Health and Safety Policy",
];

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
  const [pendingDeletePolicy, setPendingDeletePolicy] = useState<Policy | null>(null);
  const [deletingPolicy, setDeletingPolicy] = useState(false);
  const [compliance, setCompliance] = useState<Compliance | null>(null);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [unread, setUnread] = useState(0);
  const [selectedAnnouncement, setSelectedAnnouncement] = useState<Announcement | null>(null);
  const [announcementStats, setAnnouncementStats] = useState<AnnouncementStats | null>(null);
  const [options, setOptions] = useState<PeopleOptions | null>(null);
  const [categoryFilter, setCategoryFilter] = useState("");
  const [scopeFilter, setScopeFilter] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [showCreatePolicy, setShowCreatePolicy] = useState(false);
  const [modalFileKey, setModalFileKey] = useState(0);
  const [showComplianceModal, setShowComplianceModal] = useState(false);
  const [complianceSearch, setComplianceSearch] = useState("");
  const [complianceStatusFilter, setComplianceStatusFilter] = useState<
    "all" | "acknowledged" | "pending"
  >("all");
  const [documentPreview, setDocumentPreview] = useState<PolicyDocumentPreview | null>(null);
  const [ackFlow, setAckFlow] = useState<AckFlow | null>(null);
  const [ackBusy, setAckBusy] = useState(false);
  const [ackAgreed, setAckAgreed] = useState(false);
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

  const resetVersionForm = useCallback(() => {
    setVersionForm(emptyVersionForm());
    setVersionFileKey((k) => k + 1);
  }, []);

  const closeDetail = useCallback(() => {
    resetVersionForm();
    setSelectedPolicy(null);
    setCompliance(null);
    setShowComplianceModal(false);
    setAckAgreed(false);
  }, [resetVersionForm]);

  const closeCreatePolicyModal = useCallback(() => {
    setShowCreatePolicy(false);
    setModalFileKey((k) => k + 1);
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
  }, []);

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
    closeDetail();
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
    setSelectedPolicy((curr) => {
      if (!curr) return null;
      return list.data.find((p) => p.id === curr.id) ?? null;
    });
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

  useEffect(() => {
    if (!selectedPolicy) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closeDetail();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [selectedPolicy, closeDetail]);

  useEffect(() => {
    if (!showCreatePolicy) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closeCreatePolicyModal();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [showCreatePolicy, closeCreatePolicyModal]);

  useEffect(() => {
    if (!showComplianceModal) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowComplianceModal(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [showComplianceModal]);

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
      const organizationId = readStoredOrganizationId();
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

  const openPolicy = async (policy: Policy) => {
    try {
      resetVersionForm();
      setAckAgreed(false);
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

  const acknowledgeFromDrawer = async () => {
    if (!selectedPolicy?.currentVersionId) return;
    setAckBusy(true);
    try {
      await api(
        `/api/org/company-policies/versions/${selectedPolicy.currentVersionId}/acknowledge`,
        { method: "POST" },
      );
      showSuccess("Acknowledgement recorded.");
      await loadPolicies();
      await openPolicy(selectedPolicy);
    } catch (err) {
      showError(mapError(err, "Could not record acknowledgement."));
    } finally {
      setAckBusy(false);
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
      closeCreatePolicyModal();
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

  const deletePolicy = async () => {
    if (!pendingDeletePolicy || deletingPolicy) return;
    setDeletingPolicy(true);
    try {
      await api(`/api/org/company-policies/${pendingDeletePolicy.id}/archive`, {
        method: "POST",
      });
      showSuccess("Policy deleted.");
      setPendingDeletePolicy(null);
      setSelectedPolicy(null);
      await loadPolicies();
    } catch (err) {
      showError(mapError(err, "Could not delete policy."));
    } finally {
      setDeletingPolicy(false);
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

  const acknowledgedList = useMemo(() => {
    const list: Array<{
      id: string;
      policyId: string;
      title: string;
      category: string;
      versionLabel?: string;
      acknowledgedAt: string | null;
      policy?: Policy;
    }> = [];
    const seen = new Set<string>();

    for (const ack of acks) {
      if (ack.status === "acknowledged") {
        const policy = policies.find((row) => row.id === ack.policyId);
        seen.add(ack.policyId);
        list.push({
          id: ack.id,
          policyId: ack.policyId,
          title: policy?.title || "Policy",
          category: policy?.category || "Policies",
          versionLabel: policy?.currentVersion?.versionLabel,
          acknowledgedAt: ack.acknowledgedAt,
          policy,
        });
      }
    }

    for (const policy of policies) {
      if (policy.acknowledged && !seen.has(policy.id)) {
        seen.add(policy.id);
        list.push({
          id: `ack-${policy.id}`,
          policyId: policy.id,
          title: policy.title,
          category: policy.category,
          versionLabel: policy.currentVersion?.versionLabel,
          acknowledgedAt: policy.currentVersion?.publishedAt || null,
          policy,
        });
      }
    }

    return list;
  }, [acks, policies]);
  const categories = Array.from(
    new Set(policies.map((policy) => policy.category.trim()).filter(Boolean)),
  ).sort((a, b) => a.localeCompare(b));
  const filteredPolicies = useMemo(() => {
    return policies.filter((policy) => {
      if (categoryFilter && policy.category !== categoryFilter) return false;
      if (scopeFilter && (policy.inheritanceMode ?? "entity_local") !== scopeFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchTitle = policy.title.toLowerCase().includes(q);
        const matchCategory = policy.category.toLowerCase().includes(q);
        if (!matchTitle && !matchCategory) return false;
      }
      return true;
    });
  }, [policies, categoryFilter, scopeFilter, searchQuery]);

  const totalPages = Math.ceil(filteredPolicies.length / pageSize) || 1;
  const paginatedPolicies = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredPolicies.slice(start, start + pageSize);
  }, [filteredPolicies, page, pageSize]);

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
    <div className="org-stack knowledge-page ep-container">
      <header className="ep-header">
        <div>
          <h1 className="ep-title">
            {surface === "announcements"
              ? "Announcements"
              : tab === "acknowledgements"
                ? "Policy Acknowledgement"
                : "Entity Policies"}
          </h1>
          <p className="ep-subtitle">
            {surface === "announcements"
              ? "Share news and notices with people in this entity."
              : "Policies and notices that apply to people in this entity."}
          </p>
        </div>
        {canUpload && tab === "policies" ? (
          <button type="button" className="ep-btn-add" onClick={() => setShowCreatePolicy(true)}>
            <Plus size={16} />
            <span>Add entity policy</span>
          </button>
        ) : null}
      </header>

      {showTabs ? (
        <div className="ep-pill-switch" role="tablist" aria-label="Entity Policies sections">
          {tabs.map((row) => (
            <button
              key={row.id}
              type="button"
              role="tab"
              aria-selected={tab === row.id}
              className={`ep-pill-tab${tab === row.id ? " is-active" : ""}`}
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
            <div className="ep-container">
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

              <div className="ep-board">
                {/* Left Panel: Policies List */}
                <div className="ep-panel">
                  <div className="ep-list-head">
                    <div className="ep-list-title-wrap">
                      <h2 className="ep-list-title">Policies</h2>
                      <span className="ep-list-count">
                        {filteredPolicies.length} shown
                        {policies.length !== filteredPolicies.length
                          ? ` of ${policies.length}`
                          : ""}
                      </span>
                    </div>
                    {policies.length ? (
                      <div className="ep-filters">
                        <div className="ep-filter-group">
                          <span className="ep-filter-label">Category</span>
                          <select
                            className="ep-select"
                            value={categoryFilter}
                            onChange={(e) => {
                              setCategoryFilter(e.target.value);
                              setPage(1);
                            }}
                          >
                            <option value="">All</option>
                            {categories.map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="ep-filter-group">
                          <span className="ep-filter-label">Scope</span>
                          <select
                            className="ep-select"
                            value={scopeFilter}
                            onChange={(e) => {
                              setScopeFilter(e.target.value);
                              setPage(1);
                            }}
                          >
                            <option value="">All</option>
                            <option value="org_default">Organization</option>
                            <option value="entity_override">Entity override</option>
                            <option value="entity_local">Entity</option>
                          </select>
                        </div>
                      </div>
                    ) : null}
                  </div>

                  {policies.length ? (
                    <div className="ep-search-wrap">
                      <Search size={16} className="ep-search-icon" />
                      <input
                        type="text"
                        className="ep-search-input"
                        placeholder="Search policies by name..."
                        value={searchQuery}
                        onChange={(e) => {
                          setSearchQuery(e.target.value);
                          setPage(1);
                        }}
                      />
                    </div>
                  ) : null}

                  {!policies.length ? (
                    <div className="ep-empty-state">
                      <h3>No policies yet</h3>
                      <p>
                        {canUpload
                          ? "Add an entity policy to get started."
                          : "No policies are available for you yet."}
                      </p>
                    </div>
                  ) : !filteredPolicies.length ? (
                    <div className="ep-empty-state">
                      <h3>No matching policies</h3>
                      <p>Try adjusting your search or filters.</p>
                    </div>
                  ) : (
                    <ul className="ep-card-list">
                      {paginatedPolicies.map((policy) => {
                        const version = policy.currentVersion;
                        const mode = policy.inheritanceMode ?? "entity_local";
                        const needsAck = policyNeedsAck(policy, acks, isEmployed);
                        const selected = selectedPolicy?.id === policy.id;
                        const iconData = getPolicyIconData(policy.title, policy.category);
                        const Icon = iconData.icon;

                        return (
                          <li key={policy.id}>
                            <button
                              type="button"
                              className={`ep-card${selected ? " is-selected" : ""}`}
                              onClick={() => {
                                setAckAgreed(false);
                                void openPolicy(policy);
                              }}
                            >
                              <div className={`ep-icon-box ${iconData.boxClass}`}>
                                <Icon size={20} />
                              </div>
                              <div className="ep-card-body">
                                <div className="ep-card-title-row">
                                  <span className="ep-card-title">{policy.title}</span>
                                  <span
                                    className={`ep-scope-pill ${
                                      mode === "org_default"
                                        ? "is-org"
                                        : mode === "entity_override"
                                          ? "is-override"
                                          : "is-entity"
                                    }`}
                                  >
                                    {policy.scopeLabel ??
                                      (mode === "org_default"
                                        ? "Organization"
                                        : mode === "entity_override"
                                          ? "Entity override"
                                          : "Entity")}
                                  </span>
                                </div>
                                <div className="ep-card-meta">
                                  <span>{policy.category.trim() || "Policies"}</span>
                                  <span className="ep-dot">•</span>
                                  <span>
                                    Updated on{" "}
                                    {formatPolicyDate(
                                      version?.publishedAt ||
                                        version?.effectiveOn ||
                                        policy.versions[0]?.publishedAt ||
                                        policy.versions[0]?.effectiveOn,
                                    )}
                                  </span>
                                </div>
                                {needsAck ? (
                                  <span className="ep-ack-badge">Acknowledgement due</span>
                                ) : null}
                              </div>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}

                  <div className="ep-pagination">
                    <span className="ep-pagination-text">
                      {policies.length === 0
                        ? "Showing 0–0 of 0 policies"
                        : filteredPolicies.length === 0
                          ? "Showing 0–0 of 0 policies"
                          : `Showing ${(page - 1) * pageSize + 1}–${Math.min(
                              page * pageSize,
                              filteredPolicies.length,
                            )} of ${filteredPolicies.length} policies`}
                    </span>
                    <div className="ep-pagination-controls">
                      <button
                        type="button"
                        className="ep-page-btn"
                        disabled={page <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        aria-label="Previous page"
                      >
                        <ChevronLeft size={16} />
                      </button>
                      <span className="ep-page-number">{page}</span>
                      <button
                        type="button"
                        className="ep-page-btn"
                        disabled={page >= totalPages || filteredPolicies.length === 0}
                        onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                        aria-label="Next page"
                      >
                        <ChevronRight size={16} />
                      </button>
                      <div className="ep-page-size-wrap">
                        <select
                          className="ep-page-size-select"
                          value={pageSize}
                          onChange={(e) => {
                            setPageSize(Number(e.target.value));
                            setPage(1);
                          }}
                        >
                          <option value={10}>10 per page</option>
                          <option value={20}>20 per page</option>
                          <option value={50}>50 per page</option>
                        </select>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Policy Detail Side Drawer */}
              {selectedPolicy ? (
                <>
                  <div className="ep-drawer-backdrop" onClick={closeDetail} aria-hidden="true" />
                  <aside
                    className="ep-drawer"
                    role="dialog"
                    aria-modal="true"
                    aria-label={selectedPolicy.title}
                  >
                    <div className="ep-drawer-content">
                      <div className="ep-detail-head">
                        <div className="ep-detail-title-wrap">
                          <div className="ep-detail-title-row">
                            <h2 className="ep-detail-title">{selectedPolicy.title}</h2>
                            {policyNeedsAck(selectedPolicy, acks, isEmployed) ? (
                              <span className="ep-badge-action-required">Action Required</span>
                            ) : (
                              <span
                                className={`ep-scope-pill ${
                                  selectedPolicy.inheritanceMode === "org_default"
                                    ? "is-org"
                                    : selectedPolicy.inheritanceMode === "entity_override"
                                      ? "is-override"
                                      : "is-entity"
                                }`}
                              >
                                {selectedPolicy.scopeLabel ??
                                  (selectedPolicy.inheritanceMode === "org_default"
                                    ? "Organization"
                                    : selectedPolicy.inheritanceMode === "entity_override"
                                      ? "Entity override"
                                      : "Entity")}
                              </span>
                            )}
                          </div>
                          <p className="ep-detail-subtitle">
                            {selectedPolicy.category.trim() || "Company policies"}
                            {!policyNeedsAck(selectedPolicy, acks, isEmployed) &&
                            selectedPolicy.currentVersion?.versionLabel
                              ? ` • v${selectedPolicy.currentVersion.versionLabel}`
                              : ""}
                            {" • Updated on "}
                            {formatPolicyDate(
                              selectedPolicy.currentVersion?.publishedAt ||
                                selectedPolicy.currentVersion?.effectiveOn ||
                                selectedPolicy.versions?.[0]?.publishedAt ||
                                selectedPolicy.versions?.[0]?.effectiveOn,
                            )}
                          </p>
                        </div>
                        <button type="button" className="ep-btn-close" onClick={closeDetail}>
                          <X size={15} />
                          <span>Close</span>
                        </button>
                      </div>

                      {/* Document Card (Image 2 & 3) */}
                      <div className="ep-drawer-doc-card">
                        <div className="ep-doc-card-head">
                          <div className="ep-doc-card-left">
                            <div className="ep-icon-box is-blue">
                              <FileText size={20} />
                            </div>
                            <div className="ep-doc-card-info">
                              <h3 className="ep-doc-card-title">Document</h3>
                              <p className="ep-doc-card-desc">
                                {selectedPolicy.currentVersion?.fileName || selectedPolicy.title}
                              </p>
                            </div>
                          </div>
                          {selectedPolicy.currentVersion?.hasFile ? (
                            <button
                              type="button"
                              className="ep-doc-link"
                              onClick={() =>
                                void openVersionDocument(
                                  selectedPolicy.currentVersionId as string,
                                  {
                                    title: selectedPolicy.title,
                                    fileName: selectedPolicy.currentVersion?.fileName,
                                    mimeType: selectedPolicy.currentVersion?.mimeType,
                                  },
                                )
                              }
                            >
                              <span>View policy document</span>
                              <ArrowRight size={15} />
                            </button>
                          ) : selectedPolicy.currentVersion?.externalUrl ? (
                            <a
                              href={selectedPolicy.currentVersion.externalUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="ep-doc-link"
                            >
                              <span>Open policy link</span>
                              <ArrowRight size={15} />
                            </a>
                          ) : null}
                        </div>
                      </div>

                      {/* Acknowledgement Section */}
                      {policyNeedsAck(selectedPolicy, acks, isEmployed) ? (
                        <>
                          <div className="ep-ack-required-card">
                            <div className="ep-ack-required-head">
                              <div className="ep-ack-required-icon-box">
                                <AlertTriangle size={20} />
                              </div>
                              <div>
                                <h3 className="ep-ack-required-title">Acknowledgement Required</h3>
                                <p className="ep-ack-required-desc">
                                  You have not acknowledged this policy yet.
                                </p>
                              </div>
                            </div>
                          </div>
                          <div className="ep-ack-form-section">
                            <p className="ep-ack-form-instruction">
                              Please read the policy document and acknowledge that you have
                              understood and accepted the policy.
                            </p>
                            <label className="ep-ack-agree-label">
                              <input
                                type="checkbox"
                                className="ep-ack-agree-checkbox"
                                checked={ackAgreed}
                                onChange={(e) => setAckAgreed(e.target.checked)}
                              />
                              <span>I have read and understood the {selectedPolicy.title}.</span>
                            </label>
                            <button
                              type="button"
                              className={`ep-btn-ack-submit${ackAgreed ? " is-active" : ""}`}
                              disabled={!ackAgreed || ackBusy}
                              onClick={acknowledgeFromDrawer}
                            >
                              {ackBusy ? "Recording…" : "Acknowledge Policy"}
                            </button>
                          </div>
                        </>
                      ) : selectedPolicy.acknowledged ||
                        acks.some(
                          (ack) =>
                            ack.policyId === selectedPolicy.id && ack.status === "acknowledged",
                        ) ? (
                        <div className="ep-ack-done-card">
                          <div className="ep-ack-done-head">
                            <div className="ep-ack-done-icon-box">
                              <User size={20} />
                            </div>
                            <div>
                              <h3 className="ep-ack-done-title">Acknowledgement</h3>
                              <p className="ep-ack-done-desc">
                                You have already acknowledged this policy.
                              </p>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="ep-detail-card">
                          <div className="ep-detail-card-head">
                            <div className="ep-icon-box is-slate">
                              <Info size={20} />
                            </div>
                            <div>
                              <h3 className="ep-detail-card-title">Acknowledgement</h3>
                              <p className="ep-detail-card-desc">
                                {!isEmployed
                                  ? "Acknowledgement is for employed members. Your admin account is operator-only, so this action does not apply to you."
                                  : "Acknowledgement is not required for this policy."}
                              </p>
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Version History (Image 3) */}
                      {!policyNeedsAck(selectedPolicy, acks, isEmployed) &&
                      selectedPolicy.versions &&
                      selectedPolicy.versions.length > 0 ? (
                        <div className="ep-version-history-box">
                          <h3 className="ep-version-history-title">
                            Version history ({selectedPolicy.versions.length})
                          </h3>
                          <div className="ep-version-cards-list">
                            {selectedPolicy.versions.map((ver) => (
                              <div key={ver.id} className="ep-version-row-card">
                                <div className="ep-version-row-top">
                                  <span className="ep-version-row-badge">
                                    <strong>v{ver.versionLabel}</strong> {ver.status}
                                  </span>
                                  <span className="ep-version-row-date">
                                    {formatPolicyDate(ver.publishedAt || ver.effectiveOn)}
                                  </span>
                                </div>
                                <p className="ep-version-row-desc">
                                  {ver.body || selectedPolicy.title}
                                </p>
                              </div>
                            ))}
                          </div>
                        </div>
                      ) : null}

                      {/* Admin Controls Card */}
                      {(selectedPolicy.inheritanceMode === "org_default" &&
                        (canUpload || canConfigure)) ||
                      (canArchive && selectedPolicy.status !== "archived") ? (
                        <div className="ep-detail-card ep-admin-controls-card">
                          <div className="ep-detail-card-head">
                            <div className="ep-icon-box is-slate">
                              <Shield size={20} />
                            </div>
                            <div>
                              <h3 className="ep-detail-card-title">Admin controls</h3>
                              <p className="ep-detail-card-desc">
                                Manage policy inheritance scope and lifecycle for this entity.
                              </p>
                            </div>
                          </div>
                          <div className="ep-detail-card-actions">
                            {(canUpload || canConfigure) &&
                            selectedPolicy.inheritanceMode === "org_default" ? (
                              <button
                                type="button"
                                className="ep-btn-secondary"
                                onClick={() => void overridePolicy(selectedPolicy.id)}
                              >
                                <Plus size={16} />
                                <span>Mark as entity override</span>
                              </button>
                            ) : null}
                            {canArchive &&
                            selectedPolicy.status !== "archived" &&
                            selectedPolicy.inheritanceMode !== "org_default" ? (
                              <button
                                type="button"
                                className="ep-btn-secondary ep-btn-danger"
                                onClick={() => setPendingDeletePolicy(selectedPolicy)}
                              >
                                <Trash2 size={16} />
                                <span>Delete policy</span>
                              </button>
                            ) : null}
                          </div>
                          {canArchive &&
                          selectedPolicy.status !== "archived" &&
                          selectedPolicy.inheritanceMode === "org_default" ? (
                            <p className="ep-detail-card-desc">
                              This policy comes from the Organization, so it can't be deleted here.
                              Mark it as an entity override first, then delete it, or remove it from
                              Organization policies in superadmin.
                            </p>
                          ) : null}
                        </div>
                      ) : null}

                      {/* New Version Form Section */}
                      {canUpload || canConfigure ? (
                        <div className="ep-new-version-section">
                          <div className="ep-section-heading">
                            <h3>
                              {selectedPolicy.inheritanceMode === "org_default"
                                ? "New version (this entity only)"
                                : "New version"}
                            </h3>
                          </div>
                          <form className="ep-version-form" onSubmit={addPolicyVersion}>
                            <div className="ep-form-field">
                              <label className="ep-label">Upload file</label>
                              <div className="ep-file-dropzone">
                                <input
                                  id={`ep-version-file-input-${selectedPolicy.id}`}
                                  key={`version-file-${selectedPolicy.id}-${versionFileKey}`}
                                  type="file"
                                  className="ep-hidden-file-input"
                                  accept=".pdf,.docx,.png,.jpg,.jpeg,application/pdf"
                                  onChange={(event) =>
                                    setVersionForm({
                                      ...versionForm,
                                      file: event.target.files?.[0] ?? null,
                                    })
                                  }
                                />
                                <div className="ep-file-dropzone-inner">
                                  <label
                                    htmlFor={`ep-version-file-input-${selectedPolicy.id}`}
                                    className="ep-btn-choose-file"
                                  >
                                    Choose File
                                  </label>
                                  <span className="ep-file-name">
                                    {versionForm.file ? versionForm.file.name : "No file chosen"}
                                  </span>
                                </div>
                                <span className="ep-file-hint">Minimum 1 KB, Maximum 10 MB.</span>
                              </div>
                            </div>

                            <div className="ep-form-field">
                              <label className="ep-label">Attach link (optional)</label>
                              <div className="ep-input-with-icon">
                                <ExternalLink size={16} className="ep-input-icon" />
                                <input
                                  type="url"
                                  inputMode="url"
                                  name="versionExternalUrl"
                                  autoComplete="off"
                                  className="ep-input has-icon"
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
                              </div>
                            </div>

                            <div className="ep-form-row">
                              <div className="ep-form-field">
                                <label className="ep-label">Effective date *</label>
                                <input
                                  type="date"
                                  className="ep-input"
                                  value={versionForm.effectiveOn}
                                  onChange={(event) =>
                                    setVersionForm({
                                      ...versionForm,
                                      effectiveOn: event.target.value,
                                    })
                                  }
                                  required
                                />
                              </div>
                              <div className="ep-form-field">
                                <label className="ep-label">Description</label>
                                <input
                                  type="text"
                                  className="ep-input"
                                  placeholder="Add a short description..."
                                  value={versionForm.body}
                                  onChange={(event) =>
                                    setVersionForm({ ...versionForm, body: event.target.value })
                                  }
                                />
                              </div>
                            </div>

                            <label className="ep-checkbox-label">
                              <input
                                type="checkbox"
                                className="ep-checkbox"
                                checked={versionForm.requiresAcknowledgement}
                                onChange={(event) =>
                                  setVersionForm({
                                    ...versionForm,
                                    requiresAcknowledgement: event.target.checked,
                                  })
                                }
                              />
                              <div>
                                <strong>Requires acknowledgement</strong>
                                <p className="ep-checkbox-hint">
                                  Employees must acknowledge this policy.
                                </p>
                              </div>
                            </label>

                            <button type="submit" className="ep-btn-submit" disabled={busy}>
                              {busy ? "Publishing…" : "Publish"}
                            </button>
                          </form>
                        </div>
                      ) : null}

                      {/* Version History List */}
                      {selectedPolicy.versions && selectedPolicy.versions.length > 0 ? (
                        <div className="ep-version-history-section">
                          <div className="ep-section-heading">
                            <h3>Version history ({selectedPolicy.versions.length})</h3>
                          </div>
                          <ul className="ep-version-list">
                            {selectedPolicy.versions.map((ver) => (
                              <li key={ver.id} className="ep-version-item">
                                <div className="ep-version-item-header">
                                  <div className="ep-version-item-title">
                                    <strong>v{ver.versionLabel}</strong>
                                    <span className={`ep-status-pill is-${ver.status}`}>
                                      {ver.status}
                                    </span>
                                  </div>
                                  <span className="ep-version-date">
                                    {formatPolicyDate(ver.publishedAt || ver.effectiveOn)}
                                  </span>
                                </div>
                                {ver.body ? <p className="ep-version-desc">{ver.body}</p> : null}
                                <div className="ep-version-actions">
                                  {ver.hasFile ? (
                                    <button
                                      type="button"
                                      className="ep-btn-subtle"
                                      onClick={() =>
                                        void openVersionDocument(ver.id, {
                                          title: selectedPolicy.title,
                                          fileName: ver.fileName,
                                          mimeType: ver.mimeType,
                                        })
                                      }
                                    >
                                      <Eye size={13} />
                                      <span>Preview</span>
                                    </button>
                                  ) : null}
                                  {ver.externalUrl ? (
                                    <a
                                      href={ver.externalUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="ep-btn-subtle"
                                    >
                                      <ExternalLink size={13} />
                                      <span>Open link</span>
                                    </a>
                                  ) : null}
                                </div>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                    </div>

                    {/* Footer: Compliance (Admins only) */}
                    {(canCompliance || canConfigure || canUpload) && compliance ? (
                      <div className="ep-detail-footer">
                        <div className="ep-footer-col">
                          <div className="ep-footer-title-row">
                            <History size={16} className="ep-footer-icon" />
                            <strong>Version history</strong>
                          </div>
                          <span className="ep-footer-sub">
                            v{selectedPolicy.currentVersion?.versionLabel || "1.0"} •{" "}
                            {selectedPolicy.currentVersion?.status || "published"} •{" "}
                            {formatPolicyDate(
                              selectedPolicy.currentVersion?.publishedAt ||
                                selectedPolicy.currentVersion?.effectiveOn,
                            )}
                          </span>
                        </div>
                        <div className="ep-footer-col">
                          <div className="ep-footer-title-row">
                            <CheckCircle2 size={16} className="ep-footer-icon is-green" />
                            <strong>
                              Compliance • v{compliance.version.versionLabel || "1.0"}
                            </strong>
                          </div>
                          <span className="ep-footer-sub">
                            Applicable: {compliance.summary.applicable} | Acknowledged:{" "}
                            {compliance.summary.acknowledged} | Pending:{" "}
                            {compliance.summary.pending} | Compliance: {compliance.summary.percent}%
                          </span>
                          <div className="ep-detail-card-actions" style={{ marginTop: "0.4rem" }}>
                            {compliance.rows && compliance.rows.length > 0 ? (
                              <button
                                type="button"
                                className="ep-btn-secondary"
                                onClick={() => setShowComplianceModal(true)}
                              >
                                <Users size={14} />
                                <span>View breakdown</span>
                              </button>
                            ) : null}
                            {canRemind &&
                            compliance.summary.pending > 0 &&
                            compliance.version.status === "published" &&
                            compliance.version.requiresAcknowledgement ? (
                              <button
                                type="button"
                                className="ep-btn-secondary"
                                disabled={reminding}
                                onClick={() => void remindPending(compliance.version.id)}
                              >
                                {reminding
                                  ? "Sending…"
                                  : `Remind ${compliance.summary.pending} pending`}
                              </button>
                            ) : null}
                            {canExport ? (
                              <button
                                type="button"
                                className="ep-btn-secondary"
                                onClick={() => void exportCompliance(compliance.version.id)}
                              >
                                Export
                              </button>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    ) : null}
                  </aside>
                </>
              ) : null}

              {/* Add Entity Policy Modal (Screenshot 2) */}
              {showCreatePolicy ? (
                <div className="ep-modal-backdrop" onClick={closeCreatePolicyModal}>
                  <div
                    className="ep-modal-card"
                    onClick={(e) => e.stopPropagation()}
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="ep-modal-title"
                  >
                    <div className="ep-modal-head">
                      <div>
                        <h2 id="ep-modal-title" className="ep-modal-title">
                          Add Entity Policy
                        </h2>
                        <p className="ep-modal-subtitle">Create a policy for this entity.</p>
                      </div>
                      <button
                        type="button"
                        className="ep-modal-close"
                        onClick={closeCreatePolicyModal}
                        aria-label="Close"
                      >
                        <X size={18} />
                      </button>
                    </div>

                    <form className="ep-modal-body" onSubmit={createPolicy}>
                      <PolicyNameField
                        value={policyForm.title}
                        onChange={(title) => setPolicyForm({ ...policyForm, title })}
                      />

                      <div className="ep-form-row">
                        <div className="ep-form-field">
                          <label className="ep-label">Category</label>
                          <input
                            type="text"
                            list="ep-modal-policy-categories"
                            className="ep-input"
                            placeholder="e.g. HR, IT, Compliance"
                            value={policyForm.category}
                            onChange={(e) =>
                              setPolicyForm({ ...policyForm, category: e.target.value })
                            }
                            maxLength={120}
                          />
                          <datalist id="ep-modal-policy-categories">
                            {categories.map((c) => (
                              <option key={c} value={c} />
                            ))}
                          </datalist>
                        </div>
                        <div className="ep-form-field">
                          <label className="ep-label">Effective Date *</label>
                          <input
                            type="date"
                            className="ep-input"
                            value={policyForm.effectiveOn}
                            onChange={(e) =>
                              setPolicyForm({ ...policyForm, effectiveOn: e.target.value })
                            }
                            required
                          />
                        </div>
                      </div>

                      <div className="ep-form-field">
                        <label className="ep-label">Description</label>
                        <div className="ep-textarea-wrap">
                          <textarea
                            className="ep-textarea"
                            placeholder="Enter description (optional if file or link is provided)"
                            rows={3}
                            maxLength={500}
                            value={policyForm.body}
                            onChange={(e) => setPolicyForm({ ...policyForm, body: e.target.value })}
                          />
                          <span className="ep-char-counter">{policyForm.body.length}/500</span>
                        </div>
                      </div>

                      <div className="ep-form-field">
                        <label className="ep-label">Upload file</label>
                        <div className="ep-doc-upload-box">
                          <div className="ep-doc-upload-left">
                            <Paperclip size={18} className="ep-paperclip-icon" />
                            <input
                              id="ep-modal-doc-file"
                              key={`ep-modal-doc-file-${modalFileKey}`}
                              type="file"
                              className="ep-hidden-file-input"
                              accept=".pdf,.docx,.png,.jpg,.jpeg,application/pdf"
                              onChange={(e) =>
                                setPolicyForm({
                                  ...policyForm,
                                  file: e.target.files?.[0] ?? null,
                                })
                              }
                            />
                            <label htmlFor="ep-modal-doc-file" className="ep-btn-choose-file">
                              Choose file
                            </label>
                            <span className="ep-file-name">
                              {policyForm.file ? policyForm.file.name : "No file chosen"}
                            </span>
                          </div>
                          <div className="ep-doc-upload-right">
                            <Info size={14} className="ep-info-icon" />
                            <span>Supported formats: PDF, JPG, PNG</span>
                          </div>
                        </div>
                      </div>

                      <div className="ep-form-field">
                        <label className="ep-label">Attach link</label>
                        <div className="ep-input-with-icon">
                          <ExternalLink size={16} className="ep-input-icon" />
                          <input
                            type="url"
                            inputMode="url"
                            className="ep-input has-icon"
                            placeholder="https://docs.google.com/… or Notion link (optional)"
                            value={policyForm.externalUrl}
                            onChange={(e) =>
                              setPolicyForm({ ...policyForm, externalUrl: e.target.value })
                            }
                            maxLength={2000}
                          />
                        </div>
                      </div>

                      <label className="ep-checkbox-label">
                        <input
                          type="checkbox"
                          className="ep-checkbox"
                          checked={policyForm.requiresAcknowledgement}
                          onChange={(e) =>
                            setPolicyForm({
                              ...policyForm,
                              requiresAcknowledgement: e.target.checked,
                            })
                          }
                        />
                        <div>
                          <strong>Requires acknowledgement</strong>
                          <p className="ep-checkbox-hint">
                            Employees must acknowledge this policy.
                          </p>
                        </div>
                      </label>

                      <div className="ep-modal-actions">
                        <button
                          type="button"
                          className="ep-btn-cancel"
                          onClick={closeCreatePolicyModal}
                        >
                          Cancel
                        </button>
                        <button type="submit" className="ep-btn-modal-publish" disabled={busy}>
                          {busy ? "Publishing…" : "Publish"}
                        </button>
                      </div>
                    </form>
                  </div>
                </div>
              ) : null}

              {/* Employee Compliance Breakdown Modal */}
              {showComplianceModal && compliance && selectedPolicy ? (
                <div className="ep-modal-backdrop" onClick={() => setShowComplianceModal(false)}>
                  <div
                    className="ep-modal-card ep-compliance-modal-card"
                    onClick={(e) => e.stopPropagation()}
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="ep-compliance-modal-title"
                  >
                    <div className="ep-modal-head">
                      <div>
                        <h2 id="ep-compliance-modal-title" className="ep-modal-title">
                          Employee Compliance Breakdown
                        </h2>
                        <p className="ep-modal-subtitle">
                          {selectedPolicy.title} • v{compliance.version.versionLabel} •{" "}
                          {compliance.summary.percent}% compliance (
                          {compliance.summary.acknowledged} of {compliance.summary.applicable})
                        </p>
                      </div>
                      <button
                        type="button"
                        className="ep-modal-close"
                        onClick={() => setShowComplianceModal(false)}
                        aria-label="Close"
                      >
                        <X size={18} />
                      </button>
                    </div>

                    <div className="ep-compliance-modal-toolbar">
                      <div className="ep-compliance-filter-pills">
                        <button
                          type="button"
                          className={`ep-pill-btn ${complianceStatusFilter === "all" ? "is-active" : ""}`}
                          onClick={() => setComplianceStatusFilter("all")}
                        >
                          All ({compliance.rows.length})
                        </button>
                        <button
                          type="button"
                          className={`ep-pill-btn ${complianceStatusFilter === "acknowledged" ? "is-active" : ""}`}
                          onClick={() => setComplianceStatusFilter("acknowledged")}
                        >
                          Acknowledged ({compliance.summary.acknowledged})
                        </button>
                        <button
                          type="button"
                          className={`ep-pill-btn ${complianceStatusFilter === "pending" ? "is-active" : ""}`}
                          onClick={() => setComplianceStatusFilter("pending")}
                        >
                          Pending ({compliance.summary.pending})
                        </button>
                      </div>
                      <div className="ep-compliance-search-wrap">
                        <Search size={14} className="ep-search-icon" />
                        <input
                          type="search"
                          className="ep-search-input"
                          placeholder="Search employees…"
                          value={complianceSearch}
                          onChange={(e) => setComplianceSearch(e.target.value)}
                        />
                      </div>
                    </div>

                    <div className="ep-compliance-table-container">
                      {(() => {
                        const q = complianceSearch.toLowerCase().trim();
                        const rows = compliance.rows.filter((row) => {
                          if (
                            complianceStatusFilter === "acknowledged" &&
                            row.status !== "acknowledged"
                          ) {
                            return false;
                          }
                          if (
                            complianceStatusFilter === "pending" &&
                            row.status === "acknowledged"
                          ) {
                            return false;
                          }
                          if (q) {
                            const matchName = row.name.toLowerCase().includes(q);
                            const matchEmail = row.email.toLowerCase().includes(q);
                            if (!matchName && !matchEmail) return false;
                          }
                          return true;
                        });

                        if (rows.length === 0) {
                          return (
                            <div className="ep-empty-state" style={{ padding: "2rem" }}>
                              <p>No employees match your search or filter.</p>
                            </div>
                          );
                        }

                        return (
                          <table className="ep-compliance-table">
                            <thead>
                              <tr>
                                <th>Employee</th>
                                <th>Email</th>
                                <th>Status</th>
                              </tr>
                            </thead>
                            <tbody>
                              {rows.map((row) => (
                                <tr key={row.membershipId}>
                                  <td>
                                    <strong>{row.name}</strong>
                                  </td>
                                  <td>{row.email}</td>
                                  <td>
                                    <span
                                      className={`ep-status-pill ${
                                        row.status === "acknowledged"
                                          ? "is-published"
                                          : "is-pending"
                                      }`}
                                    >
                                      {row.status === "acknowledged" ? "Acknowledged" : "Pending"}
                                    </span>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        );
                      })()}
                    </div>

                    <div className="ep-modal-actions ep-compliance-modal-actions">
                      <div className="ep-compliance-modal-left-actions">
                        {canRemind &&
                        compliance.summary.pending > 0 &&
                        compliance.version.status === "published" &&
                        compliance.version.requiresAcknowledgement ? (
                          <button
                            type="button"
                            className="ep-btn-secondary"
                            disabled={reminding}
                            onClick={() => void remindPending(compliance.version.id)}
                          >
                            {reminding
                              ? "Sending…"
                              : `Remind ${compliance.summary.pending} pending`}
                          </button>
                        ) : null}
                        {canExport ? (
                          <button
                            type="button"
                            className="ep-btn-secondary"
                            onClick={() => void exportCompliance(compliance.version.id)}
                          >
                            Export CSV
                          </button>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        className="ep-btn-primary"
                        onClick={() => setShowComplianceModal(false)}
                      >
                        Done
                      </button>
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          {!loading && tab === "acknowledgements" ? (
            <div className="ep-container">
              <div className="ep-board">
                <div className="ep-panel ep-ack-panel">
                  {/* Pending section */}
                  <div className="ep-ack-section">
                    <div className="ep-ack-section-head">
                      <div className="ep-ack-section-title-wrap">
                        <h2 className="ep-ack-section-title">Pending Acknowledgements</h2>
                        <span
                          className={`ep-ack-count-pill ${
                            pendingAcks.length > 0 ? "is-pending" : "is-zero"
                          }`}
                        >
                          {pendingAcks.length}
                        </span>
                      </div>
                      <p className="ep-ack-section-desc">
                        Policies that require your review and formal acknowledgement.
                      </p>
                    </div>

                    {pendingAcks.length ? (
                      <div className="ep-ack-items-list">
                        {pendingAcks.map((policy) => {
                          const iconData = getPolicyIconData(policy.title, policy.category);
                          const Icon = iconData.icon;
                          const version = policy.currentVersion;
                          return (
                            <div key={policy.id} className="ep-ack-card is-pending">
                              <div className="ep-ack-card-left">
                                <div className={`ep-icon-box ${iconData.boxClass}`}>
                                  <Icon size={20} />
                                </div>
                                <div className="ep-ack-card-info">
                                  <div className="ep-ack-card-title-row">
                                    <h3 className="ep-ack-card-title">{policy.title}</h3>
                                    <span className="ep-badge-action-required">
                                      Action Required
                                    </span>
                                  </div>
                                  <div className="ep-ack-card-meta">
                                    <span>{policy.category.trim() || "Policies"}</span>
                                    {version?.versionLabel ? (
                                      <>
                                        <span className="ep-dot">•</span>
                                        <span>v{version.versionLabel}</span>
                                      </>
                                    ) : null}
                                    <span className="ep-dot">•</span>
                                    <span>
                                      Updated on{" "}
                                      {formatPolicyDate(
                                        version?.publishedAt ||
                                          version?.effectiveOn ||
                                          policy.versions[0]?.publishedAt ||
                                          policy.versions[0]?.effectiveOn,
                                      )}
                                    </span>
                                  </div>
                                </div>
                              </div>
                              <div className="ep-ack-card-actions">
                                <button
                                  type="button"
                                  className="ep-btn-secondary ep-btn-sm"
                                  onClick={() => {
                                    selectTab("policies");
                                    void openPolicy(policy);
                                  }}
                                >
                                  <Eye size={14} />
                                  <span>View details</span>
                                </button>
                                <button
                                  type="button"
                                  className="ep-btn-primary ep-btn-sm"
                                  onClick={() =>
                                    setAckFlow({ mode: "review", policyId: policy.id })
                                  }
                                >
                                  <CheckCircle2 size={14} />
                                  <span>Review & Acknowledge</span>
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="ep-ack-empty-card is-success">
                        <div className="ep-ack-empty-icon-box is-success">
                          <CheckCircle2 size={20} />
                        </div>
                        <div className="ep-ack-empty-info">
                          <h4 className="ep-ack-empty-title">All caught up!</h4>
                          <p className="ep-ack-empty-desc">
                            No policies are waiting for your acknowledgement.
                          </p>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="ep-ack-divider" />

                  {/* Acknowledged section */}
                  <div className="ep-ack-section">
                    <div className="ep-ack-section-head">
                      <div className="ep-ack-section-title-wrap">
                        <h2 className="ep-ack-section-title">Acknowledged Policies</h2>
                        <span
                          className={`ep-ack-count-pill ${
                            acknowledgedList.length > 0 ? "is-acknowledged" : "is-zero"
                          }`}
                        >
                          {acknowledgedList.length}
                        </span>
                      </div>
                      <p className="ep-ack-section-desc">
                        Policies you have already reviewed and acknowledged.
                      </p>
                    </div>

                    {acknowledgedList.length ? (
                      <div className="ep-ack-items-list">
                        {acknowledgedList.map((item) => {
                          const iconData = getPolicyIconData(item.title, item.category);
                          const Icon = iconData.icon;
                          const currentVersion = item.policy?.currentVersion;
                          return (
                            <div key={item.id} className="ep-ack-card is-acknowledged">
                              <div className="ep-ack-card-left">
                                <div className={`ep-icon-box ${iconData.boxClass}`}>
                                  <Icon size={20} />
                                </div>
                                <div className="ep-ack-card-info">
                                  <div className="ep-ack-card-title-row">
                                    <h3 className="ep-ack-card-title">{item.title}</h3>
                                    <span className="ep-badge-acknowledged">
                                      <Check size={12} />
                                      <span>Acknowledged</span>
                                    </span>
                                  </div>
                                  <div className="ep-ack-card-meta">
                                    <span>{item.category.trim() || "Policies"}</span>
                                    {item.versionLabel ? (
                                      <>
                                        <span className="ep-dot">•</span>
                                        <span>v{item.versionLabel}</span>
                                      </>
                                    ) : null}
                                    {item.acknowledgedAt ? (
                                      <>
                                        <span className="ep-dot">•</span>
                                        <span className="ep-ack-timestamp">
                                          Acknowledged on{" "}
                                          {new Date(item.acknowledgedAt).toLocaleString(undefined, {
                                            year: "numeric",
                                            month: "short",
                                            day: "numeric",
                                            hour: "2-digit",
                                            minute: "2-digit",
                                          })}
                                        </span>
                                      </>
                                    ) : null}
                                  </div>
                                </div>
                              </div>
                              <div className="ep-ack-card-actions">
                                {currentVersion?.hasFile && item.policy?.currentVersionId ? (
                                  <button
                                    type="button"
                                    className="ep-btn-secondary ep-btn-sm"
                                    onClick={() =>
                                      void openVersionDocument(
                                        item.policy!.currentVersionId as string,
                                        {
                                          title: item.title,
                                          fileName: currentVersion.fileName,
                                          mimeType: currentVersion.mimeType,
                                        },
                                      )
                                    }
                                  >
                                    <FileText size={14} />
                                    <span>View document</span>
                                  </button>
                                ) : currentVersion?.externalUrl ? (
                                  <a
                                    href={currentVersion.externalUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="ep-btn-secondary ep-btn-sm"
                                  >
                                    <ExternalLink size={14} />
                                    <span>Open link</span>
                                  </a>
                                ) : null}
                                {item.policy ? (
                                  <button
                                    type="button"
                                    className="ep-btn-secondary ep-btn-sm"
                                    onClick={() => {
                                      selectTab("policies");
                                      void openPolicy(item.policy!);
                                    }}
                                  >
                                    <Eye size={14} />
                                    <span>View details</span>
                                  </button>
                                ) : null}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="ep-ack-empty-card">
                        <div className="ep-ack-empty-icon-box">
                          <FileText size={20} />
                        </div>
                        <div className="ep-ack-empty-info">
                          <h4 className="ep-ack-empty-title">No acknowledged policies</h4>
                          <p className="ep-ack-empty-desc">
                            You have not acknowledged any policies yet.
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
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

      <ConfirmDialog
        open={Boolean(pendingDeletePolicy)}
        title="Delete policy?"
        description={
          pendingDeletePolicy
            ? `"${pendingDeletePolicy.title}" will be removed for everyone in this entity. Its version and acknowledgement history is kept for audit, and you can add a new policy with the same name.`
            : undefined
        }
        confirmLabel="Delete policy"
        danger
        busy={deletingPolicy}
        onClose={() => !deletingPolicy && setPendingDeletePolicy(null)}
        onConfirm={() => void deletePolicy()}
      />
    </div>
  );
}

function PolicyNameField({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [box, setBox] = useState<{ top: number; left: number; width: number } | null>(null);
  const query = value.trim().toLowerCase();
  const options = POLICY_NAME_SUGGESTIONS.filter((name) => name.toLowerCase().includes(query));
  const showMenu = open && box !== null && options.length > 0;

  const place = () => {
    const rect = inputRef.current?.getBoundingClientRect();
    if (!rect) return;
    setBox({ top: rect.bottom + 4, left: rect.left, width: rect.width });
  };

  return (
    <div className="ep-form-field">
      <label className="ep-label" htmlFor="ep-policy-name">
        Policy Name *
      </label>
      <input
        id="ep-policy-name"
        ref={inputRef}
        type="text"
        className="ep-input"
        placeholder="e.g. Leave & Attendance Policy"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onFocus={() => {
          place();
          setOpen(true);
        }}
        onBlur={() => {
          window.setTimeout(() => setOpen(false), 150);
        }}
        required
        maxLength={191}
        autoComplete="off"
      />
      {box && showMenu
        ? createPortal(
            <ul
              className="ep-policy-name-menu"
              style={{ top: box.top, left: box.left, width: box.width }}
            >
              {options.map((name) => (
                <li key={name}>
                  <button
                    type="button"
                    onMouseDown={(event) => {
                      event.preventDefault();
                      onChange(name);
                      setOpen(false);
                    }}
                  >
                    {name}
                  </button>
                </li>
              ))}
            </ul>,
            document.body,
          )
        : null}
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
