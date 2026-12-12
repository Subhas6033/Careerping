import { expect, test as base, type Page } from "@playwright/test";

const company = {
  id: "64b7eaad904a5d23e342fe03", slug: "example-studio", name: "Example Studio",
};
const fixtureCompany = {
  ...company, id: "64b7eaad904a5d23e342fe04",
  slug: "careerping-synthetic-studio", name: "CareerPing Synthetic Studio",
};
const job = {
  id: "64b7eaad904a5d23e342fe06", title: "Platform Engineer", company, workMode: "remote",
  discoveredAt: "2026-11-01T00:00:00.000Z", status: "active",
};
const nextJob = { ...job, id: "64b7eaad904a5d23e342fe07", title: "Backend Engineer" };
const requestId = "9aa4e623-d8d3-4bea-87df-bd78eb2542f1";
const success = (data: object) => ({ success: true, data, requestId });
const origin = "http://localhost:3000";

async function mockApi(page: Page) {
  await page.route("**/api/v1/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/api/v1", "");
    const headers = { "access-control-allow-origin": origin };
    if (path === "/companies") {
      const q = url.searchParams.get("q")?.toLowerCase();
      const items = [company, fixtureCompany].filter((entry) => !q || entry.name.toLowerCase().startsWith(q));
      return route.fulfill({ headers, json: success({ items }) });
    }
    if (path === `/companies/${company.id}`) {
      return route.fulfill({ headers, json: success({ ...company, headquarters: "Kolkata" }) });
    }
    if (path === `/companies/${company.id}/jobs` || path === "/jobs/recent") {
      return route.fulfill({ headers, json: success({ items: [job] }) });
    }
    if (path === `/jobs/${job.id}`) {
      return route.fulfill({ headers, json: success({
        ...job, description: "<img src=x onerror=alert(1)>",
        applyUrl: "https://example.org/apply", jobUrl: "https://example.org/posting",
      }) });
    }
    if (path === `/jobs/${nextJob.id}`) {
      return route.fulfill({ headers, json: success({
        ...nextJob, company: fixtureCompany, workMode: "unspecified", applyUrl: "https://example.org/apply",
      }) });
    }
    if (path === "/jobs" || path === "/jobs/search") {
      const q = url.searchParams.get("q");
      const cursor = url.searchParams.get("cursor");
      if (cursor === "incompatible") {
        return route.fulfill({ headers, status: 400, json: {
          success: false, error: { code: "invalid_cursor", message: "Invalid cursor" }, requestId,
        } });
      }
      if (cursor === "next") return route.fulfill({ headers, json: success({ items: [nextJob] }) });
      if (q === "nobody") return route.fulfill({ headers, json: success({ items: [] }) });
      return route.fulfill({ headers, json: success({ items: [job, job], nextCursor: "next" }) });
    }
    return route.fulfill({ headers, status: 404, json: { success: false, requestId } });
  });
}

const test = base.extend({
  page: async ({ page }, runTest) => {
    await mockApi(page);
    await runTest(page);
  },
});

test("browses a bounded cursor page and resets it on search, with browser history", async ({ page }) => {
  await page.goto("/jobs");
  await expect(page.getByRole("link", { name: "Platform Engineer" })).toHaveCount(1);
  await page.getByRole("button", { name: "Next results" }).click();
  await expect(page).toHaveURL(/cursor=next/);
  await expect(page.getByRole("heading", { name: "Job results" })).toBeFocused();
  await expect(page.getByRole("link", { name: "Backend Engineer" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Next results" })).toHaveCount(0);

  const search = page.waitForRequest((request) => request.url().includes("/jobs/search?") && request.url().includes("q=nobody"));
  await page.getByRole("searchbox", { name: "Search jobs" }).fill("nobody");
  await search;
  await expect(page).toHaveURL(/\/jobs\?q=nobody$/);
  await expect(page.getByText("No jobs found")).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("link", { name: "Backend Engineer" })).toBeVisible();
  await expect(page.getByRole("searchbox", { name: "Search jobs" })).toHaveValue("");
});

test("applies mobile filters and sorting through the API and supports theme switching", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await page.goto("/jobs");
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Job filters" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Location", { exact: true }).fill("Kolkata");
  await dialog.getByRole("combobox", { name: "Work mode", exact: true }).selectOption("remote");
  const request = page.waitForRequest((r) => r.url().includes("location=Kolkata") && r.url().includes("workMode=remote"));
  await dialog.getByRole("button", { name: "Apply filters" }).click();
  await request;
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole("button", { name: "Remove Location filter" })).toBeVisible();
  const sorted = page.waitForRequest((r) => r.url().includes("sort=oldest"));
  await page.getByLabel("Sort jobs").selectOption("oldest");
  await sorted;
  await expect(page).toHaveURL(/sort=oldest/);
  await page.getByRole("button", { name: "Toggle color theme" }).click();
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await expect(page.getByRole("heading", { name: "Discover jobs" })).toBeVisible();
  await page.getByRole("button", { name: "Toggle color theme" }).click();
  await expect(page.locator("html")).toHaveClass(/\blight\b/);
});

