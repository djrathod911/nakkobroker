import { supabase } from "@/integrations/supabase/client";
import {
  rotateListingPhotoPathsFn,
  unlistListingWithPhotoRotationFn,
} from "@/lib/listing-photo-management.functions";
import { mapListingPhotoPaths } from "@/lib/listing-photo-rotation";
import {
  emptySharedDraft,
  sharedDraftSchema,
  type SharedDraft,
  type SharedDetails,
} from "./accommodation";
import type { Json } from "@/integrations/supabase/types";

export async function saveAccommodation(
  draft: SharedDraft,
  status: "draft" | "published",
  id?: string,
) {
  if (status === "published") sharedDraftSchema.parse(draft);
  let photos = draft.photos;
  if (id && status === "draft") {
    const { data: current, error: currentError } = await supabase
      .from("listings")
      .select("status")
      .eq("id", id)
      .maybeSingle();
    if (currentError) throw currentError;
    if (current?.status === "published") {
      const { photoPathMap } = await rotateListingPhotoPathsFn({ data: { listingId: id } });
      photos = mapListingPhotoPaths(draft.photos, photoPathMap);
    }
  }
  const { data, error } = await supabase.rpc("save_accommodation", {
    ...(id ? { _id: id } : {}),
    _listing: {
      title: draft.title || "Untitled room",
      city: draft.city,
      area: draft.area,
      bhk: draft.bedrooms,
      bathrooms: draft.bathrooms,
      floor: draft.floor,
      parking: draft.parking,
      furnishing: draft.furnishing,
      rent: draft.contribution,
      deposit: draft.deposit,
      maintenance: draft.maintenance,
      description: draft.description,
      amenities: draft.amenities,
      photos,
      lng: draft.lng,
      lat: draft.lat,
      listing_category: draft.category,
      accommodation_type: draft.accommodation,
      creator_relationship: draft.relationship,
      property_group_id: draft.propertyId,
      existing_listing_id: draft.existingListingId,
      shared_details: draft.details as Json,
      status,
      available_from: draft.availableDate || "Immediate",
      availability_status: draft.availability,
      available_from_date: draft.availableDate,
    } as Json,
    _private: {
      total_flat_rent: draft.totalRent,
      disclose_total_rent: draft.discloseTotal,
      permission_answer: draft.permission,
      permission_confirmed: draft.declaration,
    },
  });
  if (error) throw error;
  return data;
}
export async function loadAccommodation(id: string): Promise<SharedDraft> {
  const [listing, finance] = await Promise.all([
    supabase
      .from("listings")
      .select(
        "id,title,city,area,bhk,bathrooms,floor,parking,furnishing,rent,deposit,maintenance,description,amenities,photos,lng,lat,listing_category,accommodation_type,creator_relationship,property_group_id,shared_details,availability_status,available_from_date",
      )
      .eq("id", id)
      .single(),
    supabase.from("accommodation_private").select("*").eq("listing_id", id).single(),
  ]);
  if (listing.error) throw listing.error;
  if (finance.error) throw finance.error;
  const l = listing.data;
  const p = finance.data;
  return {
    ...emptySharedDraft,
    category: l.listing_category as SharedDraft["category"],
    relationship: l.creator_relationship as SharedDraft["relationship"],
    accommodation: l.accommodation_type as SharedDraft["accommodation"],
    propertyId: l.property_group_id ?? "",
    title: l.title,
    city: l.city,
    area: l.area,
    bedrooms: l.bhk,
    bathrooms: l.bathrooms,
    floor: l.floor,
    parking: l.parking,
    furnishing: l.furnishing as SharedDraft["furnishing"],
    contribution: l.rent,
    deposit: l.deposit,
    maintenance: l.maintenance,
    description: l.description,
    amenities: l.amenities,
    photos: l.photos,
    lng: l.lng,
    lat: l.lat,
    details: l.shared_details as SharedDetails,
    totalRent: p.total_flat_rent,
    discloseTotal: p.disclose_total_rent,
    permission: p.permission_answer as SharedDraft["permission"],
    declaration: p.permission_confirmed,
    availability: l.availability_status as SharedDraft["availability"],
    availableDate: l.available_from_date ?? "",
  };
}
export async function accommodationProperties() {
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error("Sign in to manage accommodation");
  const { data, error } = await supabase
    .from("accommodation_properties")
    .select("id,details")
    .order("created_at", { ascending: false });
  if (error) throw error;
  const listings = await supabase.from("listings").select("id,city,area,lng,lat,bhk,bathrooms,shared_details,listing_category").eq("owner_id", auth.user.id).eq("listing_category", "entire_property");
  if (listings.error) throw listings.error;
  // Older property-group details omit coordinates; get them from the group's offers.
  const offers = await supabase.from("listings").select("property_group_id,city,area,lng,lat").eq("owner_id", auth.user.id).not("property_group_id", "is", null).order("updated_at", { ascending: false });
  if (offers.error) throw offers.error;
  return [
    ...data.map((p) => {
      const offer = offers.data.find((listing) => listing.property_group_id === p.id);
      const details = p.details && typeof p.details === "object" && !Array.isArray(p.details) ? p.details : {};
      return { ...p, details: { ...details, ...(offer ? { city: offer.city, area: offer.area, lng: offer.lng, lat: offer.lat } : {}) } as Json, existingListingId: "" };
    }),
    ...(listings.data ?? []).map((l) => ({ id: `listing:${l.id}`, existingListingId: l.id, details: { city: l.city, area: l.area, lng: l.lng, lat: l.lat, bhk: l.bhk, bathrooms: l.bathrooms, building_name: `Existing property · ${l.area}` } as Json })),
  ];
}
export async function setAccommodationState(
  id: string,
  patch: { status?: string; availability_status?: string; available_from_date?: string | null },
) {
  const { status, ...statePatch } = patch;
  if (status === "delisted") {
    await unlistListingWithPhotoRotationFn({ data: { listingId: id } });
    if (Object.keys(statePatch).length === 0) return;
    const { error } = await supabase.from("listings").update(statePatch).eq("id", id);
    if (error) throw error;
    return;
  }

  const updatePatch = status === "published"
    ? { ...statePatch, status, map_visible: true }
    : status
      ? { ...statePatch, status }
      : statePatch;
  const { error } = await supabase.from("listings").update(updatePatch).eq("id", id);
  if (error) throw error;
}
