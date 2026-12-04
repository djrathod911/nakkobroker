import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";
import {
  mapListingPhotoPaths,
  moveListingPhotoObjects,
  needsListingPhotoRotation,
} from "@/lib/listing-photo-rotation";

export const Route = createFileRoute("/api/public/listing-lifecycle")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const authResponse = await authenticateCronRequest(request);
        if (authResponse) return authResponse;

        const mode = z.enum(["sweep", "rotate_hidden"]).safeParse(
          new URL(request.url).searchParams.get("mode") ?? "sweep",
        );
        if (!mode.success) {
          return Response.json(
            { error: "Invalid listing refresh mode" },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }

        try {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          if (mode.data === "sweep") {
            const { error: lifecycleError } = await supabaseAdmin.rpc("run_listing_lifecycle");
            if (lifecycleError) {
              return Response.json(
                { error: "The listing refresh could not be completed" },
                { status: 503, headers: { "Cache-Control": "no-store" } },
              );
            }
          }

          const { data: rows, error: listingError } = await supabaseAdmin
            .from("listings")
            .select("id,owner_id,status,photos,updated_at")
            .neq("status", "published")
            .not("owner_id", "is", null)
            .order("updated_at", { ascending: true })
            .limit(500);

          if (listingError) {
            return Response.json(
              { error: "Hidden listing photos could not be checked" },
              { status: 503, headers: { "Cache-Control": "no-store" } },
            );
          }

          const storage = supabaseAdmin.storage.from("listing-photos");
          let rotatedCount = 0;
          let failedCount = 0;

          for (const row of rows ?? []) {
            if (!row.owner_id) continue;
            const legacyPaths = [...new Set(row.photos.filter(needsListingPhotoRotation))];
            if (!legacyPaths.length) continue;

            try {
              await moveListingPhotoObjects(storage, row.owner_id, legacyPaths, async (movedPaths) => {
                const pathMap = Object.fromEntries(
                  legacyPaths.map((oldPath, index) => [oldPath, movedPaths[index] ?? oldPath]),
                );
                const photos = mapListingPhotoPaths(row.photos, pathMap);
                const { data: updated, error: updateError } = await supabaseAdmin
                  .from("listings")
                  .update({ photos })
                  .eq("id", row.id)
                  .eq("updated_at", row.updated_at)
                  .select("id")
                  .maybeSingle();
                if (updateError || !updated) {
                  throw new Error("Listing changed while its photos were rotated");
                }
              });
              rotatedCount += legacyPaths.length;
            } catch {
              failedCount += 1;
            }
          }

          return Response.json(
            { ok: failedCount === 0, rotatedCount, failedCount },
            {
              status: failedCount === 0 ? 200 : 503,
              headers: { "Cache-Control": "no-store" },
            },
          );
        } catch {
          return Response.json(
            { error: "The listing refresh could not be completed" },
            { status: 503, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});