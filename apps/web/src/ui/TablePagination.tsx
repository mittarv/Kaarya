import { ChevronLeft, ChevronRight } from "lucide-react";

export type TablePaginationProps = {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages?: number;
  onPageChange: (page: number) => void;
  className?: string;
  itemLabel?: string;
};

export default function TablePagination({
  page,
  pageSize,
  totalItems,
  totalPages: propTotalPages,
  onPageChange,
  className = "",
  itemLabel = "requests",
}: TablePaginationProps) {
  const calculatedTotalPages = Math.max(1, Math.ceil(totalItems / Math.max(1, pageSize)));
  const totalPages = propTotalPages ?? calculatedTotalPages;
  const currentPage = Math.min(Math.max(1, page), totalPages);

  // Show pagination only when total rows exceed at least 10 rows and the current page size.
  if (totalItems <= Math.max(10, pageSize) && totalPages <= 1) {
    return null;
  }

  const startItem = totalItems === 0 ? 0 : (currentPage - 1) * pageSize + 1;
  const endItem = Math.min(currentPage * pageSize, totalItems);

  // Generate numbered pages with ellipsis when many pages
  const getPages = (): (number | "...")[] => {
    if (totalPages <= 7) {
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    }
    const pages: (number | "...")[] = [1];
    if (currentPage > 3) {
      pages.push("...");
    }
    const start = Math.max(2, currentPage - 1);
    const end = Math.min(totalPages - 1, currentPage + 1);
    for (let i = start; i <= end; i++) {
      pages.push(i);
    }
    if (currentPage < totalPages - 2) {
      pages.push("...");
    }
    pages.push(totalPages);
    return pages;
  };

  const pages = getPages();

  return (
    <footer className={`la-table-foot ${className}`.trim()}>
      <span className="la-table-foot-info">
        Showing {startItem}–{endItem} of {totalItems} {itemLabel}
      </span>
      {totalPages > 1 && (
        <div className="la-pager" role="navigation" aria-label="Pagination">
          <button
            type="button"
            className="la-page-btn la-pager-btn"
            aria-label="Previous page"
            disabled={currentPage <= 1}
            onClick={() => onPageChange(currentPage - 1)}
          >
            <ChevronLeft size={16} aria-hidden />
          </button>
          {pages.map((p, idx) =>
            p === "..." ? (
              <span key={`dots-${idx}`} className="la-pager-ellipsis" aria-hidden>
                …
              </span>
            ) : (
              <button
                key={p}
                type="button"
                className={`la-page-btn la-pager-btn${p === currentPage ? " is-active" : ""}`}
                aria-label={`Page ${p}`}
                aria-current={p === currentPage ? "page" : undefined}
                onClick={() => onPageChange(p)}
              >
                {p}
              </button>
            ),
          )}
          <button
            type="button"
            className="la-page-btn la-pager-btn"
            aria-label="Next page"
            disabled={currentPage >= totalPages}
            onClick={() => onPageChange(currentPage + 1)}
          >
            <ChevronRight size={16} aria-hidden />
          </button>
        </div>
      )}
    </footer>
  );
}