test("shows job facts and safe external links, suppressing fixture applications", async ({ page }) => {
  await page.goto(`/jobs/${job.id}`);
  await expect(page.getByRole("heading", { name: job.title })).toBeVisible();
  await expect(page.getByText("<img src=x onerror=alert(1)>")).toBeVisible();
  const apply = page.getByRole("link", { name: /Apply externally/ });
  await expect(apply).toHaveAttribute("href", "https://example.org/apply");
  await expect(apply).toHaveAttribute("rel", "noopener noreferrer");
  await expect(page.getByText(/Published/)).toHaveCount(0);
  await page.goto(`/jobs/${nextJob.id}`);
  await expect(page.getByText("Synthetic fixture")).toBeVisible();
  await expect(page.getByRole("link", { name: /Apply externally/ })).toHaveCount(0);
  await page.goto("/jobs/64b7eaad904a5d23e342fe01");
  await expect(page.getByText("Job not found")).toBeVisible();
});

test("browses companies and loads scoped jobs and dashboard recent jobs", async ({ page }) => {
  await page.goto("/companies");
  await expect(page.getByRole("link", { name: fixtureCompany.name })).toBeVisible();
  await page.getByRole("searchbox", { name: "Search companies" }).fill("Example");
  await expect(page).toHaveURL(/q=Example/);
  await expect(page.getByRole("link", { name: fixtureCompany.name })).toHaveCount(0);
  await page.getByRole("link", { name: company.name }).click();
  await expect(page.getByRole("heading", { name: company.name })).toBeVisible();
  await expect(page.getByText("Kolkata")).toBeVisible();
  await expect(page.getByRole("link", { name: job.title })).toBeVisible();
  await page.getByRole("link", { name: "Overview" }).click();
  await expect(page.getByRole("heading", { name: "Recently discovered" })).toBeVisible();
  await expect(page.getByRole("link", { name: job.title })).toBeVisible();
});

test("recovers from incompatible cursors", async ({ page }) => {
  await page.goto("/jobs?cursor=incompatible");
  await expect(page.getByRole("main").getByRole("alert")).toContainText("no longer valid");
  await page.getByRole("button", { name: "First results" }).click();
  await expect(page.getByRole("link", { name: job.title })).toBeVisible();
});

test("announces loading and retries a temporary transport failure", async ({ page }) => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/v1/jobs?**", async (route) => {
    await gate;
    await route.abort();
  });
  await page.goto("/jobs");
  await expect(page.getByRole("status").filter({ hasText: "Loading jobs" })).toBeVisible();
  release();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("couldn’t load");
  await page.unroute("**/api/v1/jobs?**");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("link", { name: job.title })).toBeVisible();
});

// Use the unmodified Playwright page so route fixtures cannot satisfy these assertions.
if (process.env.TEST_SEEDED_API === "true") {
  for (const width of [1440, 390]) {
    base(`seeded Express discovery at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const api = "http://localhost:5000/api/v1";
      const title = "Synthetic Platform Engineer";
      const response = page.waitForResponse((r) => r.url().split("?")[0] === api + "/jobs");
      await page.goto("/jobs");
      expect((await response).status()).toBe(200);
      await expect(page.getByRole("link", { name: title })).toHaveCount(2);
      const search = page.waitForResponse((r) => r.url().startsWith(api + "/jobs/search?"));
      await page.getByRole("searchbox", { name: "Search jobs" }).fill("Platform");
      expect((await search).status()).toBe(200);
      await expect(page.getByText("Synthetic Product Designer")).toHaveCount(0);
      await page.getByRole("link", { name: title }).first().click();
      const article = page.locator("article");
      await expect(article.getByRole("heading", { name: title })).toBeVisible();
      await expect(article).toContainText("Synthetic fixture");
      await expect(article).toContainText("No real opening.");
      await expect(article).toContainText("Bengaluru");
      await expect(article).toContainText("Remote");
      await expect(article).toContainText("Full time");
      await expect(article.locator("time")).toHaveCount(2);
      await expect(article.locator('a[target="_blank"]')).toHaveCount(0);
      const companyLink = article.locator('a[href^="/companies/"]');
      const companyName = await companyLink.innerText();
      await companyLink.click();
      await expect(page.getByRole("link", { name: title })).toHaveCount(1);
      await page.goto("/companies");
      await expect(page.getByText(companyName, { exact: true }).first()).toBeVisible();
      await page.goto("/dashboard");
      await expect(page.getByRole("link", { name: title }).first()).toBeVisible();
    });
  }
}
