"use client";

import { motion, useReducedMotion } from "motion/react";
import type { PublicJobListItem } from "@careerping/shared";
import { Skeleton } from "@/components/ui/skeleton";
import { JobCard } from "./JobCard";

export function DiscoverySkeleton({ label = "Loading jobs" }: { label?: string }) {
  return (
    <div role="status" className="grid gap-3">
      <span className="sr-only">{label}</span>
      {[0, 1, 2].map((index) => (
        <div key={index} aria-hidden className="rounded-xl border bg-card p-5">
          <Skeleton className="mb-3 h-5 w-1/2 motion-reduce:animate-none" />
          <Skeleton className="h-4 w-1/3 motion-reduce:animate-none" />
        </div>
      ))}
    </div>
  );
}

export function JobList({ items }: { items: PublicJobListItem[] }) {
  const reducedMotion = useReducedMotion();
  const jobs = [...new Map(items.map((job) => [job.id, job])).values()];
  return (
    <motion.ul className="grid gap-3" initial={reducedMotion ? false : { opacity: 0.72 }}
      animate={{ opacity: 1 }} transition={{ duration: reducedMotion ? 0 : 0.18 }}>
      {jobs.map((job) => <li key={job.id}><JobCard job={job} /></li>)}
    </motion.ul>
  );
}
