import type { ReactNode } from "react";
import { Search } from "lucide-react";

export function EmptyState({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed bg-card p-8 text-center">
      <Search className="mx-auto mb-3 size-5 text-muted-foreground" aria-hidden />
      <p className="font-semibold">{title}</p>
      <div className="mt-2 text-sm text-muted-foreground">{children}</div>
    </div>
  );
}
