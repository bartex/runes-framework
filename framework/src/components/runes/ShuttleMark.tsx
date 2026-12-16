"use client";

import { useId } from "react";
import { SHUTTLE_THREAD_COLORS, type ShuttleStatus } from "@/lib/ui/runes-bar";

const INK = "#0B0F0D";

const FALL_PATH = "M1 28 20 9C62 9 52 92 92 92H119L100 111H92C37 111 49 28 10 28Z";
const RISE_PATH = "M1 111 20 92C56 92 48 43 93 43H119L100 62H94C60 62 69 111 20 111Z";
const UPPER_PATH = "M1 62 20 43C44 43 51 9 81 9H119L100 28H82C60 28 55 62 20 62Z";

const SMALL_INK_TOP =
  "M0 8 2.5 5.5Q3.5 5.5 4 5L5 7.6Q4 8 2 8ZM8 3Q9.5 1 11 1H16L13.5 3.5C11 3.5 10.5 3.5 9 5Z";
const SMALL_INK_BOTTOM =
  "M0 3.5 2.5 1C6.2 1 7 4.5 8 6.7L6 9Q4.5 3.5 1 3.5ZM8.2 13 10 10.8Q11.3 12.5 13 12.5H16L13.5 15Q10 15 8.2 13Z";
const SMALL_THREAD = "M0 15 2.5 12.5C7 12.5 6.3 5.5 13 5.5H16L13.5 8C8.5 8 10 15 2.5 15Z";

const SMALL_MAX_SIZE = 16;
const STROKE_WIDTH = 12;

export interface ShuttleMarkProps {
  size?: number;
  status?: ShuttleStatus;
  ink?: string;
  className?: string;
  title?: string;
}

export function ShuttleMark({
  size = 16,
  status = "idle",
  ink = INK,
  className,
  title,
}: ShuttleMarkProps) {
  const rawId = useId();
  const id = rawId.replace(/[^a-zA-Z0-9]/g, "");
  const thread = SHUTTLE_THREAD_COLORS[status];
  const labelled = title !== undefined;

  if (size <= SMALL_MAX_SIZE) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 16 16"
        className={className}
        role={labelled ? "img" : undefined}
        aria-hidden={labelled ? undefined : true}
      >
        {title === undefined ? null : <title>{title}</title>}
        <path fill={ink} d={SMALL_INK_TOP} />
        <path fill={ink} d={SMALL_INK_BOTTOM} />
        <path fill={thread} d={SMALL_THREAD} />
      </svg>
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 120 120"
      className={className}
      role={labelled ? "img" : undefined}
      aria-hidden={labelled ? undefined : true}
    >
      {title === undefined ? null : <title>{title}</title>}
      <defs>
        <path id={`${id}-fall`} d={FALL_PATH} />
        <path id={`${id}-rise`} d={RISE_PATH} />
        <mask id={`${id}-upper`} maskUnits="userSpaceOnUse" x="0" y="0" width="120" height="120">
          <path fill="white" d="M0 0H120V120H0Z" />
          <use href={`#${id}-fall`} fill="black" stroke="black" strokeWidth={STROKE_WIDTH} />
        </mask>
        <mask id={`${id}-lower`} maskUnits="userSpaceOnUse" x="0" y="0" width="120" height="120">
          <path fill="white" d="M0 0H120V120H0Z" />
          <use href={`#${id}-rise`} fill="black" stroke="black" strokeWidth={STROKE_WIDTH} />
        </mask>
      </defs>
      <path mask={`url(#${id}-upper)`} fill={ink} d={UPPER_PATH} />
      <use href={`#${id}-fall`} fill={ink} mask={`url(#${id}-lower)`} />
      <use href={`#${id}-rise`} fill={thread} />
    </svg>
  );
}
