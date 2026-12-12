import type { ReactNode } from "react";
import Link from "next/link";
import { BriefcaseBusiness } from "lucide-react";
import { ThemeToggle } from "@/components/common/ThemeToggle";
import { QueryProvider } from "@/providers/QueryProvider";
import { ThemeProvider } from "@/providers/ThemeProvider";

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider>
      <a href="#discovery-main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-background focus:p-3">Skip to content</a>
      <header className="border-b bg-background">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-7 gap-y-1 px-4 py-3 sm:px-8">
          <Link href="/dashboard" className="mr-auto inline-flex min-h-11 items-center gap-2 font-semibold">
            <span className="rounded-lg bg-primary p-2 text-primary-foreground"><BriefcaseBusiness size={17} aria-hidden /></span>
            CareerPing
          </Link>
          <nav aria-label="Discovery" className="order-last flex w-full gap-5 text-sm sm:order-none sm:w-auto">
            <Link className="inline-flex min-h-11 items-center hover:underline" href="/dashboard">Overview</Link>
            <Link className="inline-flex min-h-11 items-center hover:underline" href="/jobs">Jobs</Link>
            <Link className="inline-flex min-h-11 items-center hover:underline" href="/companies">Companies</Link>
          </nav>
          <ThemeToggle />
        </div>
      </header>
      <div id="discovery-main" tabIndex={-1} className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-8 sm:py-12">
        <QueryProvider>{children}</QueryProvider>
      </div>
    </ThemeProvider>
  );
}
