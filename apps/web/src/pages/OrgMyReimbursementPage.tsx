import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  CloudUpload,
  Download,
  FileText,
  History,
  Paperclip,
  Search,
  X,
} from "lucide-react";
import { api, getToken } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { activeMembership, readUser } from "../lib/auth";
import {
  badgeClass,
  bucketFor,
  cardTotal,
  filterClaims,
  listAmount,
  previewKind,
  type ReimbursementBucket,
} from "../lib/my-reimbursement";
import { readStoredOrganizationId } from "../lib/org-routes";
import ConfirmDialog from "../ui/ConfirmDialog";
import LoadingMark from "../ui/LoadingMark";
import Select from "../ui/Select";
import { useResponsivePageSize } from "../lib/useResponsivePageSize";

type Category = {
  id: string;
  name: string;
  status: string;
  receiptRequired: boolean;
  policyLimit: string | null;
  limitType?: string | null;
};

type ClaimEvent = {
  id: string;
  action: string;
  fromStatus: string | null;
  toStatus: string | null;
  comment: string | null;
  createdAt: string;
  actorName?: string | null;
  actorRole?: string | null;
};

type Attachment = { id: string; fileName: string; mimeType: string; fileSize: number };

type Claim = {
  id: string;
  status: string;
  expenseDate: string;
  description: string;
  title?: string;
  currency: string;
  amountClaimed: string;
  amountApproved: string | null;
  hasReceipt: boolean;
  receiptFileName: string | null;
  attachments?: Attachment[];
  reviewerComment: string | null;
  submittedAt?: string | null;
  paidAt?: string | null;
  createdAt?: string;
  categoryId?: string | null;
  category?: { id?: string; name: string; receiptRequired: boolean };
  events?: ClaimEvent[];
};

type Bucket = ReimbursementBucket;

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const FILE_EXTENSIONS = [".jpg", ".jpeg", ".png", ".pdf"];

const PaidIcon = ({ size = 18, strokeWidth = 2.2 }: { size?: number; strokeWidth?: number }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 28 28"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <path
      d="M22.1667 8.16667V4.66667C22.1667 4.35725 22.0438 4.0605 21.825 3.84171C21.6062 3.62292 21.3094 3.5 21 3.5H5.83333C5.21449 3.5 4.621 3.74583 4.18342 4.18342C3.74583 4.621 3.5 5.21449 3.5 5.83333M22.1667 8.16667H5.83333C5.21449 8.16667 4.621 7.92083 4.18342 7.48325C3.74583 7.04566 3.5 6.45217 3.5 5.83333M22.1667 8.16667H23.3333C23.6428 8.16667 23.9395 8.28958 24.1583 8.50838C24.3771 8.72717 24.5 9.02391 24.5 9.33333V14M3.5 5.83333V22.1667C3.5 22.7855 3.74583 23.379 4.18342 23.8166C4.621 24.2542 5.21449 24.5 5.83333 24.5H23.3333C23.6428 24.5 23.9395 24.3771 24.1583 24.1583C24.3771 23.9395 24.5 23.6428 24.5 23.3333V18.6667M24.5 14H21C20.3812 14 19.7877 14.2458 19.3501 14.6834C18.9125 15.121 18.6667 15.7145 18.6667 16.3333C18.6667 16.9522 18.9125 17.5457 19.3501 17.9832C19.7877 18.4208 20.3812 18.6667 21 18.6667H24.5M24.5 14C24.8094 14 25.1062 14.1229 25.325 14.3417C25.5438 14.5605 25.6667 14.8572 25.6667 15.1667V17.5C25.6667 17.8094 25.5438 18.1062 25.325 18.325C25.1062 18.5437 24.8094 18.6667 24.5 18.6667"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      stroke="currentColor"
    />
  </svg>
);

const BUCKETS: Array<{
  id: Bucket;
  label: string;
  title: string;
  subtitle: string;
  icon: ComponentType<{ size?: number; strokeWidth?: number }>;
}> = [
  {
    id: "pending",
    label: "Pending",
    title: "Pending Reimbursements",
    subtitle: "Showing reimbursement requests awaiting approval.",
    icon: Clock,
  },
  {
    id: "approved",
    label: "Approved",
    title: "Approved Reimbursements",
    subtitle: "Showing approved reimbursement requests.",
    icon: Check,
  },
  {
    id: "paid",
    label: "Paid",
    title: "Paid Reimbursements",
    subtitle: "Showing paid reimbursements.",
    icon: PaidIcon,
  },
  {
    id: "rejected",
    label: "Rejected",
    title: "Rejected Reimbursements",
    subtitle: "Showing rejected reimbursement requests.",
    icon: X,
  },
];

const STATUS_LABELS: Record<string, string> = {
  draft: "Draft",
  submitted: "Pending",
  under_review: "Under review",
  partially_approved: "Partially approved",
  approved: "Approved",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
  ready_for_payout: "Ready for payout",
  queued_for_payroll: "Queued for payroll",
  paid: "Paid",
  payment_failed: "Payment failed",
};

const statusLabel = (status: string) => STATUS_LABELS[status] ?? status.replace(/_/g, " ");

const formatMoney = (value: string | number | null | undefined, currency = "INR") => {
  if (value === null || value === undefined || value === "") return "—";
  const amount = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(amount)) return "—";
  return amount.toLocaleString(currency.toUpperCase() === "INR" ? "en-IN" : undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
};

const localDateString = (date = new Date()) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

const formatDMY = (iso: string | null | undefined) => {
  if (!iso) return "—";
  const clean = iso.includes("T") ? iso.slice(0, 10) : iso;
  const [year, month, day] = clean.split("-");
  if (!year || !month || !day) return iso;
  return `${day}/${month}/${year}`;
};

const formatStamp = (iso: string | null | undefined) => {
  if (!iso) return "—";
  if (!iso.includes("T")) return formatDMY(iso);
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `${day}/${month}/${date.getFullYear()}`;
};

const formatFileSize = (bytes: number) => {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const parseAmount = (raw: string): number | null => {
  const trimmed = raw.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  const amount = Number(trimmed);
  return amount > 0 ? amount : null;
};

const attachmentsOf = (claim: Claim): Attachment[] => {
  if (claim.attachments?.length) return claim.attachments;
  if (!claim.hasReceipt) return [];
  return [
    {
      id: "legacy",
      fileName: claim.receiptFileName || "Receipt",
      mimeType: "application/octet-stream",
      fileSize: 0,
    },
  ];
};

const lastEvent = (claim: Claim, match: (event: ClaimEvent) => boolean) => {
  const events = claim.events ?? [];
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event && match(event)) return event;
  }
  return null;
};

const isApprovedEvent = (event: ClaimEvent) =>
  event.action === "approve" ||
  event.action === "partial_approve" ||
  event.action === "finance_approve" ||
  event.toStatus === "approved" ||
  event.toStatus === "partially_approved" ||
  event.toStatus === "ready_for_payout";

