import type { ReactNode } from "react";
import { Icon } from "../../../components/ui/Icon.tsx";
import type { IconName } from "../../../types/invoice.ts";

export interface FinancialSummaryCardProps {
  title: string;
  value: string;
  subtitle: string;
  icon: IconName;
  tone: "navy" | "blue" | "orange" | "rose" | "emerald";
  active?: boolean;
  onClick: () => void;
  footer?: ReactNode;
}

const TONE_CLASSES: Record<
  FinancialSummaryCardProps["tone"],
  { iconBg: string; borderHover: string; valueColor: string }
> = {
  navy: {
    iconBg: "bg-[#092547]/10 text-[#092547]",
    borderHover: "hover:border-[#092547]/40",
    valueColor: "text-[#092547]",
  },
  blue: {
    iconBg: "bg-[#124f8c]/10 text-[#124f8c]",
    borderHover: "hover:border-[#124f8c]/40",
    valueColor: "text-[#124f8c]",
  },
  orange: {
    iconBg: "bg-[#f58220]/15 text-[#c75d06]",
    borderHover: "hover:border-[#f58220]/50",
    valueColor: "text-[#c75d06]",
  },
  rose: {
    iconBg: "bg-rose-100 text-rose-700",
    borderHover: "hover:border-rose-300",
    valueColor: "text-rose-700",
  },
  emerald: {
    iconBg: "bg-emerald-100 text-emerald-700",
    borderHover: "hover:border-emerald-300",
    valueColor: "text-emerald-700",
  },
};

export function FinancialSummaryCard({
  title,
  value,
  subtitle,
  icon,
  tone,
  active = false,
  onClick,
  footer,
}: FinancialSummaryCardProps) {
  const styles = TONE_CLASSES[tone];

  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`group flex w-full flex-col justify-between rounded-2xl border bg-white p-4 text-left shadow-sm transition duration-150 hover:-translate-y-0.5 hover:shadow-md active:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#124f8c] motion-reduce:transition-none motion-reduce:hover:translate-y-0 ${
        active
          ? "border-[#124f8c] ring-2 ring-[#124f8c]/20"
          : `border-slate-200 ${styles.borderHover}`
      }`}
    >
      <div className="flex w-full items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            {title}
          </p>
          <p
            className={`mt-2 truncate text-xl font-extrabold tabular-nums tracking-tight ${styles.valueColor}`}
          >
            {value}
          </p>
          <p className="mt-1 text-xs font-medium text-slate-500">{subtitle}</p>
        </div>
        <div className={`shrink-0 rounded-xl p-2.5 ${styles.iconBg}`}>
          <Icon name={icon} className="h-5 w-5" />
        </div>
      </div>

      <div className="mt-3 flex w-full items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
        <div className="min-w-0 flex-1 text-[11px] text-slate-500">{footer}</div>
        <span className="inline-flex shrink-0 items-center gap-0.5 text-[11px] font-bold text-[#124f8c] group-hover:translate-x-0.5 motion-reduce:transition-none">
          Details
          <Icon name="arrow" className="h-3.5 w-3.5" />
        </span>
      </div>
    </button>
  );
}
