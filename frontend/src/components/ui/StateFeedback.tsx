interface LoadingSkeletonProps {
  rows?: number;
  variant?: "cards" | "table";
}

export function LoadingSkeleton({
  rows = 5,
  variant = "table",
}: LoadingSkeletonProps) {
  if (variant === "cards") {
    return (
      <div
        aria-busy="true"
        aria-label="Loading financial summary"
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5"
      >
        {Array.from({ length: 5 }).map((_, idx) => (
          <div
            key={idx}
            className="h-[136px] rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
          >
            <div className="h-3.5 w-24 animate-pulse rounded bg-slate-200 motion-reduce:animate-none" />
            <div className="mt-4 h-7 w-36 animate-pulse rounded bg-slate-200 motion-reduce:animate-none" />
            <div className="mt-5 h-3 w-28 animate-pulse rounded bg-slate-100 motion-reduce:animate-none" />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div aria-busy="true" aria-label="Loading records" className="space-y-2.5 p-4">
      {Array.from({ length: rows }).map((_, idx) => (
        <div
          key={idx}
          className="h-10 w-full animate-pulse rounded-lg bg-slate-100 motion-reduce:animate-none"
        />
      ))}
    </div>
  );
}

interface EmptyStateProps {
  title: string;
  description: string;
}

export function EmptyState({ title, description }: EmptyStateProps) {
  return (
    <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-5 py-8 text-center">
      <p className="text-sm font-bold text-[#092547]">{title}</p>
      <p className="mt-1 text-xs text-slate-500">{description}</p>
    </div>
  );
}

interface ErrorBannerProps {
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
}

export function ErrorBanner({
  message,
  onRetry,
  retryLabel = "Retry",
}: ErrorBannerProps) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
    >
      <p className="font-medium">{message}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-bold text-rose-800 transition duration-150 hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-600 motion-reduce:transition-none"
        >
          {retryLabel}
        </button>
      )}
    </div>
  );
}
