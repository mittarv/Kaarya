/**
 * Pagination calculation utilities for Superadmin views.
 * Ensures consistent page clamping, boundary checks, and visibility threshold handling.
 * A page never contains more than 10 rows.
 */

export const MAX_TABLE_PAGE_SIZE = 10;

export type PaginationBounds = {
  totalCount: number;
  pageSize: number;
  totalPages: number;
  safePage: number;
  startIndex: number;
  endIndex: number;
  hasPrev: boolean;
  hasNext: boolean;
  showPagination: boolean;
};

export function getPaginationBounds(
  totalCount: number,
  currentPage: number,
  pageSize: number,
  visibilityThreshold?: number,
): PaginationBounds {
  const safeTotal = Math.max(0, Number.isFinite(totalCount) ? totalCount : 0);
  const requested = Number.isFinite(pageSize) ? pageSize : 1;
  const safePageSize = Math.min(MAX_TABLE_PAGE_SIZE, Math.max(1, requested));
  const totalPages = Math.max(1, Math.ceil(safeTotal / safePageSize));
  const rawPage = Number.isFinite(currentPage) ? currentPage : 1;
  const safePage = Math.min(Math.max(1, rawPage), totalPages);
  const startIndex = (safePage - 1) * safePageSize;
  const endIndex = Math.min(startIndex + safePageSize, safeTotal);
  const threshold = visibilityThreshold ?? safePageSize;

  return {
    totalCount: safeTotal,
    pageSize: safePageSize,
    totalPages,
    safePage,
    startIndex,
    endIndex,
    hasPrev: safePage > 1,
    hasNext: safePage < totalPages,
    showPagination: safeTotal > threshold,
  };
}

export function slicePage<T>(
  items: T[],
  currentPage: number,
  pageSize: number,
  visibilityThreshold?: number,
): {
  items: T[];
  bounds: PaginationBounds;
} {
  const safeList = Array.isArray(items) ? items : [];
  const bounds = getPaginationBounds(safeList.length, currentPage, pageSize, visibilityThreshold);
  return {
    items: safeList.slice(bounds.startIndex, bounds.endIndex),
    bounds,
  };
}
