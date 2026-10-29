import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Eye,
  FileText,
  Paperclip,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { api, getToken } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { activeMembership, readUser } from "../lib/auth";
import { readStoredOrganizationId } from "../lib/org-routes";
import LoadingMark from "../ui/LoadingMark";
import Select from "../ui/Select";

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
};

type Claim = {
  id: string;
  status: string;
  expenseDate: string;
  description: string;
  title?: string;
  currency: string;
  amountClaimed: string;
  amountApproved: string | null;
  exceededLimit: boolean;
  hasReceipt: boolean;
  receiptFileName: string | null;
  attachments?: Array<{ id: string; fileName: string; mimeType: string; fileSize: number }>;
  reviewerComment: string | null;
  submittedAt?: string | null;
  createdAt?: string;
  /** categoryId is included in list serialization so resubmit can prefill it. */
  categoryId?: string | null;
  category?: { id?: string; name: string; receiptRequired: boolean };
  events?: ClaimEvent[];
};

const getCurrencySymbol = (curr: string) => {
  try {
    return (
      new Intl.NumberFormat(undefined, {
        style: "currency",
        currency: curr,
        currencyDisplay: "narrowSymbol",
      })
        .formatToParts(0)
        .find((p) => p.type === "currency")?.value || curr
    );
  } catch {
    return curr;
  }
};

const money = (value: string | number | null | undefined, currency = "INR") => {
  if (value === null || value === undefined || value === "") return "—";
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return `${currency} ${value}`;
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      maximumFractionDigits: 2,
    }).format(n);
  } catch {
    return `${currency} ${n.toFixed(2)}`;
  }
};

/** Build a local YYYY-MM-DD string without UTC offset shift. */
const localDateString = (d = new Date()) => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
};

/** Validate the amount field: must be a positive number with ≤ 2 decimal places. */
const parseAmount = (raw: string): number | null => {
  const trimmed = raw.trim();
  // Reject comma-formatted numbers like "1,000"
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return n > 0 ? n : null;
};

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

const formatDMY = (iso: string | null | undefined) => {
  if (!iso) return "—";
  const clean = iso.includes("T") ? iso.slice(0, 10) : iso;
  const [year, month, day] = clean.split("-");
  if (!year || !month || !day) return iso;
  return `${day}/${month}/${year}`;
};