const isRejectedEvent = (event: ClaimEvent) =>
  event.action === "reject" || event.toStatus === "rejected";

const authHeaders = () => {
  const headers = new Headers();
  const token = getToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const organizationId = readStoredOrganizationId();
  if (organizationId) headers.set("x-organization-id", organizationId);
  return headers;
};

const receiptPath = (claimId: string, attachmentId?: string) =>
  attachmentId && attachmentId !== "legacy"
    ? `/api/org/me/reimbursement-claims/${claimId}/receipts/${attachmentId}`
    : `/api/org/me/reimbursement-claims/${claimId}/receipt`;

export default function OrgMyReimbursementPage() {
  const { showError, showSuccess } = useAppSnackbar();
  const [loading, setLoading] = useState(true);
  const [claims, setClaims] = useState<Claim[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [externalProvider, setExternalProvider] = useState<string | null>(null);
  const [bucket, setBucket] = useState<Bucket | null>(null);
  const [detail, setDetail] = useState<Claim | null>(null);
  const [pendingWithdrawId, setPendingWithdrawId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [page, setPage] = useState(1);
  const tableContainerRef = useRef<HTMLDivElement>(null);
  const pageSize = useResponsivePageSize({
    containerRef: tableContainerRef,
    measureKey: [bucket, claims.length, search, fromDate, toDate].join(":"),
  });
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [preview, setPreview] = useState<{
    url: string;
    name: string;
    mime: string;
    loading?: boolean;
  } | null>(null);
  const [dragDepth, setDragDepth] = useState(0);
  const [saving, setSaving] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pendingDraftId = useRef<string | null>(null);
  const submittingRef = useRef(false);
  const previewTicket = useRef(0);

  const today = localDateString();
  const user = readUser();
  const orgCurrency =
    activeMembership(user)?.organization?.currency ||
    claims.find((claim) => claim.currency)?.currency ||
    "INR";

  const [form, setForm] = useState({
    title: "",
    categoryId: "",
    expenseDate: today,
    description: "",
    amountClaimed: "",
    resubmittedFromId: "" as string,
    editingId: "" as string,
    keepSubmitted: false,
  });
  const [receiptFiles, setReceiptFiles] = useState<File[]>([]);
  const [savedReceipts, setSavedReceipts] = useState<
    Array<{
      claimId: string;
      fileName: string;
      mimeType: string;
      fileSize: number;
      attachmentId?: string;
    }>
  >([]);

  const load = useCallback(async () => {
    try {
      const [claimRes, catRes, settingsRes] = await Promise.all([
        api<{ success: true; data: Claim[] }>("/api/org/me/reimbursement-claims"),
        api<{ success: true; data: Category[] }>(
          "/api/org/payroll/reimbursement-categories?status=active",
        ),
        api<{ success: true; data: { source: string; externalProvider: string | null } }>(
          "/api/org/payroll/reimbursement-categories/settings",
        ),
      ]);
      setClaims(claimRes.data);
      setCategories(catRes.data);
      setExternalProvider(
        settingsRes.data.source === "external" ? settingsRes.data.externalProvider : null,
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not load reimbursements.");
    } finally {
      setLoading(false);
    }
  }, [showError]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setPage(1);
  }, [bucket, search, fromDate, toDate]);

  useEffect(() => {
    if (!detail && !preview) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (preview) {
        closePreview();
        return;
      }
      if (pendingWithdrawId) return;
      setDetail(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [detail, pendingWithdrawId, preview]);

  const blankForm = () => ({
    title: "",
    categoryId: "",
    expenseDate: today,
    description: "",
    amountClaimed: "",
    resubmittedFromId: "",
    editingId: "",
    keepSubmitted: false,
  });

  const resetForm = () => {
    pendingDraftId.current = null;
    setForm(blankForm());
    setReceiptFiles([]);
    setSavedReceipts([]);
    setDragDepth(0);
  };

  const grouped = useMemo(() => {
    const groups: Record<Bucket, Claim[]> = {
      pending: [],
      approved: [],
      paid: [],
      rejected: [],
      held: [],
    };
    for (const claim of claims) groups[bucketFor(claim.status)].push(claim);
    return groups;
  }, [claims]);

  const datesInvalid = Boolean(fromDate && toDate && fromDate > toDate);

  const visibleClaims = useMemo(() => {
    if (!bucket) return [];
    const query = search.trim().toLowerCase();
    return filterClaims(grouped[bucket], {
      query,
      fromDate,
      toDate,
      datesInvalid,
    });
  }, [bucket, grouped, search, fromDate, toDate, datesInvalid]);

  const totalPages = Math.max(1, Math.ceil(visibleClaims.length / pageSize));
  useEffect(() => {
    setPage((current) => Math.min(current, totalPages));
  }, [totalPages]);

  const pageClaims = useMemo(() => {
    const start = (page - 1) * pageSize;
    return visibleClaims.slice(start, start + pageSize);
  }, [visibleClaims, page, pageSize]);

  const selectedCategory = categories.find((category) => category.id === form.categoryId) ?? null;

  const currentMonthCategoryUsage = useMemo(() => {
    if (!selectedCategory || selectedCategory.limitType !== "per_month" || !form.expenseDate) {
      return 0;
    }
    const targetDate = new Date(form.expenseDate);
    if (isNaN(targetDate.getTime())) return 0;
    const targetYear = targetDate.getFullYear();
    const targetMonth = targetDate.getMonth();

    return claims.reduce((acc, c) => {
      if (c.categoryId !== selectedCategory.id) return acc;
      if (
        ![
          "submitted",
          "under_review",
          "approved",
          "partially_approved",
          "ready_for_payout",
          "paid",
        ].includes(c.status)
      ) {
        return acc;
      }
      const d = new Date(c.expenseDate);
      if (isNaN(d.getTime())) return acc;
      if (d.getFullYear() === targetYear && d.getMonth() === targetMonth) {
        return acc + Number(c.amountClaimed || 0);
      }
      return acc;
    }, 0);
  }, [selectedCategory, form.expenseDate, claims]);
  const amountValid = parseAmount(form.amountClaimed) !== null;
  const canSubmitClaim =
    form.title.trim() !== "" ||
    form.categoryId !== "" ||
    form.expenseDate !== today ||
    form.amountClaimed.trim() !== "" ||
    form.description.trim() !== "" ||
    receiptFiles.length > 0 ||
    savedReceipts.length > 0 ||
    form.editingId !== "" ||
    form.resubmittedFromId !== "";
  const activeBucket =
    BUCKETS.find((item) => item.id === bucket) ??
    (bucket === "held"
      ? {
          id: "held" as const,
          title: "Drafts and withdrawn",
          subtitle: "Claims you saved as a draft or withdrew.",
        }
      : null);

  const addFiles = (list: FileList | File[]) => {
    const files = Array.from(list);
    if (!files.length) return;
    if (files.some((file) => file.size > MAX_FILE_BYTES)) {
      showError("Each file must be 5 MB or smaller.");
      return;
    }
    if (
      files.some((file) => !FILE_EXTENSIONS.some((ext) => file.name.toLowerCase().endsWith(ext)))
    ) {
      showError("Receipt must be a JPG, PNG, or PDF file.");
      return;
    }
    const identities = new Set(
      receiptFiles.map((file) => `${file.name}:${file.size}:${file.lastModified}`),
    );
    const savedKeys = new Set(
      savedReceipts.map((receipt) => `${receipt.fileName}:${receipt.fileSize}`),
    );
    const unique: File[] = [];
    for (const file of files) {
      const identity = `${file.name}:${file.size}:${file.lastModified}`;
      if (identities.has(identity) || savedKeys.has(`${file.name}:${file.size}`)) continue;
      identities.add(identity);
      unique.push(file);
    }
    if (unique.length < files.length) showError("That receipt is already attached.");
    if (savedReceipts.length + receiptFiles.length + unique.length > 10) {
      showError("A claim can have up to 10 receipts.");
      return;
    }
    setReceiptFiles((current) => [...current, ...unique]);
  };

  const submitClaim = async (override?: {
    title: string;
    categoryId: string;
    expenseDate: string;
    description: string;
    amountClaimed: string;
    resubmittedFromId: string;
    editingId: string;
    keepSubmitted: boolean;
    submitNow: boolean;
    files: File[];
    savedCount: number;
    removed: Array<{ claimId: string; attachmentId?: string }>;
  }) => {
    if (submittingRef.current || saving) return;
    const source = override ?? {
      title: form.title,
      categoryId: form.categoryId,
      expenseDate: form.expenseDate,
      description: form.description,
      amountClaimed: form.amountClaimed,
      resubmittedFromId: form.resubmittedFromId,
      editingId: form.editingId,
      keepSubmitted: form.keepSubmitted,
      submitNow: true,
      files: receiptFiles,
      savedCount: savedReceipts.length,
      removed: [],
    };
    const category = categories.find((item) => item.id === source.categoryId);
    if (!source.title.trim()) {
      showError("Please enter a title.");
      return;
    }
    if (!source.categoryId || !category) {
      showError("Please select a type of reimbursement.");
      return;
    }
    if (!source.expenseDate) {
      showError("Please select an expense date.");
      return;
    }
    if (source.expenseDate > today) {
      showError("Expense date cannot be in the future.");
      return;
    }
    const amount = parseAmount(source.amountClaimed);
    if (amount === null) {
      showError(
        "Enter a valid amount (positive number with at most 2 decimal places, e.g. 150.50).",
      );
      return;
    }
    if (source.description.trim().length > 500) {
      showError("Description must be 500 characters or fewer.");
      return;
    }
    if (source.savedCount + source.files.length > 10) {
      showError("A claim can have up to 10 receipts.");
      return;
    }
    if (
      source.submitNow &&
      category.receiptRequired &&
      source.savedCount + source.files.length === 0
    ) {
      showError("A receipt is required for this type.");
      return;
    }
    if (source.files.some((file) => file.size > MAX_FILE_BYTES)) {
      showError("Each file must be 5 MB or smaller.");
      return;
    }
    if (
      source.files.some(
        (file) => !FILE_EXTENSIONS.some((ext) => file.name.toLowerCase().endsWith(ext)),
      )
    ) {
      showError("Receipt must be a JPG, PNG, or PDF file.");
      return;
    }

    submittingRef.current = true;
    setSaving(true);
    try {
      const payload = {
        title: source.title.trim(),
        categoryId: source.categoryId,
        expenseDate: source.expenseDate,
        description: source.description.trim(),
        amountClaimed: amount,
        currency: orgCurrency,
        resubmittedFromId: source.resubmittedFromId || null,
        submit: false as const,
      };

      if (source.editingId) {
        await api(`/api/org/me/reimbursement-claims/${source.editingId}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
        for (const receipt of source.removed) {
          const path = receipt.attachmentId
            ? `/api/org/me/reimbursement-claims/${receipt.claimId}/receipts/${receipt.attachmentId}`
            : `/api/org/me/reimbursement-claims/${receipt.claimId}/receipt`;
          await api(path, { method: "DELETE" });
        }
        if (source.files.length) {
          const body = new FormData();
          source.files.forEach((file) => body.append("receipt", file));
          await api(`/api/org/me/reimbursement-claims/${source.editingId}/receipts`, {
            method: "POST",
            body,
          });
        }
        if (source.submitNow) {
          await api(`/api/org/me/reimbursement-claims/${source.editingId}/submit`, {
            method: "POST",
            body: JSON.stringify({}),
          });
        }
        pendingDraftId.current = null;
        showSuccess(
          source.submitNow
            ? "Reimbursement submitted."
            : source.keepSubmitted
              ? "Reimbursement updated."
              : "Draft saved.",
        );
        if (override) setDetail(null);
        else resetForm();
        setBucket(source.submitNow ? "pending" : source.keepSubmitted ? "pending" : "held");
        await load();
        return;
      }

      let draftId = pendingDraftId.current;
      if (!draftId) {
        const created = await api<{ success: true; data: Claim }>(
          "/api/org/me/reimbursement-claims",
          {
            method: "POST",
            body: JSON.stringify({ ...payload, submit: false }),
          },
        );
        draftId = created.data.id;
        pendingDraftId.current = draftId;
      } else {
        await api(`/api/org/me/reimbursement-claims/${draftId}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
      }

      if (source.files.length) {
        const body = new FormData();
        source.files.forEach((file) => body.append("receipt", file));
        await api(`/api/org/me/reimbursement-claims/${draftId}/receipts`, {
          method: "POST",
          body,
        });
      }

      await api(`/api/org/me/reimbursement-claims/${draftId}/submit`, {
        method: "POST",
        body: JSON.stringify({}),
      });

      pendingDraftId.current = null;
      showSuccess("Reimbursement submitted.");
      if (override) setDetail(null);
      else resetForm();
      setBucket("pending");
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not submit reimbursement.");
    } finally {
      submittingRef.current = false;
      setSaving(false);
    }
  };

  const withdraw = async (id: string) => {
    try {
      await api(`/api/org/me/reimbursement-claims/${id}/withdraw`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      showSuccess("Reimbursement withdrawn.");
      setDetail(null);
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not withdraw.");
    }
  };

  const removeSavedReceipt = async (receipt: (typeof savedReceipts)[number]) => {
    const path = receipt.attachmentId
      ? `/api/org/me/reimbursement-claims/${receipt.claimId}/receipts/${receipt.attachmentId}`
      : `/api/org/me/reimbursement-claims/${receipt.claimId}/receipt`;
    try {
      const updated = await api<{ success: true; data: Claim }>(path, { method: "DELETE" });
      setSavedReceipts((current) => current.filter((item) => item !== receipt));
      setClaims((current) =>
        current.map((claim) => (claim.id === receipt.claimId ? updated.data : claim)),
      );
      setDetail((current) => (current?.id === receipt.claimId ? updated.data : current));
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not remove receipt.");
    }
  };

  const downloadAttachment = async (claimId: string, fileName: string, attachmentId?: string) => {
    const key = attachmentId || "legacy";
    setDownloadingId(key);
    try {
      const res = await fetch(receiptPath(claimId, attachmentId), { headers: authHeaders() });
      if (!res.ok) throw new Error("Could not download receipt.");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not download receipt.");
    } finally {
      setDownloadingId(null);
    }
  };

  const submitLabel = saving ? "Submitting…" : "Submit Claim";

  const openPreview = async (
    claimId: string,
    fileName: string,
    attachmentId?: string,
    localFile?: File,
  ) => {
    const ticket = ++previewTicket.current;
    if (localFile) {
      const url = URL.createObjectURL(localFile);
      if (previewTicket.current !== ticket) {
        URL.revokeObjectURL(url);
        return;
      }
      setPreview({
        url,
        name: fileName,
        mime: localFile.type || "application/octet-stream",
      });
      return;
    }
    setPreview({ url: "", name: fileName, mime: "", loading: true });
    try {
      const res = await fetch(receiptPath(claimId, attachmentId), { headers: authHeaders() });
      if (!res.ok) throw new Error("Could not open the file.");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      if (previewTicket.current !== ticket) {
        URL.revokeObjectURL(url);
        return;
      }
      setPreview({
        url,
        name: fileName,
        mime: blob.type || "application/octet-stream",
      });
    } catch (err) {
      if (previewTicket.current !== ticket) return;
      setPreview(null);
      showError(err instanceof Error ? err.message : "Could not open the file.");
    }
  };

  const closePreview = () => {
    previewTicket.current += 1;
    setPreview((current) => {
      if (current?.url) URL.revokeObjectURL(current.url);
      return null;
    });
  };
  const receiptCount = savedReceipts.length + receiptFiles.length;

  if (loading) return <LoadingMark label="Loading reimbursement" />;

  return (
    <div className="myr-page">
      <header className="myr-header">
        <h1>My Reimbursements</h1>
        <p>Track and manage your expense claims</p>
      </header>

      {categories.length === 0 && !externalProvider ? (
        <section className="myr-card myr-empty">
          <span className="myr-empty-icon" aria-hidden="true">
            <FileText size={28} />
          </span>
          <h2>Reimbursement not configured</h2>
          <p>Reimbursement is not configured for your organization yet.</p>
        </section>
      ) : (
        <>
          <div className="myr-stats">
            {BUCKETS.map((item) => {
              const rows = grouped[item.id];
              const total = cardTotal(rows, item.id, orgCurrency);
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`myr-stat is-${item.id}${bucket === item.id ? " is-on" : ""}`}
                  aria-pressed={bucket === item.id}
                  onClick={() => setBucket((current) => (current === item.id ? null : item.id))}
                >
                  <span className={`myr-stat-icon is-${item.id}`} aria-hidden="true">
                    <Icon size={18} strokeWidth={2.2} />
                  </span>
                  <span className="myr-stat-copy">
                    <span className="myr-stat-label">{item.label}</span>
                    <strong>{rows.length}</strong>
                    <span className="myr-stat-amount">{formatMoney(total, orgCurrency)}</span>
                  </span>
                  <span className="myr-stat-go" aria-hidden="true">
                    <ChevronRight size={16} />
                  </span>
                </button>
              );
            })}
          </div>
          {grouped.held.length ? (
            <button
              type="button"
              className={`myr-held${bucket === "held" ? " is-on" : ""}`}
              onClick={() => setBucket((current) => (current === "held" ? null : "held"))}
            >
              Drafts and withdrawn ({grouped.held.length})
            </button>
          ) : null}

          {activeBucket ? (
            <section className="myr-card myr-list-card">
              <div className="myr-list-head">
                <div className="myr-list-copy">
                  <h2>{activeBucket.title}</h2>
                  <p>{activeBucket.subtitle}</p>
                </div>
                <div className="myr-filters">
                  <label className="myr-search">
                    <Search size={16} aria-hidden="true" />
                    <input
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                      placeholder="Search by title or type..."
                      aria-label="Search by title or type"
                    />
                  </label>
                  <label className="myr-range">
                    <span>From</span>
                    <input
                      type="date"
                      aria-label="From"
                      value={fromDate}
                      max={toDate || undefined}
                      onChange={(event) => setFromDate(event.target.value)}
                    />
                  </label>
                  <label className="myr-range">
                    <span>To</span>
                    <input
                      type="date"
                      aria-label="To"
                      value={toDate}
                      min={fromDate || undefined}
                      onChange={(event) => setToDate(event.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    className="myr-clear"
                    onClick={() => {
                      setSearch("");
                      setFromDate("");
                      setToDate("");
                    }}
                  >
                    <History size={15} aria-hidden="true" />
                    Clear all
                  </button>
                </div>
              </div>
              {datesInvalid ? (
                <p className="myr-inline-error">From date must be on or before the to date.</p>
              ) : null}

              {visibleClaims.length === 0 ? (
                <div className="myr-empty myr-empty-inline">
                  <h2>No reimbursements found</h2>
                  <p>
                    {grouped[activeBucket.id].length
                      ? "No claims match your search."
                      : "Nothing in this status yet."}
                  </p>
                </div>
              ) : (
                <>
                  <div ref={tableContainerRef} className="myr-table-wrap">
                    <table className="myr-table">
                      <thead>
                        <tr>
                          <th className="myr-title-cell">Title</th>
                          <th>Expense Date</th>
                          <th>Requested On</th>
                          <th>Type</th>
                          <th>Amount</th>
                          <th>Attachment(s)</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pageClaims.map((row) => (
                          <tr
                            key={row.id}
                            tabIndex={0}
                            onClick={() => setDetail(row)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter" || event.key === " ") {
                                event.preventDefault();
                                setDetail(row);
                              }
                            }}
                          >
                            <td className="myr-title-cell" title={row.title || undefined}>
                              <div className="myr-title-text">{row.title || "—"}</div>
                            </td>
                            <td>{formatDMY(row.expenseDate)}</td>
                            <td>
                              {formatStamp(row.submittedAt || row.createdAt || row.expenseDate)}
                            </td>
                            <td>{row.category?.name ?? "—"}</td>
                            <td className="myr-amount-cell">
                              {formatMoney(listAmount(row, bucket), row.currency || orgCurrency)}
                            </td>
                            <td>
                              <span className="myr-clip">
                                <Paperclip size={15} aria-hidden="true" />
                                {attachmentsOf(row).length}
                              </span>
                            </td>
                            <td>
                              <span className={`myr-badge ${badgeClass(row.status)}`}>
                                {statusLabel(row.status)}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {visibleClaims.length > 0 ? (
                    <div className="myr-pager">
                      <span>
                        Showing {(page - 1) * pageSize + 1}
                        {" – "}
                        {Math.min(page * pageSize, visibleClaims.length)} of {visibleClaims.length}{" "}
                        claims
                      </span>
                      <div className="myr-pager-nav">
                        <button
                          type="button"
                          aria-label="Previous page"
                          disabled={page <= 1}
                          onClick={() => setPage((current) => Math.max(1, current - 1))}
                        >
                          <ChevronLeft size={16} />
                        </button>
                        <button type="button" className="is-current" aria-current="page">
                          {page}
                        </button>
                        <button
                          type="button"
                          aria-label="Next page"
                          disabled={page >= totalPages}
                          onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
                        >
                          <ChevronRight size={16} />
                        </button>
                      </div>
                    </div>
                  ) : null}
                </>
              )}
            </section>
          ) : null}

          {externalProvider ? (
            <section className="myr-card myr-form-card">
              <div className="myr-form-head">
                <h2>Submit through {externalProvider}</h2>
                <p>
                  Your reimbursement provider sends submitted claims to Kaarya. This page is
                  read-only; contact your administrator if a claim is missing.
                </p>
              </div>
            </section>
          ) : !activeBucket ? (
            <section className="myr-card myr-form-card">
              <div className="myr-form-head">
                <h2>Claim a Reimbursement</h2>
                <p>Submit your expense details and supporting documents.</p>
              </div>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!canSubmitClaim) return;
                  void submitClaim();
                }}
              >
                <div className="myr-form-grid">
                  <div className="myr-field">
                    <label className="myr-label" htmlFor="myr-title">
                      Title{" "}
                      <abbr className="myr-req" title="required">
                        *
                      </abbr>
                    </label>
                    <input
                      id="myr-title"
                      value={form.title}
                      maxLength={160}
                      placeholder="Enter a title"
                      onChange={(event) =>
                        setForm((current) => ({ ...current, title: event.target.value }))
                      }
                    />
                  </div>
                  <div className="myr-field">
                    <label className="myr-label" htmlFor="myr-type">
                      Type of reimbursement{" "}
                      <abbr className="myr-req" title="required">
                        *
                      </abbr>
                    </label>
                    <Select
                      id="myr-type"
                      matchTrigger
                      value={form.categoryId}
                      onChange={(value) =>
                        setForm((current) => ({ ...current, categoryId: value }))
                      }
                      placeholder="Select type"
                      options={categories.map((category) => ({
                        value: category.id,
                        label: category.name,
                      }))}
                    />
                  </div>
                  <div className="myr-field">
                    <label className="myr-label" htmlFor="myr-expense-date">
                      Expense date{" "}
                      <abbr className="myr-req" title="required">
                        *
                      </abbr>
                    </label>
                    <input
                      id="myr-expense-date"
                      type="date"
                      value={form.expenseDate}
                      max={today}
                      onChange={(event) =>
                        setForm((current) => ({ ...current, expenseDate: event.target.value }))
                      }
                    />
                  </div>
                  <div className="myr-field">
                    <label className="myr-label" htmlFor="myr-amount">
                      Amount{" "}
                      <abbr className="myr-req" title="required">
                        *
                      </abbr>
                    </label>
                    <input
                      id="myr-amount"
                      inputMode="decimal"
                      value={form.amountClaimed}
                      placeholder="Enter amount"
                      aria-invalid={form.amountClaimed !== "" && !amountValid}
                      onChange={(event) =>
                        setForm((current) => ({ ...current, amountClaimed: event.target.value }))
                      }
                    />
                    {form.amountClaimed !== "" && !amountValid ? (
                      <small className="myr-inline-error">
                        Enter a valid positive amount (e.g. 150.50)
                      </small>
                    ) : null}
                    {selectedCategory?.policyLimit ? (
                      <small className="myr-hint">
                        Policy limit {formatMoney(selectedCategory.policyLimit, orgCurrency)}
                        {selectedCategory.limitType === "per_month" ? (
                          <>
                            {" per month"}
                            {currentMonthCategoryUsage > 0 ? (
                              <>
                                {" ("}
                                {formatMoney(currentMonthCategoryUsage, orgCurrency)} used
                                {Number(selectedCategory.policyLimit) - currentMonthCategoryUsage >
                                0
                                  ? `, ${formatMoney(Math.max(0, Number(selectedCategory.policyLimit) - currentMonthCategoryUsage), orgCurrency)} remaining`
                                  : ", limit reached"}
                                {")"}
                              </>
                            ) : null}
                          </>
                        ) : (
                          " per claim"
                        )}
                      </small>
                    ) : null}
                    {selectedCategory?.receiptRequired ? (
                      <small className="myr-hint">Receipt required</small>
                    ) : null}
                  </div>
                </div>

                <div className="myr-field">
                  <label className="myr-label" htmlFor="myr-description">
                    Description
                  </label>
                  <div className="myr-textarea">
                    <textarea
                      id="myr-description"
                      value={form.description}
                      maxLength={500}
                      placeholder="Enter expense details..."
                      onChange={(event) =>
                        setForm((current) => ({ ...current, description: event.target.value }))
                      }
                    />
                    <span>{form.description.length}/500</span>
                  </div>
                </div>

                <div className="myr-field">
                  <span className="myr-field-label" id="myr-attachments-label">
                    Attachment(s){" "}
                    {selectedCategory?.receiptRequired ? (
                      <abbr className="myr-req" title="required">
                        *
                      </abbr>
                    ) : (
                      <span className="myr-optional">(Optional)</span>
                    )}
                  </span>
                  {savedReceipts.length || receiptFiles.length ? (
                    <ul className="myr-picked">
                      {savedReceipts.map((receipt) => (
                        <li key={receipt.attachmentId ?? "legacy"}>
                          <button
                            type="button"
                            className="myr-file-open"
                            onClick={() =>
                              void openPreview(
                                receipt.claimId,
                                receipt.fileName,
                                receipt.attachmentId,
                              )
                            }
                          >
                            <Paperclip size={14} aria-hidden="true" />
                            <span>
                              <strong>{receipt.fileName}</strong>
                              <small>{formatFileSize(receipt.fileSize)}</small>
                            </span>
                          </button>
                          {!form.keepSubmitted ? (
                            <button
                              type="button"
                              aria-label={`Remove ${receipt.fileName}`}
                              onClick={() => void removeSavedReceipt(receipt)}
                            >
                              <X size={16} />
                            </button>
                          ) : null}
                        </li>
                      ))}
                      {receiptFiles.map((file, index) => (
                        <li key={`${file.name}-${file.lastModified}-${index}`}>
                          <button
                            type="button"
                            className="myr-file-open"
                            onClick={() => void openPreview("", file.name, undefined, file)}
                          >
                            <Paperclip size={14} aria-hidden="true" />
                            <span>
                              <strong>{file.name}</strong>
                              <small>{formatFileSize(file.size)}</small>
                            </span>
                          </button>
                          <button
                            type="button"
                            aria-label={`Remove ${file.name}`}
                            onClick={() =>
                              setReceiptFiles((current) =>
                                current.filter((_, fileIndex) => fileIndex !== index),
                              )
                            }
                          >
                            <X size={16} />
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {receiptCount < 10 ? (
                    <div
                      className={`myr-drop${dragDepth > 0 ? " is-over" : ""}`}
                      role="button"
                      tabIndex={0}
                      aria-labelledby="myr-attachments-label"
                      onClick={(event) => {
                        if (event.target === fileInputRef.current) return;
                        fileInputRef.current?.click();
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          fileInputRef.current?.click();
                        }
                      }}
                      onDragEnter={(event) => {
                        event.preventDefault();
                        setDragDepth((depth) => depth + 1);
                      }}
                      onDragOver={(event) => event.preventDefault()}
                      onDragLeave={(event) => {
                        event.preventDefault();
                        setDragDepth((depth) => Math.max(0, depth - 1));
                      }}
                      onDrop={(event) => {
                        event.preventDefault();
                        setDragDepth(0);
                        addFiles(event.dataTransfer.files);
                      }}
                    >
                      <input
                        ref={fileInputRef}
                        type="file"
                        hidden
                        multiple
                        accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                        onChange={(event) => {
                          addFiles(event.target.files ?? []);
                          event.target.value = "";
                        }}
                      />
                      <span className="myr-drop-icon" aria-hidden="true">
                        <CloudUpload size={16} />
                      </span>
                      <p>
                        Drag and drop files here or <span>browse</span>
                      </p>
                      <small>Supported formats: PDF, JPG, PNG (Max 5 MB each)</small>
                    </div>
                  ) : null}
                </div>

                {canSubmitClaim ? (
                  <div className="myr-form-actions">
                    <button
                      type="button"
                      className="myr-btn myr-btn-ghost"
                      onClick={resetForm}
                      disabled={saving}
                    >
                      Cancel
                    </button>
                    <button type="submit" className="myr-btn myr-btn-primary" disabled={saving}>
                      {submitLabel}
                    </button>
                  </div>
                ) : null}
              </form>
            </section>
          ) : null}
        </>
      )}

      {detail
        ? createPortal(
            <DetailDialog
              claim={detail}
              externalReadOnly={Boolean(externalProvider)}
              currency={orgCurrency}
              categories={categories}
              today={today}
              saving={saving}
              downloadingId={downloadingId}
              onClose={() => setDetail(null)}
              onDownload={(fileName, attachmentId) =>
                void downloadAttachment(detail.id, fileName, attachmentId)
              }
              onPreview={(fileName, attachmentId, localFile) =>
                void openPreview(detail.id, fileName, attachmentId, localFile)
              }
              onSave={(draft) => submitClaim(draft)}
              onWithdraw={() => setPendingWithdrawId(detail.id)}
            />,
            document.body,
          )
        : null}

      <ConfirmDialog
        open={pendingWithdrawId !== null}
        title="Withdraw reimbursement"
        description="This withdraws the claim so it is no longer pending review."
        confirmLabel="Withdraw"
        danger
        onClose={() => setPendingWithdrawId(null)}
        onConfirm={() => {
          const id = pendingWithdrawId;
          setPendingWithdrawId(null);
          if (id) void withdraw(id);
        }}
      />

      {preview
        ? createPortal(
            <div
              className="myr-overlay myr-preview-overlay"
              role="dialog"
              aria-modal="true"
              aria-label={preview.name}
              onClick={closePreview}
            >
              <div className="myr-preview" onClick={(event) => event.stopPropagation()}>
                <header className="myr-dialog-head">
                  <h2>{preview.name}</h2>
                  <button
                    type="button"
                    className="myr-icon-x"
                    aria-label="Close preview"
                    onClick={closePreview}
                  >
                    <X size={18} />
                  </button>
                </header>
                <div className="myr-preview-body">
                  {preview.loading || !preview.url ? (
                    <p>Opening file…</p>
                  ) : previewKind(preview.mime) === "image" ? (
                    <img src={preview.url} alt={preview.name} />
                  ) : previewKind(preview.mime) === "pdf" ? (
                    <iframe title={preview.name} src={preview.url} />
                  ) : (
                    <p>This file cannot be shown here. Use download to open it.</p>
                  )}
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

function DetailDialog({
  claim,
  externalReadOnly,
  currency,
  categories,
  today,
  saving,
  downloadingId,
  onClose,
  onDownload,
  onPreview,
  onSave,
  onWithdraw,
}: {
  claim: Claim;
  externalReadOnly: boolean;
  currency: string;
  categories: Category[];
  today: string;
  saving: boolean;
  downloadingId: string | null;
  onClose: () => void;
  onDownload: (fileName: string, attachmentId?: string) => void;
  onPreview: (fileName: string, attachmentId?: string, localFile?: File) => void;
  onSave: (draft: {
    title: string;
    categoryId: string;
    expenseDate: string;
    description: string;
    amountClaimed: string;
    resubmittedFromId: string;
    editingId: string;
    keepSubmitted: boolean;
    submitNow: boolean;
    files: File[];
    savedCount: number;
    removed: Array<{ claimId: string; attachmentId?: string }>;
  }) => Promise<void>;
  onWithdraw: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [resubmit, setResubmit] = useState(false);
  const [title, setTitle] = useState(claim.title || "");
  const [categoryId, setCategoryId] = useState(claim.categoryId ?? claim.category?.id ?? "");
  const [expenseDate, setExpenseDate] = useState(claim.expenseDate);
  const [description, setDescription] = useState(claim.description);
  const [amount, setAmount] = useState(claim.amountClaimed);
  const [newFiles, setNewFiles] = useState<File[]>([]);
  const [removed, setRemoved] = useState<Array<{ claimId: string; attachmentId?: string }>>([]);
  const [saved, setSaved] = useState(() =>
    attachmentsOf(claim).map((attachment) => ({
      claimId: claim.id,
      fileName: attachment.fileName,
      mimeType: attachment.mimeType,
      fileSize: attachment.fileSize,
      attachmentId: attachment.id === "legacy" ? undefined : attachment.id,
    })),
  );
  const editFileRef = useRef<HTMLInputElement>(null);
  const { showError: showEditError } = useAppSnackbar();
  const files = attachmentsOf(claim);
  const bucket = bucketFor(claim.status);
  const approved = lastEvent(claim, isApprovedEvent);
  const rejected = lastEvent(claim, isRejectedEvent);
  const rejectionReason = claim.reviewerComment?.trim() || rejected?.comment?.trim() || "";
  const canEdit = !externalReadOnly && (claim.status === "draft" || claim.status === "submitted");
  const canWithdraw =
    !externalReadOnly && (claim.status === "submitted" || claim.status === "under_review");
  const canResubmit = !externalReadOnly && claim.status === "rejected";

  const beginEdit = (asResubmit: boolean) => {
    setResubmit(asResubmit);
    setTitle(claim.title || "");
    setCategoryId(claim.categoryId ?? claim.category?.id ?? "");
    setExpenseDate(claim.expenseDate);
    setDescription(claim.description || "");
    setAmount(claim.amountClaimed);
    setNewFiles([]);
    setRemoved([]);
    setSaved(
      asResubmit
        ? []
        : attachmentsOf(claim).map((attachment) => ({
            claimId: claim.id,
            fileName: attachment.fileName,
            mimeType: attachment.mimeType,
            fileSize: attachment.fileSize,
            attachmentId: attachment.id === "legacy" ? undefined : attachment.id,
          })),
    );
    setEditing(true);
  };

  const addEditFiles = (list: FileList | File[]) => {
    const incoming = Array.from(list);
    if (!incoming.length) return;
    if (incoming.some((file) => file.size > MAX_FILE_BYTES)) {
      showEditError("Each file must be 5 MB or smaller.");
      return;
    }
    if (
      incoming.some((file) => !FILE_EXTENSIONS.some((ext) => file.name.toLowerCase().endsWith(ext)))
    ) {
      showEditError("Receipt must be a JPG, PNG, or PDF file.");
      return;
    }
    const identities = new Set(
      newFiles.map((file) => `${file.name}:${file.size}:${file.lastModified}`),
    );
    const unique: File[] = [];
    for (const file of incoming) {
      const identity = `${file.name}:${file.size}:${file.lastModified}`;
      if (identities.has(identity)) continue;
      identities.add(identity);
      unique.push(file);
    }
    if (unique.length < incoming.length) showEditError("That receipt is already attached.");
    if (saved.length + newFiles.length + unique.length > 10) {
      showEditError("A claim can have up to 10 receipts.");
      return;
    }
    if (!unique.length) return;
    setNewFiles((current) => [...current, ...unique]);
  };

  const facts: Array<{ label: string; value: string; role?: string | null }> = [
    { label: "Expense Date", value: formatDMY(claim.expenseDate) },
    { label: "Requested On", value: formatStamp(claim.submittedAt || claim.createdAt) },
  ];
  if (bucket === "rejected") {
    facts.push({ label: "Rejected On", value: formatStamp(rejected?.createdAt) });
    facts.push({
      label: "Rejected By",
      value: rejected?.actorName || "—",
      role: rejected?.actorRole,
    });
  } else if (bucket === "paid") {
    facts.push({ label: "Approved On", value: formatStamp(approved?.createdAt) });
    facts.push({ label: "Paid On", value: formatStamp(claim.paidAt) });
  } else if (bucket === "approved") {
    facts.push({ label: "Approved On", value: formatStamp(approved?.createdAt) });
    facts.push({
      label: "Approved By",
      value: approved?.actorName || "—",
      role: approved?.actorRole,
    });
  }

  return (
    <div className="myr-overlay" role="presentation" onClick={onClose}>
      <div
        className="myr-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="myr-detail-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="myr-dialog-head">
          <h2 id="myr-detail-title">
            {editing
              ? resubmit
                ? "Resubmit reimbursement"
                : "Edit reimbursement"
              : "Reimbursement Details"}
          </h2>
          <button type="button" className="myr-icon-x" aria-label="Close" onClick={onClose}>
            <X size={18} />
          </button>
        </header>

        {editing ? (
          <form
            className="myr-edit-form"
            onSubmit={(event) => {
              event.preventDefault();
              const submitter = (event.nativeEvent as SubmitEvent).submitter;
              const submitNow =
                resubmit ||
                (submitter instanceof HTMLButtonElement && submitter.dataset.submit === "now");
              void onSave({
                title,
                categoryId,
                expenseDate,
                description,
                amountClaimed: amount,
                resubmittedFromId: resubmit ? claim.id : "",
                editingId: resubmit ? "" : claim.id,
                keepSubmitted: !resubmit && claim.status === "submitted",
                submitNow,
                files: newFiles,
                savedCount: saved.length,
                removed,
              });
            }}
          >
            <div className="myr-form-grid myr-edit-grid">
              <div className="myr-field">
                <label className="myr-label" htmlFor="myr-edit-title">
                  Title{" "}
                  <abbr className="myr-req" title="required">
                    *
                  </abbr>
                </label>
                <input
                  id="myr-edit-title"
                  value={title}
                  maxLength={160}
                  onChange={(event) => setTitle(event.target.value)}
                />
              </div>
              <div className="myr-field">
                <label className="myr-label" htmlFor="myr-edit-type">
                  Type{" "}
                  <abbr className="myr-req" title="required">
                    *
                  </abbr>
                </label>
                <Select
                  id="myr-edit-type"
                  matchTrigger
                  value={categoryId}
                  onChange={setCategoryId}
                  placeholder="Select type"
                  options={categories.map((category) => ({
                    value: category.id,
                    label: category.name,
                  }))}
                />
              </div>
              <div className="myr-field">
                <label className="myr-label" htmlFor="myr-edit-date">
                  Expense date{" "}
                  <abbr className="myr-req" title="required">
                    *
                  </abbr>
                </label>
                <input
                  id="myr-edit-date"
                  type="date"
                  value={expenseDate}
                  max={today}
                  onChange={(event) => setExpenseDate(event.target.value)}
                />
              </div>
              <div className="myr-field">
                <label className="myr-label" htmlFor="myr-edit-amount">
                  Amount{" "}
                  <abbr className="myr-req" title="required">
                    *
                  </abbr>
                </label>
                <input
                  id="myr-edit-amount"
                  inputMode="decimal"
                  value={amount}
                  placeholder="Enter amount"
                  onChange={(event) => setAmount(event.target.value)}
                />
                {categories.find((category) => category.id === categoryId)?.receiptRequired ? (
                  <small className="myr-hint">Receipt required</small>
                ) : null}
              </div>
            </div>
            <div className="myr-field">
              <label className="myr-label" htmlFor="myr-edit-description">
                Description
              </label>
              <textarea
                id="myr-edit-description"
                value={description}
                maxLength={500}
                onChange={(event) => setDescription(event.target.value)}
              />
            </div>
            <div className="myr-field">
              <span className="myr-field-label">
                Attachment(s){" "}
                {categories.find((category) => category.id === categoryId)?.receiptRequired ? (
                  <abbr className="myr-req" title="required">
                    *
                  </abbr>
                ) : (
                  <span className="myr-optional">(Optional)</span>
                )}
              </span>
            </div>
            <ul className="myr-files">
              {saved.map((file) => (
                <li key={file.attachmentId ?? "legacy"}>
                  <button
                    type="button"
                    className="myr-file-open"
                    onClick={() => onPreview(file.fileName, file.attachmentId)}
                  >
                    <Paperclip size={14} aria-hidden="true" />
                    <span>
                      <strong>{file.fileName}</strong>
                      {formatFileSize(file.fileSize) ? (
                        <small>{formatFileSize(file.fileSize)}</small>
                      ) : null}
                    </span>
                  </button>
                  {!resubmit && claim.status !== "submitted" ? (
                    <button
                      type="button"
                      aria-label={`Remove ${file.fileName}`}
                      onClick={() => {
                        setRemoved((current) => [...current, file]);
                        setSaved((current) => current.filter((item) => item !== file));
                      }}
                    >
                      <X size={14} />
                    </button>
                  ) : null}
                </li>
              ))}
              {newFiles.map((file, index) => (
                <li key={`${file.name}-${file.lastModified}-${index}`}>
                  <button
                    type="button"
                    className="myr-file-open"
                    onClick={() => onPreview(file.name, undefined, file)}
                  >
                    <Paperclip size={14} aria-hidden="true" />
                    <span>
                      <strong>{file.name}</strong>
                      <small>{formatFileSize(file.size)}</small>
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove ${file.name}`}
                    onClick={() =>
                      setNewFiles((current) =>
                        current.filter((_, fileIndex) => fileIndex !== index),
                      )
                    }
                  >
                    <X size={14} />
                  </button>
                </li>
              ))}
            </ul>
            {saved.length + newFiles.length < 10 ? (
              <button
                type="button"
                className="myr-add-file"
                onClick={() => editFileRef.current?.click()}
              >
                <Paperclip size={14} aria-hidden="true" /> Add file
              </button>
            ) : null}
            <input
              ref={editFileRef}
              type="file"
              hidden
              multiple
              accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
              onChange={(event) => {
                addEditFiles(event.target.files ?? []);
                event.target.value = "";
              }}
            />
            <div className="myr-dialog-actions">
              <button
                type="button"
                className="myr-btn myr-btn-ghost"
                onClick={() => setEditing(false)}
                disabled={saving}
              >
                Cancel
              </button>
              <button
                type="submit"
                className={
                  claim.status === "draft" && !resubmit
                    ? "myr-btn myr-btn-ghost"
                    : "myr-btn myr-btn-primary"
                }
                disabled={saving}
              >
                {saving ? "Saving…" : resubmit ? "Submit Claim" : "Save changes"}
              </button>
              {claim.status === "draft" && !resubmit ? (
                <button
                  type="submit"
                  className="myr-btn myr-btn-primary"
                  data-submit="now"
                  disabled={saving}
                >
                  Submit claim
                </button>
              ) : null}
            </div>
          </form>
        ) : null}
        {!editing ? (
          <>
            <div className="myr-detail-grid">
              <div className="myr-detail-main">
                <div>
                  <span>Title</span>
                  <strong>{claim.title || "—"}</strong>
                </div>
                <div>
                  <span>Type</span>
                  <strong>{claim.category?.name ?? "—"}</strong>
                </div>
                <div>
                  <span>Amount</span>
                  <strong>{formatMoney(claim.amountClaimed, claim.currency || currency)}</strong>
                </div>
                {claim.amountApproved ? (
                  <div>
                    <span>Approved amount</span>
                    <strong>{formatMoney(claim.amountApproved, claim.currency || currency)}</strong>
                  </div>
                ) : null}
              </div>
              <div className="myr-detail-side">
                <span
                  className={`myr-badge ${badgeClass(claim.status)}${claim.status === "paid" ? "" : " is-outline"}`}
                >
                  {statusLabel(claim.status)}
                </span>
                {facts.map((fact) => (
                  <div className="myr-fact" key={fact.label}>
                    <span>{fact.label}</span>
                    <strong>
                      {fact.value}
                      {fact.role ? <small>{fact.role}</small> : null}
                    </strong>
                  </div>
                ))}
              </div>
            </div>

            <div className="myr-detail-block">
              <span>Description</span>
              <p>{claim.description || "—"}</p>
            </div>

            {bucket === "rejected" && rejectionReason ? (
              <div className="myr-reason">
                <span className="myr-reason-icon" aria-hidden="true">
                  i
                </span>
                <div>
                  <strong>Rejection Reason</strong>
                  <p>{rejectionReason}</p>
                </div>
              </div>
            ) : null}

            <div className="myr-detail-block">
              <span>Attachment(s) ({files.length})</span>
              {files.length ? (
                <ul className="myr-files">
                  {files.map((file) => (
                    <li key={file.id}>
                      <button
                        type="button"
                        className="myr-file-open"
                        onClick={() =>
                          onPreview(file.fileName, file.id === "legacy" ? undefined : file.id)
                        }
                      >
                        <Paperclip size={14} aria-hidden="true" />
                        <span>
                          <strong>{file.fileName}</strong>
                          {formatFileSize(file.fileSize) ? (
                            <small>{formatFileSize(file.fileSize)}</small>
                          ) : null}
                        </span>
                      </button>
                      <button
                        type="button"
                        aria-label={`Download ${file.fileName}`}
                        disabled={downloadingId === file.id}
                        onClick={() =>
                          onDownload(file.fileName, file.id === "legacy" ? undefined : file.id)
                        }
                      >
                        <Download size={16} />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="myr-none">No attachments</p>
              )}
            </div>

            <div className="myr-dialog-actions">
              {canEdit ? (
                <button
                  type="button"
                  className="myr-btn myr-btn-ghost"
                  onClick={() => beginEdit(false)}
                >
                  Edit
                </button>
              ) : null}
              {canWithdraw ? (
                <button
                  type="button"
                  className="myr-btn myr-btn-ghost myr-btn-warn"
                  onClick={onWithdraw}
                >
                  Withdraw
                </button>
              ) : null}
              {canResubmit ? (
                <button
                  type="button"
                  className="myr-btn myr-btn-primary"
                  onClick={() => beginEdit(true)}
                >
                  Resubmit
                </button>
              ) : null}
              <button type="button" className="myr-btn myr-btn-ghost" onClick={onClose}>
                Close
              </button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
