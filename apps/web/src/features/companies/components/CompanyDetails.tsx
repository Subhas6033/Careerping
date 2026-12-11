"use client";

import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { publicObjectIdSchema } from "@careerping/shared";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorState } from "@/components/common/ErrorState";
import { DiscoverySkeleton } from "@/features/jobs/components/JobList";
import { JobFeed } from "@/features/jobs/components/JobFeed";
import { apiStatus } from "@/utils/error";
import { safeExternalUrl } from "@/utils/validation";
import { useCompanyDetails } from "../hooks/useCompanyDetails";
import { CompanyMark, isFixtureCompany } from "./CompanyCard";

export function CompanyDetails({ companyId }: { companyId: string }) {
  const company = useCompanyDetails(companyId);
  if (!publicObjectIdSchema.safeParse(companyId).success || apiStatus(company.error) === 404) {
    return <EmptyState title="Company not found"><Link href="/companies" className="underline">Back to companies</Link></EmptyState>;
  }
  if (company.isPending) return <DiscoverySkeleton label="Loading company" />;
  if (company.isError) return <ErrorState error={company.error} retry={() => void company.refetch()} />;
  const data = company.data;
  const website = safeExternalUrl(data.website);
  return (
    <>
      <Link className="inline-flex min-h-11 items-center text-sm underline underline-offset-4" href="/companies">← Companies</Link>
      <header className="my-4 space-y-4 rounded-2xl border bg-card p-5 sm:p-8">
        <div className="flex items-center gap-4"><CompanyMark company={data} />
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold tracking-tight wrap-break-word sm:text-4xl">{data.name}</h1>
            {(data.industry || data.headquarters) && <p className="mt-2 text-muted-foreground">{[data.industry, data.headquarters].filter(Boolean).join(" · ")}</p>}
          </div>
        </div>
        {isFixtureCompany(data) && <Badge variant="outline">Synthetic fixture</Badge>}
        {data.description && <p className="max-w-prose whitespace-pre-wrap wrap-break-word">{data.description}</p>}
        {website && <a className="inline-flex min-h-11 items-center gap-2 text-sm underline" href={website} target="_blank" rel="noopener noreferrer">Company website <ExternalLink size={14} aria-hidden /><span className="sr-only"> (opens in a new tab)</span></a>}
      </header>
      <section aria-label="Jobs at this company" className="mt-8"><JobFeed companyId={data.id} /></section>
    </>
  );
}
