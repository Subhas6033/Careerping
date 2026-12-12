"use client";

import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { publicObjectIdSchema, type PublicJobDetail } from "@careerping/shared";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorState } from "@/components/common/ErrorState";
import { CompanyMark, isFixtureCompany } from "@/features/companies/components/CompanyCard";
import { safeExternalUrl } from "@/utils/validation";
import { apiStatus } from "@/utils/error";
import { useJobDetails } from "../hooks/useJobDetails";
import { JobDate, labelValue } from "./JobCard";
import { DiscoverySkeleton } from "./JobList";

function facts(job: PublicJobDetail) {
  const { experience, education, graduationEligibility, salary, currency } = job;
  return [
    ["Location", [job.location, job.country].filter(Boolean).join(", ")],
    ["Department", job.department],
    ["Category", job.category],
    ["Work mode", job.workMode === "unspecified" ? undefined : labelValue(job.workMode)],
    ["Employment", job.employmentType && labelValue(job.employmentType)],
    ["Experience level", experience?.level && experience.level !== "unspecified" ? labelValue(experience.level) : undefined],
    ["Experience required", [experience?.minYears !== undefined && `Minimum ${experience.minYears} years`, experience?.maxYears !== undefined && `Maximum ${experience.maxYears} years`].filter(Boolean).join(" · ")],
    ["Education", [education?.level, education?.fieldsOfStudy?.join(", ")].filter(Boolean).join(" · ")],
    ["Graduation eligibility", [graduationEligibility?.minYear !== undefined && `From ${graduationEligibility.minYear}`, graduationEligibility?.maxYear !== undefined && `Through ${graduationEligibility.maxYear}`].filter(Boolean).join(" · ")],
    ["Salary", salary && [salary.min !== undefined && `Minimum ${salary.min.toLocaleString()}`, salary.max !== undefined && `Maximum ${salary.max.toLocaleString()}`, currency, salary.period && `per ${salary.period}`].filter(Boolean).join(" · ")],
  ];
}

export function JobDetails({ jobId }: { jobId: string }) {
  const job = useJobDetails(jobId);
  if (!publicObjectIdSchema.safeParse(jobId).success || apiStatus(job.error) === 404) {
    return <EmptyState title="Job not found"><Link href="/jobs" className="underline">Back to jobs</Link></EmptyState>;
  }
  if (job.isPending) return <DiscoverySkeleton label="Loading job details" />;
  if (job.isError) return <ErrorState error={job.error} retry={() => void job.refetch()} />;
  const data = job.data;
  const fixture = isFixtureCompany(data.company);
  const application = fixture ? undefined : safeExternalUrl(data.applyUrl);
  const posting = fixture ? undefined : safeExternalUrl(data.jobUrl);

  return (
    <>
      <Link className="inline-flex min-h-11 items-center text-sm underline underline-offset-4" href="/jobs">← Jobs</Link>
      <article className="mt-4 space-y-6">
        <header className="space-y-4 rounded-2xl border bg-card p-5 sm:p-8">
          <div className="flex items-start gap-4">
            <CompanyMark company={data.company} />
            <div className="min-w-0">
              <Link href={`/companies/${data.company.id}`} className="text-sm font-medium hover:underline">{data.company.name}</Link>
              <h1 className="mt-1 text-2xl font-semibold tracking-tight wrap-break-word sm:text-4xl">{data.title}</h1>
            </div>
          </div>
          <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted-foreground">
            <span>Discovered <JobDate value={data.discoveredAt} /></span>
            {data.publishedAt && <span>Published <JobDate value={data.publishedAt} /></span>}
          </div>
          {fixture && <p className="text-sm"><Badge variant="outline">Synthetic fixture</Badge> This listing is for development and has no real opening.</p>}
          {(application || posting) && <div className="flex flex-wrap gap-2">
            {application && <a className={buttonVariants({ className: "h-11" })} href={application} target="_blank" rel="noopener noreferrer">Apply externally <ExternalLink aria-hidden /><span className="sr-only"> (opens in a new tab)</span></a>}
            {posting && posting !== application && <a className={buttonVariants({ variant: "outline", className: "h-11" })} href={posting} target="_blank" rel="noopener noreferrer">View original posting <ExternalLink aria-hidden /><span className="sr-only"> (opens in a new tab)</span></a>}
          </div>}
          {!fixture && <p className="text-sm text-muted-foreground">Check the original posting to confirm the role is still open.</p>}
        </header>
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_19rem]">
          <section className="rounded-xl border bg-card p-5 sm:p-7">
            <h2 className="mb-3 text-lg font-semibold">About the role</h2>
            <p className="max-w-prose leading-relaxed whitespace-pre-wrap wrap-break-word">{data.description ?? "No description was provided."}</p>
          </section>
          <section className="rounded-xl border bg-card p-5">
            <h2 className="mb-3 text-lg font-semibold">Job information</h2>
            <dl className="grid gap-3 text-sm">
              {facts(data).filter(([, value]) => Boolean(value)).map(([label, value]) => (
                <div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="mt-0.5 wrap-break-word font-medium">{value}</dd></div>
              ))}
            </dl>
            {data.skills && data.skills.length > 0 && <>
              <h3 className="mt-4 mb-2 text-sm font-medium">Skills</h3>
              <ul className="flex flex-wrap gap-2">{[...new Set(data.skills)].map((skill) => <li key={skill}><Badge variant="secondary">{skill}</Badge></li>)}</ul>
            </>}
          </section>
        </div>
      </article>
    </>
  );
}
