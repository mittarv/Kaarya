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

  const startItem = totalItems === 0 ? 0 : (currentPage - 1) * pageSize + 1;
  const endItem = Math.min(currentPage * pageSize, totalItems);

  return (
    <footer className={`la-table-foot ${className}`.trim()}>
      <span className="la-table-foot-info">
        Showing {startItem}–{endItem} of {totalItems} {itemLabel}
      </span>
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
        <span className="la-page-btn la-pager-btn is-active" aria-current="page">
          {currentPage}
        </span>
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
    </footer>
  );
}
