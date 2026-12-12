"use client";

import { useSearchParams } from "next/navigation";

export function useDiscoveryParams() {
  const params = useSearchParams();

  function update(values: Record<string, string | undefined>, resetCursor = true) {
    const url = new URL(window.location.href);
    if (resetCursor) url.searchParams.delete("cursor");
    for (const [key, value] of Object.entries(values)) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    if (url.href !== window.location.href) window.history.pushState(null, "", url);
  }

  function clear() {
    window.history.pushState(null, "", window.location.pathname);
  }

  return { params, update, clear };
}
