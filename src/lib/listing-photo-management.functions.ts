import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  moveListingPhotoObjects,
  needsListingPhotoRotation,
  type ListingPhotoPathMap,
} from "@/lib/listing-photo-rotation";

const ListingIdInput = z.object({ listingId: z.string().uuid() });
const EmptyInput = z.object({});
type ListingPhotoBucket = ReturnType<SupabaseClient<Database>["storage"]["from"]>;

type ListingPhotoRow = {
  id: string;
  owner_id: string | null;
  status: string;
  photos: string[];
  updated_at: string;
};

async function getOwnedListing(
  supabase: SupabaseClient<Database>,
  userId: string,
  listingId: string,
): Promise<ListingPhotoRow> {
  const { data, error } = await supabase
    .from("listings")
    .select("id,owner_id,status,photos,updated_at")
    .eq("id", listingId)
    .eq("owner_id", userId)
    .maybeSingle();

  if (error) throw new Error("Could not check listing access");
  if (!data) throw new Error("Listing not found");
  return data;
}

async function rotateOwnedPhotos(
  supabase: SupabaseClient<Database>,
  storage: ListingPhotoBucket,
  userId: string,
  listing: ListingPhotoRow,
): Promise<{ mapping: ListingPhotoPathMap; paths: string[]; updatedAt: string }> {
  if (!listing.photos.length) {
    return { mapping: {}, paths: [], updatedAt: listing.updated_at };
  }

  let updatedAt = listing.updated_at;
  const mapping = await moveListingPhotoObjects(
    storage,
    userId,
    listing.photos,
    async (photos) => {
      const { data, error } = await supabase
        .from("listings")
        .update({ photos })
        .eq("id", listing.id)
        .eq("owner_id", userId)
        .eq("updated_at", listing.updated_at)
        .select("updated_at")
        .maybeSingle();

      if (error || !data) throw new Error("Listing changed while its photos were updated");
      updatedAt = data.updated_at;
    },
  );

  return {
    mapping,
    paths: listing.photos.map((path) => mapping[path] ?? path),
    updatedAt,
  };
}

export const rotateListingPhotoPathsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => ListingIdInput.parse(input))
  .handler(async ({ data, context }): Promise<{ photoPathMap: ListingPhotoPathMap }> => {
    const listing = await getOwnedListing(context.supabase, context.userId, data.listingId);
    if (!listing.photos.length) return { photoPathMap: {} };

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { mapping } = await rotateOwnedPhotos(
      context.supabase,
      supabaseAdmin.storage.from("listing-photos"),
      context.userId,
      listing,
    );
    return { photoPathMap: mapping };
  });

export const unlistListingWithPhotoRotationFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => ListingIdInput.parse(input))
  .handler(async ({ data, context }): Promise<{ ok: true }> => {
    const listing = await getOwnedListing(context.supabase, context.userId, data.listingId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const rotated = await rotateOwnedPhotos(
      context.supabase,
      supabaseAdmin.storage.from("listing-photos"),
      context.userId,
      listing,
    );

    const { data: hidden, error } = await context.supabase
      .from("listings")
      .update({ status: "delisted", map_visible: false })
      .eq("id", listing.id)
      .eq("owner_id", context.userId)
      .eq("updated_at", rotated.updatedAt)
      .select("id")
      .maybeSingle();

    if (error || !hidden) throw new Error("Could not safely hide this listing. Please retry.");
    return { ok: true };
  });

export const deleteListingWithPhotoRevocationFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => ListingIdInput.parse(input))
  .handler(async ({ data, context }): Promise<{ ok: true }> => {
    const listing = await getOwnedListing(context.supabase, context.userId, data.listingId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const storage = supabaseAdmin.storage.from("listing-photos");
    const rotated = await rotateOwnedPhotos(context.supabase, storage, context.userId, listing);

    const { data: hidden, error: hideError } = await context.supabase
      .from("listings")
      .update({ status: "delisted", map_visible: false })
      .eq("id", listing.id)
      .eq("owner_id", context.userId)
      .eq("updated_at", rotated.updatedAt)
      .select("updated_at")
      .maybeSingle();
    if (hideError || !hidden) throw new Error("Could not safely remove this listing. Please retry.");

    const { error: deleteError } = await context.supabase
      .from("listings")
      .delete()
      .eq("id", listing.id)
      .eq("owner_id", context.userId)
      .eq("updated_at", hidden.updated_at);
    if (deleteError) throw new Error("Could not remove this listing. Please retry.");

    if (rotated.paths.length) {
      const { error: storageError } = await storage.remove(rotated.paths);
      if (storageError) console.error("Listing photos could not be cleaned up after deletion");
    }
    return { ok: true };
  });

export const rotateMyHiddenListingPhotosFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => EmptyInput.parse(input))
  .handler(async ({ context }): Promise<{ rotatedCount: number }> => {
    const { data: listings, error } = await context.supabase
      .from("listings")
      .select("id,owner_id,status,photos,updated_at")
      .eq("owner_id", context.userId)
      .neq("status", "published")
      .order("updated_at", { ascending: true })
      .limit(100);

    if (error) throw new Error("Could not check hidden listing photos");
    const rows = listings ?? [];
    const rowsNeedingRotation = rows.filter((row) =>
      row.photos.some(needsListingPhotoRotation),
    );
    if (!rowsNeedingRotation.length) return { rotatedCount: 0 };

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const storage = supabaseAdmin.storage.from("listing-photos");
    let rotatedCount = 0;

    for (const row of rowsNeedingRotation) {
      const legacyPaths = [...new Set(row.photos.filter(needsListingPhotoRotation))];
      await moveListingPhotoObjects(storage, context.userId, legacyPaths, async (movedPaths) => {
        const pathMap = Object.fromEntries(
          legacyPaths.map((oldPath, index) => [oldPath, movedPaths[index] ?? oldPath]),
        );
        const photos = row.photos.map((path) => pathMap[path] ?? path);
        const { data: updated, error: updateError } = await context.supabase
          .from("listings")
          .update({ photos })
          .eq("id", row.id)
          .eq("owner_id", context.userId)
          .eq("updated_at", row.updated_at)
          .select("id")
          .maybeSingle();
        if (updateError || !updated) {
          throw new Error("A hidden listing changed while its photo links were refreshed");
        }
      });
      rotatedCount += legacyPaths.length;
    }

    return { rotatedCount };
  });