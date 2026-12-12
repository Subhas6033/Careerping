import Link from "next/link";
import { ArrowUpRight, Building2 } from "lucide-react";
import type { PublicCompany } from "@careerping/shared";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { safeExternalUrl } from "@/utils/validation";

const fixtureSlugs = new Set(["careerping-development-fixture", "careerping-synthetic-studio"]);
export function isFixtureCompany(company: Pick<PublicCompany, "slug">) {
  return fixtureSlugs.has(company.slug);
}

export function CompanyMark({ company }: { company: Pick<PublicCompany, "logoUrl"> }) {
  const source = safeExternalUrl(company.logoUrl);
  return (
    <span className="relative grid size-11 shrink-0 place-items-center overflow-hidden rounded-lg border bg-muted text-muted-foreground sm:size-12">
      <Building2 size={19} aria-hidden />
      {source?.startsWith("https:") && (
        // The approved public logo is loaded in the browser without using the server as a proxy.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={source} alt="" className="absolute inset-0 size-full bg-card object-contain" width={48} height={48}
          loading="lazy" referrerPolicy="no-referrer" onError={(event) => { event.currentTarget.hidden = true; }} />
      )}
    </span>
  );
}

export function CompanyCard({ company }: { company: PublicCompany }) {
  return (
    <Card>
      <CardContent className="flex items-start gap-3">
        <CompanyMark company={company} />
        <div className="min-w-0 flex-1 space-y-1">
          <h3 className="font-semibold sm:text-base">
            <Link className="rounded-sm wrap-break-word hover:underline focus-visible:ring-2 focus-visible:ring-ring" href={`/companies/${company.id}`}>
              {company.name} <ArrowUpRight size={14} aria-hidden className="inline" />
            </Link>
          </h3>
          {(company.industry || company.headquarters) && <p className="text-sm text-muted-foreground">{[company.industry, company.headquarters].filter(Boolean).join(" · ")}</p>}
          {isFixtureCompany(company) && <Badge variant="outline">Synthetic fixture</Badge>}
        </div>
      </CardContent>
    </Card>
  );
}
