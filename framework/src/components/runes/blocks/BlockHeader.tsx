import type { ReactNode } from "react";

interface BlockHeaderProps {
  title: string;
  caption?: string;
  aside?: ReactNode;
}

export function BlockHeader({ title, caption, aside }: BlockHeaderProps) {
  return (
    <div className="mb-3 flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h3 className="truncate text-sm leading-tight">{title}</h3>
        {caption === undefined ? null : <p className="mt-0.5 truncate text-xs">{caption}</p>}
      </div>
      {aside === undefined ? null : <div className="shrink-0">{aside}</div>}
    </div>
  );
}
