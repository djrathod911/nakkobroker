import { describe, expect, it } from "vitest";
import { canReadListingPhoto, isValidListingPhotoPath } from "@/lib/listing-photo-access";

const ownerId = "a1111111-1111-4111-8111-111111111111";
const renterId = "b2222222-2222-4222-8222-222222222222";
const path = `${ownerId}/4f8d2a39-photo.jpg`;

describe("listing photo access", () => {
  it("keeps owners able to view their own draft or hidden photos", () => {
    expect(canReadListingPhoto(ownerId, path, [])).toBe(true);
  });

  it("blocks other signed-in viewers from hidden listing photos", () => {
    expect(canReadListingPhoto(renterId, path, [{ status: "delisted", photos: [path] }])).toBe(false);
  });

  it("allows signed-in viewers to see photos referenced by a published listing", () => {
    expect(canReadListingPhoto(renterId, path, [{ status: "published", photos: [path] }])).toBe(true);
  });

  it("requires a safe owner-folder image path", () => {
    expect(isValidListingPhotoPath(path)).toBe(true);
    expect(isValidListingPhotoPath(`${ownerId}/../secret.jpg`)).toBe(false);
    expect(isValidListingPhotoPath(`${ownerId}/..`)).toBe(false);
    expect(isValidListingPhotoPath("/listing-photos/secret.jpg")).toBe(false);
  });
});