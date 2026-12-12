import Link from "next/link";
import { ArrowUpRight, MapPin } from "lucide-react";
import type { PublicJobListItem } from "@careerping/shared";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { CompanyMark, isFixtureCompany } from "@/features/companies/components/CompanyCard";

export function labelValue(value: string) {
  return value.replaceAll("_", " ").replace(/^./, (char) => char.toUpperCase());
}

export function JobDate({ value }: { value: string }) {
  return <time dateTime={value}>{new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(value))}</time>;
}

export function JobCard({ job }: { job: PublicJobListItem }) {
  const tags = [job.workMode !== "unspecified" ? job.workMode : undefined, job.employmentType, job.department]
    .filter((entry): entry is string => Boolean(entry));
  return (
    <Card className="transition-colors hover:ring-foreground/25">
      <CardContent className="flex items-start gap-3 sm:gap-4">
        <CompanyMark company={job.company} />
        <div className="min-w-0 flex-1">
          <p className="text-sm text-muted-foreground">{job.company.name}</p>
          <h3 className="mt-1 text-lg leading-snug font-semibold">
            <Link href={`/jobs/${job.id}`} className="rounded-sm wrap-break-word hover:underline focus-visible:ring-2 focus-visible:ring-ring">
              {job.title}
            </Link>
          </h3>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            {(job.location || job.country) && <span className="inline-flex items-center gap-1"><MapPin size={14} aria-hidden />{job.location ?? job.country}</span>}
            {tags.map((tag, index) => <Badge key={`${tag}-${index}`} variant="secondary">{labelValue(tag)}</Badge>)}
            {isFixtureCompany(job.company) && <Badge variant="outline">Synthetic fixture</Badge>}
          </div>
          <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span>Discovered <JobDate value={job.discoveredAt} /></span>
            {job.publishedAt && <span>Published <JobDate value={job.publishedAt} /></span>}
          </p>
        </div>
        <ArrowUpRight className="mt-1 hidden size-4 text-muted-foreground sm:block" aria-hidden />
      </CardContent>
    </Card>
  );
}
