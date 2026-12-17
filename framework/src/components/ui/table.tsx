import type { HTMLAttributes, TdHTMLAttributes, ThHTMLAttributes } from "react";
import { cn } from "@/lib/ui/cn";

type TableRowAttributes = HTMLAttributes<HTMLTableRowElement>;

export function Table({
  className,
  wrapperClassName,
  ...props
}: HTMLAttributes<HTMLTableElement> & { wrapperClassName?: string }) {
  return (
    <div className={cn("scroll-thin relative w-full overflow-auto", wrapperClassName)}>
      <table className={cn("w-full border-collapse text-left text-xs", className)} {...props} />
    </div>
  );
}

export function TableHeader({ className, ...props }: HTMLAttributes<HTMLTableSectionElement>) {
  return <thead className={cn("sticky top-0 z-[1]", className)} {...props} />;
}

export function TableBody({ className, ...props }: HTMLAttributes<HTMLTableSectionElement>) {
  return <tbody className={className} {...props} />;
}

export function TableRow({
  className,
  selected,
  ...props
}: TableRowAttributes & { selected?: boolean }) {
  return (
    <tr
      data-state={selected ? "selected" : undefined}
      className={cn(
        "border-b border-border transition-colors duration-100 last:border-b-0 hover:bg-hover",
        className,
      )}
      {...props}
    />
  );
}

export function TableHead({ className, ...props }: ThHTMLAttributes<HTMLTableCellElement>) {
  return (
    <th
      className={cn(
        "sticky top-0 z-[1] border-b border-border bg-surface px-2.5 pt-0 pr-2.5 pb-1.5 text-[11px] font-semibold whitespace-nowrap",
        className,
      )}
      {...props}
    />
  );
}

export function TableCell({ className, ...props }: TdHTMLAttributes<HTMLTableCellElement>) {
  return (
    <td className={cn("px-2.5 py-[var(--r-cell-y)] pr-2.5 align-middle", className)} {...props} />
  );
}
