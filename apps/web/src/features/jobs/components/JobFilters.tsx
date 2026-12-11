"use client";

import { useId, useState, type FormEvent } from "react";
import { SlidersHorizontal } from "lucide-react";
import { EMPLOYMENT_TYPES, EXPERIENCE_LEVELS, WORK_MODES } from "@careerping/shared";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { labelValue } from "./JobCard";

export const jobFilterFields = [
  { name: "title", label: "Job title" },
  { name: "location", label: "Location" },
  { name: "country", label: "Country" },
  { name: "companyId", label: "Company ID" },
  { name: "department", label: "Department" },
  { name: "category", label: "Category" },
  { name: "workMode", label: "Work mode", options: WORK_MODES },
  { name: "employmentType", label: "Employment type", options: EMPLOYMENT_TYPES },
  { name: "experienceLevel", label: "Experience level", options: EXPERIENCE_LEVELS },
  { name: "discoveredFrom", label: "Discovered from (UTC)", date: true },
  { name: "discoveredTo", label: "Discovered through (UTC)", date: true },
  { name: "publishedFrom", label: "Published from (UTC)", date: true },
  { name: "publishedTo", label: "Published through (UTC)", date: true },
] as const;

export const selectStyle = "h-11 max-w-full rounded-lg border border-input bg-background px-2 text-sm focus-visible:ring-2 focus-visible:ring-ring";

type FilterProps = {
  params: Pick<URLSearchParams, "get">;
  scoped: boolean;
  apply: (values: Record<string, string>) => string | undefined;
};

function FilterForm({ params, scoped, apply }: FilterProps) {
  const id = useId();
  const [error, setError] = useState<string>();
  const fields = jobFilterFields.filter(({ name }) => !scoped || name !== "companyId");

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const values = Object.fromEntries(fields.map((field) => {
      const value = String(data.get(field.name) ?? "").trim();
      if (!value || !("date" in field)) return [field.name, value];
      const end = field.name.endsWith("To");
      return [field.name, `${value}T${end ? "23:59:59.999" : "00:00:00.000"}Z`];
    }));
    setError(apply(values));
  }

  return (
    <form aria-label="Job filters" onSubmit={submit} className="grid gap-3">
      {fields.map((field) => {
        const inputId = `${id}-${field.name}`;
        const value = params.get(field.name) ?? "";
        return (
          <label key={field.name} htmlFor={inputId} className="grid gap-1 text-sm font-medium">
            {field.label}
            {"options" in field
              ? <select className={selectStyle} id={inputId} name={field.name} defaultValue={value}>
                  <option value="">Any</option>
                  {field.options.map((option) => <option key={option} value={option}>{labelValue(option)}</option>)}
                </select>
              : <Input id={inputId} name={field.name} type={"date" in field ? "date" : "text"}
                  className="h-11" maxLength={field.name === "companyId" ? 24 : 100}
                  defaultValue={"date" in field ? value.slice(0, 10) : value} />}
          </label>
        );
      })}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button className="h-11" type="submit">Apply filters</Button>
    </form>
  );
}

export function JobFilters({ params, scoped, apply, filterKey }: FilterProps & { filterKey: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="lg:hidden">
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetTrigger render={<Button variant="outline" className="h-11" />}>
            <SlidersHorizontal aria-hidden /> Filters
          </SheetTrigger>
          <SheetContent className="w-full max-w-sm overflow-y-auto motion-reduce:transition-none">
            <SheetHeader><SheetTitle>Job filters</SheetTitle><SheetDescription>Narrow the list by job attributes and dates.</SheetDescription></SheetHeader>
            <div className="px-4 pb-6"><FilterForm key={filterKey} params={params} scoped={scoped} apply={(values) => {
              const error = apply(values);
              if (!error) setOpen(false);
              return error;
            }} /></div>
          </SheetContent>
        </Sheet>
      </div>
      <aside className="hidden self-start rounded-xl border bg-card p-4 lg:block" aria-label="Filter options">
        <p className="mb-4 font-semibold">Filters</p>
        <FilterForm key={filterKey} params={params} scoped={scoped} apply={apply} />
      </aside>
    </>
  );
}
