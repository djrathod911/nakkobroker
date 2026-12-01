import { createClient } from "@supabase/supabase-js";
import { createFileRoute } from "@tanstack/react-router";
import type { Database } from "@/integrations/supabase/types";
import { canReadListingPhoto, isValidListingPhotoPath } from "@/lib/listing-photo-access";

function createSupabaseFetch(apiKey: string): typeof fetch {
  return (input, init) => {
    const headers = new Headers(
      typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined,
    );
    if (init?.headers) {
      new Headers(init.headers).forEach((value, key) => headers.set(key, value));
    }
    if (
      (apiKey.startsWith("sb_publishable_") || apiKey.startsWith("sb_secret_")) &&
      headers.get("Authorization") === `Bearer ${apiKey}`
    ) {
      headers.delete("Authorization");
    }
    headers.set("apikey", apiKey);
    return fetch(input, { ...init, headers });
  };
}

function emptyResponse(status: number) {
  return new Response(null, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export const Route = createFileRoute("/api/listing-photo")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const authorization = request.headers.get("authorization") ?? "";
        const token = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
        if (!token || token.length > 4096) return emptyResponse(401);

        const url = process.env["SUPABASE_URL"];
        const publishableKey = process.env["SUPABASE_PUBLISHABLE_KEY"];
        if (!url || !publishableKey) return emptyResponse(503);

        try {
          const client = createClient<Database>(url, publishableKey, {
            global: {
              fetch: createSupabaseFetch(publishableKey),
              headers: { Authorization: `Bearer ${token}` },
            },
            auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
          });
          const { data: authData, error: authError } = await client.auth.getUser(token);
          if (authError || !authData.user) return emptyResponse(401);

          const path = new URL(request.url).searchParams.get("path") ?? "";
          if (!isValidListingPhotoPath(path)) return emptyResponse(404);

          let references: Array<{ status: string; photos: string[] }> = [];
          if (!path.startsWith(`${authData.user.id}/`)) {
            const { data, error } = await client
              .from("listings")
              .select("status,photos")
              .contains("photos", [path]);
            if (error) return emptyResponse(503);
            references = data ?? [];
          }

          if (!canReadListingPhoto(authData.user.id, path, references)) return emptyResponse(404);

          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const { data: file, error: fileError } = await supabaseAdmin.storage
            .from("listing-photos")
            .download(path);
          if (fileError || !file || !file.type.toLowerCase().startsWith("image/")) {
            return emptyResponse(404);
          }

          return new Response(file.stream(), {
            headers: {
              "Content-Type": file.type,
              "Cache-Control": "private, no-store, max-age=0",
              "X-Content-Type-Options": "nosniff",
              "Cross-Origin-Resource-Policy": "same-origin",
            },
          });
        } catch {
          return emptyResponse(503);
        }
      },
    },
  },
});