import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SearchInput } from "@/components/common/SearchInput";
import { CursorPagination } from "@/components/common/Pagination";
import { safeExternalUrl } from "@/utils/validation";

afterEach(cleanup);

describe("job discovery controls", () => {
  it("debounces keyword changes and preserves the search control on URL updates", async () => {
    const onSearch = vi.fn();
    const input = (value: string) => <SearchInput label="Search jobs" value={value} onSearch={onSearch} />;
    const view = render(input(""));
    const searchbox = screen.getByRole("searchbox", { name: "Search jobs" });
    await userEvent.type(searchbox, "platform");
    expect(onSearch).not.toHaveBeenCalled();
    await waitFor(() => expect(onSearch).toHaveBeenCalledExactlyOnceWith("platform"));
    view.rerender(input("platform"));
    expect(searchbox).toHaveFocus();
    view.rerender(input("backend"));
    expect(searchbox).toHaveValue("backend");
  });

  it("uses server cursors and removes the next control at the end", async () => {
    const onPage = vi.fn();
    const view = render(<CursorPagination nextCursor="opaque-cursor" onPage={onPage} />);
    await userEvent.click(screen.getByRole("button", { name: "Next results" }));
    expect(onPage).toHaveBeenLastCalledWith("opaque-cursor");
    view.rerender(<CursorPagination cursor="opaque-cursor" onPage={onPage} />);
    expect(screen.queryByRole("button", { name: "Next results" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "First results" }));
    expect(onPage).toHaveBeenCalledTimes(2);
    expect(onPage).toHaveBeenLastCalledWith();
  });
});

describe("outbound application links", () => {
  it.each([
    "javascript:alert(1)",
    "data:text/html,fixture",
    "//example.org/apply",
    "https://user@example.org/apply",
    "https://company.example.invalid/apply",
  ])("rejects %s", (url) => expect(safeExternalUrl(url)).toBeUndefined());

  it("retains a valid public application URL", () => {
    expect(safeExternalUrl("https://example.org/apply?id=42")).toBe("https://example.org/apply?id=42");
  });
});