const amountPlain = (value: string | number | null | undefined) => {
  if (value === null || value === undefined || value === "") return "—";
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return String(value);
  return n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

const statusLabel = (status: string) => STATUS_LABELS[status] ?? status.replace(/_/g, " ");

const badgeClass = (status: string) => {
  switch (status) {
    case "paid":
      return "is-paid";
    case "approved":
      return "is-approved";
    case "partially_approved":
      return "is-partially-approved";
    case "ready_for_payout":
    case "queued_for_payroll":
      return "is-queued";
    case "rejected":
      return "is-rejected";
    case "payment_failed":
      return "is-failed";
    case "draft":
      return "is-draft";
    case "withdrawn":
      return "is-withdrawn";
    case "submitted":
    case "under_review":
    default:
      return "is-pending";
  }
};

const STATUS_OPTIONS = [
  { value: "all", label: "All statuses" },
  { value: "draft", label: "Draft" },
  { value: "submitted", label: "Submitted" },
  { value: "under_review", label: "Under review" },
  { value: "partially_approved", label: "Partially approved" },
  { value: "approved", label: "Approved" },
  { value: "ready_for_payout", label: "Ready for payout" },
  { value: "queued_for_payroll", label: "Queued for payroll" },
  { value: "paid", label: "Paid" },
  { value: "rejected", label: "Rejected" },
  { value: "payment_failed", label: "Payment failed" },
  { value: "withdrawn", label: "Withdrawn" },
];

const MAX_FILE_BYTES = 5 * 1024 * 1024;

export default function OrgMyReimbursementPage() {
  const { showError, showSuccess } = useAppSnackbar();
  const [loading, setLoading] = useState(true);
  const [claims, setClaims] = useState<Claim[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [detail, setDetail] = useState<Claim | null>(null);
  const [showForm, setShowForm] = useState(false);

  const [pendingWithdrawId, setPendingWithdrawId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [statusDraft, setStatusDraft] = useState("all");
  const [typeDraft, setTypeDraft] = useState("all");
  const [fromDraft, setFromDraft] = useState("");
  const [toDraft, setToDraft] = useState("");
  const [page, setPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);

  const cardRef = useRef<HTMLElement>(null);
  const tableWrapRef = useRef<HTMLDivElement>(null);
  const paginationRef = useRef<HTMLDivElement>(null);
  const [cardMinHeight, setCardMinHeight] = useState<number | undefined>(undefined);

  const calculateItemsPerPage = useCallback(() => {
    const vh = window.innerHeight;
    let availableHeightForRows: number;
    let rowHeight = 50;

    // Maintain consistent responsive card height so pagination stays bottom-aligned on all pages
    if (cardRef.current) {
      const cardRect = cardRef.current.getBoundingClientRect();
      const scrollParent = cardRef.current.closest(".workspace-content");
      let availableCardHeight: number;
      if (scrollParent) {
        const parentRect = scrollParent.getBoundingClientRect();
        const topInsideParent = cardRect.top - parentRect.top + scrollParent.scrollTop;
        availableCardHeight = scrollParent.clientHeight - topInsideParent - 24;
      } else {
        availableCardHeight = vh - cardRect.top - 36;
      }

      if (availableCardHeight > 250) {
        setCardMinHeight((prev) =>
          prev === undefined || Math.abs(prev - availableCardHeight) > 2
            ? availableCardHeight
            : prev,
        );
      }
    }

    if (tableWrapRef.current) {
      const wrapRect = tableWrapRef.current.getBoundingClientRect();
      const thead = tableWrapRef.current.querySelector("thead");
      const theadHeight = thead ? thead.getBoundingClientRect().height : 42;

      const paginationEl = paginationRef.current;
      const paginationHeight = paginationEl ? paginationEl.getBoundingClientRect().height : 40;

      // Bottom clearance: pagination bar + card bottom padding/gap (48px) + container margin/buffer (24px)
      const bottomBuffer = paginationHeight + 72;

      // Check if container has a scroll parent (.workspace-content)
      const scrollParent = tableWrapRef.current.closest(".workspace-content");
      if (scrollParent) {
        const parentRect = scrollParent.getBoundingClientRect();
        const topInsideParent = wrapRect.top - parentRect.top + scrollParent.scrollTop;
        const availableInsideParent =
          scrollParent.clientHeight - topInsideParent - theadHeight - bottomBuffer;
        availableHeightForRows =
          availableInsideParent > 0
            ? availableInsideParent
            : vh - wrapRect.top - theadHeight - bottomBuffer;
      } else {
        availableHeightForRows = vh - wrapRect.top - theadHeight - bottomBuffer;
      }

      const sampleRow = tableWrapRef.current.querySelector("tbody tr");
      if (sampleRow) {
        const h = sampleRow.getBoundingClientRect().height;
        if (h > 30 && h < 120) {
          rowHeight = h;
        }
      }
    } else {
      // Dynamic fallback before DOM table is mounted:
      availableHeightForRows = vh - 360;
    }

    const count = Math.floor(availableHeightForRows / rowHeight);
    // Dynamic row count with a minimum of 3, with no artificial upper limit on larger screens
    const calculated = Math.max(3, count);
    setItemsPerPage((prev) => (prev !== calculated ? calculated : prev));
  }, []);

  useEffect(() => {
    calculateItemsPerPage();

    const handleResize = () => {
      calculateItemsPerPage();
    };

    window.addEventListener("resize", handleResize);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => {
        calculateItemsPerPage();
      });
      if (cardRef.current?.parentElement) {
        observer.observe(cardRef.current.parentElement);
      } else {
        observer.observe(document.body);
      }
    }

    return () => {
      window.removeEventListener("resize", handleResize);
      if (observer) {
        observer.disconnect();
      }
    };
  }, [calculateItemsPerPage]);

  useEffect(() => {
    if (!loading) {
      const id = requestAnimationFrame(() => {
        calculateItemsPerPage();
      });
      return () => cancelAnimationFrame(id);
    }
  }, [loading, calculateItemsPerPage]);

  useEffect(() => {
    setPage(1);
  }, [statusFilter, typeFilter, fromDate, toDate]);

  const today = localDateString();

  const user = readUser();
  const orgCurrency =
    activeMembership(user)?.organization?.currency ||
    claims.find((c) => c.currency)?.currency ||
    "INR";
  const currencySymbol = useMemo(() => getCurrencySymbol(orgCurrency), [orgCurrency]);

  const [form, setForm] = useState({
    title: "",
    categoryId: "",
    expenseDate: today,
    description: "",
    amountClaimed: "",
    resubmittedFromId: "" as string | "",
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
  const [receiptPreview, setReceiptPreview] = useState<{
    url: string;
    name: string;
    mime: string;
    loading?: boolean;
  } | null>(null);
  const receiptCache = useRef(new Map<string, { url: string; name: string; mime: string }>());
  const previewTicket = useRef(0);

  useEffect(() => {
    const cache = receiptCache.current;
    return () => {
      for (const entry of cache.values()) URL.revokeObjectURL(entry.url);
      cache.clear();
    };
  }, []);
  const [saving, setSaving] = useState(false);
  /** Track the draft ID created during a failed submit so we can reuse it on retry. */
  const pendingDraftId = useRef<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [claimRes, catRes] = await Promise.all([
        api<{ success: true; data: Claim[] }>("/api/org/me/reimbursement-claims"),
        api<{ success: true; data: Category[] }>(
          "/api/org/payroll/reimbursement-categories?status=active",
        ),
      ]);
      setClaims(claimRes.data);
      setCategories(catRes.data);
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
  }, [statusFilter, typeFilter, fromDate, toDate]);

  const submitClaim = async () => {
    // --- Client-side validation before touching the server ---
    const category = categories.find((c) => c.id === form.categoryId);
    if (!form.categoryId || !category) {
      showError("Please select a category.");
      return;
    }
    if (!form.expenseDate) {
      showError("Please select an expense date.");
      return;
    }
    if (form.expenseDate > today) {
      showError("Expense date cannot be in the future.");
      return;
    }
    const amount = parseAmount(form.amountClaimed);
    if (amount === null) {
      showError(
        "Enter a valid amount (positive number with at most 2 decimal places, e.g. 150.50).",
      );
      return;
    }
    const desc = form.description.trim();
    if (desc.length > 500) {
      showError("Description must be 500 characters or fewer.");
      return;
    }
    if (!form.title.trim()) {
      showError("Please enter a title.");
      return;
    }
    if (savedReceipts.length + receiptFiles.length > 10) {
      showError("A claim can have up to 10 receipts.");
      return;
    }
    if (receiptFiles.some((file) => file.size > MAX_FILE_BYTES)) {
      showError("Each file must be 5 MB or smaller.");
      return;
    }
    for (const receiptFile of receiptFiles) {
      const allowedExtensions = [".jpg", ".jpeg", ".png", ".pdf"];
      const hasValidExt = allowedExtensions.some((ext) =>
        receiptFile.name.toLowerCase().endsWith(ext),
      );
      if (!hasValidExt) {
        showError("Receipt must be a JPG, PNG, or PDF file.");
        return;
      }
    }

    setSaving(true);
    try {
      const payload = {
        title: form.title.trim(),
        categoryId: form.categoryId,
        expenseDate: form.expenseDate,
        description: form.description.trim(),
        amountClaimed: amount,
        currency: orgCurrency,
        resubmittedFromId: form.resubmittedFromId || null,
        submit: false as const,
      };

      if (form.editingId) {
        await api(`/api/org/me/reimbursement-claims/${form.editingId}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
        if (receiptFiles.length) {
          const body = new FormData();
          receiptFiles.forEach((file) => body.append("receipt", file));
          await api(`/api/org/me/reimbursement-claims/${form.editingId}/receipts`, {
            method: "POST",
            body,
          });
          const cached = receiptCache.current.get(form.editingId);
          if (cached) URL.revokeObjectURL(cached.url);
          receiptCache.current.delete(form.editingId);
        }
        if (!form.keepSubmitted) {
          await api(`/api/org/me/reimbursement-claims/${form.editingId}/submit`, {
            method: "POST",
            body: JSON.stringify({}),
          });
        }
        pendingDraftId.current = null;
        showSuccess(form.keepSubmitted ? "Reimbursement updated." : "Reimbursement submitted.");
        setShowForm(false);
        setForm({
          title: "",
          categoryId: "",
          expenseDate: today,
          description: "",
          amountClaimed: "",
          resubmittedFromId: "",
          editingId: "",
          keepSubmitted: false,
        });
        setReceiptFiles([]);
        setSavedReceipts([]);
        await load();
        return;
      }

      // Reuse an existing draft ID on retry; create a new one otherwise.
      let draftId = pendingDraftId.current;
      if (!draftId) {
        const created = await api<{ success: true; data: Claim }>(
          "/api/org/me/reimbursement-claims",
          {
            method: "POST",
            body: JSON.stringify({
              title: form.title.trim(),
              categoryId: form.categoryId,
              expenseDate: form.expenseDate,
              description: form.description.trim(),
              amountClaimed: amount,
              currency: orgCurrency,
              resubmittedFromId: form.resubmittedFromId || null,
              submit: false,
            }),
          },
        );
        draftId = created.data.id;
        pendingDraftId.current = draftId;
      } else {
        await api(`/api/org/me/reimbursement-claims/${draftId}`, {
          method: "PUT",
          body: JSON.stringify({
            title: form.title.trim(),
            categoryId: form.categoryId,
            expenseDate: form.expenseDate,
            description: form.description.trim(),
            amountClaimed: amount,
            currency: orgCurrency,
            resubmittedFromId: form.resubmittedFromId || null,
            submit: false,
          }),
        });
      }

      if (receiptFiles.length) {
        const body = new FormData();
        receiptFiles.forEach((file) => body.append("receipt", file));
        await api(`/api/org/me/reimbursement-claims/${draftId}/receipts`, {
          method: "POST",
          body,
        });
        const cached = receiptCache.current.get(draftId);
        if (cached) URL.revokeObjectURL(cached.url);
        receiptCache.current.delete(draftId);
      }

      await api(`/api/org/me/reimbursement-claims/${draftId}/submit`, {
        method: "POST",
        body: JSON.stringify({}),
      });

      // Success — clear pending draft reference and reset form
      pendingDraftId.current = null;
      showSuccess("Reimbursement submitted.");
      setShowForm(false);
      setForm({
        title: "",
        categoryId: "",
        expenseDate: today,
        description: "",
        amountClaimed: "",
        resubmittedFromId: "",
        editingId: "",
        keepSubmitted: false,
      });
      setReceiptFiles([]);
      setSavedReceipts([]);
      await load();
    } catch (err) {
      // pendingDraftId.current is kept so the user can retry without creating another draft
      showError(err instanceof Error ? err.message : "Could not submit reimbursement.");
    } finally {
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

  // Category options for dropdown
  const categoryOptions = useMemo(
    () => [
      { value: "", label: "Select category" },
      ...categories.map((c) => ({ value: c.id, label: c.name })),
    ],
    [categories],
  );

  // Filtered and paginated claims
  const filteredClaims = useMemo(() => {
    let list = claims;
    if (statusFilter !== "all") {
      list = list.filter((c) => c.status === statusFilter);
    }
    if (typeFilter !== "all") {
      list = list.filter((c) => (c.categoryId ?? c.category?.id) === typeFilter);
    }
    if (fromDate) {
      list = list.filter((c) => c.expenseDate >= fromDate);
    }
    if (toDate) {
      list = list.filter((c) => c.expenseDate <= toDate);
    }
    return list;
  }, [claims, statusFilter, typeFilter, fromDate, toDate]);

  const totalPages = Math.max(1, Math.ceil(filteredClaims.length / itemsPerPage));

  // Clamp page when the list shrinks (e.g. after a withdraw)
  useEffect(() => {
    setPage((p) => Math.min(p, totalPages));
  }, [totalPages]);

  const paginatedClaims = useMemo(() => {
    const start = (page - 1) * itemsPerPage;
    return filteredClaims.slice(start, start + itemsPerPage);
  }, [filteredClaims, page, itemsPerPage]);

  const amountValid = parseAmount(form.amountClaimed) !== null;
  const selectedCategory = categories.find((category) => category.id === form.categoryId) ?? null;
  const canSubmit =
    !saving &&
    Boolean(form.title.trim()) &&
    Boolean(form.categoryId) &&
    Boolean(form.expenseDate) &&
    form.expenseDate <= today &&
    form.description.trim().length <= 500 &&
    amountValid;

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

  const cachedReceiptUrl = (url: string) => {
    for (const entry of receiptCache.current.values()) {
      if (entry.url === url) return true;
    }
    return false;
  };

  const closeReceiptPreview = () => {
    previewTicket.current += 1;
    setReceiptPreview((current) => {
      if (current?.url && !cachedReceiptUrl(current.url)) URL.revokeObjectURL(current.url);
      return null;
    });
  };

  const showReceiptPreview = (name: string, mime: string, url: string) => {
    setReceiptPreview((current) => {
      if (current?.url && current.url !== url && !cachedReceiptUrl(current.url)) {
        URL.revokeObjectURL(current.url);
      }
      return { url, name, mime };
    });
  };

  const previewClaimReceipt = async (claimId: string, fileName: string, attachmentId?: string) => {
    const cacheKey = attachmentId ? `${claimId}:${attachmentId}` : claimId;
    const cached = receiptCache.current.get(cacheKey);
    if (cached) {
      setReceiptPreview(cached);
      return;
    }
    const ticket = ++previewTicket.current;
    setReceiptPreview({ url: "", name: fileName, mime: "", loading: true });
    try {
      const headers = new Headers();
      const token = getToken();
      if (token) headers.set("Authorization", `Bearer ${token}`);
      const organizationId = readStoredOrganizationId();
      if (organizationId) headers.set("x-organization-id", organizationId);
      const receiptPath = attachmentId
        ? `/api/org/me/reimbursement-claims/${claimId}/receipts/${attachmentId}`
        : `/api/org/me/reimbursement-claims/${claimId}/receipt`;
      const res = await fetch(receiptPath, { headers });
      if (!res.ok) throw new Error("Could not load receipt.");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const next = { url, name: fileName, mime: blob.type || "application/octet-stream" };
      const cache = receiptCache.current;
      cache.delete(cacheKey);
      cache.set(cacheKey, next);
      while (cache.size > 8) {
        const oldest = cache.keys().next().value;
        if (!oldest) break;
        const entry = cache.get(oldest);
        if (entry) URL.revokeObjectURL(entry.url);
        cache.delete(oldest);
      }
      if (ticket !== previewTicket.current) return;
      setReceiptPreview(next);
    } catch (err) {
      if (ticket !== previewTicket.current) return;
      setReceiptPreview(null);
      showError(err instanceof Error ? err.message : "Could not load receipt.");
    }
  };

  const removeSavedReceipt = async (receipt: (typeof savedReceipts)[number]) => {
    const path = receipt.attachmentId
      ? `/api/org/me/reimbursement-claims/${receipt.claimId}/receipts/${receipt.attachmentId}`
      : `/api/org/me/reimbursement-claims/${receipt.claimId}/receipt`;
    try {
      const updated = await api<{ success: true; data: Claim }>(path, { method: "DELETE" });
      const claimId = receipt.claimId;
      const cacheKey = `${claimId}:${receipt.attachmentId || "legacy"}`;
      const cached = receiptCache.current.get(cacheKey);
      if (cached) URL.revokeObjectURL(cached.url);
      receiptCache.current.delete(cacheKey);
      setSavedReceipts((current) => current.filter((item) => item !== receipt));
      setClaims((current) => current.map((claim) => (claim.id === claimId ? updated.data : claim)));
      setDetail((current) => (current?.id === claimId ? updated.data : current));
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not remove receipt.");
    }
  };

  const removeSelectedReceipt = (index: number) => {
    setReceiptFiles((current) => current.filter((_, fileIndex) => fileIndex !== index));
  };

  const openNew = () => {
    pendingDraftId.current = null;
    setForm(blankForm());
    setReceiptFiles([]);
    setSavedReceipts([]);
    setShowForm(true);
  };

  const openEdit = (row: Claim) => {
    const editable = row.status === "draft" || row.status === "submitted";
    pendingDraftId.current = editable ? row.id : null;
    setForm({
      title: row.title || "",
      categoryId: row.categoryId ?? row.category?.id ?? "",
      expenseDate: row.expenseDate,
      description: row.description,
      amountClaimed: row.amountClaimed,
      resubmittedFromId: row.status === "rejected" ? row.id : "",
      editingId: editable ? row.id : "",
      keepSubmitted: row.status === "submitted",
    });
    setReceiptFiles([]);
    setSavedReceipts(
      editable
        ? (row.attachments ?? []).map((attachment) => ({
            claimId: row.id,
            fileName: attachment.fileName,
            mimeType: attachment.mimeType,
            fileSize: attachment.fileSize,
            attachmentId: attachment.id === "legacy" ? undefined : attachment.id,
          }))
        : [],
    );
    setShowForm(true);
  };

  const receiptCount = savedReceipts.length + receiptFiles.length;

  if (loading) {
    return <LoadingMark label="Loading reimbursement" />;
  }

  return (
    <div className="myreim-page">
      <header className="myreim-header">
        <div className="myreim-header-copy">
          <h1 className="myreim-title">My Reimbursements</h1>
        </div>
        {categories.length > 0 ? (
          <button type="button" className="myreim-btn-primary" onClick={openNew}>
            <Plus size={16} aria-hidden /> New reimbursement
          </button>
        ) : null}
      </header>

      {categories.length === 0 ? (
        <section className="myreim-card">
          <div className="myreim-empty-box">
            <div className="myreim-empty-icon-wrap">
              <FileText size={32} className="myreim-empty-icon" aria-hidden />
            </div>
            <h3 className="myreim-empty-title">Reimbursement not configured</h3>
            <p className="myreim-empty-sub">
              Reimbursement is not configured for your organization yet.
            </p>
          </div>
        </section>
      ) : (
        <section
          className="myreim-card"
          ref={cardRef}
          style={{ minHeight: cardMinHeight ? `${cardMinHeight}px` : undefined }}
        >
          {claims.length > 0 ? (
            <div className="myreim-apply-filters">
              <div className="myreim-filter-field">
                <label htmlFor="myreim-status-filter">Select Filter</label>
                <Select
                  id="myreim-status-filter"
                  matchTrigger
                  value={statusDraft}
                  onChange={setStatusDraft}
                  options={STATUS_OPTIONS}
                />
              </div>
              <div className="myreim-filter-field">
                <label htmlFor="myreim-type-filter">Select Type</label>
                <Select
                  id="myreim-type-filter"
                  matchTrigger
                  value={typeDraft}
                  onChange={setTypeDraft}
                  placeholder="Select Type"
                  options={[
                    { value: "all", label: "Select Type" },
                    ...categories.map((category) => ({ value: category.id, label: category.name })),
                  ]}
                />
              </div>
              <div className="myreim-filter-field">
                <label htmlFor="myreim-from-date">From Date</label>
                <input
                  id="myreim-from-date"
                  type="date"
                  className="myreim-date-input"
                  value={fromDraft}
                  onChange={(event) => setFromDraft(event.target.value)}
                />
              </div>
              <div className="myreim-filter-field">
                <label htmlFor="myreim-to-date">To Date</label>
                <input
                  id="myreim-to-date"
                  type="date"
                  className="myreim-date-input"
                  value={toDraft}
                  onChange={(event) => setToDraft(event.target.value)}
                />
              </div>
              <button
                type="button"
                className="myreim-btn-primary myreim-apply-btn"
                onClick={() => {
                  setStatusFilter(statusDraft);
                  setTypeFilter(typeDraft);
                  setFromDate(fromDraft);
                  setToDate(toDraft);
                  setPage(1);
                }}
              >
                Apply Filter
              </button>
            </div>
          ) : null}

          {filteredClaims.length === 0 ? (
            <div className="myreim-empty-box myreim-empty-box-filter">
              <h3 className="myreim-empty-title">No reimbursements found</h3>
              <p className="myreim-empty-sub">
                {claims.length > 0
                  ? "No reimbursements match your current filters."
                  : "You have not submitted any reimbursements yet."}
              </p>
            </div>
          ) : (
            <>
              <div className="myreim-table-wrap" ref={tableWrapRef}>
                <table className="myreim-table">
                  <thead>
                    <tr>
                      <th className="myreim-th-id">Title</th>
                      <th className="myreim-th-date">Date</th>
                      <th className="myreim-th-req">Requested On</th>
                      <th className="myreim-th-type">Type</th>
                      <th className="myreim-th-reason">Reason</th>
                      <th className="myreim-th-amount">Amount</th>
                      <th className="myreim-th-attachment">Attachment(s)</th>
                      <th className="myreim-th-status">Status</th>
                      <th className="myreim-th-action">Edit</th>
                      <th className="myreim-th-action">Delete</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paginatedClaims.map((row) => {
                      const canEdit =
                        row.status === "draft" ||
                        row.status === "submitted" ||
                        row.status === "rejected";
                      const canDelete = row.status === "submitted";
                      return (
                        <tr key={row.id}>
                          <td className="myreim-cell-id">{row.title || "—"}</td>
                          <td className="myreim-cell-date">{formatDMY(row.expenseDate)}</td>
                          <td className="myreim-cell-req">
                            {formatDMY(row.submittedAt || row.createdAt || row.expenseDate)}
                          </td>
                          <td className="myreim-cell-type" title={row.category?.name ?? "—"}>
                            {row.category?.name ?? "—"}
                          </td>
                          <td className="myreim-cell-reason" title={row.description}>
                            <div className="myreim-reason-text">{row.description}</div>
                          </td>
                          <td className="myreim-cell-amount">{amountPlain(row.amountClaimed)}</td>
                          <td className="myreim-cell-attachment">
                            {row.hasReceipt ? (
                              <button
                                type="button"
                                className="myreim-link-btn view-action"
                                onClick={() =>
                                  void previewClaimReceipt(
                                    row.id,
                                    row.attachments?.[0]?.fileName ||
                                      row.receiptFileName ||
                                      "Receipt",
                                    row.attachments?.[0]?.id === "legacy"
                                      ? undefined
                                      : row.attachments?.[0]?.id,
                                  )
                                }
                              >
                                View
                              </button>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td className="myreim-cell-status">
                            <span className={`myreim-badge ${badgeClass(row.status)}`}>
                              {statusLabel(row.status)}
                            </span>
                          </td>
                          <td className="myreim-cell-action">
                            {canEdit ? (
                              <button
                                type="button"
                                className="myreim-icon-btn"
                                aria-label="Edit reimbursement"
                                onClick={() => openEdit(row)}
                              >
                                <Pencil size={16} />
                              </button>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td className="myreim-cell-action">
                            {canDelete ? (
                              <button
                                type="button"
                                className="myreim-icon-btn"
                                aria-label="Delete reimbursement"
                                onClick={() => setPendingWithdrawId(row.id)}
                              >
                                <Trash2 size={16} />
                              </button>
                            ) : (
                              "—"
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Pagination Bar */}
              <div className="myreim-pagination-bar" ref={paginationRef}>
                <span>
                  Showing {filteredClaims.length === 0 ? 0 : (page - 1) * itemsPerPage + 1}
                  {" – "}
                  {Math.min(page * itemsPerPage, filteredClaims.length)} of {filteredClaims.length}{" "}
                  claims
                </span>
                {filteredClaims.length > itemsPerPage && (
                  <div className="myreim-pagination-nav">
                    <button
                      type="button"
                      className="myreim-page-btn"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      aria-label="Previous page"
                    >
                      <ChevronLeft size={16} />
                    </button>
                    <button type="button" className="myreim-page-btn is-active" aria-current="page">
                      {page}
                    </button>
                    <button
                      type="button"
                      className="myreim-page-btn"
                      disabled={page >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      aria-label="Next page"
                    >
                      <ChevronRight size={16} />
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </section>
      )}

      {pendingWithdrawId ? (
        <div className="myreim-modal-overlay" role="presentation">
          <div className="myreim-modal-card" role="dialog" aria-modal="true">
            <div className="myreim-modal-head">
              <h2 className="myreim-modal-title">Delete reimbursement</h2>
            </div>
            <div className="myreim-modal-body">
              <p className="myreim-modal-sub">
                This withdraws the reimbursement so it is no longer pending review.
              </p>
            </div>
            <div className="myreim-modal-actions">
              <button
                type="button"
                className="myreim-btn-cancel"
                onClick={() => setPendingWithdrawId(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="myreim-btn-save"
                onClick={() => {
                  const id = pendingWithdrawId;
                  setPendingWithdrawId(null);
                  void withdraw(id);
                }}
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Modal: Claim a reimbursement */}
      {showForm && (
        <div className="myreim-modal-overlay" role="presentation">
          <div
            className="myreim-modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="myreim-form-title"
          >
            <div className="myreim-modal-head">
              <div>
                <h2 id="myreim-form-title" className="myreim-modal-title">
                  {form.editingId
                    ? "Edit reimbursement"
                    : form.resubmittedFromId
                      ? "Resubmit reimbursement"
                      : "Claim a reimbursement"}
                </h2>
                <p className="myreim-modal-sub">Submit your expense details.</p>
              </div>
              <button
                type="button"
                className="myreim-modal-close"
                onClick={() => setShowForm(false)}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            <div className="myreim-modal-body">
              <div className="myreim-form-group">
                <label className="myreim-form-label" htmlFor="myreim-title">
                  <span>Title</span>
                  <span className="myreim-req" aria-hidden="true">
                    *
                  </span>
                </label>
                <div className="myreim-input-wrap">
                  <FileText size={16} className="myreim-field-icon" aria-hidden />
                  <input
                    id="myreim-title"
                    className="myreim-form-input"
                    value={form.title}
                    maxLength={160}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, title: event.target.value }))
                    }
                    placeholder="Enter a title"
                  />
                </div>
              </div>

              {/* Category */}
              <div className="myreim-form-group">
                <label className="myreim-form-label" htmlFor="myreim-category">
                  <span>Type of reimbursement</span>
                  <span className="myreim-req" aria-hidden="true">
                    *
                  </span>
                </label>
                <Select
                  id="myreim-category"
                  matchTrigger
                  value={form.categoryId}
                  onChange={(val) => setForm((f) => ({ ...f, categoryId: val }))}
                  placeholder="Select category"
                  options={categoryOptions}
                />
              </div>

              {/* Expense Date */}
              <div className="myreim-form-group">
                <label className="myreim-form-label" htmlFor="myreim-expense-date">
                  <span>Expense date</span>
                  <span className="myreim-req" aria-hidden="true">
                    *
                  </span>
                </label>
                <div className="myreim-input-wrap">
                  <Calendar size={16} className="myreim-field-icon" aria-hidden />
                  <input
                    id="myreim-expense-date"
                    type="date"
                    className="myreim-form-input"
                    value={form.expenseDate}
                    max={today}
                    onChange={(e) => setForm((f) => ({ ...f, expenseDate: e.target.value }))}
                  />
                </div>
              </div>

              {/* Amount */}
              <div className="myreim-form-group">
                <label className="myreim-form-label" htmlFor="myreim-amount">
                  <span>Amount ({orgCurrency})</span>
                  <span className="myreim-req" aria-hidden="true">
                    *
                  </span>
                </label>
                <div className="myreim-input-wrap">
                  <span className="myreim-field-currency" aria-hidden="true">
                    {currencySymbol}
                  </span>
                  <input
                    id="myreim-amount"
                    className="myreim-form-input"
                    inputMode="decimal"
                    value={form.amountClaimed}
                    onChange={(e) => setForm((f) => ({ ...f, amountClaimed: e.target.value }))}
                    placeholder="0.00"
                    aria-invalid={form.amountClaimed !== "" && !amountValid}
                  />
                </div>
                {form.amountClaimed !== "" && !amountValid && (
                  <span className="field-error">Enter a valid positive amount (e.g. 150.50)</span>
                )}
                {selectedCategory?.policyLimit ? (
                  <span className="hint">
                    Policy limit {money(selectedCategory.policyLimit, orgCurrency)}
                    {selectedCategory.limitType === "per_month" ? " per month" : " per claim"}
                  </span>
                ) : null}
              </div>

              {/* Description */}
              <div className="myreim-form-group">
                <label className="myreim-form-label" htmlFor="myreim-description">
                  <span>Description</span>
                </label>
                <div className="myreim-input-wrap">
                  <FileText size={16} className="myreim-field-icon is-top" aria-hidden />
                  <textarea
                    id="myreim-description"
                    className="myreim-form-textarea"
                    value={form.description}
                    maxLength={500}
                    onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                    placeholder="Enter a description"
                  />
                </div>
                <span className="myreim-counter">{form.description.length}/500</span>
              </div>

              {/* Receipt — label and required marker shown only when required */}
              <div className="myreim-form-group">
                <label className="myreim-form-label" htmlFor="myreim-receipt-file">
                  <span>Receipts</span>
                </label>
                <div className="myreim-upload-box">
                  {savedReceipts.map((receipt) => (
                    <div className="myreim-file-chosen" key={receipt.attachmentId ?? "legacy"}>
                      <Paperclip size={15} aria-hidden />
                      <span className="myreim-filename" title={receipt.fileName}>
                        {receipt.fileName}
                      </span>
                      <button
                        type="button"
                        className="myreim-link-btn"
                        onClick={() =>
                          void previewClaimReceipt(
                            receipt.claimId,
                            receipt.fileName,
                            receipt.attachmentId,
                          )
                        }
                      >
                        <Eye size={14} aria-hidden /> Preview
                      </button>
                      {!form.keepSubmitted ? (
                        <button
                          type="button"
                          className="myreim-link-btn is-danger"
                          onClick={() => void removeSavedReceipt(receipt)}
                        >
                          <Trash2 size={14} aria-hidden /> Delete
                        </button>
                      ) : null}
                    </div>
                  ))}
                  {receiptFiles.map((file, index) => (
                    <div
                      className="myreim-file-chosen"
                      key={`${file.name}-${file.lastModified}-${index}`}
                    >
                      <Paperclip size={15} aria-hidden />
                      <span className="myreim-filename" title={file.name}>
                        {file.name}
                      </span>
                      <button
                        type="button"
                        className="myreim-link-btn"
                        onClick={() =>
                          showReceiptPreview(
                            file.name,
                            file.type || "application/octet-stream",
                            URL.createObjectURL(file),
                          )
                        }
                      >
                        <Eye size={14} aria-hidden /> Preview
                      </button>
                      <button
                        type="button"
                        className="myreim-link-btn is-danger"
                        onClick={() => removeSelectedReceipt(index)}
                      >
                        <Trash2 size={14} aria-hidden /> Delete
                      </button>
                    </div>
                  ))}
                  {receiptCount < 10 ? (
                    <label className="myreim-choose-btn" htmlFor="myreim-receipt-file">
                      <Paperclip size={15} aria-hidden />
                      Add receipts
                      <input
                        id="myreim-receipt-file"
                        type="file"
                        hidden
                        multiple
                        accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                        onChange={(e) => {
                          const files = Array.from(e.target.files ?? []);
                          if (files.some((file) => file.size > MAX_FILE_BYTES)) {
                            showError("Each file must be 5 MB or smaller.");
                            e.target.value = "";
                            return;
                          }
                          if (receiptCount + files.length > 10) {
                            showError("A claim can have up to 10 receipts.");
                            e.target.value = "";
                            return;
                          }
                          setReceiptFiles((current) => [...current, ...files]);
                          e.target.value = "";
                        }}
                      />
                    </label>
                  ) : null}
                </div>
                {receiptCount > 0 ? (
                  <span className="myreim-counter">{receiptCount} of 10 receipts</span>
                ) : null}
              </div>
            </div>

            <div className="myreim-modal-actions">
              <button
                type="button"
                className="myreim-btn-cancel"
                onClick={() => setShowForm(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="myreim-btn-save"
                disabled={!canSubmit}
                onClick={() => void submitClaim()}
              >
                {saving ? "Saving…" : "Save"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Claim Detail */}
      {detail && (
        <div className="myreim-modal-overlay" role="presentation">
          <div
            className="myreim-modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="myreim-detail-title"
          >
            <div className="myreim-modal-head">
              <div>
                <h2 id="myreim-detail-title" className="myreim-modal-title">
                  Reimbursement detail
                </h2>
                <p className="myreim-modal-sub">
                  {detail.category?.name ?? "General"} · {statusLabel(detail.status)}
                </p>
              </div>
              <button
                type="button"
                className="myreim-modal-close"
                onClick={() => setDetail(null)}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            <div className="myreim-modal-body">
              <div className="myreim-detail-box">
                <div className="myreim-detail-grid">
                  <div className="myreim-detail-row">
                    <span className="myreim-detail-label">Amount</span>
                    <span className="myreim-detail-val">
                      {money(detail.amountClaimed, detail.currency || orgCurrency)}
                    </span>
                  </div>
                  <div className="myreim-detail-row">
                    <span className="myreim-detail-label">Approved</span>
                    <span className="myreim-detail-val">
                      {detail.amountApproved
                        ? money(detail.amountApproved, detail.currency || orgCurrency)
                        : "Pending"}
                    </span>
                  </div>
                  <div className="myreim-detail-row">
                    <span className="myreim-detail-label">Expense Date</span>
                    <span className="myreim-detail-val">{detail.expenseDate}</span>
                  </div>
                  <div className="myreim-detail-row">
                    <span className="myreim-detail-label">Receipt</span>
                    <span className="myreim-detail-val">
                      {detail.hasReceipt ? (
                        <span className="myreim-receipt-links">
                          {(detail.attachments?.length
                            ? detail.attachments
                            : [
                                {
                                  id: "legacy",
                                  fileName: detail.receiptFileName || "Receipt",
                                  mimeType: "application/octet-stream",
                                  fileSize: 0,
                                },
                              ]
                          ).map((attachment) => (
                            <button
                              key={attachment.id}
                              type="button"
                              className="myreim-link-btn"
                              onClick={() =>
                                void previewClaimReceipt(
                                  detail.id,
                                  attachment.fileName,
                                  attachment.id === "legacy" ? undefined : attachment.id,
                                )
                              }
                            >
                              {attachment.fileName}
                            </button>
                          ))}
                        </span>
                      ) : (
                        "None"
                      )}
                    </span>
                  </div>
                </div>

                <div className="myreim-detail-section">
                  <div className="myreim-detail-section-label">Description</div>
                  <div className="myreim-detail-section-text">{detail.description}</div>
                </div>

                {detail.reviewerComment && (
                  <div className="myreim-detail-section">
                    <div className="myreim-detail-section-label">Reviewer Comment</div>
                    <div className="myreim-detail-section-text">{detail.reviewerComment}</div>
                  </div>
                )}
              </div>
            </div>

            <div className="myreim-modal-actions">
              {detail.status === "rejected" && (
                <button
                  type="button"
                  className="myreim-btn-save"
                  onClick={() => {
                    const d = detail;
                    setDetail(null);
                    openEdit(d);
                  }}
                >
                  Resubmit
                </button>
              )}
              {(detail.status === "submitted" || detail.status === "under_review") && (
                <button
                  type="button"
                  className="myreim-btn-cancel myreim-btn-danger"
                  onClick={() => void withdraw(detail.id)}
                >
                  Withdraw
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {receiptPreview
        ? createPortal(
            <div
              className="reim-proof-overlay"
              role="dialog"
              aria-modal="true"
              aria-label="Receipt preview"
              onClick={(event) => {
                if (event.target === event.currentTarget) closeReceiptPreview();
              }}
            >
              <div className="reim-proof-card">
                <header className="reim-proof-head">
                  <h2>{receiptPreview.name}</h2>
                  <button type="button" className="icon-btn" onClick={closeReceiptPreview}>
                    <X size={18} />
                  </button>
                </header>
                <div className="reim-proof-body">
                  {receiptPreview.loading || !receiptPreview.url ? (
                    <p>Opening receipt…</p>
                  ) : receiptPreview.mime.startsWith("image/") ? (
                    <img src={receiptPreview.url} alt={receiptPreview.name} />
                  ) : receiptPreview.mime.includes("pdf") ||
                    receiptPreview.name.toLowerCase().endsWith(".pdf") ? (
                    <iframe title={receiptPreview.name} src={receiptPreview.url} />
                  ) : (
                    <p>This file cannot be previewed here.</p>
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
