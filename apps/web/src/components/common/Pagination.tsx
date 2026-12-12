import { ArrowRight, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";

export function CursorPagination({ cursor, nextCursor, onPage }: {
  cursor?: string; nextCursor?: string; onPage: (cursor?: string) => void;
}) {
  if (!cursor && !nextCursor) return null;
  return (
    <nav aria-label="Results pagination" className="mt-6 flex flex-wrap gap-2">
      {cursor && <Button variant="outline" className="h-11" onClick={() => onPage()}><RotateCcw aria-hidden /> First results</Button>}
      {nextCursor && nextCursor !== cursor && <Button className="h-11" onClick={() => onPage(nextCursor)}>Next results <ArrowRight aria-hidden /></Button>}
    </nav>
  );
}
