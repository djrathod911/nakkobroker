import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { wasLoggedOnTime } from "@/lib/rent.api";

const migration = readFileSync(
  new URL("../../drizzle/migrations/0021_secure_rent_reputation_and_profile_points.sql", import.meta.url),
  "utf8",
);

describe("rent reputation timing", () => {
  it("counts submissions made by the 5th as on time", () => {
    expect(wasLoggedOnTime("2026-11-01", "2026-11-05T23:59:59.000Z")).toBe(true);
  });

  it("does not let a tenant-entered paid date change a late server submission", () => {
    expect(wasLoggedOnTime("2026-11-01", "2026-11-06T00:00:00.000Z")).toBe(false);
  });
});

describe("database security guards", () => {
  it("uses an immutable server timestamp instead of tenant-entered dates", () => {
    expect(migration).toContain("NEW.created_at := now();");
    expect(migration).toContain("NEW.created_at := OLD.created_at;");
    expect(migration).toContain("OLD.created_at::date <= (OLD.month + 4)");
    expect(migration).not.toContain("OLD.paid_on <=");
  });

  it("prevents signed-in users from changing contribution points", () => {
    expect(migration).toContain("NEW.points := 0;");
    expect(migration).toContain("NEW.points := OLD.points;");
  });
});