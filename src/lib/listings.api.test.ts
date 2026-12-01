import { afterEach, describe, expect, it, vi } from "vitest";
import { loadHomepageListings } from "./listings.api";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("homepage listing loading", () => {
  it("keeps successfully loaded listings available", async () => {
    await expect(loadHomepageListings(async () => [])).resolves.toEqual({
      listings: [],
      unavailable: false,
    });
  });

  it("turns an opaque Cloudflare fetch error into a retryable empty state", async () => {
    const failure = { message: "error code: 1016" };
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    await expect(loadHomepageListings(async () => Promise.reject(failure))).resolves.toEqual({
      listings: [],
      unavailable: true,
    });
    expect(warning).toHaveBeenCalledWith(
      "Homepage listings could not be loaded; showing the retry state.",
      failure,
    );
  });
});