import { Button } from "@/components/ui/button";
import { publicErrorMessage } from "@/utils/error";

export function ErrorState({ error, retry, reset }: { error: unknown; retry?: () => void; reset?: () => void }) {
  return (
    <div role="alert" className="rounded-xl border bg-card p-6">
      <p className="text-sm">{reset ? "This page link is no longer valid. Return to the first results." : publicErrorMessage(error)}</p>
      {reset ? <Button className="mt-4 h-11" onClick={reset}>First results</Button>
        : retry && <Button variant="outline" className="mt-4 h-11" onClick={retry}>Try again</Button>}
    </div>
  );
}
