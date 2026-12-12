"use client";

import { useEffect, useRef } from "react";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";

export function SearchInput({ label, value, onSearch }: {
  label: string; value: string; onSearch: (keyword: string) => void;
}) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    clearTimeout(timer.current);
    if (input.current && input.current.value.trim() !== value) input.current.value = value;
  }, [value]);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <label className="block min-w-0 flex-1">
      <span className="sr-only">{label}</span>
      <span className="relative block">
        <Search className="pointer-events-none absolute top-3.5 left-3 size-4 text-muted-foreground" aria-hidden />
        <Input ref={input} defaultValue={value} type="search" maxLength={100} placeholder={label}
          className="h-11 bg-background pl-9"
          onChange={(event) => {
            clearTimeout(timer.current);
            const text = event.target.value.trim();
            const location = window.location.href;
            timer.current = setTimeout(() => {
              if (window.location.href === location && (text === "" || text.length >= 2)) onSearch(text);
            }, 350);
          }} />
      </span>
    </label>
  );
}
