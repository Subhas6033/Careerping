import { Suspense } from "react";
import { CompanyDetails } from "@/features/companies/components/CompanyDetails";
import { DiscoverySkeleton } from "@/features/jobs/components/JobList";

export const metadata = { title: "Company details | CareerPing" };

async function Details({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  return <CompanyDetails companyId={companyId} />;
}

export default function Page({ params }: PageProps<"/companies/[companyId]">) {
  return <main><Suspense fallback={<DiscoverySkeleton label="Loading company" />}><Details params={params} /></Suspense></main>;
}
