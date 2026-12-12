import { Suspense } from "react";
import { CompanyList } from "@/features/companies/components/CompanyList";
import { DiscoverySkeleton } from "@/features/jobs/components/JobList";

export const metadata = { title: "Company directory | CareerPing" };

export default function Page() {
  return (
    <main>
      <header className="mb-7">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-5xl">Company directory</h1>
        <p className="mt-3 max-w-prose text-muted-foreground">Explore employers and browse their public job listings.</p>
      </header>
      <Suspense fallback={<DiscoverySkeleton label="Loading companies" />}><CompanyList /></Suspense>
    </main>
  );
}
