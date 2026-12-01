import type { KeyboardEvent, ReactNode } from "react";

export type TablePaginationProps = {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages?: number;
  onPageChange: (page: number) => void;
  className?: string;
  itemLabel?: string;
  detail?: ReactNode;
};

function Chevron({ direction }: { direction: "left" | "right" }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d={direction === "left" ? "M15 6L9 12l6 6" : "M9 6l6 6-6 6"}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function TablePagination({
  page,
  pageSize,
  totalItems,
  totalPages: propTotalPages,
  onPageChange,
  className = "",
  itemLabel = "results",
  detail,
}: TablePaginationProps) {
  const safePageSize = Math.max(1, pageSize);
  const calculatedTotalPages = Math.max(1, Math.ceil(totalItems / safePageSize));
  const totalPages = Math.max(1, propTotalPages ?? calculatedTotalPages);
  const currentPage = Math.min(Math.max(1, page), totalPages);
  const singlePage = totalItems <= safePageSize;

  if (singlePage && !detail) return null;

  const startItem = totalItems === 0 ? 0 : (currentPage - 1) * safePageSize + 1;
  const endItem = Math.min(currentPage * safePageSize, totalItems);

  const go = (next: number) => {
    const clamped = Math.min(Math.max(1, next), totalPages);
    if (clamped !== currentPage) onPageChange(clamped);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      go(currentPage - 1);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      go(currentPage + 1);
    }
  };

  return (
    <footer className={`la-table-foot ${className}`.trim()}>
      <span className="la-table-foot-info">
        Showing {startItem}–{endItem} of {totalItems} {itemLabel}
        {detail ? <span className="la-table-foot-detail"> {detail}</span> : null}
      </span>
      {singlePage ? null : (
        <div className="la-pager" role="navigation" aria-label="Pagination" onKeyDown={onKeyDown}>
          <button
            type="button"
            className="la-page-btn la-pager-btn"
            aria-label="Previous page"
            disabled={currentPage <= 1}
            onClick={() => go(currentPage - 1)}
          >
            <Chevron direction="left" />
          </button>
          <span className="la-page-btn la-pager-btn is-active" aria-current="page">
            {currentPage}
          </span>
          <button
            type="button"
            className="la-page-btn la-pager-btn"
            aria-label="Next page"
            disabled={currentPage >= totalPages}
            onClick={() => go(currentPage + 1)}
          >
            <Chevron direction="right" />
          </button>
        </div>
      )}
    </footer>
  );
}
