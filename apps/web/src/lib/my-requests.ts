import { api } from "./api";
import { announceNotificationsChanged } from "./notifications";
import type { UnifiedMyRequestItem } from "./types";

/** Clears the "new updates" state of one of my requests (sidebar badge and bell). */
export const markMyRequestSeen = async (sourceType: string, sourceId: string) => {
  const res = await api<{ success: true; data: { marked: number } }>("/api/org/my-requests/seen", {
    method: "POST",
    body: JSON.stringify({ sourceType, sourceId }),
  });
  if (res.data.marked > 0) announceNotificationsChanged();
};

export const CATEGORY_LABELS: Record<string, string> = {
  all: "All Categories",
  hr_admin: "HR Administration",
  finance: "Finance",
  forms: "Forms",
  document_review: "Document Review",
  leave: "Leave",
  comp_off: "Comp Off",
  regularization: "Attendance Regularization",
  reimbursement: "Reimbursement",
  profile_change: "Profile Change",
  resignation: "Resignation",
  other: "Other",
};

export const COMMON_STATUS_LABELS: Record<string, string> = {
  all: "All",
  open: "Open",
  pending: "Pending",
  under_review: "Under Review",
  approved: "Approved",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
};

export const formatCommonStatus = (status: string): string =>
  COMMON_STATUS_LABELS[status] || status.charAt(0).toUpperCase() + status.slice(1);

export const isRequestOpen = (status: string): boolean =>
  status === "pending" || status === "under_review";

export const filterRequests = (
  items: UnifiedMyRequestItem[],
  filters: {
    status?: string;
    category?: string;
    search?: string;
  },
): UnifiedMyRequestItem[] => {
  return items.filter((item) => {
    if (filters.status && filters.status !== "all") {
      if (filters.status === "open") {
        if (!isRequestOpen(item.commonStatus)) return false;
      } else if (item.commonStatus !== filters.status) {
        return false;
      }
    }

    if (filters.category && filters.category !== "all") {
      if (item.category !== filters.category) return false;
    }

    if (filters.search?.trim()) {
      const q = filters.search.trim().toLowerCase();
      const refMatch = item.reference.toLowerCase().includes(q);
      const labelMatch = item.requestTypeLabel.toLowerCase().includes(q);
      const detailsMatch = item.details ? item.details.toLowerCase().includes(q) : false;
      if (!refMatch && !labelMatch && !detailsMatch) return false;
    }

    return true;
  });
};

export const computeRequestCounts = (items: UnifiedMyRequestItem[]) => {
  return {
    all: items.length,
    open: items.filter((i) => isRequestOpen(i.commonStatus)).length,
    approved: items.filter((i) => i.commonStatus === "approved").length,
    rejected: items.filter((i) => i.commonStatus === "rejected").length,
    withdrawn: items.filter((i) => i.commonStatus === "withdrawn").length,
  };
};
