interface PaginationProps {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
  onPageChange: (nextPage: number) => void;
  itemLabel?: string;
}

export function Pagination({
  page,
  pageSize,
  totalItems,
  totalPages,
  onPageChange,
  itemLabel = "records",
}: PaginationProps) {
  if (totalItems === 0) {
    return null;
  }

  const start = (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, totalItems);
  const safeTotalPages = Math.max(1, totalPages);

  return (
    <nav
      aria-label="Pagination"
      className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-3 text-xs text-slate-600"
    >
      <p className="tabular-nums">
        Showing <span className="font-bold text-[#092547]">{start}</span>–
        <span className="font-bold text-[#092547]">{end}</span> of{" "}
        <span className="font-bold text-[#092547]">{totalItems}</span> {itemLabel}
      </p>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => onPageChange(page - 1)}
          disabled={page <= 1}
          className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-semibold text-slate-700 transition duration-150 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#124f8c] disabled:cursor-not-allowed disabled:opacity-45 motion-reduce:transition-none"
        >
          Previous
        </button>
        <span className="px-2 font-semibold tabular-nums text-[#092547]">
          Page {page} of {safeTotalPages}
        </span>
        <button
          type="button"
          onClick={() => onPageChange(page + 1)}
          disabled={page >= safeTotalPages}
          className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-semibold text-slate-700 transition duration-150 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#124f8c] disabled:cursor-not-allowed disabled:opacity-45 motion-reduce:transition-none"
        >
          Next
        </button>
      </div>
    </nav>
  );
}
