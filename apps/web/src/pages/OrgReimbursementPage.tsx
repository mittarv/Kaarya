import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  Check,
  Copy,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  FileText,
  Info,
  MoreVertical,
  Pencil,
  Plane,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  Trash2,
  Utensils,
  Wifi,
  X,
} from "lucide-react";
import { api, getToken } from "../lib/api";
import { formatDmy } from "../lib/dates";
import { useAppSnackbar } from "../lib/app-snackbar";
import { useResponsivePageSize } from "../lib/useResponsivePageSize";
import { activeMembership, readUser } from "../lib/auth";
import { EXTERNAL_REIMBURSEMENT_EXAMPLE_JSON } from "../lib/external-reimbursement-contract";
import { readStoredOrganizationId } from "../lib/org-routes";
import { orgPath } from "../lib/paths";
import Button from "../ui/Button";
import LoadingMark from "../ui/LoadingMark";
import Select from "../ui/Select";

type Category = {
  id: string;
  name: string;
  policyLimit: string | null;
  limitType: string;
  excessPolicy: string;
  receiptRequired: boolean;
  taxable: boolean;
  status: string;
  description: string | null;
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
  receiptFileSize?: number | null;
  receiptMimeType?: string | null;
  reviewerComment: string | null;
  submittedAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
  payrollCycleId?: string | null;
  payrollCycleName?: string | null;
  events?: Array<{
    id: string;
    action: string;
    fromStatus: string | null;
    toStatus: string | null;
    comment: string | null;
    createdAt: string;
  }>;
  membership?: {
    name: string;
    email: string;
    employeeNumber: string | null;
    department?: string | null;
  };
  category?: {
    id?: string;
    name: string;
    taxable: boolean;
    policyLimit?: string | null;
    limitType?: string | null;
  };
};

const money = (value: string | number | null | undefined, currency = "INR") => {
  if (value === null || value === undefined || value === "") return "—";
  const n = Number(value);
  if (!Number.isFinite(n)) return `${currency} ${value}`;
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(n);
  } catch {
    return `${currency} ${n.toFixed(2)}`;
  }
};

const statusLabel = (status: string) => status.replace(/_/g, " ");

const formatDate = (dateStr: string | null | undefined) => formatDmy(dateStr);

const formatPayrollCycle = (
  payrollCycleId: string | null | undefined,
  payrollCycleName?: string | null,
) => {
  if (payrollCycleName) return payrollCycleName;
  if (!payrollCycleId) return "—";
  const d = new Date(payrollCycleId.length === 7 ? `${payrollCycleId}-01` : payrollCycleId);
  if (!isNaN(d.getTime()) && /^\d{4}/.test(payrollCycleId)) {
    return d.toLocaleDateString("en-GB", { month: "short", year: "numeric" });
  }
  return payrollCycleId;
};

