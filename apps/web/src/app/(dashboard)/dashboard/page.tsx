import { Suspense } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { JobFeed } from "@/features/jobs/components/JobFeed";
import { DiscoverySkeleton } from "@/features/jobs/components/JobList";

export const metadata = { title: "Discovery overview | CareerPing" };

export default function Page() {
  return (
    <main className="space-y-9">
      <header className="rounded-2xl border bg-card p-6 sm:p-10">
        <h1 className="max-w-xl text-3xl font-semibold tracking-tight sm:text-5xl">Discover opportunities early. Apply smarter.</h1>
        <p className="mt-4 text-muted-foreground">Explore public jobs and find companies you want to follow up with.</p>
        <Link href="/jobs" className={buttonVariants({ className: "mt-5 h-11" })}>Browse jobs <ArrowRight aria-hidden /></Link>
      </header>
      <section aria-labelledby="recent-title" className="max-w-4xl">
        <h2 id="recent-title" className="mb-4 text-xl font-semibold">Recently discovered</h2>
        <Suspense fallback={<DiscoverySkeleton />}><JobFeed recent /></Suspense>
      </section>
    </main>
  );
}
