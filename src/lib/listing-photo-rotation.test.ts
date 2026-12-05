import { describe, expect, it } from "vitest";
import { isValidListingPhotoPath } from "@/lib/listing-photo-access";
import {
  createListingPhotoPathMap,
  mapListingPhotoPaths,
  moveListingPhotoObjects,
  needsListingPhotoRotation,
} from "@/lib/listing-photo-rotation";

const ownerId = "a1111111-1111-4111-8111-111111111111";
const otherOwnerId = "b2222222-2222-4222-8222-222222222222";
const path = `${ownerId}/4f8d2a39-room.jpg`;

describe("listing photo link rotation", () => {
  it("creates a distinct owner-scoped replacement path", () => {
    const mapping = createListingPhotoPathMap(ownerId, [path], () => "c3333333-3333-4333-8333-333333333333");

    expect(mapping[path]).toBe(`${ownerId}/revoked-c3333333-3333-4333-8333-333333333333.jpg`);
  });

  it("rejects paths outside the listing owner's safe folder", () => {
    expect(() => createListingPhotoPathMap(ownerId, [`${otherOwnerId}/other.jpg`])).toThrow(
      "This listing contains an invalid photo path",
    );
    expect(() => createListingPhotoPathMap(ownerId, [`${ownerId}/../secret.jpg`])).toThrow(
      "This listing contains an invalid photo path",
    );
  });

  it("maps retained photos and leaves newly uploaded paths unchanged", () => {
    const newPath = `${ownerId}/new-upload.jpg`;
    const mapping = createListingPhotoPathMap(ownerId, [path], () => "d4444444-4444-4444-8444-444444444444");

    expect(mapListingPhotoPaths([path, newPath], mapping)).toEqual([
      `${ownerId}/revoked-d4444444-4444-4444-8444-444444444444.jpg`,
      newPath,
    ]);
  });

  it("recognizes already-rotated paths so existing hidden photos are not churned", () => {
    expect(needsListingPhotoRotation(path)).toBe(true);
    expect(needsListingPhotoRotation(`${ownerId}/revoked-c3333333-room.jpg`)).toBe(false);
  });

  it("keeps replacement paths safe even for unusually long original filenames", () => {
    const longPath = `${ownerId}/${"a".repeat(390)}.jpg`;
    const mapping = createListingPhotoPathMap(ownerId, [longPath], () => "c3333333-3333-4333-8333-333333333333");
    const replacement = mapping[longPath];

    expect(replacement).toBeDefined();
    expect(isValidListingPhotoPath(replacement ?? "")).toBe(true);
  });

  it("moves old links before persisting replacement paths", async () => {
    const calls: string[][] = [];
    const storage = {
      move: async (source: string, destination: string) => {
        calls.push([source, destination]);
        return { error: null };
      },
    };
    let persisted: string[] = [];

    await moveListingPhotoObjects(storage, ownerId, [path], async (paths) => {
      persisted = paths;
    }, () => "e5555555-5555-4555-8555-555555555555");

    expect(calls).toEqual([[path, `${ownerId}/revoked-e5555555-5555-4555-8555-555555555555.jpg`]]);
    expect(persisted).toEqual([`${ownerId}/revoked-e5555555-5555-4555-8555-555555555555.jpg`]);
  });

  it("restores already-moved photos if a later move fails", async () => {
    const secondPath = `${ownerId}/5a9e3b40-living-room.jpg`;
    const calls: string[][] = [];
    let moveCount = 0;
    const storage = {
      move: async (source: string, destination: string) => {
        calls.push([source, destination]);
        moveCount += 1;
        return moveCount === 2 ? { error: { message: "move failed" } } : { error: null };
      },
    };
    let persistCalled = false;

    await expect(
      moveListingPhotoObjects(storage, ownerId, [path, secondPath], async () => {
        persistCalled = true;
      }, () => "f6666666-6666-4666-8666-666666666666"),
    ).rejects.toThrow("Could not update the listing photos safely.");

    expect(persistCalled).toBe(false);
    expect(calls).toHaveLength(3);
    expect(calls[2]).toEqual([
      `${ownerId}/revoked-f6666666-6666-4666-8666-666666666666.jpg`,
      path,
    ]);
  });
});