const getLocalDateString = () => {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

const getInitials = (name?: string | null) => {
  if (!name || !name.trim()) return "—";
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return name.trim().slice(0, 2).toUpperCase();
};

const formatFileSize = (bytes?: number | null) => {
  if (bytes === undefined || bytes === null || bytes <= 0) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const getCategoryIcon = (categoryName?: string) => {
  const name = (categoryName || "").toLowerCase();
  if (name.includes("travel") || name.includes("flight") || name.includes("trip")) {
    return <Plane size={14} />;
  }
  if (
    name.includes("meal") ||
    name.includes("food") ||
    name.includes("dinner") ||
    name.includes("lunch")
  ) {
    return <Utensils size={14} />;
  }
  if (
    name.includes("wifi") ||
    name.includes("internet") ||
    name.includes("broadband") ||
    name.includes("phone")
  ) {
    return <Wifi size={14} />;
  }
  return <Receipt size={14} />;
};

const getApprovedDate = (claim: Claim) => {
  const approveEvent = claim.events?.find(
    (e) =>
      e.action === "approve" || e.action === "partial_approve" || e.action === "finance_approve",
  );
  if (approveEvent?.createdAt) return formatDate(approveEvent.createdAt);
  return formatDate(claim.updatedAt || claim.createdAt);
};

const EXTERNAL_REIMBURSEMENT_EXAMPLE = EXTERNAL_REIMBURSEMENT_EXAMPLE_JSON;

function DisbursementMenu({
  anchorRef,
  menuRef,
  children,
}: {
  anchorRef: RefObject<HTMLButtonElement | null>;
  menuRef: RefObject<HTMLDivElement | null>;
  children: ReactNode;
}) {
  const [style, setStyle] = useState<CSSProperties>({ visibility: "hidden" });

  useLayoutEffect(() => {
    const place = () => {
      const anchor = anchorRef.current;
      const menu = menuRef.current;
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      const menuHeight = menu?.offsetHeight ?? 168;
      const menuWidth = menu?.offsetWidth ?? 180;
      const spaceBelow = window.innerHeight - rect.bottom;
      const openUp = spaceBelow < menuHeight + 12 && rect.top > spaceBelow;
      const left = Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8));
      setStyle({
        position: "fixed",
        top: openUp ? Math.max(8, rect.top - menuHeight - 6) : rect.bottom + 6,
        left,
        zIndex: 1000,
        visibility: "visible",
      });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [anchorRef, menuRef]);

  return createPortal(
    <div className="reim-dropdown-menu is-overlay" ref={menuRef} style={style}>
      {children}
    </div>,
    document.body,
  );
}

export default function OrgReimbursementPage({
  permissions,
  payrollEnabled,
}: {
  permissions: string[];
  payrollEnabled: boolean;
}) {
  const { orgSlug = "" } = useParams();
  const { showError, showSuccess } = useAppSnackbar();
  const canManage = permissions.includes("reimbursement.categories.manage");
  const canReview = permissions.includes("reimbursement.claims.review");
  const canFinance = permissions.includes("reimbursement.claims.finance_approve");
  const canDisburse = permissions.includes("reimbursement.disbursement.manage");
  const canView =
    canManage ||
    canReview ||
    canFinance ||
    canDisburse ||
    permissions.includes("reimbursement.reports.view");

  const [tab, setTab] = useState<"review" | "disbursement" | "categories">(
    canReview || canFinance
      ? "review"
      : canDisburse || permissions.includes("reimbursement.reports.view")
        ? "disbursement"
        : "categories",
  );
  const [loading, setLoading] = useState(true);
  const [categories, setCategories] = useState<Category[]>([]);
  const [claims, setClaims] = useState<Claim[]>([]);
  const [threshold, setThreshold] = useState<number | null>(null);
  const [thresholdDraft, setThresholdDraft] = useState("");
  const [thresholdEditing, setThresholdEditing] = useState(false);
  const [reimbursementSource, setReimbursementSource] = useState<"in_house" | "external">(
    "in_house",
  );
  const [externalProvider, setExternalProvider] = useState("");
  const [externalApiUrl, setExternalApiUrl] = useState("");
  const [externalApiToken, setExternalApiToken] = useState("");
  const [externalTokenConfigured, setExternalTokenConfigured] = useState(false);
  const [syncingExternal, setSyncingExternal] = useState(false);
  const [categoryPendingDelete, setCategoryPendingDelete] = useState<Category | null>(null);
  const [deletingCategory, setDeletingCategory] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const user = readUser();
  const orgCurrency =
    activeMembership(user)?.organization?.currency ||
    claims.find((c) => c.currency)?.currency ||
    "INR";

  // Search & Pagination States
  const [categorySearch, setCategorySearch] = useState("");
  const [categoryPage, setCategoryPage] = useState(1);
  const categoryTableRef = useRef<HTMLDivElement>(null);
  const categoryPageSize = useResponsivePageSize({
    containerRef: categoryTableRef,
    measureKey: [tab, categories.length, categorySearch].join(":"),
  });

  const [reviewSearch, setReviewSearch] = useState("");
  const [reviewCategoryFilter, setReviewCategoryFilter] = useState("all");
  const [reviewStatusFilter, setReviewStatusFilter] = useState("all");
  const [reviewDateFilter, setReviewDateFilter] = useState("all");
  const [reviewPage, setReviewPage] = useState(1);
  const reviewTableRef = useRef<HTMLDivElement>(null);
  const reviewPageSize = useResponsivePageSize({
    containerRef: reviewTableRef,
    measureKey: [
      tab,
      claims.length,
      reviewSearch,
      reviewCategoryFilter,
      reviewStatusFilter,
      reviewDateFilter,
    ].join(":"),
  });

  const [disburseSearch, setDisburseSearch] = useState("");
  const [disburseCategoryFilter, setDisburseCategoryFilter] = useState("all");
  const [disburseStatusFilter, setDisburseStatusFilter] = useState("all");
  const [disburseCycleFilter, setDisburseCycleFilter] = useState("all");
  const [disbursePage, setDisbursePage] = useState(1);
  const disburseTableRef = useRef<HTMLDivElement>(null);
  const disbursePageSize = useResponsivePageSize({
    containerRef: disburseTableRef,
    measureKey: [
      tab,
      claims.length,
      disburseSearch,
      disburseCategoryFilter,
      disburseStatusFilter,
      disburseCycleFilter,
    ].join(":"),
  });

  // Modals & Menu
  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [editingCategory, setEditingCategory] = useState<Category | null>(null);
  const [categoryForm, setCategoryForm] = useState({
    name: "",
    policyLimit: "",
    limitType: "per_claim",
    excessPolicy: "block",
    receiptRequired: true,
    taxable: true,
  });

  const [reviewClaim, setReviewClaim] = useState<Claim | null>(null);
  const [reviewMode, setReviewMode] = useState<"approve" | "partial" | "reject">("approve");
  const [reviewAmount, setReviewAmount] = useState("");
  const [partialError, setPartialError] = useState("");
  const [reviewComment, setReviewComment] = useState("");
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
  const reviewCommentRef = useRef<HTMLTextAreaElement | null>(null);

  const [viewClaim, setViewClaim] = useState<Claim | null>(null);
  const [payingClaim, setPayingClaim] = useState<Claim | null>(null);
  const [paymentDate, setPaymentDate] = useState(getLocalDateString);
  const [paymentReference, setPaymentReference] = useState("");
  const [paymentComment, setPaymentComment] = useState("");
  const [isSubmittingPayment, setIsSubmittingPayment] = useState(false);

  const [openMenuClaimId, setOpenMenuClaimId] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const menuAnchorRef = useRef<HTMLButtonElement | null>(null);

  // Close modal on Escape
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (showCategoryModal) setShowCategoryModal(false);
        else if (reviewClaim) setReviewClaim(null);
        else if (viewClaim) setViewClaim(null);
        else if (payingClaim && !isSubmittingPayment) setPayingClaim(null);
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [showCategoryModal, reviewClaim, viewClaim, payingClaim, isSubmittingPayment]);

  // Close dropdown on click outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || menuAnchorRef.current?.contains(target)) return;
      setOpenMenuClaimId(null);
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const load = useCallback(async () => {
    try {
      const [catRes, claimRes] = await Promise.all([
        api<{ success: true; data: Category[] }>("/api/org/payroll/reimbursement-categories"),
        api<{ success: true; data: Claim[] }>("/api/org/payroll/reimbursement-claims"),
      ]);
      setCategories(catRes.data);
      setClaims(claimRes.data);
      if (canManage) {
        try {
          const settings = await api<{
            success: true;
            data: {
              financeThreshold: number | null;
              source?: "in_house" | "external";
              externalProvider?: string | null;
              externalApiUrl?: string | null;
              externalApiTokenConfigured?: boolean;
            };
          }>("/api/org/payroll/reimbursement-categories/settings");
          setThreshold(settings.data.financeThreshold);
          setReimbursementSource(settings.data.source ?? "in_house");
          setExternalProvider(settings.data.externalProvider ?? "");
          setExternalApiUrl(settings.data.externalApiUrl ?? "");
          setExternalTokenConfigured(settings.data.externalApiTokenConfigured ?? false);
          setThresholdDraft(
            settings.data.financeThreshold !== null && settings.data.financeThreshold !== undefined
              ? String(settings.data.financeThreshold)
              : "",
          );
        } catch {
          /* optional */
        }
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not load reimbursement.");
    } finally {
      setLoading(false);
    }
  }, [canManage, showError]);

  useEffect(() => {
    void load();
  }, [load]);

  const reviewQueue = useMemo(
    () => claims.filter((c) => c.status === "submitted" || c.status === "under_review"),
    [claims],
  );
  const financeQueue = useMemo(
    () => claims.filter((c) => c.status === "approved" || c.status === "partially_approved"),
    [claims],
  );
  const disbursementQueue = useMemo(
    () =>
      claims.filter((c) =>
        ["ready_for_payout", "queued_for_payroll", "paid", "payment_failed"].includes(c.status),
      ),
    [claims],
  );

  // Filtered lists
  const filteredCategories = useMemo(() => {
    const q = categorySearch.trim().toLowerCase();
    if (!q) return categories;
    return categories.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.limitType.toLowerCase().includes(q) ||
        (c.policyLimit && c.policyLimit.includes(q)),
    );
  }, [categories, categorySearch]);

  const totalCategoryPages = Math.max(1, Math.ceil(filteredCategories.length / categoryPageSize));
  const paginatedCategories = useMemo(() => {
    const start = (categoryPage - 1) * categoryPageSize;
    return filteredCategories.slice(start, start + categoryPageSize);
  }, [filteredCategories, categoryPage, categoryPageSize]);

  const filteredReviewClaims = useMemo(() => {
    let list = reviewQueue;
    const q = reviewSearch.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (c) =>
          (c.membership?.name && c.membership.name.toLowerCase().includes(q)) ||
          (c.membership?.employeeNumber && c.membership.employeeNumber.toLowerCase().includes(q)) ||
          (c.category?.name && c.category.name.toLowerCase().includes(q)) ||
          (c.description && c.description.toLowerCase().includes(q)) ||
          c.id.toLowerCase().includes(q) ||
          (c.title || "").toLowerCase().includes(q),
      );
    }
    if (reviewCategoryFilter !== "all") {
      list = list.filter((c) => c.category?.name === reviewCategoryFilter);
    }
    if (reviewStatusFilter !== "all") {
      list = list.filter((c) => c.status === reviewStatusFilter);
    }
    if (reviewDateFilter !== "all") {
      const now = new Date();
      list = list.filter((c) => {
        const dateStr = c.submittedAt || c.createdAt || c.expenseDate;
        if (!dateStr) return true;
        const d = new Date(dateStr);
        if (isNaN(d.getTime())) return true;
        if (reviewDateFilter === "this_month") {
          return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
        }
        if (reviewDateFilter === "last_month") {
          const lm = new Date(now.getFullYear(), now.getMonth() - 1, 1);
          return d.getFullYear() === lm.getFullYear() && d.getMonth() === lm.getMonth();
        }
        return true;
      });
    }
    return list;
  }, [reviewQueue, reviewSearch, reviewCategoryFilter, reviewStatusFilter, reviewDateFilter]);

  const totalReviewPages = Math.max(1, Math.ceil(filteredReviewClaims.length / reviewPageSize));
  const paginatedReviewClaims = useMemo(() => {
    const start = (reviewPage - 1) * reviewPageSize;
    return filteredReviewClaims.slice(start, start + reviewPageSize);
  }, [filteredReviewClaims, reviewPage, reviewPageSize]);

  const cycleOptions = useMemo(() => {
    const map = new Map<string, string>();
    disbursementQueue.forEach((c) => {
      if (c.payrollCycleId) {
        map.set(c.payrollCycleId, formatPayrollCycle(c.payrollCycleId, c.payrollCycleName));
      }
    });
    const dynamic = Array.from(map.entries()).map(([cycleId, label]) => ({
      value: cycleId,
      label,
    }));
    return [
      { value: "all", label: "All cycles" },
      { value: "unassigned", label: "Unassigned (—)" },
      ...dynamic,
    ];
  }, [disbursementQueue]);

  const filteredDisbursementClaims = useMemo(() => {
    let list = disbursementQueue;
    const q = disburseSearch.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (c) =>
          (c.membership?.name && c.membership.name.toLowerCase().includes(q)) ||
          (c.membership?.employeeNumber && c.membership.employeeNumber.toLowerCase().includes(q)) ||
          (c.category?.name && c.category.name.toLowerCase().includes(q)) ||
          c.id.toLowerCase().includes(q) ||
          (c.title || "").toLowerCase().includes(q),
      );
    }
    if (disburseCategoryFilter !== "all") {
      list = list.filter((c) => c.category?.name === disburseCategoryFilter);
    }
    if (disburseStatusFilter !== "all") {
      list = list.filter((c) => {
        if (disburseStatusFilter === "pending") return c.status === "ready_for_payout";
        if (disburseStatusFilter === "queued") return c.status === "queued_for_payroll";
        if (disburseStatusFilter === "failed") return c.status === "payment_failed";
        if (disburseStatusFilter === "paid") return c.status === "paid";
        return c.status === disburseStatusFilter;
      });
    }
    if (disburseCycleFilter !== "all") {
      if (disburseCycleFilter === "unassigned") {
        list = list.filter((c) => !c.payrollCycleId);
      } else {
        list = list.filter((c) => c.payrollCycleId === disburseCycleFilter);
      }
    }
    return list;
  }, [
    disbursementQueue,
    disburseSearch,
    disburseCategoryFilter,
    disburseStatusFilter,
    disburseCycleFilter,
  ]);

  const totalDisbursePages = Math.max(
    1,
    Math.ceil(filteredDisbursementClaims.length / disbursePageSize),
  );
  const paginatedDisbursementClaims = useMemo(() => {
    const start = (disbursePage - 1) * disbursePageSize;
    return filteredDisbursementClaims.slice(start, start + disbursePageSize);
  }, [filteredDisbursementClaims, disbursePage, disbursePageSize]);
  const openDisburseClaim =
    paginatedDisbursementClaims.find((row) => row.id === openMenuClaimId) ?? null;

  // Page clamping on reload or filtering shrink
  useEffect(() => {
    if (categoryPage > totalCategoryPages) setCategoryPage(totalCategoryPages);
  }, [categoryPage, totalCategoryPages]);

  useEffect(() => {
    if (reviewPage > totalReviewPages) setReviewPage(totalReviewPages);
  }, [reviewPage, totalReviewPages]);

  useEffect(() => {
    if (disbursePage > totalDisbursePages) setDisbursePage(totalDisbursePages);
  }, [disbursePage, totalDisbursePages]);

  // Unique category names for dropdowns
  const categoryNames = useMemo(() => {
    const names = new Set<string>();
    categories.forEach((c) => names.add(c.name));
    claims.forEach((c) => {
      if (c.category?.name) names.add(c.category.name);
    });
    return Array.from(names);
  }, [categories, claims]);

  if (!canView) {
    return <p className="muted">You do not have permission to view reimbursement.</p>;
  }

  if (loading) {
    return <LoadingMark label="Loading reimbursement" />;
  }

  // Category Actions
  const openAddCategory = () => {
    setEditingCategory(null);
    setCategoryForm({
      name: "",
      policyLimit: "",
      limitType: "per_claim",
      excessPolicy: "block",
      receiptRequired: true,
      taxable: true,
    });
    setShowCategoryModal(true);
  };

  const openEditCategory = (cat: Category) => {
    setEditingCategory(cat);
    setCategoryForm({
      name: cat.name,
      policyLimit: cat.policyLimit ?? "",
      limitType: cat.limitType,
      excessPolicy: cat.excessPolicy,
      receiptRequired: cat.receiptRequired,
      taxable: cat.taxable,
    });
    setShowCategoryModal(true);
  };

  const saveCategory = async () => {
    const name = categoryForm.name.trim();
    if (!name || name.length > 120) {
      showError("Category name is required and must be between 1 and 120 characters.");
      return;
    }

    const limitRaw = categoryForm.policyLimit.trim();
    const policyLimit = Number(limitRaw);
    if (!limitRaw || Number.isNaN(policyLimit) || policyLimit <= 0) {
      showError("Policy limit is required and must be a positive number.");
      return;
    }

    try {
      const payload = {
        name,
        policyLimit,
        limitType: categoryForm.limitType,
        excessPolicy: categoryForm.excessPolicy,
        receiptRequired: categoryForm.receiptRequired,
        taxable: categoryForm.taxable,
      };

      if (editingCategory) {
        await api(`/api/org/payroll/reimbursement-categories/${editingCategory.id}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
        showSuccess("Category updated.");
      } else {
        await api("/api/org/payroll/reimbursement-categories", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        showSuccess("Category created.");
      }

      setShowCategoryModal(false);
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not save category.");
    }
  };

  const toggleCategory = async (row: Category) => {
    const nextStatus = row.status === "active" ? "inactive" : "active";
    setCategories((current) =>
      current.map((category) =>
        category.id === row.id ? { ...category, status: nextStatus } : category,
      ),
    );
    try {
      await api(`/api/org/payroll/reimbursement-categories/${row.id}`, {
        method: "PUT",
        body: JSON.stringify({ status: nextStatus }),
      });
      showSuccess(nextStatus === "active" ? "Category activated." : "Category deactivated.");
    } catch (err) {
      setCategories((current) =>
        current.map((category) =>
          category.id === row.id ? { ...category, status: row.status } : category,
        ),
      );
      showError(err instanceof Error ? err.message : "Could not update category.");
    }
  };

  const deleteCategory = async () => {
    if (!categoryPendingDelete) return;
    setDeletingCategory(true);
    try {
      await api(`/api/org/payroll/reimbursement-categories/${categoryPendingDelete.id}`, {
        method: "DELETE",
      });
      showSuccess("Category deleted.");
      setDeleteError(null);
      setCategoryPendingDelete(null);
      await load();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not delete category.";
      setDeleteError(message);
      showError(message);
    } finally {
      setDeletingCategory(false);
    }
  };

  const saveThreshold = async (): Promise<boolean> => {
    const raw = thresholdDraft.trim();
    const value = raw ? Number(raw) : null;
    if (raw && (value === null || Number.isNaN(value) || value <= 0)) {
      showError("Threshold must be a positive number.");
      return false;
    }
    try {
      const res = await api<{ success: true; data: { financeThreshold: number | null } }>(
        "/api/org/payroll/reimbursement-categories/settings",
        {
          method: "PUT",
          body: JSON.stringify({
            financeThreshold: value,
            source: reimbursementSource,
            externalProvider: externalProvider || null,
            externalApiUrl: externalApiUrl || null,
            externalApiToken: externalApiToken || undefined,
          }),
        },
      );
      setThreshold(res.data.financeThreshold);
      setThresholdDraft(
        res.data.financeThreshold !== null && res.data.financeThreshold !== undefined
          ? String(res.data.financeThreshold)
          : "",
      );
      setThresholdEditing(false);
      setExternalApiToken("");
      if (externalApiToken) setExternalTokenConfigured(true);
      showSuccess("Reimbursement settings saved.");
      return true;
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not save threshold.");
      return false;
    }
  };

  const syncExternalReimbursements = async () => {
    if (!(await saveThreshold())) return;
    setSyncingExternal(true);
    try {
      const result = await api<{
        success: true;
        data: { imported: number; updated: number; skipped: number };
      }>("/api/org/payroll/reimbursement-categories/settings/sync", {
        method: "POST",
        body: JSON.stringify({}),
      });
      showSuccess(
        `Imported ${result.data.imported}; updated ${result.data.updated}; skipped ${result.data.skipped}.`,
      );
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not sync external reimbursements.");
    } finally {
      setSyncingExternal(false);
    }
  };

  const fetchReceipt = async (claim: Claim, attachmentId?: string) => {
    const headers = new Headers();
    const token = getToken();
    if (token) headers.set("Authorization", `Bearer ${token}`);
    const organizationId = readStoredOrganizationId();
    if (organizationId) headers.set("x-organization-id", organizationId);
    const path = attachmentId
      ? `/api/org/payroll/reimbursement-claims/${claim.id}/receipts/${attachmentId}`
      : `/api/org/payroll/reimbursement-claims/${claim.id}/receipt`;
    const res = await fetch(path, { headers });
    if (!res.ok) {
      let message = "Could not load receipt.";
      try {
        const body = (await res.json()) as { message?: string };
        if (body.message) message = body.message;
      } catch {
        /* response was not JSON */
      }
      throw new Error(message);
    }
    const blob = await res.blob();
    return { blob, mime: blob.type || claim.receiptMimeType || "application/octet-stream" };
  };

  const closeReceiptPreview = () => {
    previewTicket.current += 1;
    setReceiptPreview(null);
  };

  const openReceipt = async (claim: Claim, attachmentId?: string, fileName?: string) => {
    const firstAttachment = claim.attachments?.[0];
    const resolvedId =
      attachmentId ??
      (firstAttachment?.id && firstAttachment.id !== "legacy" ? firstAttachment.id : undefined);
    const resolvedName =
      fileName ?? firstAttachment?.fileName ?? claim.receiptFileName ?? "Receipt";
    const cacheKey = resolvedId ? `${claim.id}:${resolvedId}` : claim.id;
    const cached = receiptCache.current.get(cacheKey);
    if (cached) {
      setReceiptPreview(cached);
      return;
    }
    const ticket = ++previewTicket.current;
    const name = resolvedName;
    setReceiptPreview({ url: "", name, mime: "", loading: true });
    try {
      const { blob, mime } = await fetchReceipt(claim, resolvedId);
      const url = URL.createObjectURL(blob);
      const next = { url, name, mime };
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

  const downloadReceipt = async (claim: Claim, attachmentId?: string, fileName?: string) => {
    try {
      const firstAttachment = claim.attachments?.[0];
      const resolvedId =
        attachmentId ??
        (firstAttachment?.id && firstAttachment.id !== "legacy" ? firstAttachment.id : undefined);
      const { blob } = await fetchReceipt(claim, resolvedId);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName || firstAttachment?.fileName || claim.receiptFileName || "receipt";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not download receipt.");
    }
  };

  const openViewClaim = async (row: Claim) => {
    setViewClaim(row);
    setOpenMenuClaimId(null);
    try {
      const res = await api<{ success: true; data: Claim }>(
        `/api/org/payroll/reimbursement-claims/${row.id}`,
      );
      setViewClaim(res.data);
    } catch {
      // Keep row state if detail fetch fails
    }
  };

  const openMarkAsPaid = (claim: Claim) => {
    setPayingClaim(claim);
    setPaymentDate(new Date().toISOString().slice(0, 10));
    setPaymentReference("");
    setPaymentComment("");
    setOpenMenuClaimId(null);
  };

  const handleMarkAsPaidSubmit = async () => {
    if (!payingClaim) return;
    setIsSubmittingPayment(true);
    try {
      let commentCombined = paymentComment.trim();
      if (paymentReference.trim()) {
        commentCombined = `Ref: ${paymentReference.trim()}${commentCombined ? ` - ${commentCombined}` : ""}`;
      }
      await api(`/api/org/payroll/reimbursement-claims/${payingClaim.id}/disbursement`, {
        method: "POST",
        body: JSON.stringify({
          action: "mark_paid",
          paidAt: paymentDate || undefined,
          comment: commentCombined || undefined,
        }),
      });
      showSuccess("Reimbursement claim marked as paid.");
      setPayingClaim(null);
      if (viewClaim?.id === payingClaim.id) {
        setViewClaim(null);
      }
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not mark claim as paid.");
    } finally {
      setIsSubmittingPayment(false);
    }
  };

  const openReview = async (row: Claim, mode: "approve" | "reject" = "approve") => {
    setReviewMode(mode);
    setReviewClaim(row);
    setReviewAmount("");
    setPartialError("");
    setReviewComment("");
    if (mode === "reject") {
      setTimeout(() => reviewCommentRef.current?.focus(), 50);
    }
    try {
      const body = await api<{ success: true; data: Claim }>(
        `/api/org/payroll/reimbursement-claims/${row.id}`,
      );
      setReviewClaim(body.data);
    } catch {
      // Keep list snapshot if detail fetch fails.
    }
  };

  const runReview = async (action: "approve" | "partial" | "reject") => {
    if (!reviewClaim) return;
    if (action === "partial") {
      if (reviewMode !== "partial") {
        setReviewMode("partial");
        setReviewAmount("");
        setPartialError("");
        return;
      }
      const amount = Number(reviewAmount);
      const claimed = Number(reviewClaim.amountClaimed);
      if (!Number.isFinite(amount) || amount <= 0 || amount >= claimed) {
        setPartialError("Enter a partial amount greater than 0 and less than claimed.");
        return;
      }
    }
    setPartialError("");
    try {
      await api(`/api/org/payroll/reimbursement-claims/${reviewClaim.id}/review`, {
        method: "POST",
        body: JSON.stringify({
          action,
          amountApproved: action === "partial" ? Number(reviewAmount) : undefined,
          comment: reviewComment || null,
        }),
      });
      showSuccess("Claim reviewed.");
      setReviewClaim(null);
      setReviewComment("");
      setReviewAmount("");
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not review claim.");
    }
  };

  const financeApprove = async (claim: Claim) => {
    try {
      await api(`/api/org/payroll/reimbursement-claims/${claim.id}/finance-approve`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      showSuccess("Finance approved.");
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not finance-approve.");
    }
  };

  const disburse = async (
    claim: Claim,
    action: "mark_ready" | "queue" | "mark_paid" | "mark_failed",
  ) => {
    try {
      await api(`/api/org/payroll/reimbursement-claims/${claim.id}/disbursement`, {
        method: "POST",
        body: JSON.stringify({ action }),
      });
      showSuccess("Disbursement updated.");
      setOpenMenuClaimId(null);
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not update disbursement.");
    }
  };

  const getDisbursementStatusBadge = (status: string) => {
    if (status === "ready_for_payout" || status === "submitted" || status === "under_review") {
      return <span className="reim-pill is-pending">• Pending</span>;
    }
    if (status === "queued_for_payroll") {
      return <span className="reim-pill is-queued">• Queued</span>;
    }
    if (status === "payment_failed") {
      return <span className="reim-pill is-failed">• Failed</span>;
    }
    if (status === "paid") {
      return <span className="reim-pill is-paid">• Paid</span>;
    }
    return <span className="reim-badge is-gray">{statusLabel(status)}</span>;
  };

  return (
    <div className="reim-page">
      {/* Header */}
      <header className="reim-header">
        <h1 className="reim-title">Reimbursement</h1>
        <p className="reim-subtitle">
          Configure expense categories,review claims, and manage reimbursement payouts.
        </p>
      </header>

      {/* Tabs */}
      <div className="reim-tabs karya-tabs" role="tablist">
        {canReview || canFinance ? (
          <button
            type="button"
            className={`reim-tab${tab === "review" ? " is-active" : ""}`}
            onClick={() => setTab("review")}
          >
            Review
          </button>
        ) : null}
        {canDisburse || permissions.includes("reimbursement.reports.view") ? (
          <button
            type="button"
            className={`reim-tab${tab === "disbursement" ? " is-active" : ""}`}
            onClick={() => setTab("disbursement")}
          >
            Disbursement
          </button>
        ) : null}
        {canManage ? (
          <button
            type="button"
            className={`reim-tab${tab === "categories" ? " is-active" : ""}`}
            onClick={() => setTab("categories")}
          >
            Categories
          </button>
        ) : null}
      </div>

      {/* TAB 1: Categories */}
      {tab === "categories" && canManage ? (
        <section className="reim-card">
          <div className="reim-card-head is-split">
            <div>
              <h2 className="reim-card-title">Categories</h2>
              <p className="reim-card-subtitle">
                Manage expense categories for employee reimbursements.
              </p>
            </div>
            <div className="reim-threshold-group is-corner">
              <span className="reim-threshold-label">
                Second-level approval threshold{" "}
                <span
                  title={
                    threshold !== null
                      ? `Claims above ${threshold.toLocaleString()} require second-level finance approval`
                      : "Claims above this limit will require second-level finance approval"
                  }
                >
                  <Info size={14} />
                </span>
              </span>
              <div className="reim-threshold-controls">
                <div className="reim-threshold-input-wrap">
                  <input
                    className="reim-threshold-input"
                    value={thresholdDraft}
                    onChange={(e) => setThresholdDraft(e.target.value)}
                    placeholder="Amount"
                    title="Enter threshold amount"
                    inputMode="decimal"
                    readOnly={!thresholdEditing}
                    aria-readonly={!thresholdEditing}
                  />
                </div>
                <button
                  type="button"
                  className={`reim-threshold-edit${thresholdEditing ? " is-active" : ""}`}
                  aria-label={thresholdEditing ? "Back" : "Edit threshold"}
                  onClick={() => {
                    if (!thresholdEditing) {
                      setThresholdEditing(true);
                      return;
                    }
                    setThresholdDraft(
                      threshold !== null && threshold !== undefined ? String(threshold) : "",
                    );
                    setThresholdEditing(false);
                  }}
                >
                  {thresholdEditing ? <ArrowLeft size={16} /> : <Pencil size={16} />}
                </button>
                {thresholdEditing ? (
                  <button
                    type="button"
                    className="reim-btn-save-threshold"
                    onClick={() => void saveThreshold()}
                  >
                    Save threshold
                  </button>
                ) : null}
              </div>
            </div>
          </div>
          <div
            className="reim-external-settings"
            style={{
              borderTop: "1px solid var(--line)",
              padding: "1rem 0",
              display: "grid",
              gap: "0.8rem",
            }}
          >
            <h3 className="reim-card-title">Reimbursement source</h3>
            <label className="field">
              <span>Processing mode</span>
              <select
                value={reimbursementSource}
                onChange={(event) =>
                  setReimbursementSource(event.target.value as "in_house" | "external")
                }
              >
                <option value="in_house">In-house (Kaarya)</option>
                <option value="external">External provider</option>
              </select>
            </label>
            {reimbursementSource === "external" ? (
              <>
                <p className="reim-card-subtitle">
                  Before switching from in-house, employees must submit and withdraw drafts and
                  withdraw pending claims. Kaarya blocks the switch while any in-house drafts or
                  pending claims remain, so employees do not lose access to work in progress.
                </p>
                <label className="field">
                  <span>Provider name</span>
                  <input
                    value={externalProvider}
                    onChange={(event) => setExternalProvider(event.target.value)}
                    placeholder="e.g. Acme Expenses"
                  />
                </label>
                <label className="field">
                  <span>Claims API URL</span>
                  <input
                    type="url"
                    value={externalApiUrl}
                    onChange={(event) => setExternalApiUrl(event.target.value)}
                    placeholder="https://provider.example/api/claims"
                  />
                </label>
                <label className="field">
                  <span>
                    Bearer token{" "}
                    {externalTokenConfigured ? "(configured; leave blank to keep)" : "(optional)"}
                  </span>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={externalApiToken}
                    onChange={(event) => setExternalApiToken(event.target.value)}
                  />
                </label>
                <section
                  aria-labelledby="external-contract-title"
                  style={{
                    background: "var(--bg)",
                    border: "1px solid var(--line)",
                    borderRadius: "0.9rem",
                    padding: "1rem",
                    display: "grid",
                    gap: "0.6rem",
                  }}
                >
                  <h4 id="external-contract-title" className="reim-card-title">
                    Supported external API format
                  </h4>
                  <p className="reim-card-subtitle">
                    Kaarya sends a GET request to the URL above, accepts JSON directly or inside a{" "}
                    <code>data</code> array, and sends an optional token as{" "}
                    <code>Authorization: Bearer …</code>. Match employees with{" "}
                    <code>employeeEmail</code> (preferred) or <code>employeeNumber</code>. Each
                    claim also needs <code>externalId</code>, title, category, ISO expense date,
                    currency, and amount. Imported claims are submitted for employer review; sync is
                    idempotent by <code>externalId</code>.
                  </p>
                  <pre
                    style={{
                      margin: 0,
                      padding: "0.8rem",
                      overflow: "auto",
                      borderRadius: "0.6rem",
                      background: "var(--surface)",
                      border: "1px solid var(--line)",
                    }}
                  >
                    <code>{EXTERNAL_REIMBURSEMENT_EXAMPLE}</code>
                  </pre>
                  <div style={{ display: "flex", gap: "0.6rem", flexWrap: "wrap" }}>
                    <Button
                      variant="ghost"
                      onClick={() =>
                        void navigator.clipboard.writeText(EXTERNAL_REIMBURSEMENT_EXAMPLE).then(
                          () => showSuccess("Example copied."),
                          () => showError("Could not copy example."),
                        )
                      }
                    >
                      <Copy size={15} /> Copy example
                    </Button>
                    <Link
                      to={orgPath(orgSlug, "reimbursement-provider-format")}
                      className="btn ghost"
                    >
                      <FileText size={15} /> Full format guide
                    </Link>
                    <Button
                      variant="ghost"
                      disabled={syncingExternal || !externalApiUrl}
                      onClick={() => void syncExternalReimbursements()}
                    >
                      <RefreshCw size={15} /> {syncingExternal ? "Syncing…" : "Sync now"}
                    </Button>
                    <Button onClick={() => void saveThreshold()}>Save provider settings</Button>
                  </div>
                </section>
              </>
            ) : (
              <Button onClick={() => void saveThreshold()}>Save reimbursement settings</Button>
            )}
          </div>
          <div className="reim-toolbar">
            {/* Search - only displayed if categories exist */}
            {categories.length > 0 ? (
              <div className="reim-search-box">
                <Search className="reim-search-icon" size={16} />
                <input
                  type="search"
                  className="reim-search-input"
                  placeholder="Search categories..."
                  value={categorySearch}
                  onChange={(e) => {
                    setCategorySearch(e.target.value);
                    setCategoryPage(1);
                  }}
                />
              </div>
            ) : null}

            {/* Add Category */}
            <button type="button" className="reim-btn-primary" onClick={openAddCategory}>
              <Plus size={16} /> Add category
            </button>
          </div>

          {/* Table */}
          {filteredCategories.length === 0 ? (
            <div className="reim-empty-state">
              <Receipt size={32} />
              <h3>No categories found</h3>
              <p>
                {categorySearch
                  ? "No expense categories matched your search criteria."
                  : "Create Travel, Meals, Internet, or any expense bucket your entity reimburses."}
              </p>
            </div>
          ) : (
            <div ref={categoryTableRef} className="reim-table-wrap">
              <table className="reim-table">
                <thead>
                  <tr>
                    <th>Category</th>
                    <th>Policy Limit</th>
                    <th>Limit Type</th>
                    <th>Receipt</th>
                    <th>Taxable</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedCategories.map((row) => (
                    <tr key={row.id}>
                      <td className="reim-cell-bold">{row.name}</td>
                      <td>{row.policyLimit ? money(row.policyLimit, orgCurrency) : "—"}</td>
                      <td>{row.limitType === "per_month" ? "Per Month" : "Per Claim"}</td>
                      <td>
                        <span
                          className={`reim-badge ${row.receiptRequired ? "is-green" : "is-blue"}`}
                        >
                          {row.receiptRequired ? "Expected" : "Optional"}
                        </span>
                      </td>
                      <td>
                        <span className={`reim-badge ${row.taxable ? "is-amber" : "is-gray"}`}>
                          {row.taxable ? "Yes" : "No"}
                        </span>
                      </td>
                      <td>
                        <span
                          className={`reim-badge ${
                            row.status === "active" ? "is-status-active" : "is-status-inactive"
                          }`}
                        >
                          <span className="reim-status-dot" />
                          {row.status.toUpperCase()}
                        </span>
                      </td>
                      <td>
                        <div className="reim-actions-row">
                          <button
                            type="button"
                            className="reim-link-action"
                            onClick={() => openEditCategory(row)}
                          >
                            <Pencil size={14} /> Edit
                          </button>
                          <label className="reim-row-toggle">
                            <span className="sr-only">
                              {row.status === "active" ? "Deactivate" : "Activate"} {row.name}
                            </span>
                            <span className="reim-switch">
                              <input
                                type="checkbox"
                                checked={row.status === "active"}
                                onChange={() => void toggleCategory(row)}
                                aria-label={
                                  row.status === "active"
                                    ? `Deactivate ${row.name}`
                                    : `Activate ${row.name}`
                                }
                              />
                              <span className="reim-slider" />
                            </span>
                          </label>
                          <button
                            type="button"
                            className="reim-link-action is-danger"
                            onClick={() => {
                              setDeleteError(null);
                              setCategoryPendingDelete(row);
                            }}
                          >
                            <Trash2 size={14} /> Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Pagination Footer */}
          {totalCategoryPages > 1 ? (
            <div className="reim-pagination-bar">
              <span>
                Showing {(categoryPage - 1) * categoryPageSize + 1}–
                {Math.min(categoryPage * categoryPageSize, filteredCategories.length)} of{" "}
                {filteredCategories.length} categories
              </span>
              <div className="reim-pagination-nav">
                <button
                  type="button"
                  className="reim-page-btn"
                  disabled={categoryPage <= 1}
                  onClick={() => setCategoryPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft size={16} />
                </button>
                {Array.from({ length: totalCategoryPages }, (_, i) => i + 1).map((p) => (
                  <button
                    key={p}
                    type="button"
                    className={`reim-page-btn${categoryPage === p ? " is-active" : ""}`}
                    onClick={() => setCategoryPage(p)}
                  >
                    {p}
                  </button>
                ))}
                <button
                  type="button"
                  className="reim-page-btn"
                  disabled={categoryPage >= totalCategoryPages}
                  onClick={() => setCategoryPage((p) => Math.min(totalCategoryPages, p + 1))}
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {/* TAB 2: Review */}
      {tab === "review" ? (
        <section className="reim-card">
          <div className="reim-card-head">
            <h2 className="reim-card-title">Pending review</h2>
            <p className="reim-card-subtitle">Review and approve reimbursements from your team.</p>
          </div>

          {/* Search & Filters - only when claims are present */}
          {reviewQueue.length > 0 ? (
            <div className="reim-toolbar">
              {/* Search */}
              <div className="reim-search-box">
                <Search className="reim-search-icon" size={16} />
                <input
                  type="search"
                  className="reim-search-input"
                  placeholder="Search by employee, category, or description..."
                  value={reviewSearch}
                  onChange={(e) => {
                    setReviewSearch(e.target.value);
                    setReviewPage(1);
                  }}
                />
              </div>

              {/* Filters with standard custom Select */}
              <div className="reim-filters-wrap">
                <div className="reim-filter-unit">
                  <label className="reim-filter-label">Category</label>
                  <Select
                    matchTrigger
                    value={reviewCategoryFilter}
                    onChange={(val) => {
                      setReviewCategoryFilter(val);
                      setReviewPage(1);
                    }}
                    options={[
                      { value: "all", label: "All" },
                      ...categoryNames.map((name) => ({ value: name, label: name })),
                    ]}
                  />
                </div>

                <div className="reim-filter-unit">
                  <label className="reim-filter-label">Status</label>
                  <Select
                    matchTrigger
                    value={reviewStatusFilter}
                    onChange={(val) => {
                      setReviewStatusFilter(val);
                      setReviewPage(1);
                    }}
                    options={[
                      { value: "all", label: "All" },
                      { value: "submitted", label: "Submitted" },
                      { value: "under_review", label: "Under Review" },
                    ]}
                  />
                </div>

                <div className="reim-filter-unit">
                  <label className="reim-filter-label">Date range</label>
                  <Select
                    matchTrigger
                    value={reviewDateFilter}
                    onChange={(val) => {
                      setReviewDateFilter(val);
                      setReviewPage(1);
                    }}
                    options={[
                      { value: "all", label: "All time" },
                      { value: "this_month", label: "This Month" },
                      { value: "last_month", label: "Last Month" },
                    ]}
                  />
                </div>
              </div>
            </div>
          ) : null}

          {/* Table / Empty State */}
          {filteredReviewClaims.length === 0 ? (
            <div className="reim-empty-state">
              <Receipt size={32} />
              <h3>Nothing to review</h3>
              <p>Submitted reimbursements from your team will appear here.</p>
            </div>
          ) : (
            <div ref={reviewTableRef} className="reim-table-wrap reim-review-table-wrap">
              <table className="reim-table reim-review-table">
                <thead>
                  <tr>
                    <th className="reim-review-col-title">Title</th>
                    <th className="reim-review-col-emp">Employee</th>
                    <th className="reim-review-col-date">Requested On</th>
                    <th className="reim-review-col-type">Type</th>
                    <th className="reim-review-col-reason">Reason</th>
                    <th className="reim-review-col-amount">Amount</th>
                    <th className="reim-review-col-attach">Attachment(s)</th>
                    <th className="reim-review-col-status">Status</th>
                    <th className="reim-review-col-actions">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedReviewClaims.map((row) => (
                    <tr key={row.id}>
                      <td className="reim-review-col-title" title={row.title || undefined}>
                        <div className="reim-review-title-text">{row.title || "—"}</div>
                      </td>
                      <td className="reim-review-col-emp">
                        <div className="reim-cell-employee">
                          <span
                            className="reim-employee-name"
                            title={row.membership?.name || "Employee"}
                          >
                            {row.membership?.name || "Employee"}
                          </span>
                          <span className="reim-employee-meta">
                            {row.membership?.employeeNumber || row.membership?.email || ""}
                          </span>
                        </div>
                      </td>
                      <td className="reim-review-col-date">
                        {formatDate(row.submittedAt || row.createdAt || row.expenseDate)}
                      </td>
                      <td className="reim-review-col-type" title={row.category?.name || undefined}>
                        <div className="reim-review-type-text">{row.category?.name || "—"}</div>
                      </td>
                      <td className="reim-review-col-reason" title={row.description || undefined}>
                        <div className="reim-review-reason-text">{row.description}</div>
                      </td>
                      <td className="reim-cell-bold reim-review-col-amount">
                        {money(row.amountClaimed, row.currency)}
                      </td>
                      <td className="reim-review-col-attach">
                        {row.hasReceipt ? (
                          <button
                            type="button"
                            className="reim-link-action view-action"
                            onClick={() => void openReceipt(row)}
                          >
                            View
                          </button>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="reim-review-col-status">
                        <span
                          className={`reim-pill ${row.status === "under_review" ? "is-queued" : "is-pending"}`}
                        >
                          {row.status === "under_review" ? "Under Review" : "Pending"}
                        </span>
                      </td>
                      <td className="reim-review-col-actions">
                        {canReview ? (
                          <div className="reim-actions-row">
                            <button
                              type="button"
                              className="reim-icon-btn is-check"
                              title="Review and approve"
                              onClick={() => void openReview(row)}
                            >
                              <Check size={16} />
                            </button>
                            <button
                              type="button"
                              className="reim-icon-btn is-cross"
                              title="Review and reject"
                              onClick={() => void openReview(row, "reject")}
                            >
                              <X size={16} />
                            </button>
                          </div>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Pagination Footer */}
          {totalReviewPages > 1 ? (
            <div className="reim-pagination-bar">
              <span>
                Showing {(reviewPage - 1) * reviewPageSize + 1}–
                {Math.min(reviewPage * reviewPageSize, filteredReviewClaims.length)} of{" "}
                {filteredReviewClaims.length} reimbursements
              </span>
              <div className="reim-pagination-nav">
                <button
                  type="button"
                  className="reim-page-btn"
                  disabled={reviewPage <= 1}
                  onClick={() => setReviewPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft size={16} />
                </button>
                {Array.from({ length: totalReviewPages }, (_, i) => i + 1).map((p) => (
                  <button
                    key={p}
                    type="button"
                    className={`reim-page-btn${reviewPage === p ? " is-active" : ""}`}
                    onClick={() => setReviewPage(p)}
                  >
                    {p}
                  </button>
                ))}
                <button
                  type="button"
                  className="reim-page-btn"
                  disabled={reviewPage >= totalReviewPages}
                  onClick={() => setReviewPage((p) => Math.min(totalReviewPages, p + 1))}
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>
          ) : null}

          {/* Finance Queue Section */}
          {canFinance && financeQueue.length > 0 ? (
            <div style={{ marginTop: "2rem" }}>
              <div className="reim-card-head" style={{ marginBottom: "1rem" }}>
                <h3 className="reim-card-title">Awaiting finance approval</h3>
                <p className="reim-card-subtitle">
                  Reimbursements requiring second-level finance sign-off before payout.
                </p>
              </div>
              <div className="reim-table-wrap">
                <table className="reim-table">
                  <thead>
                    <tr>
                      <th>Employee</th>
                      <th>Category</th>
                      <th>Approved amount</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {financeQueue.map((row) => (
                      <tr key={row.id}>
                        <td>
                          <div className="reim-cell-employee">
                            <span className="reim-employee-name">
                              {row.membership?.name || "Employee"}
                            </span>
                            <span className="reim-employee-meta">
                              {row.membership?.employeeNumber || row.membership?.email || ""}
                            </span>
                          </div>
                        </td>
                        <td>{row.category?.name || "—"}</td>
                        <td className="reim-cell-bold">
                          {money(row.amountApproved, row.currency)}
                        </td>
                        <td>
                          <span className="reim-pill is-pending">{statusLabel(row.status)}</span>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="reim-link-action is-primary"
                            onClick={() => void financeApprove(row)}
                          >
                            Finance approve
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {/* TAB 3: Disbursement */}
      {tab === "disbursement" ? (
        <section className="reim-card">
          <div className="reim-card-head">
            <h2 className="reim-card-title">Payout queue</h2>
            <p className="reim-card-subtitle">
              View approved claims that are ready for payroll processing.
            </p>
          </div>

          {/* Search & Filters - only when claims are present */}
          {disbursementQueue.length > 0 ? (
            <div className="reim-toolbar">
              {/* Search */}
              <div className="reim-search-box">
                <Search className="reim-search-icon" size={16} />
                <input
                  type="search"
                  className="reim-search-input"
                  placeholder="Search by employee or category..."
                  value={disburseSearch}
                  onChange={(e) => {
                    setDisburseSearch(e.target.value);
                    setDisbursePage(1);
                  }}
                />
              </div>

              {/* Filters with standard custom Select */}
              <div className="reim-filters-wrap">
                <div className="reim-filter-unit">
                  <label className="reim-filter-label">Category</label>
                  <Select
                    matchTrigger
                    value={disburseCategoryFilter}
                    onChange={(val) => {
                      setDisburseCategoryFilter(val);
                      setDisbursePage(1);
                    }}
                    options={[
                      { value: "all", label: "All" },
                      ...categoryNames.map((name) => ({ value: name, label: name })),
                    ]}
                  />
                </div>

                <div className="reim-filter-unit">
                  <label className="reim-filter-label">Payment Status</label>
                  <Select
                    matchTrigger
                    value={disburseStatusFilter}
                    onChange={(val) => {
                      setDisburseStatusFilter(val);
                      setDisbursePage(1);
                    }}
                    options={[
                      { value: "all", label: "All" },
                      { value: "pending", label: "Pending" },
                      { value: "queued", label: "Queued" },
                      { value: "paid", label: "Paid" },
                      { value: "failed", label: "Failed" },
                    ]}
                  />
                </div>

                <div className="reim-filter-unit">
                  <label className="reim-filter-label">Payroll Cycle</label>
                  <Select
                    matchTrigger
                    value={disburseCycleFilter}
                    onChange={(val) => {
                      setDisburseCycleFilter(val);
                      setDisbursePage(1);
                    }}
                    options={cycleOptions}
                  />
                </div>
              </div>
            </div>
          ) : null}

          {/* Table / Empty State */}
          {filteredDisbursementClaims.length === 0 ? (
            <div className="reim-empty-state">
              <Receipt size={32} />
              <h3>Queue is empty</h3>
              <p>Approved claims ready for payroll will show here.</p>
            </div>
          ) : (
            <div ref={disburseTableRef} className="reim-table-wrap reim-payout-table-wrap">
              <table className="reim-table reim-payout-table">
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>Category</th>
                    <th>Amount claimed</th>
                    <th className="reim-payout-cycle">Payroll Cycle</th>
                    <th className="reim-payout-status">Status</th>
                    <th>Approved On</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedDisbursementClaims.map((row) => {
                    return (
                      <tr key={row.id}>
                        <td>
                          <div className="reim-cell-employee">
                            <span className="reim-employee-name">
                              {row.membership?.name || "Employee"}
                            </span>
                            <span className="reim-employee-meta">
                              {row.membership?.employeeNumber || row.membership?.email || ""}
                              {row.membership?.department ? ` • ${row.membership.department}` : ""}
                            </span>
                          </div>
                        </td>
                        <td>{row.category?.name || "—"}</td>
                        <td className="reim-cell-bold">
                          {money(row.amountApproved || row.amountClaimed, row.currency)}
                        </td>
                        <td className="reim-payout-cycle">
                          {formatPayrollCycle(row.payrollCycleId, row.payrollCycleName)}
                        </td>
                        <td className="reim-payout-status">
                          {getDisbursementStatusBadge(row.status)}
                        </td>
                        <td>{getApprovedDate(row)}</td>
                        <td>
                          <div className="reim-actions-row">
                            <button
                              type="button"
                              className="reim-link-action is-primary view-action"
                              onClick={() => void openViewClaim(row)}
                            >
                              View
                            </button>
                            {canDisburse && row.status !== "paid" ? (
                              <div className="reim-dropdown-anchor">
                                <button
                                  type="button"
                                  className="reim-dots-btn"
                                  ref={openMenuClaimId === row.id ? menuAnchorRef : undefined}
                                  aria-label="Claim actions"
                                  aria-expanded={openMenuClaimId === row.id}
                                  onClick={() =>
                                    setOpenMenuClaimId(openMenuClaimId === row.id ? null : row.id)
                                  }
                                >
                                  <MoreVertical size={16} />
                                </button>
                              </div>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {openDisburseClaim ? (
            <DisbursementMenu anchorRef={menuAnchorRef} menuRef={menuRef}>
              {canDisburse &&
              (openDisburseClaim.status === "ready_for_payout" ||
                openDisburseClaim.status === "queued_for_payroll") ? (
                <button
                  type="button"
                  className="reim-menu-item"
                  onClick={() => openMarkAsPaid(openDisburseClaim)}
                >
                  <Check size={14} /> Mark as Paid
                </button>
              ) : null}
              {canDisburse && payrollEnabled && openDisburseClaim.status === "ready_for_payout" ? (
                <button
                  type="button"
                  className="reim-menu-item"
                  onClick={() => void disburse(openDisburseClaim, "queue")}
                >
                  Queue for Payroll
                </button>
              ) : null}
              {canDisburse && openDisburseClaim.status === "payment_failed" ? (
                <button
                  type="button"
                  className="reim-menu-item"
                  onClick={() => void disburse(openDisburseClaim, "mark_ready")}
                >
                  Re-open
                </button>
              ) : null}
              {canDisburse &&
              openDisburseClaim.status !== "paid" &&
              openDisburseClaim.status !== "payment_failed" ? (
                <button
                  type="button"
                  className="reim-menu-item"
                  onClick={() => void disburse(openDisburseClaim, "mark_failed")}
                >
                  <X size={14} /> Mark as Failed
                </button>
              ) : null}
            </DisbursementMenu>
          ) : null}

          {/* Pagination Footer */}
          {totalDisbursePages > 1 ? (
            <div className="reim-pagination-bar">
              <span>
                Showing {(disbursePage - 1) * disbursePageSize + 1}–
                {Math.min(disbursePage * disbursePageSize, filteredDisbursementClaims.length)} of{" "}
                {filteredDisbursementClaims.length} claims
              </span>
              <div className="reim-pagination-nav">
                <button
                  type="button"
                  className="reim-page-btn"
                  disabled={disbursePage <= 1}
                  onClick={() => setDisbursePage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft size={16} />
                </button>
                {Array.from({ length: totalDisbursePages }, (_, i) => i + 1).map((p) => (
                  <button
                    key={p}
                    type="button"
                    className={`reim-page-btn${disbursePage === p ? " is-active" : ""}`}
                    onClick={() => setDisbursePage(p)}
                  >
                    {p}
                  </button>
                ))}
                <button
                  type="button"
                  className="reim-page-btn"
                  disabled={disbursePage >= totalDisbursePages}
                  onClick={() => setDisbursePage((p) => Math.min(totalDisbursePages, p + 1))}
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Modal: New / Edit Category */}
      {showCategoryModal ? (
        <div
          className="reim-modal-overlay"
          role="dialog"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowCategoryModal(false);
          }}
        >
          <div className="modal-card reim-modal-card">
            <header className="reim-modal-head">
              <div>
                <h2 className="reim-modal-title">
                  {editingCategory ? "Edit Category" : "Add Category"}
                </h2>
                <p className="reim-modal-sub">
                  Create an expense category for employee reimbursements.
                </p>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setShowCategoryModal(false)}
              >
                <X size={18} />
              </button>
            </header>

            <div className="reim-modal-body">
              <div className="reim-form-group">
                <label className="reim-form-label">
                  <span>Name</span>
                  <span className="reim-req">*</span>
                </label>
                <input
                  className="reim-form-input"
                  value={categoryForm.name}
                  onChange={(e) => setCategoryForm((c) => ({ ...c, name: e.target.value }))}
                  placeholder="Enter Category name"
                />
              </div>

              <div className="reim-form-group">
                <label className="reim-form-label" htmlFor="reim-policy-limit">
                  <span>Policy limit</span>
                  <span className="reim-req">*</span>
                </label>
                <input
                  id="reim-policy-limit"
                  className="reim-form-input"
                  value={categoryForm.policyLimit}
                  onChange={(e) => setCategoryForm((c) => ({ ...c, policyLimit: e.target.value }))}
                  placeholder="Enter limit amount"
                  inputMode="decimal"
                  required
                />
              </div>

              <div className="reim-form-group">
                <label className="reim-form-label">Limit Type</label>
                <Select
                  matchTrigger
                  value={categoryForm.limitType}
                  onChange={(val) => setCategoryForm((c) => ({ ...c, limitType: val }))}
                  options={[
                    { value: "per_claim", label: "Per Claim" },
                    { value: "per_month", label: "Per Month" },
                  ]}
                />
              </div>

              <div className="reim-form-group">
                <label className="reim-form-label">Excess Policy</label>
                <Select
                  matchTrigger
                  value={categoryForm.excessPolicy}
                  onChange={(val) => setCategoryForm((c) => ({ ...c, excessPolicy: val }))}
                  options={[
                    { value: "block", label: "Block" },
                    { value: "allow_with_flag", label: "Allow with flag" },
                  ]}
                />
              </div>

              {/* Taxable Toggle */}
              <label className="reim-toggle-row">
                <div className="reim-switch">
                  <input
                    type="checkbox"
                    checked={categoryForm.taxable}
                    onChange={(e) => setCategoryForm((c) => ({ ...c, taxable: e.target.checked }))}
                  />
                  <span className="reim-slider" />
                </div>
                <div className="reim-toggle-text">
                  <span className="reim-toggle-title">Taxable</span>
                  <span className="reim-toggle-sub">Mark if this component is taxable.</span>
                </div>
              </label>

              {/* Receipt Required Toggle */}
              <label className="reim-toggle-row">
                <div className="reim-switch">
                  <input
                    type="checkbox"
                    checked={categoryForm.receiptRequired}
                    onChange={(e) =>
                      setCategoryForm((c) => ({
                        ...c,
                        receiptRequired: e.target.checked,
                      }))
                    }
                  />
                  <span className="reim-slider" />
                </div>
                <div className="reim-toggle-text">
                  <span className="reim-toggle-title">Receipt required</span>
                  <span className="reim-toggle-sub">
                    When enabled, employees must upload at least one receipt to submit a claim in
                    this category.
                  </span>
                </div>
              </label>
            </div>

            <footer className="reim-modal-footer">
              <button
                type="button"
                className="reim-btn-modal-cancel"
                onClick={() => setShowCategoryModal(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="reim-btn-modal-save"
                onClick={() => void saveCategory()}
                disabled={!categoryForm.name.trim() || !categoryForm.policyLimit.trim()}
              >
                Save
              </button>
            </footer>
          </div>
        </div>
      ) : null}

      {categoryPendingDelete ? (
        <div
          className="reim-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reim-delete-category-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deletingCategory) setCategoryPendingDelete(null);
          }}
        >
          <div className="modal-card reim-modal-card">
            <header className="reim-modal-head">
              <div>
                <h2 id="reim-delete-category-title" className="reim-modal-title">
                  Delete category
                </h2>
                <p className="reim-modal-sub">
                  Delete {categoryPendingDelete.name}? Categories that already have claims cannot be
                  deleted.
                </p>
                {deleteError ? <p className="field-error">{deleteError}</p> : null}
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setCategoryPendingDelete(null)}
                disabled={deletingCategory}
              >
                <X size={18} />
              </button>
            </header>
            <footer className="reim-modal-footer">
              <button
                type="button"
                className="reim-btn-modal-cancel"
                onClick={() => setCategoryPendingDelete(null)}
                disabled={deletingCategory}
              >
                Cancel
              </button>
              <button
                type="button"
                className="reim-btn-modal-save is-danger"
                onClick={() => void deleteCategory()}
                disabled={deletingCategory}
              >
                {deletingCategory ? "Deleting..." : "Delete"}
              </button>
            </footer>
          </div>
        </div>
      ) : null}

      {/* Modal: Review Claim */}
      {reviewClaim ? (
        <div
          className="reim-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-review-claim-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setReviewClaim(null);
          }}
        >
          <div className="modal-card reim-modal-card">
            <header className="reim-modal-head">
              <h2 id="modal-review-claim-title" className="reim-modal-title">
                {reviewMode === "reject" ? "Reject claim" : "Review claim"}
              </h2>
              <button type="button" className="icon-btn" onClick={() => setReviewClaim(null)}>
                <X size={18} />
              </button>
            </header>
            <div className="reim-modal-body">
              <div
                style={{
                  background: "var(--surface-raised, #f8fafc)",
                  padding: "0.85rem 1rem",
                  borderRadius: "0.55rem",
                  border: "1px solid var(--line, #e2e8f0)",
                }}
              >
                <p style={{ margin: "0 0 0.35rem 0", fontWeight: 600 }}>
                  {reviewClaim.membership?.name} ({reviewClaim.membership?.employeeNumber || "EMP"})
                </p>
                <p style={{ margin: "0 0 0.35rem 0", fontSize: "0.875rem" }}>
                  Category: <strong>{reviewClaim.category?.name}</strong> · Claimed:{" "}
                  <strong>{money(reviewClaim.amountClaimed, reviewClaim.currency)}</strong>
                </p>
                <p style={{ margin: "0 0 0.35rem 0", fontSize: "0.875rem", color: "var(--muted)" }}>
                  Expense date: {formatDate(reviewClaim.expenseDate)}
                </p>
                {reviewClaim.description ? (
                  <p style={{ margin: "0.35rem 0 0 0", fontSize: "0.875rem" }}>
                    Description: {reviewClaim.description}
                  </p>
                ) : null}
              </div>

              <div style={{ fontSize: "0.875rem" }}>
                Receipt:{" "}
                {reviewClaim.hasReceipt ? (
                  <button
                    type="button"
                    className="reim-link-action is-primary"
                    onClick={() => void openReceipt(reviewClaim)}
                  >
                    Preview
                  </button>
                ) : (
                  <span className="muted">None attached</span>
                )}
              </div>

              {reviewMode === "partial" ? (
                <div className="reim-form-group">
                  <label className="reim-form-label">
                    <span>Partial amount</span>
                    <span className="reim-req">*</span>
                  </label>
                  <input
                    className="reim-form-input"
                    value={reviewAmount}
                    onChange={(e) => {
                      setReviewAmount(e.target.value);
                      setPartialError("");
                    }}
                    placeholder="Less than the claimed amount"
                    inputMode="decimal"
                  />
                  {partialError ? (
                    <p className="field-error">{partialError}</p>
                  ) : (
                    <p className="muted" style={{ margin: "0.35rem 0 0", fontSize: "0.8rem" }}>
                      Claimed {money(reviewClaim.amountClaimed, reviewClaim.currency)}. Enter a
                      smaller amount.
                    </p>
                  )}
                </div>
              ) : null}

              <div className="reim-form-group">
                <label className="reim-form-label">
                  Reviewer Comment {reviewMode === "reject" && <span className="reim-req">*</span>}
                </label>
                <textarea
                  ref={reviewCommentRef}
                  className="reim-form-textarea"
                  rows={2}
                  value={reviewComment}
                  onChange={(e) => setReviewComment(e.target.value)}
                  placeholder={
                    reviewMode === "reject"
                      ? "Reason for rejecting this claim..."
                      : "Optional review remarks"
                  }
                />
              </div>
            </div>
            <footer className="reim-modal-footer">
              {reviewMode === "reject" ? (
                <>
                  <Button type="button" variant="ghost" onClick={() => setReviewClaim(null)}>
                    Cancel
                  </Button>
                  <Button type="button" variant="ghost" onClick={() => setReviewMode("approve")}>
                    Switch to approve
                  </Button>
                  <Button
                    type="button"
                    style={{ background: "#dc2626", borderColor: "#dc2626", color: "#ffffff" }}
                    onClick={() => void runReview("reject")}
                  >
                    Reject claim
                  </Button>
                </>
              ) : (
                <>
                  <Button type="button" variant="ghost" onClick={() => void runReview("reject")}>
                    Reject
                  </Button>
                  <Button type="button" variant="ghost" onClick={() => void runReview("partial")}>
                    {reviewMode === "partial" ? "Confirm partial" : "Partial approve"}
                  </Button>
                  <Button type="button" onClick={() => void runReview("approve")}>
                    Approve full
                  </Button>
                </>
              )}
            </footer>
          </div>
        </div>
      ) : null}

      {/* Modal: View Claim in Disbursement */}
      {viewClaim ? (
        <div
          className="reim-modal-overlay"
          role="dialog"
          onClick={(e) => {
            if (e.target === e.currentTarget) setViewClaim(null);
          }}
        >
          <div className="modal-card reim-modal-card" style={{ maxWidth: "560px" }}>
            <header className="reim-modal-head">
              <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
                <h2 className="reim-modal-title" style={{ margin: 0 }}>
                  Reimbursement Claim
                </h2>
                {getDisbursementStatusBadge(viewClaim.status)}
              </div>
              <button type="button" className="icon-btn" onClick={() => setViewClaim(null)}>
                <X size={18} />
              </button>
            </header>

            {/* Employee User Row */}
            <div className="reim-modal-user-row">
              <div className="reim-avatar-circle">{getInitials(viewClaim.membership?.name)}</div>
              <div className="reim-modal-user-info">
                <span className="reim-modal-user-name">
                  {viewClaim.membership?.name || "Employee"}
                </span>
                <span className="reim-modal-user-meta">
                  {viewClaim.membership?.employeeNumber || viewClaim.membership?.email || ""}
                  {viewClaim.membership?.department ? ` • ${viewClaim.membership.department}` : ""}
                </span>
              </div>
            </div>

            {/* Claim Information Box */}
            <div className="reim-detail-box">
              <div className="reim-detail-head">
                <h3>Claim information</h3>
                {canReview &&
                (viewClaim.status === "submitted" || viewClaim.status === "under_review") ? (
                  <button
                    type="button"
                    className="reim-btn-edit-claim"
                    onClick={() => {
                      const c = viewClaim;
                      setViewClaim(null);
                      void openReview(c);
                    }}
                  >
                    <Pencil size={12} /> Edit
                  </button>
                ) : null}
              </div>

              <div className="reim-detail-grid">
                {/* Left Column */}
                <div style={{ display: "flex", flexDirection: "column", gap: "0.65rem" }}>
                  <div className="reim-detail-row">
                    <span className="reim-detail-label">Title</span>
                    <span className="reim-detail-val">{viewClaim.title || "—"}</span>
                  </div>
                  <div className="reim-detail-row">
                    <span className="reim-detail-label">Type of reimbursement</span>
                    <span className="reim-detail-val">
                      {getCategoryIcon(viewClaim.category?.name)}
                      <span>{viewClaim.category?.name || "—"}</span>
                    </span>
                  </div>
                  <div className="reim-detail-row">
                    <span className="reim-detail-label">Expense date</span>
                    <span className="reim-detail-val">{formatDate(viewClaim.expenseDate)}</span>
                  </div>
                  <div className="reim-detail-row">
                    <span className="reim-detail-label">Amount claimed</span>
                    <span className="reim-detail-val">
                      {money(viewClaim.amountClaimed, viewClaim.currency)}
                    </span>
                  </div>
                  <div className="reim-detail-row">
                    <span className="reim-detail-label">Approved amount</span>
                    <span className="reim-detail-val">
                      {money(
                        viewClaim.amountApproved || viewClaim.amountClaimed,
                        viewClaim.currency,
                      )}
                    </span>
                  </div>
                  <div className="reim-detail-row">
                    <span className="reim-detail-label">Policy limit</span>
                    <span className="reim-detail-val">
                      {viewClaim.category?.policyLimit
                        ? money(viewClaim.category.policyLimit, viewClaim.currency)
                        : "No limit"}
                    </span>
                  </div>
                </div>

                {/* Right Column */}
                <div style={{ display: "flex", flexDirection: "column", gap: "0.65rem" }}>
                  <div className="reim-detail-row">
                    <span className="reim-detail-label">Employee</span>
                    <span className="reim-detail-val">{viewClaim.membership?.name || "—"}</span>
                  </div>
                  <div className="reim-detail-row">
                    <span className="reim-detail-label">Employee ID</span>
                    <span className="reim-detail-val">
                      {viewClaim.membership?.employeeNumber || "—"}
                    </span>
                  </div>
                  <div className="reim-detail-row">
                    <span className="reim-detail-label">Department</span>
                    <span className="reim-detail-val">
                      {viewClaim.membership?.department || "—"}
                    </span>
                  </div>
                  <div className="reim-detail-row">
                    <span className="reim-detail-label">Payroll cycle</span>
                    <span className="reim-detail-val">
                      {formatPayrollCycle(viewClaim.payrollCycleId, viewClaim.payrollCycleName)}
                    </span>
                  </div>
                  <div className="reim-detail-row">
                    <span className="reim-detail-label">Payment status</span>
                    <span className="reim-detail-val">
                      {getDisbursementStatusBadge(viewClaim.status)}
                    </span>
                  </div>
                  <div className="reim-detail-row">
                    <span className="reim-detail-label">Approved on</span>
                    <span className="reim-detail-val">{getApprovedDate(viewClaim)}</span>
                  </div>
                </div>
              </div>

              {/* Description */}
              <div className="reim-detail-desc">
                <div className="reim-detail-desc-label">Description</div>
                <div className="reim-detail-desc-val">
                  {viewClaim.description || "No description provided."}
                </div>
              </div>
            </div>

            {/* Receipt Section */}
            <div className="reim-receipt-section">
              <h4 className="reim-receipt-heading">Receipt</h4>
              {viewClaim.hasReceipt ? (
                <div className="reim-receipt-list">
                  {(viewClaim.attachments?.length
                    ? viewClaim.attachments
                    : [
                        {
                          id: "legacy",
                          fileName: viewClaim.receiptFileName || "receipt_attachment",
                          mimeType: viewClaim.receiptMimeType || "application/octet-stream",
                          fileSize: viewClaim.receiptFileSize || 0,
                        },
                      ]
                  ).map((attachment) => {
                    const attachmentId = attachment.id === "legacy" ? undefined : attachment.id;
                    return (
                      <div className="reim-receipt-card" key={attachment.id}>
                        <div className="reim-receipt-file-wrap">
                          <div className="reim-receipt-file-icon">
                            <FileText size={20} />
                          </div>
                          <div className="reim-receipt-meta-wrap">
                            <span className="reim-receipt-filename">{attachment.fileName}</span>
                            <span className="reim-receipt-filesize">
                              {formatFileSize(attachment.fileSize)
                                ? `${formatFileSize(attachment.fileSize)} • `
                                : ""}
                              Uploaded on {formatDate(viewClaim.createdAt || viewClaim.expenseDate)}
                            </span>
                          </div>
                        </div>
                        <div className="reim-receipt-actions">
                          <button
                            type="button"
                            className="reim-btn-receipt-view"
                            onClick={() =>
                              void openReceipt(viewClaim, attachmentId, attachment.fileName)
                            }
                          >
                            <Eye size={15} /> Preview
                          </button>
                          <button
                            type="button"
                            className="reim-btn-receipt-download"
                            title="Download receipt"
                            onClick={() =>
                              void downloadReceipt(viewClaim, attachmentId, attachment.fileName)
                            }
                          >
                            <Download size={15} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div
                  className="reim-receipt-card"
                  style={{
                    justifyContent: "center",
                    color: "var(--muted, #64748b)",
                    fontSize: "0.85rem",
                  }}
                >
                  No receipt uploaded for this claim.
                </div>
              )}
            </div>

            <footer className="reim-modal-footer">
              {canDisburse &&
              (viewClaim.status === "ready_for_payout" ||
                viewClaim.status === "queued_for_payroll") ? (
                <button
                  type="button"
                  className="reim-btn-modal-save"
                  onClick={() => {
                    const c = viewClaim;
                    setViewClaim(null);
                    openMarkAsPaid(c);
                  }}
                >
                  Mark as Paid
                </button>
              ) : null}
            </footer>
          </div>
        </div>
      ) : null}

      {/* Modal: Mark as Paid in Disbursement */}
      {payingClaim ? (
        <div
          className="reim-modal-overlay"
          role="dialog"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isSubmittingPayment) setPayingClaim(null);
          }}
        >
          <div className="modal-card reim-modal-card" style={{ maxWidth: "520px" }}>
            <header className="reim-modal-head">
              <div>
                <h2 className="reim-modal-title">Mark as Paid</h2>
              </div>
              <button
                type="button"
                className="icon-btn"
                disabled={isSubmittingPayment}
                onClick={() => setPayingClaim(null)}
              >
                <X size={18} />
              </button>
            </header>

            <p className="reim-paid-subtext">
              You're about to mark this reimbursement claim as paid.
              <br />
              This should only be done after the payment has been confirmed.
            </p>

            {/* Info Card */}
            <div className="reim-paid-info-card">
              <div className="reim-paid-user-row">
                <div className="reim-avatar-circle">
                  {getInitials(payingClaim.membership?.name)}
                </div>
                <div className="reim-modal-user-info">
                  <span className="reim-modal-user-name">
                    {payingClaim.membership?.name || "Employee"}
                  </span>
                  <span className="reim-modal-user-meta">
                    {payingClaim.membership?.employeeNumber || payingClaim.membership?.email || ""}
                    {payingClaim.membership?.department
                      ? ` • ${payingClaim.membership.department}`
                      : ""}
                  </span>
                </div>
              </div>

              <div className="reim-paid-stats-list">
                <div className="reim-paid-stat-item">
                  <span className="reim-paid-stat-label">Category</span>
                  <span className="reim-paid-stat-value">
                    {getCategoryIcon(payingClaim.category?.name)}
                    <span>{payingClaim.category?.name || "—"}</span>
                  </span>
                </div>
                <div className="reim-paid-stat-item">
                  <span className="reim-paid-stat-label">Approved amount</span>
                  <span className="reim-paid-stat-value">
                    {money(
                      payingClaim.amountApproved || payingClaim.amountClaimed,
                      payingClaim.currency,
                    )}
                  </span>
                </div>
                <div className="reim-paid-stat-item">
                  <span className="reim-paid-stat-label">Payroll cycle</span>
                  <span className="reim-paid-stat-value">
                    <span>
                      {formatPayrollCycle(payingClaim.payrollCycleId, payingClaim.payrollCycleName)}
                    </span>
                  </span>
                </div>
                <div className="reim-paid-stat-item">
                  <span className="reim-paid-stat-label">Current status</span>
                  <span className="reim-paid-stat-value">
                    {getDisbursementStatusBadge(payingClaim.status)}
                  </span>
                </div>
              </div>
            </div>

            <div className="reim-modal-body" style={{ padding: 0 }}>
              {/* Payment Date with calendar icon */}
              <div className="reim-form-group">
                <label className="reim-form-label">
                  <span>Payment date</span>
                  <span className="reim-req">*</span>
                </label>
                <input
                  type="date"
                  className="reim-date-input"
                  value={paymentDate}
                  onChange={(e) => setPaymentDate(e.target.value)}
                  required
                />
              </div>

              {/* Payment reference */}
              <div className="reim-form-group">
                <label className="reim-form-label">Payment reference (optional)</label>
                <input
                  className="reim-form-input"
                  value={paymentReference}
                  onChange={(e) => setPaymentReference(e.target.value)}
                  placeholder="Enter transaction/reference ID"
                />
              </div>

              {/* Comments */}
              <div className="reim-form-group">
                <label className="reim-form-label">Comments (optional)</label>
                <textarea
                  className="reim-form-textarea"
                  rows={3}
                  value={paymentComment}
                  onChange={(e) => setPaymentComment(e.target.value)}
                  placeholder="Add a comment..."
                  maxLength={500}
                />
                <span className="reim-char-counter">{paymentComment.length}/500</span>
              </div>
            </div>

            <footer className="reim-modal-footer">
              <button
                type="button"
                className="reim-btn-modal-cancel"
                disabled={isSubmittingPayment}
                onClick={() => setPayingClaim(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="reim-btn-modal-save"
                disabled={isSubmittingPayment || !paymentDate}
                onClick={() => void handleMarkAsPaidSubmit()}
              >
                {isSubmittingPayment ? "Processing..." : "Mark as Paid"}
              </button>
            </footer>
          </div>
        </div>
      ) : null}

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
                    <p>This file cannot be previewed here. Use Download to open it.</p>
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
