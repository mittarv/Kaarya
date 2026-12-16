import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatDmy } from "../lib/dates";
import { createPortal } from "react-dom";
import { useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  Eye,
  FileText,
  Image as ImageIcon,
  Info,
  Loader2,
  Megaphone,
  Paperclip,
  Plus,
  Send,
  Shield,
  Trash2,
  User,
  X,
} from "lucide-react";
import { api, ApiError, getToken } from "../lib/api";
import { readRequestOrganizationId } from "../lib/org-routes";
import { notifyAnnouncementsChanged } from "../lib/org-events";
import { useAppSnackbar } from "../lib/app-snackbar";
import { submitHandler } from "../lib/catalog";
import type { PeopleOptions } from "../lib/types";
import Button from "../ui/Button";
import AnnouncementImage from "../ui/AnnouncementImage";
import FilePicker from "../ui/FilePicker";
import FormModal from "../ui/FormModal";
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
import TablePagination from "../ui/TablePagination";
import { useBodyScrollLock } from "../lib/useBodyScrollLock";
import SearchField from "../ui/SearchField";
import RowActions from "../ui/RowActions";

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
  targets?: Array<{ targetType: TargetType; targetValue: string }>;
};

type PolicyPagination = {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

type PolicySummary = {
  total: number;
  pending: number;
  acknowledged: number;
  categories: string[];
};

type Acknowledgement = {
  id: string;
  policyId: string;
  policyVersionId: string;
  status: string;
  acknowledgedAt: string | null;
};

type TargetType = "organization" | "department" | "designation" | "location";
type AnnouncementFilter = "all" | "published" | "scheduled" | "draft" | "expired" | "archived";

const ANNOUNCEMENT_FILTERS: Array<{ id: AnnouncementFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "published", label: "Published" },
  { id: "scheduled", label: "Scheduled" },
  { id: "draft", label: "Drafts" },
  { id: "archived", label: "Archived" },
];

type Announcement = {
  id: string;
  title: string;
  content: string;
  hasImage?: boolean;
  imageFileName?: string | null;
  imageMimeType?: string | null;
  imageFileSize?: number | null;
  status: string;
  publishedAt: string | null;
  scheduledFor: string | null;
  expiresAt: string | null;
  expiryDuration?: string | null;
  targets?: Array<{ targetType: TargetType; targetValue: string }>;
  read?: boolean;
};

const ANNOUNCEMENT_IMAGE_ACCEPT = "image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp";
const ANNOUNCEMENT_IMAGE_MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);
const ANNOUNCEMENT_IMAGE_MAX_BYTES = 10 * 1024 * 1024;

type ExpiryDurationOption = "1d" | "3d" | "7d" | "15d" | "30d" | "custom";
const EXPIRY_DURATION_OPTIONS: Array<{
  value: ExpiryDurationOption;
  label: string;
  days?: number;
}> = [
  { value: "1d", label: "1 day", days: 1 },
  { value: "3d", label: "3 days", days: 3 },
  { value: "7d", label: "7 days", days: 7 },
  { value: "15d", label: "15 days", days: 15 },
  { value: "30d", label: "30 days", days: 30 },
  { value: "custom", label: "Custom expiry" },
];

const expiryHelperText = (duration: string) => {
  if (duration === "custom") {
    return "This announcement will expire at the selected date and time.";
  }
  const match = EXPIRY_DURATION_OPTIONS.find((opt) => opt.value === duration && opt.days);
  if (match) {
    return `This announcement will automatically expire ${match.label} after publication.`;
  }
  return "No expiry is set for this legacy announcement. Select a duration to add one.";
};

const formatImageSize = (bytes: number | null | undefined) => {
  if (!bytes || bytes <= 0) return "";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
};

const isAnnouncementExpired = (row: Announcement, now: number) =>
  (row.status === "published" || row.status === "scheduled") &&
  Boolean(row.expiresAt) &&
  Date.parse(row.expiresAt as string) <= now;

const toLocalDateTimeInput = (value: string | null | undefined) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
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
  rows: Array<{
    membershipId: string;
    name: string;
    email: string;
    department?: string | null;
    designation?: string | null;
    status: string;
    acknowledgedAt?: string | null;
  }>;
  pagination?: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
};

const mapError = (err: unknown, fallback: string) =>
  err instanceof ApiError
    ? err.message || fallback
    : err instanceof Error
      ? err.message || fallback
      : fallback;

const has = (permissions: string[], permission: string) => permissions.includes(permission);

const toAckItem = (policy: Policy): PolicyAckItem | null => {
  const version =
    policy.currentVersion ?? policy.versions?.find((v) => v.id === policy.currentVersionId) ?? null;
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
  policy.status !== "archived" &&
  policy.status !== "draft" &&
  !policy.acknowledged &&
  !acks.some(
    (ack) => ack.policyVersionId === policy.currentVersionId && ack.status === "acknowledged",
  );

type LifecycleStatus = "draft" | "published" | "archived";

const lifecycleStatus = (policy: Policy): LifecycleStatus => {
  const versionStatus = policy.currentVersion?.status;
  if (policy.status === "archived" || versionStatus === "archived") return "archived";
  if (
    policy.status === "published" ||
    policy.status === "active" ||
    versionStatus === "published"
  ) {
    return "published";
  }
  return "draft";
};

const lifecycleLabel: Record<LifecycleStatus, string> = {
  draft: "Draft",
  published: "Published",
  archived: "Archived",
};

const isPureDraft = (policy: Policy) =>
  lifecycleStatus(policy) === "draft" &&
  !policy.versions.some(
    (version) =>
      version.status === "published" ||
      version.status === "superseded" ||
      version.status === "archived",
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
    text.includes("security") ||
    text.includes("safety") ||
    text.includes("harassment") ||
    text.includes("shield")
  ) {
    return { icon: Shield, boxClass: "is-orange" };
  }
  return { icon: FileText, boxClass: "is-blue" };
};

const formatNiceDate = (val?: string | null) => formatDmy(val);

const formatAckDateTime = (val?: string | null) => {
  if (!val) return "";
  const str = String(val).trim();
  try {
    const d = new Date(str);
    if (Number.isNaN(d.getTime())) return "";
    const dateMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(str);
    const datePart = dateMatch ? formatDmy(str) : formatDmy(d);
    if (
      str.includes("T") ||
      str.includes(":") ||
      (str.length > 10 && !str.endsWith("00:00:00.000Z"))
    ) {
      const hours = d.getHours();
      const minutes = String(d.getMinutes()).padStart(2, "0");
      const ampm = hours >= 12 ? "PM" : "AM";
      const h12 = String(hours % 12 || 12).padStart(2, "0");
      return `on ${datePart}, ${h12}:${minutes} ${ampm}`;
    }
    return `on ${datePart}`;
  } catch {
    return "";
  }
};

