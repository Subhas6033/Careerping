import { Suspense } from "react";
import { JobDetails } from "@/features/jobs/components/JobDetails";
import { DiscoverySkeleton } from "@/features/jobs/components/JobList";

export const metadata = { title: "Job details | CareerPing" };

async function Details({ params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params;
  return <JobDetails jobId={jobId} />;
}

export default function Page({ params }: PageProps<"/jobs/[jobId]">) {
  return <main><Suspense fallback={<DiscoverySkeleton label="Loading job details" />}><Details params={params} /></Suspense></main>;
}
