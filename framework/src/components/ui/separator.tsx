import type { HTMLAttributes } from "react";
import { cn } from "@/lib/ui/cn";

export interface SeparatorProps extends HTMLAttributes<HTMLDivElement> {
  orientation?: "horizontal" | "vertical";
}

export function Separator({ orientation = "horizontal", className, ...props }: SeparatorProps) {
  const orientationClass = orientation === "vertical" ? "h-full w-px self-stretch" : "h-px w-full";

  return (
    <div
      role="separator"
      aria-orientation={orientation}
      className={cn("shrink-0 bg-border", orientationClass, className)}
      {...props}
    />
  );
}
