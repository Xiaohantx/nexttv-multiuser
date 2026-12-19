"use client";

import { useId } from "react";
import * as m from "motion/react-m";
import { snappySpring } from "@/lib/motion";
import {
  MaterialSymbolsGridViewOutlineRounded,
  MaterialSymbolsMovieOutlineRounded,
  MaterialSymbolsTvOutlineRounded,
  MaterialSymbolsSmartphoneOutline,
} from "@/components/icons";

const options = [
  { value: "all", label: "全部", Icon: MaterialSymbolsGridViewOutlineRounded },
  { value: "movie", label: "电影", Icon: MaterialSymbolsMovieOutlineRounded },
  { value: "tv", label: "电视剧", Icon: MaterialSymbolsTvOutlineRounded },
  { value: "short", label: "短剧", Icon: MaterialSymbolsSmartphoneOutline },
];

export function MediaTypeSwitch({ value, onChange, includeAll = false }) {
  const id = useId();
  return (
    <div role="radiogroup" aria-label="内容类型" className="bg-surface-active p-1 rounded-xl inline-flex max-w-full shrink-0 items-center gap-0.5">
      {options.filter((option) => includeAll || option.value !== "all").map(({ value: optionValue, label, Icon }) => (
        <label key={optionValue} className="cursor-pointer relative isolate min-w-0">
          <input className="peer sr-only" type="radio" name={`media-type-${id}`} value={optionValue} checked={value === optionValue} onChange={() => onChange(optionValue)} />
          {value === optionValue && (
            <m.span layoutId={`media-type-${id}`} aria-hidden="true" className="absolute inset-0 -z-10 rounded-lg bg-surface-light shadow-card" transition={snappySpring} />
          )}
           <span className="media-toggle-btn min-h-11 px-2.5 sm:px-4 rounded-lg text-sm font-medium text-muted peer-checked:text-ink peer-checked:font-semibold peer-focus-visible:ring-2 peer-focus-visible:ring-primary-dark peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-surface-light flex items-center justify-center gap-1.5 whitespace-nowrap select-none">
            <Icon className={`${includeAll ? "hidden sm:inline " : ""}text-lg shrink-0`} aria-hidden="true" />{label}
          </span>
        </label>
      ))}
    </div>
  );
}
