"use client";

import { useRef } from "react";
import { companyJobQuerySchema, jobListQuerySchema, recentJobQuerySchema } from "@careerping/shared";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/common/ErrorState";
import { EmptyState } from "@/components/common/EmptyState";
import { CursorPagination } from "@/components/common/Pagination";
import { SearchInput } from "@/components/common/SearchInput";
import { isInvalidCursor } from "@/utils/error";
import { useDiscoveryParams } from "../hooks/useJobFilters";
import { useJobs } from "../hooks/useJobs";
import { labelValue } from "./JobCard";
import { JobFilters, jobFilterFields, selectStyle } from "./JobFilters";
import { DiscoverySkeleton, JobList } from "./JobList";

export function JobFeed({ companyId, recent = false }: { companyId?: string; recent?: boolean }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const { params, update, clear } = useDiscoveryParams();
  const schema = recent ? recentJobQuerySchema : companyId ? companyJobQuerySchema : jobListQuerySchema;
  const parsed = schema.safeParse(recent ? { limit: "6" } : Object.fromEntries(params));
  const jobs = useJobs(parsed.data, recent ? "recent" : "discover", companyId);
  const q = params.get("q") ?? "";
  const filters = jobFilterFields.filter((field) => params.get(field.name));
  const filterKey = JSON.stringify(jobFilterFields.map((field) => params.get(field.name)));
  const cursor = params.get("cursor") ?? undefined;

  function apply(values: Record<string, string>) {
    const changed = new URLSearchParams(params);
    changed.delete("cursor");
    for (const [name, value] of Object.entries(values)) {
      if (value) changed.set(name, value);
      else changed.delete(name);
    }
    const result = schema.safeParse(Object.fromEntries(changed));
    if (!result.success) return "Check the company ID, keyword, and date ranges before applying filters.";
    update(values);
  }

  const cursorOnlyInvalid = !parsed.success && parsed.error.issues.every((issue) => issue.path[0] === "cursor");
  let results;
  if (!parsed.success) {
    results = <div role="alert" className="rounded-xl border p-6">
      <p>{cursorOnlyInvalid ? "This page link is invalid." : "Check the search terms and filters in this link."}</p>
      <Button className="mt-3 h-11" variant="outline" onClick={cursorOnlyInvalid ? () => update({ cursor: undefined }, false) : clear}>
        {cursorOnlyInvalid ? "First results" : "Clear filters"}
      </Button>
    </div>;
  } else if (jobs.isPending) {
    results = <DiscoverySkeleton />;
  } else if (jobs.isError) {
    results = <ErrorState error={jobs.error} retry={() => void jobs.refetch()}
      reset={cursor && isInvalidCursor(jobs.error) ? () => update({ cursor: undefined }, false) : undefined} />;
  } else {
    results = <>
      <p role="status" className="sr-only">{jobs.data.items.length} jobs on this page</p>
      {jobs.data.items.length ? <JobList items={jobs.data.items} />
        : <EmptyState title="No jobs found">{recent ? "New discoveries will appear here." : "Try changing your search or clearing filters."}</EmptyState>}
      {!recent && <CursorPagination cursor={cursor} nextCursor={jobs.data.nextCursor}
        onPage={(next) => {
          update({ cursor: next }, false);
          heading.current?.focus();
        }} />}
    </>;
  }

  if (recent) return results;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-3 sm:p-4">
        <SearchInput label="Search jobs" value={q} onSearch={(value) => update({ q: value })} />
        <label className="flex items-center gap-2 text-sm font-medium">
          <span className="sr-only">Sort jobs</span>
          <select className={selectStyle} value={params.get("sort") ?? "newest"} onChange={(event) => update({ sort: event.target.value })}>
            <option value="newest">Newest discovered</option><option value="oldest">Oldest discovered</option>
          </select>
        </label>
      </div>
      {(q || filters.length > 0 || params.get("sort") === "oldest") && (
        <div aria-label="Active filters" className="flex flex-wrap items-center gap-2">
          {q && <Button variant="outline" className="h-11 max-w-full whitespace-normal" onClick={() => update({ q: undefined })} aria-label={`Remove search ${q}`}>{q} ×</Button>}
          {filters.map((field) => {
            const { name, label } = field;
            const value = params.get(name) ?? "";
            return <Button key={name} variant="outline" className="h-11 max-w-full whitespace-normal" onClick={() => update({ [name]: undefined })}
              aria-label={`Remove ${label} filter`}>{label}: {labelValue("date" in field ? value.slice(0, 10) : value)} ×</Button>;
          })}
          <Button variant="ghost" className="h-11" onClick={clear}>Clear filters</Button>
        </div>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-[15rem_minmax(0,1fr)]">
        <JobFilters filterKey={filterKey} scoped={Boolean(companyId)} params={params} apply={apply} />
        <section aria-label="Job results" className="min-w-0">
          <h2 ref={heading} tabIndex={-1} className="mb-3 text-lg font-semibold">Job results</h2>
          {results}
        </section>
      </div>
    </div>
  );
}