const getVersionLabel = (policy: Policy) => {
  const raw = policy.currentVersion?.versionLabel || policy.versions?.[0]?.versionLabel || "1.0";
  return raw.startsWith("v") ? raw : `v${raw}`;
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
  const { showError, showSuccess, clear: clearSnackbar } = useAppSnackbar();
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

  const viewParam = searchParams.get("view");
  const isAdminView =
    viewParam === "admin" && (canUpload || canConfigure || canArchive || canCompliance);

  const requestedTab = searchParams.get("tab") as TabId | null;

  const tabs = useMemo(() => {
    const rows: Array<{ id: TabId; label: string }> = [];
    if (surface === "all" && (canViewPolicies || canConfigure || canUpload)) {
      rows.push({ id: "policies", label: "Policies" });
      rows.push({ id: "acknowledgements", label: "Policy Acknowledgement" });
    } else if (surface === "policies" && (canViewPolicies || canConfigure || canUpload)) {
      rows.push({ id: "policies", label: "Policies" });
      if (requestedTab === "acknowledgements") {
        rows.push({ id: "acknowledgements", label: "Policy Acknowledgement" });
      }
    }
    if (surface !== "policies" && canViewAnnouncements) {
      rows.push({ id: "announcements", label: "Announcements" });
    }
    return rows;
  }, [canViewPolicies, canViewAnnouncements, surface, requestedTab]);

  const [tab, setTab] = useState<TabId>(
    requestedTab && tabs.some((row) => row.id === requestedTab)
      ? requestedTab
      : (tabs[0]?.id ?? "policies"),
  );
  const [loading, setLoading] = useState(true);
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [allPolicies, setAllPolicies] = useState<Policy[]>([]);
  const [acks, setAcks] = useState<Acknowledgement[]>([]);
  const [openingDocVersionId, setOpeningDocVersionId] = useState<string | null>(null);
  const isInitialMounted = useRef(false);
  const latestPolicyIdRef = useRef<string | null>(null);
  const loadRequestIdRef = useRef(0);
  const [selectedPolicy, setSelectedPolicy] = useState<Policy | null>(null);
  const [pendingDeletePolicy, setPendingDeletePolicy] = useState<Policy | null>(null);
  const [deletingPolicy, setDeletingPolicy] = useState(false);
  const [compliance, setCompliance] = useState<Compliance | null>(null);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [announcementLoading, setAnnouncementLoading] = useState(false);
  const [announcementLoadError, setAnnouncementLoadError] = useState<string | null>(null);
  const [announcementStatusFilter, setAnnouncementStatusFilter] =
    useState<AnnouncementFilter>("all");
  const [announcementSearch, setAnnouncementSearch] = useState("");
  const [announcementPage, setAnnouncementPage] = useState(1);
  const [announcementNow, setAnnouncementNow] = useState(() => Date.now());
  const [showAnnouncementModal, setShowAnnouncementModal] = useState(false);
  const [pendingAnnouncementArchive, setPendingAnnouncementArchive] = useState<Announcement | null>(
    null,
  );
  const [archivingAnnouncement, setArchivingAnnouncement] = useState(false);
  const [pendingAnnouncementDelete, setPendingAnnouncementDelete] = useState<Announcement | null>(
    null,
  );
  const [deletingAnnouncement, setDeletingAnnouncement] = useState(false);
  const [unread, setUnread] = useState(0);
  const [selectedAnnouncement, setSelectedAnnouncement] = useState<Announcement | null>(null);
  const [announcementDetailsOpen, setAnnouncementDetailsOpen] = useState(false);
  const [announcementStats, setAnnouncementStats] = useState<AnnouncementStats | null>(null);
  const [announcementStatsStatus, setAnnouncementStatsStatus] = useState<
    "idle" | "loading" | "loaded" | "error"
  >("idle");
  const announcementStatsRequestId = useRef(0);
  const [options, setOptions] = useState<PeopleOptions | null>(null);
  const [statusFilter, setStatusFilter] = useState<"all" | "pending" | "acknowledged">("all");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(1);
  const [backendPagination, setBackendPagination] = useState<PolicyPagination>({
    page: 1,
    pageSize: 10,
    total: 0,
    totalPages: 1,
  });
  const [policySummary, setPolicySummary] = useState<PolicySummary>({
    total: 0,
    pending: 0,
    acknowledged: 0,
    categories: [],
  });
  const [tableLoading, setTableLoading] = useState(false);
  const loadPoliciesRef = useRef<
    ((all?: boolean, showTableLoading?: boolean) => Promise<void>) | null
  >(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery]);
  const [showCreatePolicy, setShowCreatePolicy] = useState(false);
  const [editingPolicyId, setEditingPolicyId] = useState<string | null>(null);
  const [editingHasFile, setEditingHasFile] = useState(false);
  const [editingFileName, setEditingFileName] = useState<string | null>(null);
  const [removeExistingDraftFile, setRemoveExistingDraftFile] = useState(false);
  const [policyFieldErrors, setPolicyFieldErrors] = useState<{
    title?: boolean;
    effectiveOn?: boolean;
    document?: boolean;
  }>({});
  const [modalFileKey, setModalFileKey] = useState(0);
  const [modalError, setModalError] = useState<string | null>(null);
  const [showComplianceModal, setShowComplianceModal] = useState(false);
  const [breakdownPolicy, setBreakdownPolicy] = useState<Policy | null>(null);
  const [loadingCompliance, setLoadingCompliance] = useState(false);
  const [compliancePage, setCompliancePage] = useState(1);
  const [complianceSearch, setComplianceSearch] = useState("");
  const [debouncedComplianceSearch, setDebouncedComplianceSearch] = useState("");
  const [complianceStatusFilter, setComplianceStatusFilter] = useState<
    "all" | "acknowledged" | "pending"
  >("all");
  useEffect(() => {
    if (complianceSearch.trim()) {
      setLoadingCompliance(true);
    }
    const timer = setTimeout(() => {
      setDebouncedComplianceSearch(complianceSearch);
      setCompliancePage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [complianceSearch]);
  const [documentPreview, setDocumentPreview] = useState<PolicyDocumentPreview | null>(null);
  const [ackFlow, setAckFlow] = useState<AckFlow | null>(null);
  const [fetchedFlowPolicy, setFetchedFlowPolicy] = useState<Policy | null>(null);
  const [fetchingAckPolicy, setFetchingAckPolicy] = useState(false);
  const [ackBusy, setAckBusy] = useState(false);
  const [ackAgreed, setAckAgreed] = useState(false);
  const complianceRequestRef = useRef(0);
  const ackFetchRef = useRef<string | null>(null);
  const prevFiltersRef = useRef({
    page,
    debouncedSearch,
    statusFilter,
    categoryFilter,
    tab,
  });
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
    expiryDuration: "7d",
    expiryDate: "",
    expiryTime: "",
    targetType: "organization" as TargetType,
    targetValue: "*",
  });
  const [announcementImageFile, setAnnouncementImageFile] = useState<File | null>(null);
  const [announcementImagePreviewUrl, setAnnouncementImagePreviewUrl] = useState<string | null>(
    null,
  );
  const [editingAnnouncementHasImage, setEditingAnnouncementHasImage] = useState(false);
  const [editingAnnouncementImageName, setEditingAnnouncementImageName] = useState<string | null>(
    null,
  );
  const [editingAnnouncementImageSize, setEditingAnnouncementImageSize] = useState<number | null>(
    null,
  );
  const [removeExistingAnnouncementImage, setRemoveExistingAnnouncementImage] = useState(false);
  const [editingAnnouncementId, setEditingAnnouncementId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reminding, setReminding] = useState(false);

  useEffect(() => {
    if (!announcementImageFile) {
      setAnnouncementImagePreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(announcementImageFile);
    setAnnouncementImagePreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [announcementImageFile]);

  const handleAnnouncementImagePick = (next: File | null) => {
    if (!next) {
      setAnnouncementImageFile(null);
      return;
    }
    const lowerName = next.name.toLowerCase();
    const validType =
      ANNOUNCEMENT_IMAGE_MIMES.has(next.type.toLowerCase()) ||
      /\.(?:jpe?g|png|webp)$/.test(lowerName);
    if (!validType) {
      showError("Image must be a JPG, PNG, or WebP file.");
      return;
    }
    if (next.size > ANNOUNCEMENT_IMAGE_MAX_BYTES) {
      showError("Image must be no larger than 10 MB.");
      return;
    }
    setAnnouncementImageFile(next);
    setRemoveExistingAnnouncementImage(false);
  };

  const resetAnnouncementForm = () => {
    setAnnouncementForm({
      title: "",
      content: "",
      scheduledFor: "",
      expiryDuration: "7d",
      expiryDate: "",
      expiryTime: "",
      targetType: "organization",
      targetValue: "*",
    });
    setAnnouncementImageFile(null);
    setEditingAnnouncementHasImage(false);
    setEditingAnnouncementImageName(null);
    setEditingAnnouncementImageSize(null);
    setRemoveExistingAnnouncementImage(false);
    setEditingAnnouncementId(null);
  };

  const resetVersionForm = useCallback(() => {
    setVersionForm(emptyVersionForm());
    setVersionFileKey((k) => k + 1);
  }, []);

  const closeDetail = useCallback(() => {
    latestPolicyIdRef.current = null;
    complianceRequestRef.current += 1;
    resetVersionForm();
    setSelectedPolicy(null);
    setCompliance(null);
    setShowComplianceModal(false);
    setBreakdownPolicy(null);
    setAckAgreed(false);
    clearSnackbar();
  }, [resetVersionForm, clearSnackbar]);

  const closeBreakdownModal = () => {
    complianceRequestRef.current += 1;
    setShowComplianceModal(false);
    setBreakdownPolicy(null);
    setCompliance(null);
  };

  const closeCreatePolicyModal = useCallback(() => {
    setShowCreatePolicy(false);
    setEditingPolicyId(null);
    setEditingHasFile(false);
    setEditingFileName(null);
    setRemoveExistingDraftFile(false);
    setPolicyFieldErrors({});
    setModalError(null);
    clearSnackbar();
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
  }, [clearSnackbar]);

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

    if (next === "acknowledgements" && allPolicies.length === 0 && loadPoliciesRef.current) {
      void loadPoliciesRef.current(true, false);
    } else if (next === "announcements" && announcements.length === 0) {
      void loadAnnouncements();
      if (canCreateAnnouncement || canTargetAnnouncement) void loadOptions();
    }
  };

  const loadPolicies = useCallback(
    async (all = false, showTableLoading = false) => {
      if (!canViewPolicies) return;
      const requestId = !all ? ++loadRequestIdRef.current : 0;
      if (showTableLoading) {
        setTableLoading(true);
      }
      try {
        const params = new URLSearchParams();
        if (!all) {
          params.set("page", String(page));
          params.set("pageSize", "10");
          if (debouncedSearch.trim()) params.set("search", debouncedSearch.trim());
          if (isAdminView) {
            params.set("view", "admin");
            if (categoryFilter.trim()) params.set("category", categoryFilter.trim());
          } else {
            params.set("view", "employee");
            if (statusFilter !== "all") params.set("status", statusFilter);
          }
        }
        const queryStr = params.toString() ? `?${params.toString()}` : "";
        const [list, mine] = await Promise.all([
          api<{
            success: true;
            data: Policy[];
            pagination?: PolicyPagination;
            summary?: PolicySummary;
          }>(`/api/org/company-policies${queryStr}`),
          api<{ success: true; data: Acknowledgement[] }>(
            "/api/org/company-policies/me/acknowledgements",
          ),
        ]);
        if (all) {
          setAllPolicies(list.data);
        } else {
          if (requestId !== loadRequestIdRef.current) return;
          setPolicies(list.data);
          if (list.pagination) {
            setBackendPagination(list.pagination);
            if (list.pagination.totalPages < page && list.pagination.totalPages >= 1) {
              setPage(list.pagination.totalPages);
            }
          }
          if (list.summary) {
            setPolicySummary(list.summary);
          }
        }
        setAcks(mine.data);
        setSelectedPolicy((curr) => {
          if (!curr) return null;
          return list.data.find((p) => p.id === curr.id) ?? curr;
        });
      } finally {
        if (showTableLoading) {
          setTableLoading(false);
        }
      }
    },
    [canViewPolicies, page, debouncedSearch, statusFilter, categoryFilter, isAdminView],
  );

  loadPoliciesRef.current = loadPolicies;

  const loadAnnouncements = useCallback(async () => {
    if (!canViewAnnouncements) return;
    setAnnouncementLoading(true);
    setAnnouncementLoadError(null);
    try {
      const [list, count] = await Promise.all([
        api<{ success: true; data: Announcement[] }>("/api/org/announcements"),
        api<{ success: true; data: { unread: number } }>("/api/org/announcements/unread-count"),
      ]);
      setAnnouncements(list.data);
      setUnread(count.data.unread);
    } catch (err) {
      const message = mapError(err, "Could not load announcements.");
      setAnnouncementLoadError(message);
      showError(message);
    } finally {
      setAnnouncementLoading(false);
    }
  }, [canViewAnnouncements, showError]);

  useEffect(() => {
    if (surface !== "announcements") return;
    const refreshAnnouncementTime = () => setAnnouncementNow(Date.now());
    refreshAnnouncementTime();
    const timer = window.setInterval(refreshAnnouncementTime, 60_000);
    return () => window.clearInterval(timer);
  }, [surface]);

  const loadOptions = useCallback(async () => {
    if (optionsRef.current) return optionsRef.current;
    const body = await api<{ success: true; data: PeopleOptions }>("/api/org/employees/options");
    optionsRef.current = body.data;
    setOptions(body.data);
    return body.data;
  }, []);

  // Initial load runs only once on mount
  useEffect(() => {
    void (async () => {
      setLoading(true);
      try {
        if (canViewPolicies) {
          await Promise.all([loadPolicies(false, false), loadPolicies(true, false)]);
        }
        if (canViewAnnouncements) {
          await loadAnnouncements();
          if (canCreateAnnouncement || canTargetAnnouncement) await loadOptions();
        }
      } catch (err) {
        showError(mapError(err, "Could not load entity policies."));
      } finally {
        setLoading(false);
        isInitialMounted.current = true;
      }
    })();
  }, []);

  const prevViewParamRef = useRef(viewParam);

  // When switching between Employee Policies and Management Policies sections, trigger full section loading
  useEffect(() => {
    if (!isInitialMounted.current) return;
    if (prevViewParamRef.current === viewParam) return;
    prevViewParamRef.current = viewParam;

    void (async () => {
      setLoading(true);
      setStatusFilter("all");
      setCategoryFilter("");
      setSearchQuery("");
      setDebouncedSearch("");
      setPage(1);
      prevFiltersRef.current = {
        page: 1,
        debouncedSearch: "",
        statusFilter: "all",
        categoryFilter: "",
        tab,
      };
      closeDetail();
      try {
        if (canViewPolicies) {
          await Promise.all([loadPolicies(false, false), loadPolicies(true, false)]);
        }
      } catch (err) {
        showError(mapError(err, "Could not load entity policies."));
      } finally {
        setLoading(false);
      }
    })();
  }, [viewParam, canViewPolicies, loadPolicies, closeDetail, showError, tab]);

  // When pagination or filters change within the same view, refresh the policies table smoothly
  useEffect(() => {
    if (!isInitialMounted.current) return;
    const prev = prevFiltersRef.current;
    const hasChanged =
      prev.page !== page ||
      prev.debouncedSearch !== debouncedSearch ||
      prev.statusFilter !== statusFilter ||
      prev.categoryFilter !== categoryFilter ||
      prev.tab !== tab;

    prevFiltersRef.current = { page, debouncedSearch, statusFilter, categoryFilter, tab };

    if (!hasChanged || loading) return;
    if (tab === "policies") {
      void loadPolicies(false, true);
    }
  }, [page, debouncedSearch, statusFilter, categoryFilter, tab, loading, loadPolicies]);

  useBodyScrollLock(Boolean(selectedPolicy));
  useBodyScrollLock(showCreatePolicy);
  useBodyScrollLock(showComplianceModal);

  useEffect(() => {
    if (!selectedPolicy) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closeDetail();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [selectedPolicy, closeDetail]);

  useEffect(() => {
    if (!showCreatePolicy) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closeCreatePolicyModal();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [showCreatePolicy, closeCreatePolicyModal]);

  useEffect(() => {
    if (!showComplianceModal) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowComplianceModal(false);
        setBreakdownPolicy(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [showComplianceModal]);

  const closeDocumentPreview = () => {
    setDocumentPreview((current) => {
      if (current?.blobUrl) URL.revokeObjectURL(current.blobUrl);
      return null;
    });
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
    setOpeningDocVersionId(versionId);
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
      const organizationId = readRequestOrganizationId();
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
    } finally {
      setOpeningDocVersionId(null);
    }
  };

  const [editingRules, setEditingRules] = useState(false);
  const [ruleCategory, setRuleCategory] = useState("");
  const [ruleRequiresAck, setRuleRequiresAck] = useState(false);
  const [ruleTargetType, setRuleTargetType] = useState<TargetType>("organization");
  const [ruleTargetValue, setRuleTargetValue] = useState("");
  const [savingRules, setSavingRules] = useState(false);

  useEffect(() => {
    if (selectedPolicy) {
      setRuleCategory(selectedPolicy.category || "");
      const currentVer = selectedPolicy.currentVersion ?? selectedPolicy.versions?.[0];
      setRuleRequiresAck(Boolean(currentVer?.requiresAcknowledgement));
      const firstTarget = selectedPolicy.targets?.[0];
      setRuleTargetType((firstTarget?.targetType as TargetType) || "organization");
      setRuleTargetValue(firstTarget?.targetValue || "");
      setEditingRules(false);
    }
  }, [selectedPolicy]);

  const savePolicyRules = async () => {
    if (!selectedPolicy) return;
    setSavingRules(true);
    try {
      const targets =
        ruleTargetType === "organization"
          ? [{ targetType: "organization" as const, targetValue: "*" }]
          : [{ targetType: ruleTargetType, targetValue: ruleTargetValue.trim() || "*" }];

      const body = await api<{ success: true; data: Policy }>(
        `/api/org/company-policies/${selectedPolicy.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            category: ruleCategory.trim() || "Company Policies",
            requiresAcknowledgement: ruleRequiresAck,
            targets,
          }),
        },
      );
      showSuccess("Policy rules updated.");
      setSelectedPolicy((curr) =>
        curr?.id === selectedPolicy.id ? { ...curr, ...body.data } : curr,
      );
      setEditingRules(false);
      void loadPoliciesRef.current?.(false, true);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not update policy rules.");
    } finally {
      setSavingRules(false);
    }
  };

  const openPolicy = async (policy: Policy) => {
    resetVersionForm();
    setAckAgreed(false);
    latestPolicyIdRef.current = policy.id;
    setSelectedPolicy(policy);
    try {
      const body = await api<{ success: true; data: Policy }>(
        `/api/org/company-policies/${policy.id}`,
      );
      if (latestPolicyIdRef.current === policy.id && body?.data) {
        setSelectedPolicy((curr) => (curr?.id === policy.id ? { ...curr, ...body.data } : curr));
      }
    } catch {
      // Enrichment failed silently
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
      setSelectedPolicy((curr) =>
        curr && curr.id === selectedPolicy.id
          ? { ...curr, acknowledged: true, canAcknowledge: false }
          : curr,
      );
      setAcks((prev) => [
        ...prev.filter((a) => a.policyId !== selectedPolicy.id),
        {
          id: `ack-${selectedPolicy.id}`,
          policyId: selectedPolicy.id,
          policyVersionId: selectedPolicy.currentVersionId!,
          organizationId: "",
          membershipId: "",
          acknowledgedAt: new Date().toISOString(),
          status: "acknowledged",
        },
      ]);
      setPolicies((prev) =>
        prev.map((p) =>
          p.id === selectedPolicy.id ? { ...p, acknowledged: true, canAcknowledge: false } : p,
        ),
      );
      setAllPolicies((prev) =>
        prev.map((p) =>
          p.id === selectedPolicy.id ? { ...p, acknowledged: true, canAcknowledge: false } : p,
        ),
      );
      void loadPolicies(false, false);
      void loadPolicies(true, false);
    } catch (err) {
      showError(mapError(err, "Could not record acknowledgement."));
    } finally {
      setAckBusy(false);
    }
  };

  const openDraftEditor = (policy: Policy) => {
    const version = policy.currentVersion;
    setEditingPolicyId(policy.id);
    setEditingHasFile(Boolean(version?.hasFile));
    setEditingFileName(version?.fileName ?? null);
    setRemoveExistingDraftFile(false);
    setPolicyFieldErrors({});
    setModalError(null);
    setPolicyForm({
      title: policy.title,
      category: policy.category,
      body: version?.body ?? "",
      externalUrl: version?.externalUrl ?? "",
      effectiveOn: version?.effectiveOn ?? "",
      requiresAcknowledgement: version?.requiresAcknowledgement ?? true,
      publish: false,
      file: null,
    });
    setShowCreatePolicy(true);
  };

  const persistPolicy = async (mode: "draft" | "publish") => {
    setModalError(null);
    const missingTitle = policyForm.title.trim().length < 2;
    const missingDate = mode === "publish" && !policyForm.effectiveOn;
    const missingDocument =
      mode === "publish" &&
      !policyForm.file &&
      !policyForm.body.trim() &&
      !policyForm.externalUrl.trim() &&
      !editingHasFile;
    setPolicyFieldErrors({
      title: missingTitle,
      effectiveOn: missingDate,
      document: missingDocument,
    });
    if (missingTitle) {
      const msg = "Policy Name is required.";
      setModalError(msg);
      showError(msg);
      return;
    }
    if (missingDate) {
      const msg = "Effective Date is required to publish.";
      setModalError(msg);
      showError(msg);
      return;
    }
    if (missingDocument) {
      const msg =
        "Document is mandatory. Please upload a document file (or provide a link / description).";
      setModalError(msg);
      showError(msg);
      return;
    }
    if (
      policyForm.file &&
      (policyForm.file.size < 1024 || policyForm.file.size > 10 * 1024 * 1024)
    ) {
      const msg = `Selected file "${policyForm.file.name}" is ${
        policyForm.file.size > 10 * 1024 * 1024
          ? `${(policyForm.file.size / (1024 * 1024)).toFixed(1)} MB (exceeds 10 MB limit)`
          : "smaller than 1 KB"
      }. File must be between 1 KB and 10 MB.`;
      setModalError(msg);
      showError(msg);
      return;
    }
    if (policyForm.externalUrl.trim() && !/^https?:\/\//i.test(policyForm.externalUrl.trim())) {
      const msg = "Link must start with http:// or https://";
      setModalError(msg);
      showError(msg);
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
      form.append("publish", mode === "publish" ? "true" : "false");
      form.append("targets", JSON.stringify([{ targetType: "organization", targetValue: "*" }]));
      if (policyForm.file) form.append("file", policyForm.file, policyForm.file.name);
      if (editingPolicyId && removeExistingDraftFile && !policyForm.file) {
        form.append("removeFile", "true");
      }
      if (editingPolicyId) {
        await api(`/api/org/company-policies/${editingPolicyId}/draft`, {
          method: "PATCH",
          body: form,
        });
      } else {
        await api("/api/org/company-policies", { method: "POST", body: form });
      }
      closeCreatePolicyModal();
      showSuccess(
        mode === "publish"
          ? "Policy published. Employees can read it."
          : "Draft saved. Employees cannot see it until you publish.",
      );
      await loadPolicies();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not save this policy.";
      setModalError(msg);
      showError(msg);
    } finally {
      setBusy(false);
    }
  };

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
    latestPolicyIdRef.current = null;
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
      setAckFlow({ mode: "complete", policyId: policy.id, acknowledgedAt });
      setPolicies((prev) =>
        prev.map((p) =>
          p.id === policy.id ? { ...p, acknowledged: true, canAcknowledge: false } : p,
        ),
      );
      setAllPolicies((prev) =>
        prev.map((p) =>
          p.id === policy.id ? { ...p, acknowledged: true, canAcknowledge: false } : p,
        ),
      );
      setFetchedFlowPolicy((prev) =>
        prev && prev.id === policy.id
          ? { ...prev, acknowledged: true, canAcknowledge: false }
          : prev,
      );
      setPolicySummary((prev) => ({
        ...prev,
        pending: Math.max(0, prev.pending - 1),
        acknowledged: prev.acknowledged + 1,
      }));
      void loadPolicies(false, false);
      void loadPolicies(true, false);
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
      const retain = !isPureDraft(pendingDeletePolicy);
      await api(`/api/org/company-policies/${pendingDeletePolicy.id}/archive`, {
        method: "POST",
        headers: retain ? { "Content-Type": "application/json" } : undefined,
        body: retain ? JSON.stringify({ mode: "retain" }) : undefined,
      });
      showSuccess(retain ? "Policy archived." : "Draft deleted.");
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
      const organizationId = readRequestOrganizationId();
      const headers = new Headers();
      if (token) headers.set("Authorization", `Bearer ${token}`);
      if (organizationId) headers.set("x-organization-id", organizationId);

      const res = await fetch(`/api/org/company-policies/versions/${versionId}/export`, {
        headers,
        credentials: "include",
        cache: "no-store",
      });

      if (!res.ok) {
        let errorMsg = "Could not export compliance report.";
        try {
          const errData = (await res.json()) as { message?: string };
          if (errData?.message) errorMsg = errData.message;
        } catch {
          // fallback to default error message
        }
        showError(errorMsg);
        return;
      }

      const blob = await res.blob();
      let downloadName = `policy-compliance-${versionId}.csv`;
      const disp = res.headers.get("content-disposition");
      const m = /filename="([^"]+)"/.exec(disp || "");
      if (m?.[1]) downloadName = m[1];

      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = downloadName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      showSuccess("Compliance report exported successfully.");
    } catch (err) {
      showError(mapError(err, "Could not export acknowledgements."));
    }
  };

  const loadComplianceReport = useCallback(
    async (versionId: string, pageNum: number, search: string, status: string) => {
      const requestId = ++complianceRequestRef.current;
      setLoadingCompliance(true);
      try {
        const q = encodeURIComponent(search.trim());
        const res = await api<{ success: true; data: Compliance }>(
          `/api/org/company-policies/versions/${versionId}/compliance?page=${pageNum}&pageSize=10&search=${q}&status=${status}`,
        );
        if (requestId === complianceRequestRef.current && res?.data) {
          setCompliance(res.data);
        }
      } catch (err) {
        if (requestId === complianceRequestRef.current) {
          showError(mapError(err, "Could not load compliance report."));
        }
      } finally {
        if (requestId === complianceRequestRef.current) {
          setLoadingCompliance(false);
        }
      }
    },
    [showError],
  );

  useEffect(() => {
    if (!showComplianceModal || !breakdownPolicy?.currentVersionId) return;
    void loadComplianceReport(
      breakdownPolicy.currentVersionId,
      compliancePage,
      debouncedComplianceSearch,
      complianceStatusFilter,
    );
  }, [
    showComplianceModal,
    breakdownPolicy?.currentVersionId,
    compliancePage,
    debouncedComplianceSearch,
    complianceStatusFilter,
    loadComplianceReport,
  ]);

  const openBreakdownModal = (policy: Policy) => {
    complianceRequestRef.current += 1;
    setBreakdownPolicy(policy);
    setCompliance(null);
    setLoadingCompliance(true);
    setCompliancePage(1);
    setComplianceSearch("");
    setDebouncedComplianceSearch("");
    setComplianceStatusFilter("all");
    setShowComplianceModal(true);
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
    const scheduleValue = canScheduleAnnouncement
      ? announcementForm.scheduledFor
      : editingAnnouncementId
        ? selectedAnnouncement?.scheduledFor
        : null;
    if (mode === "publish" && scheduleValue) {
      const scheduledMs = new Date(scheduleValue).getTime();
      if (Number.isNaN(scheduledMs) || scheduledMs <= Date.now()) {
        showError("Scheduled publication time must be in the future.");
        return;
      }
    }
    if (!announcementForm.expiryDuration && !editingAnnouncementId) {
      showError("Select an announcement expiry duration.");
      return;
    }
    let customExpiryIso: string | null = null;
    if (announcementForm.expiryDuration === "custom") {
      if (!announcementForm.expiryDate || !announcementForm.expiryTime) {
        showError("Expiry date and time are required for custom expiry.");
        return;
      }
      const customExpiryDate = new Date(
        `${announcementForm.expiryDate}T${announcementForm.expiryTime}`,
      );
      if (Number.isNaN(customExpiryDate.getTime())) {
        showError("Enter a valid expiry date and time.");
        return;
      }
      const activeFromMs =
        mode === "publish" && scheduleValue ? new Date(scheduleValue).getTime() : Date.now();
      if (mode === "publish" && customExpiryDate.getTime() <= activeFromMs) {
        showError("Expiry must be later than the publication time.");
        return;
      }
      customExpiryIso = customExpiryDate.toISOString();
    }
    setBusy(true);
    try {
      const scheduledFor =
        mode === "publish" && scheduleValue ? new Date(scheduleValue).toISOString() : null;
      const targetType = canTargetAnnouncement ? announcementForm.targetType : "organization";
      const targetValue = targetType === "organization" ? "*" : announcementForm.targetValue.trim();
      const payload = {
        title: title || "Untitled draft",
        content,
        publish: mode === "publish" && !scheduledFor,
        scheduledFor: mode === "publish" ? scheduledFor : null,
        ...(announcementForm.expiryDuration
          ? {
              expiryDuration: announcementForm.expiryDuration,
              expiresAt: announcementForm.expiryDuration === "custom" ? customExpiryIso : null,
            }
          : {}),
        ...(!editingAnnouncementId || canTargetAnnouncement
          ? { targets: [{ targetType, targetValue }] }
          : {}),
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
      const useMultipart = Boolean(announcementImageFile) || removeExistingAnnouncementImage;
      const buildRequestBody = (): BodyInit => {
        if (!useMultipart) {
          return JSON.stringify(payload);
        }
        const form = new FormData();
        form.append("title", payload.title);
        form.append("content", payload.content);
        form.append("publish", String(payload.publish));
        form.append("scheduledFor", payload.scheduledFor ?? "");
        if ("expiryDuration" in payload && payload.expiryDuration) {
          form.append("expiryDuration", payload.expiryDuration);
          form.append("expiresAt", payload.expiresAt ?? "");
        }
        if (payload.targets) {
          form.append("targets", JSON.stringify(payload.targets));
        }
        if ("status" in payload && payload.status) {
          form.append("status", payload.status);
        }
        if (removeExistingAnnouncementImage && !announcementImageFile) {
          form.append("removeImage", "true");
        }
        if (announcementImageFile) {
          form.append("image", announcementImageFile);
        }
        return form;
      };
      if (editingAnnouncementId) {
        if (!canEditAnnouncement) {
          showError("You do not have permission to edit announcements.");
          return;
        }
        await api(`/api/org/announcements/${editingAnnouncementId}`, {
          method: "PATCH",
          body: buildRequestBody(),
        });
      } else {
        await api("/api/org/announcements", {
          method: "POST",
          body: buildRequestBody(),
        });
      }
      resetAnnouncementForm();
      setSelectedAnnouncement(null);
      setShowAnnouncementModal(false);
      notifyAnnouncementsChanged();
      showSuccess(
        mode === "draft"
          ? "Draft saved."
          : scheduledFor
            ? "Announcement scheduled."
            : editingAnnouncementId
              ? "Announcement updated."
              : "Announcement published.",
      );
      await loadAnnouncements();
    } finally {
      setBusy(false);
    }
  };

  const openAnnouncement = async (row: Announcement) => {
    const requestId = ++announcementStatsRequestId.current;
    try {
      const body = await api<{ success: true; data: Announcement }>(
        `/api/org/announcements/${row.id}`,
      );
      if (requestId !== announcementStatsRequestId.current) return;
      const data = body.data;
      setSelectedAnnouncement(data);
      setAnnouncementStats(null);
      const shouldLoadStats = canAnnouncementStats && data.status === "published";
      setAnnouncementStatsStatus(shouldLoadStats ? "loading" : "idle");
      setAnnouncementDetailsOpen(true);
      if (shouldLoadStats) {
        try {
          const stats = await api<{ success: true; data: AnnouncementStats }>(
            `/api/org/announcements/${row.id}/stats`,
          );
          if (requestId !== announcementStatsRequestId.current) return;
          setAnnouncementStats(stats.data);
          setAnnouncementStatsStatus("loaded");
        } catch {
          if (requestId === announcementStatsRequestId.current) {
            setAnnouncementStatsStatus("error");
          }
        }
      }
      await loadAnnouncements();
    } catch (err) {
      if (requestId === announcementStatsRequestId.current) {
        showError(mapError(err, "Could not open announcement."));
      }
    }
  };

  const unpublishAnnouncement = async (id: string) => {
    if (!canEditAnnouncement) return;
    try {
      await api(`/api/org/announcements/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ publish: false }),
      });
      showSuccess("Announcement unpublished.");
      announcementStatsRequestId.current += 1;
      setAnnouncementDetailsOpen(false);
      setSelectedAnnouncement(null);
      setAnnouncementStats(null);
      setAnnouncementStatsStatus("idle");
      notifyAnnouncementsChanged();
      await loadAnnouncements();
    } catch (err) {
      showError(mapError(err, "Could not unpublish announcement."));
    }
  };

  const recallAnnouncement = async (id: string) => {
    try {
      await api(`/api/org/announcements/${id}`, { method: "DELETE" });
      showSuccess("Announcement recalled.");
      announcementStatsRequestId.current += 1;
      setAnnouncementDetailsOpen(false);
      setSelectedAnnouncement(null);
      setAnnouncementStats(null);
      setAnnouncementStatsStatus("idle");
      notifyAnnouncementsChanged();
      await loadAnnouncements();
    } catch (err) {
      showError(mapError(err, "Could not recall announcement."));
    }
  };

  const deleteAnnouncement = async () => {
    if (!pendingAnnouncementDelete || !canDeleteAnnouncement) return;
    setDeletingAnnouncement(true);
    try {
      await api(`/api/org/announcements/${pendingAnnouncementDelete.id}`, {
        method: "DELETE",
      });
      if (selectedAnnouncement?.id === pendingAnnouncementDelete.id) {
        announcementStatsRequestId.current += 1;
        setAnnouncementDetailsOpen(false);
        setSelectedAnnouncement(null);
        setAnnouncementStats(null);
        setAnnouncementStatsStatus("idle");
      }
      showSuccess("Announcement deleted.");
      setPendingAnnouncementDelete(null);
      notifyAnnouncementsChanged();
      await loadAnnouncements();
    } catch (err) {
      showError(mapError(err, "Could not delete announcement."));
    } finally {
      setDeletingAnnouncement(false);
    }
  };

  const closeAnnouncementModal = () => {
    if (busy) return;
    resetAnnouncementForm();
    setShowAnnouncementModal(false);
  };

  const closeAnnouncementDetails = () => {
    announcementStatsRequestId.current += 1;
    setAnnouncementDetailsOpen(false);
    setSelectedAnnouncement(null);
    setAnnouncementStats(null);
    setAnnouncementStatsStatus("idle");
  };

  const startNewAnnouncement = () => {
    resetAnnouncementForm();
    announcementStatsRequestId.current += 1;
    setAnnouncementDetailsOpen(false);
    setSelectedAnnouncement(null);
    setAnnouncementStats(null);
    setAnnouncementStatsStatus("idle");
    setShowAnnouncementModal(true);
  };

  const editAnnouncement = async (row: Announcement) => {
    if (!canEditAnnouncement || !["draft", "scheduled"].includes(row.status)) return;
    try {
      const body = await api<{ success: true; data: Announcement }>(
        `/api/org/announcements/${row.id}`,
      );
      const data = body.data;
      const primary = data.targets?.[0];
      announcementStatsRequestId.current += 1;
      setAnnouncementDetailsOpen(false);
      setSelectedAnnouncement(data);
      setAnnouncementStats(null);
      setAnnouncementStatsStatus("idle");
      setEditingAnnouncementId(data.id);
      setAnnouncementImageFile(null);
      setEditingAnnouncementHasImage(Boolean(data.hasImage));
      setEditingAnnouncementImageName(data.imageFileName ?? null);
      setEditingAnnouncementImageSize(data.imageFileSize ?? null);
      setRemoveExistingAnnouncementImage(false);
      const localExpires = toLocalDateTimeInput(data.expiresAt);
      const resolvedDuration =
        data.expiryDuration &&
        EXPIRY_DURATION_OPTIONS.some((opt) => opt.value === data.expiryDuration)
          ? data.expiryDuration
          : data.expiresAt
            ? "custom"
            : "";
      setAnnouncementForm({
        title: data.title,
        content: data.content,
        scheduledFor: toLocalDateTimeInput(data.scheduledFor),
        expiryDuration: resolvedDuration,
        expiryDate: resolvedDuration === "custom" && localExpires ? localExpires.slice(0, 10) : "",
        expiryTime: resolvedDuration === "custom" && localExpires ? localExpires.slice(11, 16) : "",
        targetType: primary?.targetType ?? "organization",
        targetValue: primary?.targetValue ?? "*",
      });
      setShowAnnouncementModal(true);
    } catch (err) {
      showError(mapError(err, "Could not load announcement for editing."));
    }
  };

  const archiveAnnouncement = async () => {
    if (!pendingAnnouncementArchive || !canEditAnnouncement) return;
    setArchivingAnnouncement(true);
    try {
      await api(`/api/org/announcements/${pendingAnnouncementArchive.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "archived" }),
      });
      if (selectedAnnouncement?.id === pendingAnnouncementArchive.id) {
        announcementStatsRequestId.current += 1;
        setAnnouncementDetailsOpen(false);
        setSelectedAnnouncement(null);
        setAnnouncementStats(null);
        setAnnouncementStatsStatus("idle");
      }
      showSuccess("Announcement archived.");
      setPendingAnnouncementArchive(null);
      notifyAnnouncementsChanged();
      await loadAnnouncements();
    } catch (err) {
      showError(mapError(err, "Could not archive announcement."));
    } finally {
      setArchivingAnnouncement(false);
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

  const ackSourcePolicies = allPolicies.length > 0 ? allPolicies : policies;

  const pendingAcks = useMemo(
    () => ackSourcePolicies.filter((policy) => policyNeedsAck(policy, acks, isEmployed)),
    [ackSourcePolicies, acks, isEmployed],
  );
  const requiredAckPolicies = useMemo(
    () =>
      ackSourcePolicies.filter(
        (policy) =>
          isEmployed &&
          (policy.canAcknowledge ?? true) &&
          policy.currentVersion?.requiresAcknowledgement &&
          policy.currentVersion.status === "published",
      ),
    [ackSourcePolicies, isEmployed],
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
        const policy = ackSourcePolicies.find((row) => row.id === ack.policyId);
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

    for (const policy of ackSourcePolicies) {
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
  }, [acks, ackSourcePolicies]);
  const categories = useMemo(() => {
    const sourceCategories =
      policySummary.categories && policySummary.categories.length > 0
        ? policySummary.categories
        : ackSourcePolicies.map((policy) => policy.category);
    return Array.from(
      new Set(sourceCategories.map((category) => category.trim()).filter(Boolean)),
    ).sort((a, b) => a.localeCompare(b));
  }, [policySummary.categories, ackSourcePolicies]);

  useEffect(() => {
    const id = ackFlow?.policyId;
    if (!id) {
      ackFetchRef.current = null;
      setFetchedFlowPolicy(null);
      setFetchingAckPolicy(false);
      return;
    }
    if (ackFetchRef.current === id) return;
    if (policies.some((p) => p.id === id) || allPolicies.some((p) => p.id === id)) {
      ackFetchRef.current = id;
      return;
    }
    ackFetchRef.current = id;
    setFetchingAckPolicy(true);
    void api<{ success: true; data: Policy }>(`/api/org/company-policies/${id}`)
      .then((res) => {
        if (res?.data) setFetchedFlowPolicy(res.data);
      })
      .catch(() => {
        showError("Could not load policy for review.");
      })
      .finally(() => {
        setFetchingAckPolicy(false);
      });
  }, [ackFlow?.policyId, policies, allPolicies, showError]);

  const paginatedPolicies = policies;
  const announcementCounts = useMemo(() => {
    const counts = { total: announcements.length, published: 0, scheduled: 0, drafts: 0 };
    announcements.forEach((row) => {
      if (isAnnouncementExpired(row, announcementNow)) return;
      if (row.status === "published") counts.published += 1;
      if (row.status === "scheduled") counts.scheduled += 1;
      if (row.status === "draft") counts.drafts += 1;
    });
    return counts;
  }, [announcements, announcementNow]);
  const getAnnouncementAudienceLabel = useCallback(
    (row: Announcement) => {
      const targets = row.targets ?? [];
      if (!targets.length || targets.some((target) => target.targetType === "organization")) {
        return "Entity-wide";
      }
      const labels = targets.map((target) => {
        if (target.targetType === "department") {
          return (
            options?.departments.find((department) => department.id === target.targetValue)?.name ??
            "Department"
          );
        }
        if (target.targetType === "designation") {
          return (
            options?.designations.find((designation) => designation.id === target.targetValue)
              ?.name ?? "Job role"
          );
        }
        if (target.targetType === "location") return target.targetValue;
        return "Entity-wide";
      });
      return Array.from(new Set(labels)).join(", ");
    },
    [options],
  );
  const filteredAnnouncements = useMemo(() => {
    const query = announcementSearch.trim().toLowerCase();
    return announcements.filter((row) => {
      const expired = isAnnouncementExpired(row, announcementNow);
      const status = expired ? "expired" : row.status;
      if (announcementStatusFilter !== "all" && status !== announcementStatusFilter) return false;
      if (!query) return true;
      return [row.title, row.content, status, getAnnouncementAudienceLabel(row)]
        .join(" ")
        .toLowerCase()
        .includes(query);
    });
  }, [
    announcements,
    announcementNow,
    announcementSearch,
    announcementStatusFilter,
    getAnnouncementAudienceLabel,
  ]);
  const announcementPageSize = 10;
  const announcementPageCount = Math.max(
    1,
    Math.ceil(filteredAnnouncements.length / announcementPageSize),
  );
  const safeAnnouncementPage = Math.min(announcementPage, announcementPageCount);
  const visibleAnnouncements = useMemo(
    () =>
      filteredAnnouncements.slice(
        (safeAnnouncementPage - 1) * announcementPageSize,
        safeAnnouncementPage * announcementPageSize,
      ),
    [safeAnnouncementPage, filteredAnnouncements],
  );

  if (ackFlow && !loading) {
    const flowPolicy =
      policies.find((policy) => policy.id === ackFlow.policyId) ??
      allPolicies.find((policy) => policy.id === ackFlow.policyId) ??
      pendingAcks.find((policy) => policy.id === ackFlow.policyId) ??
      (fetchedFlowPolicy?.id === ackFlow.policyId ? fetchedFlowPolicy : null);

    if (!flowPolicy && (fetchingAckPolicy || ackFetchRef.current !== ackFlow.policyId)) {
      return (
        <div className="org-stack knowledge-page ep-container">
          <div className="ep-loading-box" style={{ padding: "4rem 0", textAlign: "center" }}>
            <Loader2 className="ep-spinner" size={28} />
            <p className="ep-loading-text" style={{ marginTop: "0.75rem" }}>
              Loading policy details...
            </p>
          </div>
        </div>
      );
    }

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
            onBack={() => {
              ackFetchRef.current = null;
              setAckFlow(null);
              setFetchedFlowPolicy(null);
            }}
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
            <PolicyDocumentModal document={documentPreview} onClose={closeDocumentPreview} />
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
            onBack={() => {
              ackFetchRef.current = null;
              setAckFlow(null);
              setFetchedFlowPolicy(null);
            }}
            onReviewNext={(policyId) => startPolicyReview(policyId)}
          />
        </div>
      );
    }
    if (!flowItem && !fetchingAckPolicy) {
      return (
        <div className="org-stack knowledge-page ep-container">
          <div className="ep-card" style={{ padding: "3rem", textAlign: "center" }}>
            <p style={{ marginBottom: "1rem" }}>Policy could not be found for acknowledgement.</p>
            <button
              type="button"
              className="ep-btn-secondary"
              onClick={() => {
                ackFetchRef.current = null;
                setAckFlow(null);
                setFetchedFlowPolicy(null);
              }}
            >
              Back to Policies
            </button>
          </div>
        </div>
      );
    }
  }

  const isOverallEmpty =
    !tableLoading &&
    (backendPagination.total === 0 || policySummary.total === 0) &&
    !searchQuery.trim() &&
    statusFilter === "all" &&
    !categoryFilter;

  return (
    <div className="org-stack knowledge-page ep-container">
      <header className="ep-header">
        <div>
          <h1 className="ep-title">
            {surface === "announcements"
              ? "Announcements"
              : tab === "acknowledgements"
                ? "Policy Acknowledgement"
                : "Policies"}
          </h1>
          {isAdminView || surface === "announcements" ? (
            <p className="ep-subtitle">
              {surface === "announcements"
                ? "Create and manage notices for employees."
                : "Policies and notices that apply to people in this entity."}
            </p>
          ) : null}
        </div>
        {canUpload && tab === "policies" && isAdminView ? (
          <button type="button" className="ep-btn-add" onClick={() => setShowCreatePolicy(true)}>
            <Plus size={16} />
            <span>Add Entity Policy</span>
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
              {/* Main Policies Table Card */}
              <div className="ep-table-card">
                {isOverallEmpty ? (
                  <div
                    className="ep-empty-state"
                    style={{ padding: "3.5rem 1.5rem", textAlign: "center" }}
                  >
                    <FileText
                      size={40}
                      style={{ margin: "0 auto 1rem", opacity: 0.5, color: "var(--muted)" }}
                    />
                    <h3>No policies yet</h3>
                    <p>
                      {isAdminView && canUpload
                        ? "Add an entity policy to get started."
                        : "No policies are available for you yet."}
                    </p>
                    {isAdminView && canUpload ? (
                      <button
                        type="button"
                        className="ep-btn-primary"
                        style={{ marginTop: "1rem" }}
                        onClick={() => setShowCreatePolicy(true)}
                      >
                        <Plus size={16} />
                        <span>Add Entity Policy</span>
                      </button>
                    ) : null}
                  </div>
                ) : (
                  <>
                    <div className="ep-table-toolbar">
                      <SearchField
                        containerClassName="ep-search-wrap"

                        type="text"
                        className="ep-search-input"
                        placeholder="Search policies by name..."
                        value={searchQuery}
                        onChange={(e) => {
                          setSearchQuery(e.target.value);
                          setPage(1);
                        }}

                        aria-label="Search policies by name"
                      />
                      <div className="ep-toolbar-filters">
                        {!isAdminView ? (
                          <div className="ep-status-filter-wrap">
                            <span className="ep-filter-label">Status</span>
                            <Select
                              className="ep-status-select"
                              matchTrigger
                              aria-label="Status"
                              value={statusFilter}
                              onChange={(val) => {
                                setStatusFilter(val as "all" | "pending" | "acknowledged");
                                setPage(1);
                              }}
                              options={[
                                { value: "all", label: "All" },
                                { value: "pending", label: "Action Required" },
                                { value: "acknowledged", label: "Acknowledged" },
                              ]}
                            />
                          </div>
                        ) : null}
                        {isAdminView && categories.length > 0 ? (
                          <div className="ep-status-filter-wrap">
                            <span className="ep-filter-label">Category</span>
                            <Select
                              className="ep-status-select"
                              matchTrigger
                              aria-label="Category"
                              value={categoryFilter}
                              onChange={(val) => {
                                setCategoryFilter(val);
                                setPage(1);
                              }}
                              options={[
                                { value: "", label: "All" },
                                ...categories.map((c) => ({ value: c, label: c })),
                              ]}
                            />
                          </div>
                        ) : null}
                      </div>
                    </div>

                    <div
                      className={`ep-table-wrap${tableLoading ? " is-loading" : ""}`}
                      data-paginated-table
                    >
                      {!policies.length ? (
                        <div
                          className="ep-empty-state"
                          style={{ padding: "3rem 1.5rem", textAlign: "center" }}
                        >
                          <h3>No matching policies</h3>
                          <p>Try adjusting your search or filters.</p>
                        </div>
                      ) : (
                        <table className="ep-table">
                          <thead>
                            <tr>
                              <th>Policy Name</th>
                              <th className="ep-th-date">Last Updated</th>
                              {!isAdminView ? (
                                <th className="ep-th-status">Acknowledgement Status</th>
                              ) : (
                                <th className="ep-th-breakdown">Compliance Breakdown</th>
                              )}
                              {isAdminView ? <th className="ep-th-lifecycle">Status</th> : null}
                              <th className="ep-th-action">Action</th>
                            </tr>
                          </thead>
                          <tbody>
                            {paginatedPolicies.map((policy) => {
                              const status = lifecycleStatus(policy);
                              if (!isAdminView && status !== "published") return null;
                              const lifecycleBadge = isAdminView ? (
                                <span className={`ep-lifecycle-pill is-${status}`}>
                                  {lifecycleLabel[status]}
                                </span>
                              ) : null;
                              const version = policy.currentVersion;
                              const needsAck = policyNeedsAck(policy, acks, isEmployed);
                              const versionLabel = getVersionLabel(policy);
                              const updatedDate =
                                version?.publishedAt ||
                                version?.effectiveOn ||
                                policy.versions?.[0]?.publishedAt ||
                                policy.versions?.[0]?.effectiveOn ||
                                null;
                              const policyAck = acks.find(
                                (a) =>
                                  (a.policyId === policy.id ||
                                    a.policyVersionId === policy.currentVersionId) &&
                                  a.status === "acknowledged",
                              );
                              const ackDate =
                                policyAck?.acknowledgedAt ||
                                (policy.acknowledged ? updatedDate : null);
                              const ackFormatted = formatAckDateTime(ackDate);

                              return (
                                <tr
                                  key={policy.id}
                                  className={`ep-table-row${!isAdminView ? " is-clickable" : ""}`}
                                  tabIndex={!isAdminView ? 0 : undefined}
                                  onClick={
                                    !isAdminView
                                      ? () => {
                                          setAckAgreed(false);
                                          void openPolicy(policy);
                                        }
                                      : undefined
                                  }
                                  onKeyDown={
                                    !isAdminView
                                      ? (e) => {
                                          if (e.target !== e.currentTarget) return;
                                          if (e.key === "Enter" || e.key === " ") {
                                            e.preventDefault();
                                            setAckAgreed(false);
                                            void openPolicy(policy);
                                          }
                                        }
                                      : undefined
                                  }
                                >
                                  <td className="ep-td-name">
                                    <div className="ep-policy-cell">
                                      <div className="ep-policy-info">
                                        <div className="ep-policy-title-row">
                                          <span className="ep-policy-title">{policy.title}</span>
                                        </div>
                                        <span className="ep-policy-meta">
                                          {versionLabel} • Updated on {formatNiceDate(updatedDate)}
                                        </span>
                                        {isAdminView ? (
                                          <div className="ep-policy-status-compact">
                                            {lifecycleBadge}
                                          </div>
                                        ) : null}
                                      </div>
                                    </div>
                                  </td>
                                  <td className="ep-td-date">
                                    <span className="ep-date-text">
                                      {formatNiceDate(updatedDate)}
                                    </span>
                                  </td>
                                  {!isAdminView ? (
                                    <td className="ep-td-status">
                                      {needsAck ? (
                                        <div className="ep-ack-status-pill is-pending">
                                          <Clock size={16} className="ep-ack-status-icon" />
                                          <div className="ep-ack-status-text">
                                            <span className="ep-ack-status-title">
                                              Action Required
                                            </span>
                                            <span className="ep-ack-status-sub">
                                              Acknowledgement due
                                            </span>
                                          </div>
                                        </div>
                                      ) : (
                                        <div className="ep-ack-status-pill is-acknowledged">
                                          <CheckCircle2 size={16} className="ep-ack-status-icon" />
                                          <div className="ep-ack-status-text">
                                            <span className="ep-ack-status-title">
                                              Acknowledged
                                            </span>
                                            <span className="ep-ack-status-sub">
                                              {ackFormatted || `on ${formatNiceDate(updatedDate)}`}
                                            </span>
                                          </div>
                                        </div>
                                      )}
                                    </td>
                                  ) : (
                                    <td className="ep-td-breakdown">
                                      <button
                                        type="button"
                                        className="ep-btn-table-breakdown"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          openBreakdownModal(policy);
                                        }}
                                      >
                                        View breakdown
                                      </button>
                                    </td>
                                  )}
                                  {isAdminView ? (
                                    <td className="ep-td-lifecycle">{lifecycleBadge}</td>
                                  ) : null}
                                  <td className="ep-td-action">
                                    {isAdminView ? (
                                      <div className="ep-table-admin-actions">
                                        <button
                                          type="button"
                                          className="ep-btn-table-manage"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setAckAgreed(false);
                                            void openPolicy(policy);
                                          }}
                                        >
                                          Manage
                                        </button>
                                      </div>
                                    ) : needsAck ? (
                                      <button
                                        type="button"
                                        className="ep-btn-table-ack"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setAckAgreed(false);
                                          void openPolicy(policy);
                                        }}
                                      >
                                        Acknowledge
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        className="ep-btn-table-view"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setAckAgreed(false);
                                          void openPolicy(policy);
                                        }}
                                      >
                                        View
                                      </button>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      )}
                    </div>

                    {backendPagination.total > 0 ? (
                      <TablePagination
                        page={backendPagination.page}
                        pageSize={backendPagination.pageSize}
                        totalItems={backendPagination.total}
                        totalPages={backendPagination.totalPages}
                        onPageChange={setPage}
                        itemLabel="policies"
                      />
                    ) : null}
                  </>
                )}
              </div>

              {/* Policy Detail Side Drawer */}
              {selectedPolicy && !documentPreview ? (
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
                          </div>
                          <p className="ep-detail-subtitle">
                            {/^(comapny|company) policies$/i.test(selectedPolicy.category.trim())
                              ? "Company Policies"
                              : categories.find(
                                  (category) =>
                                    category.toLowerCase() ===
                                    selectedPolicy.category.trim().toLowerCase(),
                                ) ||
                                selectedPolicy.category.trim() ||
                                "Company Policies"}
                            {selectedPolicy.currentVersion?.versionLabel
                              ? ` • ${getVersionLabel(selectedPolicy)}`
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

                      {/* Policy Description (if available) */}
                      {selectedPolicy.currentVersion?.body?.trim() ? (
                        <section className="ep-description-section" aria-label="Policy description">
                          <h3 className="ep-description-title">Policy description</h3>
                          <p className="ep-description-body">
                            {selectedPolicy.currentVersion.body.trim()}
                          </p>
                        </section>
                      ) : null}

                      {/* Uploaded Policy Document (if available) */}
                      {selectedPolicy.currentVersion?.hasFile ? (
                        <div className="ep-drawer-doc-card">
                          <div className="ep-doc-card-head">
                            <div className="ep-doc-card-left">
                              <div className="ep-icon-box is-blue">
                                <FileText size={20} />
                              </div>
                              <div className="ep-doc-card-info">
                                <h3 className="ep-doc-card-title">Document</h3>
                                <p className="ep-doc-card-desc">
                                  {selectedPolicy.currentVersion.fileName || selectedPolicy.title}
                                </p>
                              </div>
                            </div>
                            <button
                              type="button"
                              className="ep-doc-link"
                              disabled={openingDocVersionId === selectedPolicy.currentVersionId}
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
                              {openingDocVersionId === selectedPolicy.currentVersionId ? (
                                <>
                                  <Loader2 size={15} className="ep-spin" />
                                  <span>Opening document…</span>
                                </>
                              ) : (
                                <>
                                  <span>View policy document</span>
                                  <ArrowRight size={15} />
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                      ) : null}

                      {/* Policy Link (if available) */}
                      {selectedPolicy.currentVersion?.externalUrl ? (
                        <div className="ep-drawer-doc-card">
                          <div className="ep-doc-card-head">
                            <div className="ep-doc-card-left">
                              <div className="ep-icon-box is-blue">
                                <ExternalLink size={20} />
                              </div>
                              <div className="ep-doc-card-info">
                                <h3 className="ep-doc-card-title">Policy link</h3>
                                <p className="ep-doc-card-desc">
                                  {selectedPolicy.currentVersion.externalUrl}
                                </p>
                              </div>
                            </div>
                            <a
                              href={selectedPolicy.currentVersion.externalUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="ep-doc-link"
                            >
                              <span>Open policy link</span>
                              <ArrowRight size={15} />
                            </a>
                          </div>
                        </div>
                      ) : null}

                      {/* Acknowledgement Section (Employee only) */}
                      {!isAdminView ? (
                        policyNeedsAck(selectedPolicy, acks, isEmployed) ? (
                          <>
                            <div className="ep-ack-required-card">
                              <div className="ep-ack-required-head">
                                <div className="ep-ack-required-icon-box">
                                  <AlertTriangle size={20} />
                                </div>
                                <div>
                                  <h3 className="ep-ack-required-title">
                                    Acknowledgement Required
                                  </h3>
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
                                <span>I have read and understood {selectedPolicy.title}.</span>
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
                              ack.policyVersionId === selectedPolicy.currentVersionId &&
                              ack.status === "acknowledged",
                          ) ? (
                          <div className="ep-ack-done-card">
                            <div className="ep-ack-done-head">
                              <div className="ep-ack-done-icon-box">
                                <User size={20} />
                              </div>
                              <div>
                                <h3 className="ep-ack-done-title">Acknowledged</h3>
                                <p className="ep-ack-done-desc">
                                  You have acknowledged this policy.
                                </p>
                              </div>
                            </div>
                          </div>
                        ) : selectedPolicy.currentVersion?.requiresAcknowledgement &&
                          !isEmployed ? (
                          <div className="ep-detail-card">
                            <div className="ep-detail-card-head">
                              <div className="ep-icon-box is-slate">
                                <Info size={20} />
                              </div>
                              <div>
                                <h3 className="ep-detail-card-title">Acknowledgement</h3>
                                <p className="ep-detail-card-desc">
                                  Acknowledgement is for employed members. Your admin account is
                                  operator-only, so this action does not apply to you.
                                </p>
                              </div>
                            </div>
                          </div>
                        ) : null
                      ) : null}

                      {/* Policy Rules Configuration Card */}
                      {isAdminView && canConfigure ? (
                        <div className="ep-detail-card">
                          <div className="ep-detail-card-head">
                            <div className="ep-icon-box is-blue">
                              <Shield size={20} />
                            </div>
                            <div>
                              <h3 className="ep-detail-card-title">Policy rules</h3>
                              <p className="ep-detail-card-desc">
                                Configure sign-off requirements, category, and target audience.
                              </p>
                            </div>
                          </div>
                          {!editingRules ? (
                            <div
                              style={{
                                marginTop: "1rem",
                                display: "flex",
                                flexDirection: "column",
                                gap: "0.5rem",
                              }}
                            >
                              <p>
                                <strong>Category:</strong>{" "}
                                {selectedPolicy.category || "Company Policies"}
                              </p>
                              <p>
                                <strong>Mandatory sign-off:</strong>{" "}
                                {selectedPolicy.currentVersion?.requiresAcknowledgement
                                  ? "Required"
                                  : "Optional / Not required"}
                              </p>
                              <p>
                                <strong>Target audience:</strong>{" "}
                                {selectedPolicy.targets?.length
                                  ? selectedPolicy.targets
                                      .map((t) =>
                                        t.targetType === "organization"
                                          ? "Entity-wide"
                                          : `${t.targetType}: ${
                                              options?.departments?.find(
                                                (d) => d.id === t.targetValue,
                                              )?.name || t.targetValue
                                            }`,
                                      )
                                      .join(", ")
                                  : "Entity-wide"}
                              </p>
                              <div style={{ marginTop: "0.5rem" }}>
                                <button
                                  type="button"
                                  className="ep-btn-secondary"
                                  onClick={() => {
                                    void loadOptions();
                                    setEditingRules(true);
                                  }}
                                >
                                  <span>Edit policy rules</span>
                                </button>
                              </div>
                            </div>
                          ) : (
                            <form
                              style={{
                                marginTop: "1rem",
                                display: "flex",
                                flexDirection: "column",
                                gap: "0.75rem",
                              }}
                              onSubmit={(e) => {
                                e.preventDefault();
                                void savePolicyRules();
                              }}
                            >
                              <label className="ep-label">
                                Category
                                <input
                                  type="text"
                                  className="ep-input"
                                  value={ruleCategory}
                                  onChange={(e) => setRuleCategory(e.target.value)}
                                  placeholder="e.g. HR, Security, Operations"
                                />
                              </label>
                              <label
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: "0.5rem",
                                  cursor: "pointer",
                                }}
                              >
                                <input
                                  type="checkbox"
                                  checked={ruleRequiresAck}
                                  onChange={(e) => setRuleRequiresAck(e.target.checked)}
                                />
                                <span>Mandatory sign-off (requires employee acknowledgement)</span>
                              </label>
                              <label className="ep-label">
                                Target audience
                                <Select
                                  aria-label="Target scope"
                                  value={ruleTargetType}
                                  onChange={(nextValue) =>
                                    setRuleTargetType(nextValue as TargetType)
                                  }
                                  options={[
                                    { value: "organization", label: "Entity-wide" },
                                    { value: "department", label: "Department" },
                                  ]}
                                />
                              </label>
                              {ruleTargetType === "department" ? (
                                <label className="ep-label">
                                  Department
                                  <Select
                                    aria-label="Department"
                                    value={ruleTargetValue}
                                    onChange={(nextValue) => setRuleTargetValue(nextValue)}
                                    required
                                    options={[
                                      { value: "", label: "Select department" },
                                      ...(options?.departments ?? []).map((d) => ({
                                        value: d.id,
                                        label: d.name,
                                      })),
                                    ]}
                                  />
                                </label>
                              ) : null}
                              <div style={{ display: "flex", gap: "0.5rem", marginTop: "0.5rem" }}>
                                <button
                                  type="submit"
                                  className="ep-btn-primary"
                                  disabled={savingRules}
                                >
                                  <span>{savingRules ? "Saving…" : "Save rules"}</span>
                                </button>
                                <button
                                  type="button"
                                  className="ep-btn-secondary"
                                  disabled={savingRules}
                                  onClick={() => setEditingRules(false)}
                                >
                                  <span>Cancel</span>
                                </button>
                              </div>
                            </form>
                          )}
                        </div>
                      ) : null}

                      {/* Admin Controls Card */}
                      {isAdminView &&
                      ((selectedPolicy.inheritanceMode === "org_default" &&
                        (canUpload || canConfigure)) ||
                        (canArchive && selectedPolicy.status !== "archived")) ? (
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
                            {(canUpload || canConfigure) && isPureDraft(selectedPolicy) ? (
                              <button
                                type="button"
                                className="ep-btn-secondary"
                                onClick={() => openDraftEditor(selectedPolicy)}
                              >
                                <span>Edit draft</span>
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
                                <span>
                                  {isPureDraft(selectedPolicy) ? "Delete draft" : "Archive policy"}
                                </span>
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
                      {isAdminView &&
                      canUpload &&
                      !isPureDraft(selectedPolicy) &&
                      lifecycleStatus(selectedPolicy) !== "archived" ? (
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
                                  <span
                                    className="ep-file-name"
                                    title={versionForm.file ? versionForm.file.name : undefined}
                                  >
                                    {versionForm.file ? versionForm.file.name : "No file chosen"}
                                  </span>
                                  {versionForm.file ? (
                                    <button
                                      type="button"
                                      className="ep-btn-remove-file"
                                      onClick={() => {
                                        setVersionForm((prev) => ({ ...prev, file: null }));
                                        setVersionFileKey((k) => k + 1);
                                        clearSnackbar();
                                      }}
                                    >
                                      Remove
                                    </button>
                                  ) : null}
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
                      {isAdminView &&
                      selectedPolicy.versions &&
                      selectedPolicy.versions.length > 0 ? (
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
                  </aside>
                </>
              ) : null}

              {/* Add Entity Policy Modal (Screenshot 2) */}
              {isAdminView && showCreatePolicy ? (
                <div
                  className="ep-modal-backdrop"
                  onClick={(e) => {
                    e.stopPropagation();
                    closeCreatePolicyModal();
                  }}
                >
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
                          {editingPolicyId ? "Edit draft policy" : "Add Entity Policy"}
                        </h2>
                        <p className="ep-modal-subtitle">
                          {editingPolicyId
                            ? "Update this draft, or publish it so employees can read it."
                            : "Save a draft for HR, or publish it for employees."}
                        </p>
                      </div>
                      <button
                        type="button"
                        className="ep-modal-close"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          closeCreatePolicyModal();
                        }}
                        aria-label="Close"
                      >
                        <X size={18} />
                      </button>
                    </div>

                    <form
                      className="ep-modal-body"
                      noValidate
                      onSubmit={(event) => {
                        event.preventDefault();
                        void persistPolicy(canUpload ? "publish" : "draft");
                      }}
                    >
                      {modalError ? (
                        <div className="ep-modal-error-banner" role="alert">
                          <AlertTriangle size={18} className="ep-modal-error-icon" />
                          <span className="ep-modal-error-text">{modalError}</span>
                          <button
                            type="button"
                            className="ep-modal-error-dismiss"
                            onClick={() => setModalError(null)}
                            aria-label="Dismiss error"
                          >
                            <X size={14} />
                          </button>
                        </div>
                      ) : null}
                      <PolicyNameField
                        value={policyForm.title}
                        invalid={Boolean(policyFieldErrors.title)}
                        onChange={(title) => {
                          setPolicyForm({ ...policyForm, title });
                          if (policyFieldErrors.title) {
                            setPolicyFieldErrors((current) => ({ ...current, title: false }));
                          }
                        }}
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
                            className={`ep-input${policyFieldErrors.effectiveOn ? " is-invalid" : ""}`}
                            value={policyForm.effectiveOn}
                            aria-invalid={Boolean(policyFieldErrors.effectiveOn)}
                            onChange={(e) => {
                              setPolicyForm({ ...policyForm, effectiveOn: e.target.value });
                              if (policyFieldErrors.effectiveOn) {
                                setPolicyFieldErrors((current) => ({
                                  ...current,
                                  effectiveOn: false,
                                }));
                              }
                            }}
                          />
                          {policyFieldErrors.effectiveOn ? (
                            <p className="field-error-text">
                              Effective date is required to publish.
                            </p>
                          ) : null}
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
                        <label className="ep-label">
                          Upload Document *
                          <span className="ep-label-hint">
                            (Min 1 KB, Max 10 MB — or attach link below)
                          </span>
                        </label>
                        <div
                          className={`ep-doc-upload-box${policyFieldErrors.document ? " is-invalid" : ""}`}
                        >
                          <div className="ep-doc-upload-left">
                            <Paperclip size={18} className="ep-paperclip-icon" />
                            <input
                              id="ep-modal-doc-file"
                              key={`ep-modal-doc-file-${modalFileKey}`}
                              type="file"
                              className="ep-hidden-file-input"
                              accept=".pdf,.docx,.png,.jpg,.jpeg,application/pdf"
                              onChange={(e) => {
                                const file = e.target.files?.[0] ?? null;
                                if (file && (file.size < 1024 || file.size > 10 * 1024 * 1024)) {
                                  setModalError(
                                    `Selected file "${file.name}" is ${
                                      file.size > 10 * 1024 * 1024
                                        ? `${(file.size / (1024 * 1024)).toFixed(1)} MB (exceeds 10 MB limit)`
                                        : "smaller than 1 KB"
                                    }. Please choose a file between 1 KB and 10 MB.`,
                                  );
                                } else {
                                  setModalError(null);
                                }
                                setRemoveExistingDraftFile(false);
                                setPolicyFieldErrors((prev) => ({ ...prev, document: false }));
                                setPolicyForm((prev) => ({
                                  ...prev,
                                  file,
                                }));
                              }}
                            />
                            <label htmlFor="ep-modal-doc-file" className="ep-btn-choose-file">
                              Choose file
                            </label>
                            {(() => {
                              const activeFileName = policyForm.file
                                ? policyForm.file.name
                                : editingPolicyId && editingHasFile && !removeExistingDraftFile
                                  ? editingFileName || "Existing draft document"
                                  : null;
                              return (
                                <>
                                  <span
                                    className="ep-file-name"
                                    title={activeFileName ?? undefined}
                                  >
                                    {activeFileName ?? "No file chosen"}
                                  </span>
                                  {activeFileName ? (
                                    <button
                                      type="button"
                                      className="ep-btn-remove-file"
                                      onClick={() => {
                                        if (policyForm.file) {
                                          setPolicyForm((prev) => ({ ...prev, file: null }));
                                        } else {
                                          setRemoveExistingDraftFile(true);
                                          setEditingHasFile(false);
                                          setEditingFileName(null);
                                        }
                                        setModalFileKey((k) => k + 1);
                                        setModalError(null);
                                        setPolicyFieldErrors((prev) => ({
                                          ...prev,
                                          document: false,
                                        }));
                                      }}
                                    >
                                      Remove
                                    </button>
                                  ) : null}
                                </>
                              );
                            })()}
                          </div>
                          <div className="ep-doc-upload-right">
                            <Info size={14} className="ep-info-icon" />
                            <span>Supported formats: PDF, DOCX, JPG, PNG (Max 10 MB)</span>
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
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            closeCreatePolicyModal();
                          }}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="ep-btn-cancel"
                          disabled={busy}
                          onClick={() => void persistPolicy("draft")}
                        >
                          {busy ? "Saving…" : "Save draft"}
                        </button>
                        {canUpload ? (
                          <button type="submit" className="ep-btn-modal-publish" disabled={busy}>
                            {busy ? "Publishing…" : "Publish"}
                          </button>
                        ) : null}
                      </div>
                    </form>
                  </div>
                </div>
              ) : null}

              {/* Employee Compliance Breakdown Modal */}
              {isAdminView && showComplianceModal && breakdownPolicy ? (
                <div className="ep-modal-backdrop" onClick={closeBreakdownModal}>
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
                          {breakdownPolicy.title}
                          {compliance
                            ? ` • v${compliance.version.versionLabel} • ${compliance.summary.percent}% compliance (${compliance.summary.acknowledged} of ${compliance.summary.applicable})`
                            : " • Loading report…"}
                        </p>
                      </div>
                      <button
                        type="button"
                        className="ep-modal-close"
                        onClick={closeBreakdownModal}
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
                          onClick={() => {
                            if (complianceStatusFilter !== "all") {
                              setLoadingCompliance(true);
                              setComplianceStatusFilter("all");
                              setCompliancePage(1);
                            }
                          }}
                        >
                          All ({compliance?.summary.applicable ?? 0})
                        </button>
                        <button
                          type="button"
                          className={`ep-pill-btn ${complianceStatusFilter === "acknowledged" ? "is-active" : ""}`}
                          onClick={() => {
                            if (complianceStatusFilter !== "acknowledged") {
                              setLoadingCompliance(true);
                              setComplianceStatusFilter("acknowledged");
                              setCompliancePage(1);
                            }
                          }}
                        >
                          Acknowledged ({compliance?.summary.acknowledged ?? 0})
                        </button>
                        <button
                          type="button"
                          className={`ep-pill-btn ${complianceStatusFilter === "pending" ? "is-active" : ""}`}
                          onClick={() => {
                            if (complianceStatusFilter !== "pending") {
                              setLoadingCompliance(true);
                              setComplianceStatusFilter("pending");
                              setCompliancePage(1);
                            }
                          }}
                        >
                          Pending ({compliance?.summary.pending ?? 0})
                        </button>
                      </div>
                      <SearchField
                        containerClassName="ep-compliance-search-wrap"

                        type="search"
                        className="ep-search-input"
                        placeholder="Search employees…"
                        value={complianceSearch}
                        onChange={(e) => setComplianceSearch(e.target.value)}

                        aria-label="Search employees"
                      />
                    </div>

                    <div className="ep-compliance-table-container" data-paginated-table>
                      {loadingCompliance ? (
                        <div className="ep-compliance-loading-box">
                          <Loader2
                            className="ep-spin"
                            size={28}
                            style={{ color: "var(--primary)" }}
                          />
                          <span>Loading employee compliance data…</span>
                        </div>
                      ) : !compliance?.rows.length ? (
                        <div className="ep-compliance-empty-box">
                          <p>No employees match your search or filter.</p>
                        </div>
                      ) : (
                        <table className="ep-compliance-table">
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
                                <td>
                                  <strong>{row.name}</strong>
                                </td>
                                <td>{row.email}</td>
                                <td>
                                  <span
                                    className={`ep-status-pill ${
                                      row.status === "acknowledged" ? "is-published" : "is-pending"
                                    }`}
                                  >
                                    {row.status === "acknowledged" ? "Acknowledged" : "Pending"}
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>

                    {loadingCompliance ||
                    !compliance?.pagination ||
                    compliance.pagination.total === 0 ? (
                      <footer className="la-table-foot">
                        <span className="la-table-foot-info">
                          {loadingCompliance ? "Loading employees…" : "0 employees"}
                        </span>
                      </footer>
                    ) : (
                      <TablePagination
                        page={compliance.pagination.page}
                        pageSize={compliance.pagination.pageSize}
                        totalItems={compliance.pagination.total}
                        totalPages={compliance.pagination.totalPages}
                        onPageChange={(next) => {
                          setLoadingCompliance(true);
                          setCompliancePage(next);
                        }}
                        itemLabel="employees"
                      />
                    )}

                    <div className="ep-modal-actions ep-compliance-modal-actions">
                      <div className="ep-compliance-modal-left-actions">
                        {canRemind &&
                        compliance &&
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
                        {canExport && compliance ? (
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
                        onClick={closeBreakdownModal}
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
                                    disabled={openingDocVersionId === item.policy.currentVersionId}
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
                                    {openingDocVersionId === item.policy.currentVersionId ? (
                                      <>
                                        <Loader2 size={14} className="ep-spin" />
                                        <span>Opening…</span>
                                      </>
                                    ) : (
                                      <>
                                        <FileText size={14} />
                                        <span>View document</span>
                                      </>
                                    )}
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
            <div className="announcement-management-page">
              <section
                className="ep-stats-grid announcement-admin-summary"
                aria-label="Announcement summary"
              >
                <article className="ep-stat-card">
                  <div className="announcement-admin-stat-heading">
                    <span className="ep-stat-label">Total announcements</span>
                    <Megaphone size={18} aria-hidden="true" />
                  </div>
                  <span className="ep-stat-val">{announcementCounts.total}</span>
                </article>
                <article className="ep-stat-card">
                  <div className="announcement-admin-stat-heading">
                    <span className="ep-stat-label">Published</span>
                    <Send size={18} aria-hidden="true" />
                  </div>
                  <span className="ep-stat-val">{announcementCounts.published}</span>
                </article>
                <article className="ep-stat-card">
                  <div className="announcement-admin-stat-heading">
                    <span className="ep-stat-label">Scheduled</span>
                    <CalendarClock size={18} aria-hidden="true" />
                  </div>
                  <span className="ep-stat-val">{announcementCounts.scheduled}</span>
                </article>
                <article className="ep-stat-card">
                  <div className="announcement-admin-stat-heading">
                    <span className="ep-stat-label">Drafts</span>
                    <FileText size={18} aria-hidden="true" />
                  </div>
                  <span className="ep-stat-val">{announcementCounts.drafts}</span>
                </article>
              </section>

              <div
                className="announcement-admin-tabs"
                role="tablist"
                aria-label="Filter announcements by status"
              >
                {ANNOUNCEMENT_FILTERS.map((filter) => (
                  <button
                    key={filter.id}
                    type="button"
                    role="tab"
                    aria-selected={announcementStatusFilter === filter.id}
                    className={`announcement-admin-tab${announcementStatusFilter === filter.id ? " is-active" : ""}`}
                    onClick={() => {
                      setAnnouncementStatusFilter(filter.id);
                      setAnnouncementPage(1);
                    }}
                  >
                    {filter.label}
                  </button>
                ))}
              </div>

              <div className="ep-table-card announcement-admin-table-card">
                <div className="ep-table-toolbar announcement-admin-toolbar">
                  <SearchField
                    containerClassName="ep-search-wrap"
                    type="search"
                    className="ep-search-input"
                    placeholder="Search announcements..."
                    value={announcementSearch}
                    onChange={(event) => {
                      setAnnouncementSearch(event.target.value);
                      setAnnouncementPage(1);
                    }}
                    aria-label="Search announcements"
                  />
                  {canCreateAnnouncement ? (
                    <button
                      type="button"
                      className="ep-btn-add announcement-admin-create-trigger"
                      onClick={startNewAnnouncement}
                    >
                      <Plus size={16} />
                      <span>Create Announcement</span>
                    </button>
                  ) : null}
                </div>

                {announcementLoadError ? (
                  <div className="announcement-admin-error" role="alert">
                    <span>{announcementLoadError}</span>
                    <button
                      type="button"
                      className="text-btn"
                      onClick={() => void loadAnnouncements()}
                    >
                      Retry
                    </button>
                  </div>
                ) : null}

                <div className={`ep-table-wrap${announcementLoading ? " is-loading" : ""}`}>
                  <table className="ep-table announcement-admin-table">
                    <thead>
                      <tr>
                        <th scope="col">Announcement</th>
                        <th scope="col">Audience</th>
                        <th scope="col">Publish date</th>
                        <th scope="col">Status</th>
                        <th scope="col">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {announcementLoading && announcements.length === 0 ? (
                        <tr>
                          <td className="ep-td-empty" colSpan={5}>
                            <LoadingMark label="Loading announcements" />
                          </td>
                        </tr>
                      ) : null}
                      {!announcementLoading &&
                      announcementLoadError &&
                      announcements.length === 0 ? (
                        <tr>
                          <td className="ep-td-empty" colSpan={5}>
                            Announcements could not be loaded.
                          </td>
                        </tr>
                      ) : null}
                      {!announcementLoading &&
                      !announcementLoadError &&
                      filteredAnnouncements.length === 0 ? (
                        <tr>
                          <td className="ep-td-empty" colSpan={5}>
                            <div className="announcement-admin-empty">
                              <span className="announcement-admin-empty-icon">
                                <Megaphone size={22} aria-hidden="true" />
                              </span>
                              <strong>
                                {announcements.length
                                  ? "No matching announcements"
                                  : "No announcements yet"}
                              </strong>
                              <span>
                                {announcements.length
                                  ? "Try another search or status filter."
                                  : "Create your first announcement to share updates with employees."}
                              </span>
                            </div>
                          </td>
                        </tr>
                      ) : null}
                      {visibleAnnouncements.map((row) => {
                        const expired = isAnnouncementExpired(row, announcementNow);
                        const status = expired ? "expired" : row.status;
                        const publishDate = row.scheduledFor ?? row.publishedAt;
                        const actions = [
                          { kind: "view" as const, onSelect: () => void openAnnouncement(row) },
                          ...(canEditAnnouncement && ["draft", "scheduled"].includes(row.status)
                            ? [
                                {
                                  kind: "edit" as const,
                                  onSelect: () => void editAnnouncement(row),
                                },
                              ]
                            : []),
                          ...(canEditAnnouncement && row.status !== "archived"
                            ? [
                                {
                                  kind: "deactivate" as const,
                                  label: "Archive",
                                  onSelect: () => setPendingAnnouncementArchive(row),
                                },
                              ]
                            : []),
                          ...(canDeleteAnnouncement
                            ? [
                                {
                                  kind: "delete" as const,
                                  onSelect: () => setPendingAnnouncementDelete(row),
                                },
                              ]
                            : []),
                        ];
                        return (
                          <tr
                            key={row.id}
                            className="ep-table-row is-clickable"
                            tabIndex={0}
                            aria-label={`View ${row.title || "Untitled draft"}`}
                            onClick={() => void openAnnouncement(row)}
                            onKeyDown={(event) => {
                              if (event.target !== event.currentTarget) return;
                              if (event.key === "Enter" || event.key === " ") {
                                event.preventDefault();
                                void openAnnouncement(row);
                              }
                            }}
                          >
                            <td>
                              <div className="announcement-admin-title-cell">
                                <strong>{row.title || "Untitled draft"}</strong>
                              </div>
                            </td>
                            <td>{getAnnouncementAudienceLabel(row)}</td>
                            <td className="ep-date-text">
                              {publishDate ? new Date(publishDate).toLocaleDateString() : "?"}
                            </td>
                            <td>
                              <span
                                className={`ep-lifecycle-pill announcement-admin-status is-${status}`}
                              >
                                {status.charAt(0).toUpperCase() + status.slice(1)}
                              </span>
                            </td>
                            <td
                              className="ep-td-action"
                              onClick={(event) => event.stopPropagation()}
                            >
                              <RowActions items={actions} subject={row.title || "announcement"} />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {filteredAnnouncements.length > 0 ? (
                  <TablePagination
                    page={safeAnnouncementPage}
                    pageSize={announcementPageSize}
                    totalItems={filteredAnnouncements.length}
                    totalPages={announcementPageCount}
                    onPageChange={setAnnouncementPage}
                    itemLabel="announcements"
                  />
                ) : (
                  <div className="announcement-admin-table-summary">
                    Showing 0 of 0 announcements
                  </div>
                )}
              </div>
            </div>
          ) : null}
        </div>
      </section>

      <FormModal
        open={showAnnouncementModal}
        title={editingAnnouncementId ? "Edit announcement" : "Create announcement"}
        description="Share an update with the selected audience."
        icon={<Megaphone size={18} aria-hidden="true" />}
        className="announcement-admin-create-modal"
        busy={busy}
        portal
        footerActions={
          canCreateAnnouncement || (editingAnnouncementId && canEditAnnouncement) ? (
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() =>
                void saveAnnouncement("draft").catch((err) =>
                  showError(mapError(err, "Could not save draft.")),
                )
              }
            >
              Save as Draft
            </Button>
          ) : null
        }
        submitLabel={
          announcementForm.scheduledFor
            ? "Schedule announcement"
            : editingAnnouncementId
              ? "Save changes"
              : "Publish announcement"
        }
        onClose={closeAnnouncementModal}
        onSubmit={() =>
          saveAnnouncement("publish").catch((err) =>
            showError(mapError(err, "Could not save announcement.")),
          )
        }
      >
        <div className="announcement-admin-form-fields">
          <label className="ep-form-field">
            <span className="ep-label">Title</span>
            <input
              className="ep-input announcement-admin-title-input"
              value={announcementForm.title}
              onChange={(event) =>
                setAnnouncementForm({ ...announcementForm, title: event.target.value })
              }
              maxLength={191}
              placeholder="Announcement title"
              required
            />
          </label>
          <label className="ep-form-field">
            <span className="ep-label">Body</span>
            <textarea
              className="ep-input announcement-admin-content-input"
              value={announcementForm.content}
              onChange={(event) =>
                setAnnouncementForm({ ...announcementForm, content: event.target.value })
              }
              rows={5}
              placeholder="Write the announcement..."
              required
            />
          </label>
          <div className="ep-form-field announcement-admin-image-field">
            <span className="ep-label">Image attachment (optional)</span>
            {announcementImageFile && announcementImagePreviewUrl ? (
              <div className="announcement-admin-image-card">
                <div className="announcement-admin-image-card-head">
                  <span className="announcement-admin-image-icon" aria-hidden="true">
                    <ImageIcon size={16} />
                  </span>
                  <div className="announcement-admin-image-meta">
                    <strong>{announcementImageFile.name}</strong>
                    <small>{formatImageSize(announcementImageFile.size)}</small>
                  </div>
                  <button
                    type="button"
                    className="workspace-icon-btn announcement-admin-image-remove"
                    aria-label="Remove image"
                    title="Remove image"
                    onClick={() => setAnnouncementImageFile(null)}
                  >
                    <Trash2 size={15} aria-hidden="true" />
                  </button>
                </div>
                <div className="announcement-inline-image-wrap">
                  <img
                    src={announcementImagePreviewUrl}
                    alt={announcementForm.title || announcementImageFile.name}
                    className="announcement-inline-image"
                  />
                </div>
              </div>
            ) : editingAnnouncementId &&
              editingAnnouncementHasImage &&
              !removeExistingAnnouncementImage ? (
              <div className="announcement-admin-image-card">
                <div className="announcement-admin-image-card-head">
                  <span className="announcement-admin-image-icon" aria-hidden="true">
                    <ImageIcon size={16} />
                  </span>
                  <div className="announcement-admin-image-meta">
                    <strong>{editingAnnouncementImageName || "Attached image"}</strong>
                    {editingAnnouncementImageSize ? (
                      <small>{formatImageSize(editingAnnouncementImageSize)}</small>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    className="workspace-icon-btn announcement-admin-image-remove"
                    aria-label="Remove image"
                    title="Remove image"
                    onClick={() => setRemoveExistingAnnouncementImage(true)}
                  >
                    <Trash2 size={15} aria-hidden="true" />
                  </button>
                </div>
                <AnnouncementImage
                  announcementId={editingAnnouncementId}
                  alt={
                    announcementForm.title || editingAnnouncementImageName || "Announcement image"
                  }
                />
              </div>
            ) : (
              <FilePicker
                accept={ANNOUNCEMENT_IMAGE_ACCEPT}
                file={announcementImageFile}
                onChange={handleAnnouncementImagePick}
                label="Upload image"
                hint="JPG, PNG or WebP up to 10 MB"
                disabled={busy}
              />
            )}
            <p className="field-help announcement-admin-image-help">
              Supported formats: JPG, PNG and WebP. Image attachment is optional.
            </p>
          </div>
          {canTargetAnnouncement ? (
            <>
              <label className="ep-form-field">
                <span className="ep-label">Target audience</span>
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
                <label className="ep-form-field">
                  <span className="ep-label">Department</span>
                  <Select
                    value={announcementForm.targetValue}
                    onChange={(value) =>
                      setAnnouncementForm({ ...announcementForm, targetValue: value })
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
                <label className="ep-form-field">
                  <span className="ep-label">Job role</span>
                  <Select
                    value={announcementForm.targetValue}
                    onChange={(value) =>
                      setAnnouncementForm({ ...announcementForm, targetValue: value })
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
                <label className="ep-form-field">
                  <span className="ep-label">Location</span>
                  <input
                    className="ep-input"
                    value={announcementForm.targetValue}
                    onChange={(event) =>
                      setAnnouncementForm({ ...announcementForm, targetValue: event.target.value })
                    }
                    maxLength={191}
                    placeholder="Location"
                    required
                  />
                </label>
              ) : null}
            </>
          ) : null}
          {canScheduleAnnouncement ? (
            <label className="ep-form-field">
              <span className="ep-label">Schedule publish (optional)</span>
              <input
                className="ep-input"
                type="datetime-local"
                value={announcementForm.scheduledFor}
                onChange={(event) =>
                  setAnnouncementForm({ ...announcementForm, scheduledFor: event.target.value })
                }
              />
            </label>
          ) : null}
          <div className="ep-form-field">
            <label className="ep-label" htmlFor="announcement-expiry-select">
              Announcement expiry{" "}
              <span className="req" aria-hidden="true">
                *
              </span>
            </label>
            <Select
              id="announcement-expiry-select"
              value={announcementForm.expiryDuration}
              onChange={(value) =>
                setAnnouncementForm((prev) => ({
                  ...prev,
                  expiryDuration: value,
                  ...(value !== "custom" ? { expiryDate: "", expiryTime: "" } : {}),
                }))
              }
              options={EXPIRY_DURATION_OPTIONS.map((opt) => ({
                value: opt.value,
                label: opt.label,
              }))}
              placeholder="Select expiry duration"
              required={!editingAnnouncementId || Boolean(announcementForm.expiryDuration)}
              matchTrigger
            />
            {announcementForm.expiryDuration === "custom" ? (
              <div className="announcement-expiry-custom-grid">
                <label className="ep-form-field">
                  <span className="ep-label">
                    Expiry date{" "}
                    <span className="req" aria-hidden="true">
                      *
                    </span>
                  </span>
                  <input
                    className="ep-input"
                    type="date"
                    value={announcementForm.expiryDate}
                    onChange={(event) =>
                      setAnnouncementForm({
                        ...announcementForm,
                        expiryDate: event.target.value,
                      })
                    }
                    required
                  />
                </label>
                <label className="ep-form-field">
                  <span className="ep-label">
                    Expiry time{" "}
                    <span className="req" aria-hidden="true">
                      *
                    </span>
                  </span>
                  <input
                    className="ep-input"
                    type="time"
                    value={announcementForm.expiryTime}
                    onChange={(event) =>
                      setAnnouncementForm({
                        ...announcementForm,
                        expiryTime: event.target.value,
                      })
                    }
                    required
                  />
                </label>
              </div>
            ) : null}
            <p className="announcement-expiry-helper">
              <Info size={14} aria-hidden />
              <span>{expiryHelperText(announcementForm.expiryDuration)}</span>
            </p>
          </div>
        </div>
      </FormModal>

      <FormModal
        open={announcementDetailsOpen && Boolean(selectedAnnouncement)}
        title="Announcement Details"
        className="announcement-admin-create-modal announcement-admin-detail-modal"
        hideCancel
        hideSubmitButton
        portal
        footerActions={
          <>
            {selectedAnnouncement?.status === "published" && canEditAnnouncement ? (
              <Button
                type="button"
                variant="ghost"
                onClick={() =>
                  selectedAnnouncement && void unpublishAnnouncement(selectedAnnouncement.id)
                }
              >
                Unpublish
              </Button>
            ) : selectedAnnouncement?.status !== "published" && canDeleteAnnouncement ? (
              <Button
                type="button"
                variant="ghost"
                onClick={() =>
                  selectedAnnouncement && void recallAnnouncement(selectedAnnouncement.id)
                }
              >
                Recall
              </Button>
            ) : null}
            <Button type="button" onClick={closeAnnouncementDetails}>
              Close
            </Button>
          </>
        }
        onClose={closeAnnouncementDetails}
        onSubmit={closeAnnouncementDetails}
      >
        {selectedAnnouncement ? (
          <div className="announcement-admin-detail-fields">
            <div className="announcement-admin-detail-title-row">
              <h3>{selectedAnnouncement.title || "Untitled draft"}</h3>
              <span
                className={`ep-lifecycle-pill announcement-admin-status is-${isAnnouncementExpired(selectedAnnouncement, announcementNow) ? "expired" : selectedAnnouncement.status}`}
              >
                {isAnnouncementExpired(selectedAnnouncement, announcementNow)
                  ? "Expired"
                  : selectedAnnouncement.status.charAt(0).toUpperCase() +
                    selectedAnnouncement.status.slice(1)}
              </span>
            </div>
            <section className="announcement-admin-detail-section">
              <div className="announcement-admin-detail-content">
                {selectedAnnouncement.content
                  .split(/\r?\n(?:[ \t]*\r?\n)+/)
                  .map((paragraph, index) => (
                    <p className="announcement-admin-detail-paragraph" key={index}>
                      {paragraph}
                    </p>
                  ))}
              </div>
              {selectedAnnouncement.hasImage ? (
                <AnnouncementImage
                  announcementId={selectedAnnouncement.id}
                  alt={selectedAnnouncement.title || "Announcement image"}
                />
              ) : null}
            </section>
            <dl className="announcement-admin-detail-meta">
              <div>
                <dt>Target audience</dt>
                <dd>{getAnnouncementAudienceLabel(selectedAnnouncement)}</dd>
              </div>
              <div>
                <dt>Published on</dt>
                <dd>
                  {formatAckDateTime(
                    selectedAnnouncement.publishedAt ?? selectedAnnouncement.scheduledFor,
                  ).replace(/^on\s+/, "") || "—"}
                </dd>
              </div>
            </dl>
            {announcementStatsStatus !== "idle" ? (
              <section className="announcement-admin-detail-stats" aria-live="polite">
                {announcementStatsStatus === "loaded" && announcementStats ? (
                  <>
                    <div className="announcement-admin-detail-stats-summary">
                      <span>
                        Read by {announcementStats.reads} of {announcementStats.audience} employees
                      </span>
                      <strong>{announcementStats.readPercent}%</strong>
                    </div>
                    <progress
                      className="announcement-admin-detail-progress"
                      value={Math.min(announcementStats.reads, announcementStats.audience)}
                      max={Math.max(announcementStats.audience, 1)}
                      aria-label={`${announcementStats.readPercent}% of employees have read this announcement`}
                    />
                    <p>
                      {Math.max(0, announcementStats.audience - announcementStats.reads)} employees
                      yet to read
                    </p>
                  </>
                ) : announcementStatsStatus === "loading" ? (
                  <div
                    className="announcement-admin-detail-stats-skeleton"
                    role="status"
                    aria-label="Loading read statistics"
                  >
                    <div className="announcement-admin-detail-stats-summary" aria-hidden="true">
                      <span className="announcement-admin-stats-skeleton-line is-count" />
                      <span className="announcement-admin-stats-skeleton-line is-percent" />
                    </div>
                    <span
                      className="announcement-admin-stats-skeleton-line is-progress"
                      aria-hidden="true"
                    />
                    <span
                      className="announcement-admin-stats-skeleton-line is-pending"
                      aria-hidden="true"
                    />
                  </div>
                ) : (
                  <p className="announcement-admin-detail-stats-error" role="alert">
                    Read statistics could not be loaded.
                  </p>
                )}
              </section>
            ) : null}
          </div>
        ) : null}
      </FormModal>

      {documentPreview ? (
        <PolicyDocumentModal document={documentPreview} onClose={closeDocumentPreview} />
      ) : null}

      {canEditAnnouncement ? (
        <ConfirmDialog
          open={Boolean(pendingAnnouncementArchive)}
          title="Archive announcement?"
          description={
            pendingAnnouncementArchive
              ? `“${pendingAnnouncementArchive.title || "Untitled announcement"}” will be archived and removed from the active employee feed.`
              : undefined
          }
          confirmLabel="Archive announcement"
          danger
          busy={archivingAnnouncement}
          onClose={() => !archivingAnnouncement && setPendingAnnouncementArchive(null)}
          onConfirm={() => void archiveAnnouncement()}
        />
      ) : null}

      {canDeleteAnnouncement ? (
        <ConfirmDialog
          open={Boolean(pendingAnnouncementDelete)}
          title="Delete announcement?"
          description="Are you sure you want to delete this announcement? It will no longer be visible to employees."
          confirmLabel="Delete"
          cancelLabel="Cancel"
          danger
          busy={deletingAnnouncement}
          onClose={() => !deletingAnnouncement && setPendingAnnouncementDelete(null)}
          onConfirm={() => void deleteAnnouncement()}
        />
      ) : null}

      {isAdminView ? (
        <ConfirmDialog
          open={Boolean(pendingDeletePolicy)}
          title={
            pendingDeletePolicy && isPureDraft(pendingDeletePolicy)
              ? "Delete draft?"
              : "Archive policy?"
          }
          description={
            pendingDeletePolicy
              ? isPureDraft(pendingDeletePolicy)
                ? `"${pendingDeletePolicy.title}" will be deleted. Employees never see drafts.`
                : `"${pendingDeletePolicy.title}" will leave the active policies. Employees cannot acknowledge it as a current policy. Previous acknowledgements stay on record, and HR can still open it.`
              : undefined
          }
          confirmLabel={
            pendingDeletePolicy && isPureDraft(pendingDeletePolicy)
              ? "Delete draft"
              : "Archive policy"
          }
          danger
          busy={deletingPolicy}
          onClose={() => !deletingPolicy && setPendingDeletePolicy(null)}
          onConfirm={() => void deletePolicy()}
        />
      ) : null}
    </div>
  );
}

function PolicyNameField({
  value,
  onChange,
  invalid = false,
}: {
  value: string;
  onChange: (next: string) => void;
  invalid?: boolean;
}) {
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
        className={`ep-input${invalid ? " is-invalid" : ""}`}
        placeholder="e.g. Leave & Attendance Policy"
        value={value}
        aria-invalid={invalid}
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
      {invalid ? <p className="field-error-text">Policy name is required.</p> : null}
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
