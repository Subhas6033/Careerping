import { Suspense } from "react";
import { JobFeed } from "@/features/jobs/components/JobFeed";
import { DiscoverySkeleton } from "@/features/jobs/components/JobList";

export const metadata = { title: "Discover jobs | CareerPing" };

export default function Page() {
  return (
    <main>
      <header className="mb-7">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-5xl">Discover jobs</h1>
        <p className="mt-3 max-w-prose text-muted-foreground">Explore public opportunities by title, location, or how you want to work.</p>
      </header>
      <Suspense fallback={<DiscoverySkeleton />}><JobFeed /></Suspense>
    </main>
  );
}
