"use client";

import { useRef } from "react";
import { companyListQuerySchema } from "@careerping/shared";
import { useDiscoveryParams } from "@/features/jobs/hooks/useJobFilters";
import { DiscoverySkeleton } from "@/features/jobs/components/JobList";
import { selectStyle } from "@/features/jobs/components/JobFilters";
import { SearchInput } from "@/components/common/SearchInput";
import { CursorPagination } from "@/components/common/Pagination";
import { ErrorState } from "@/components/common/ErrorState";
import { EmptyState } from "@/components/common/EmptyState";
import { Button } from "@/components/ui/button";
import { isInvalidCursor } from "@/utils/error";
import { useCompanies } from "../hooks/useCompanies";
import { CompanyCard } from "./CompanyCard";

export function CompanyList() {
  const heading = useRef<HTMLHeadingElement>(null);
  const { params, update, clear } = useDiscoveryParams();
  const parsed = companyListQuerySchema.safeParse(Object.fromEntries(params));
  const companies = useCompanies(parsed.data);
  const cursor = params.get("cursor") ?? undefined;
  const q = params.get("q") ?? "";
  const resetPage = () => update({ cursor: undefined }, false);
  const invalidCursor = !parsed.success && parsed.error.issues.every((issue) => issue.path[0] === "cursor");

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-3 rounded-xl border bg-card p-3 sm:p-4">
        <SearchInput label="Search companies" value={q} onSearch={(value) => update({ q: value })} />
        <select aria-label="Sort companies" className={selectStyle} value={params.get("sort") ?? "name_asc"}
          onChange={(event) => update({ sort: event.target.value })}>
          <option value="name_asc">Name A–Z</option><option value="name_desc">Name Z–A</option>
        </select>
        {(q || params.get("sort") === "name_desc") && <Button variant="ghost" className="h-11" onClick={clear}>Clear filters</Button>}
      </div>
      <section aria-label="Company results">
        <h2 ref={heading} tabIndex={-1} className="mb-3 text-lg font-semibold">Company results</h2>
        {!parsed.success ? <div role="alert" className="rounded-xl border p-6">
          <p>{invalidCursor ? "This page link is invalid." : "Check the company search in this link."}</p>
          <Button className="mt-4 h-11" onClick={invalidCursor ? resetPage : clear}>{invalidCursor ? "First results" : "Clear filters"}</Button>
        </div> : companies.isPending ? <DiscoverySkeleton label="Loading companies" />
          : companies.isError ? <ErrorState error={companies.error} retry={() => void companies.refetch()}
              reset={cursor && isInvalidCursor(companies.error) ? resetPage : undefined} />
            : <>
                <p role="status" className="sr-only">{companies.data.items.length} companies on this page</p>
                {companies.data.items.length ? <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {[...new Map(companies.data.items.map((company) => [company.id, company])).values()].map((company) =>
                    <li key={company.id}><CompanyCard company={company} /></li>)}
                </ul> : <EmptyState title="No companies found">Try a different company name.</EmptyState>}
                <CursorPagination cursor={cursor} nextCursor={companies.data.nextCursor} onPage={(next) => {
                  update({ cursor: next }, false);
                  heading.current?.focus();
                }} />
              </>}
      </section>
    </div>
  );
}
