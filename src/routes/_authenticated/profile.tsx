import { useEffect, useRef, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ArrowLeft, BadgeCheck, Building2, CalendarClock, IndianRupee, Loader2, LogOut, MessageCircle, Phone, ShieldCheck, ThumbsUp, Trash2, Plus, Wrench } from "lucide-react";
import { setAccommodationState } from "@/lib/accommodation.api";
import { accommodationTypes } from "@/lib/accommodation";
import { emptyTracking, fetchOwnerTracking, type ListingTracking } from "@/lib/owner-tracking.api";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import {
  confirmListingFreshness,
  deleteListing,
  fetchMyListings,
  fetchMyProfile,
  updateMyProfile,
  type MyListingRow,
} from "@/lib/listings.api";
import { HOUSE_TYPES } from "@/lib/list-flat";
import { needsListingPhotoRotation } from "@/lib/listing-photo-rotation";
import { rotateMyHiddenListingPhotosFn } from "@/lib/listing-photo-management.functions";
import { availabilityText, isValidFutureOrToday, todayISO } from "@/lib/availability";
import { CITIES } from "@/lib/cities";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const TITLE = "Your NakkoBroker profile — owner listings & verification";
const DESCRIPTION =
  "Manage your NakkoBroker profile, verified mobile number and your live rental listings. One flat and one villa per number, zero brokerage.";

export const Route = createFileRoute("/_authenticated/profile")({
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:type", content: "profile" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ProfilePage,
});

const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;

function statusOf(row: MyListingRow) {
  if (row.status !== "published") return { label: "Hidden", cls: "border-border text-muted-foreground" };
  if (row.lifecycle_state === "delisted") return { label: "Hidden — relist", cls: "border-destructive/40 text-destructive" };
  if (row.lifecycle_state === "warned") return { label: "Needs confirming", cls: "border-warning/40 text-warning" };
  return { label: "Live", cls: "border-teal/40 text-teal" };
}

function ListingStats({ row, t }: { row: MyListingRow; t: ListingTracking }) {
  const s = statusOf(row);
  const tour = t.nextTourAt
    ? new Date(t.nextTourAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })
    : null;
  const items = [
    { icon: MessageCircle, label: "Enquiries", value: `${t.chats}${t.unread ? ` · ${t.unread} unread` : ""}`, to: "/messages" as const },
    { icon: CalendarClock, label: "Tours", value: `${t.upcomingTours} upcoming · ${t.pastTours} past`, sub: tour ? `Next ${tour}` : undefined, to: "/dashboard" as const },
    { icon: IndianRupee, label: "Rent", value: `${inr(t.rentReceived)} received`, sub: t.rentPending ? `${t.rentPending} to confirm` : undefined, to: "/rent" as const },
    { icon: Wrench, label: "Repairs", value: `${t.openRepairs} open`, to: "/maintenance" as const },
  ];
  return (
    <div className="mt-3 space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        <span className={`rounded-full border px-2 py-0.5 font-medium ${s.cls}`}>{s.label}</span>
        <span className="flex items-center gap-1 text-muted-foreground"><ThumbsUp className="size-3" /> {row.votes} upvotes</span>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {items.map(({ icon: Icon, label, value, sub, to }) => (
          <Link key={label} to={to} className="rounded-xl border border-border bg-secondary/30 p-2.5 transition-colors hover:border-brand/60">
            <p className="flex items-center gap-1 text-[10px] uppercase tracking-wide text-muted-foreground"><Icon className="size-3" /> {label}</p>
            <p className="mt-1 text-xs font-medium">{value}</p>
            {sub && <p className="text-[10px] text-brand">{sub}</p>}
          </Link>
        ))}
      </div>
    </div>
  );
}

function ProfilePage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const rotateHiddenPhotos = useServerFn(rotateMyHiddenListingPhotosFn);
  const photoRotationAttemptedFor = useRef<string | null>(null);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);

  const profile = useQuery({
    queryKey: ["my-profile", user?.id],
    queryFn: () => fetchMyProfile(user!.id),
    enabled: !!user,
  });

  const listings = useQuery({
    queryKey: ["my-listings", user?.id],
    queryFn: () => fetchMyListings(user!.id),
    enabled: !!user,
  });

  const tracking = useQuery({
    queryKey: ["owner-tracking", user?.id],
    queryFn: () => fetchOwnerTracking(user!.id),
    enabled: !!user,
  });

  useEffect(() => {
    if (profile.data?.display_name) setName(profile.data.display_name);
  }, [profile.data?.display_name]);

  useEffect(() => {
    if (!user || !listings.data || photoRotationAttemptedFor.current === user.id) return;
    const hasLegacyHiddenPhotos = listings.data.some(
      (row) => row.status !== "published" && row.photos.some(needsListingPhotoRotation),
    );
    if (!hasLegacyHiddenPhotos) return;

    photoRotationAttemptedFor.current = user.id;
    void rotateHiddenPhotos({ data: {} })
      .then(async ({ rotatedCount }) => {
        if (!rotatedCount) return;
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["my-listings", user.id] }),
          queryClient.invalidateQueries({ queryKey: ["listings"] }),
        ]);
      })
      .catch(() => {
        toast.error("Some hidden listing photos could not be refreshed. Please reopen your profile and retry.");
      });
  }, [listings.data, queryClient, rotateHiddenPhotos, user]);

  async function saveName() {
    if (!user) return;
    setSaving(true);
    try {
      await updateMyProfile(user.id, { display_name: name.trim() });
      await queryClient.invalidateQueries({ queryKey: ["my-profile", user.id] });
      toast.success("Profile updated");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save your profile");
    } finally {
      setSaving(false);
    }
  }

  async function confirmStillAvailable(row: MyListingRow) {
    if (!user) return;
    try {
      await confirmListingFreshness(row.id);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["my-listings", user.id] }),
        queryClient.invalidateQueries({ queryKey: ["listings"] }),
      ]);
      toast.success("Thanks — this home is confirmed and back at full visibility");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update that listing");
    }
  }

  async function updateState(row: MyListingRow, patch: { status?: string; availability_status?: string; available_from_date?: string | null }) {
    try { await setAccommodationState(row.id, patch); await Promise.all([queryClient.invalidateQueries({ queryKey: ["my-listings"] }), queryClient.invalidateQueries({ queryKey: ["listings"] }), queryClient.invalidateQueries({ queryKey: ["listing", row.id] })]); toast.success("Listing updated"); } catch (e) { toast.error(e instanceof Error ? e.message : "Could not update listing"); }
  }

  /** Occupied → vacant: confirm the actual move-in date before flipping the state. */
  function markVacant(row: MyListingRow) {
    const today = todayISO();
    const answer = window.prompt(
      "Confirm the move-in date tenants will see (YYYY-MM-DD). Today or a future date.",
      row.available_from_date && row.available_from_date >= today ? row.available_from_date : today,
    );
    if (answer === null) return;
    const date = answer.trim();
    if (!isValidFutureOrToday(date)) {
      toast.error("Enter a valid date that is today or in the future");
      return;
    }
    void updateState(row, { availability_status: "available", available_from_date: date });
  }

  async function remove(row: MyListingRow) {
    if (!user) return;
    if (!window.confirm(`Remove "${row.title}"? This frees the slot for this city and home type.`)) return;
    try {
      await deleteListing(row.id);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["my-listings", user.id] }),
        queryClient.invalidateQueries({ queryKey: ["listings"] }),
      ]);
      toast.success("Listing removed");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not remove that listing");
    }
  }

  const rows = listings.data ?? [];
  const cities = Array.from(new Set([...CITIES, ...rows.map((r) => r.city)]));

  return (
    <main className="min-h-dvh bg-background px-4 py-8">
      <div className="mx-auto max-w-3xl">
        <Link
          to="/"
          className="mb-6 inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" /> Back to map
        </Link>

        <h1 className="text-2xl font-semibold tracking-tight">Your profile</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Find a flat. Find a flatmate. Split the rent. Zero brokerage.
        </p>

        <section className="glass mt-6 space-y-4 rounded-3xl p-5">
          <div className="flex flex-wrap items-center gap-3">
            <span className="grid size-11 place-items-center rounded-2xl bg-brand text-base font-black text-brand-foreground">
              {(profile.data?.display_name ?? "N").slice(0, 1).toUpperCase()}
            </span>
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-sm font-medium">
                <Phone className="size-3.5 text-muted-foreground" aria-hidden />
                {profile.data?.phone ? `+91 ${profile.data.phone}` : "Mobile pending"}
                <BadgeCheck className="size-4 text-teal" aria-label="Verified number" />
              </p>
              <p className="text-xs text-muted-foreground">
                {profile.data?.points ?? 0} contribution points · verified mobile account
              </p>
            </div>
          </div>

          <div className="grid gap-2 sm:max-w-sm">
            <Label htmlFor="display-name">Display name</Label>
            <div className="flex gap-2">
              <Input
                id="display-name"
                maxLength={60}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="How tenants see you"
              />
              <Button onClick={saveName} disabled={saving || !name.trim()} className="rounded-xl">
                {saving && <Loader2 className="size-4 animate-spin" />} Save
              </Button>
            </div>
          </div>

          <p className="flex items-start gap-2 rounded-xl border border-border bg-secondary/30 p-3 text-[11px] leading-relaxed text-muted-foreground">
            <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-brand" aria-hidden />
            Your number is your account. Brokers are kept out by allowing one flat and one villa per number in each
            city.
          </p>
        </section>

        <section className="mt-6">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold tracking-tight">Your listings</h2>
            <Button
              size="sm"
              className="rounded-xl bg-brand text-brand-foreground hover:bg-brand/90"
              onClick={() => navigate({ to: "/list-your-flat" })}
            >
              <Plus className="size-4" /> List a home
            </Button>
          </div>

          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {cities.map((city) =>
              HOUSE_TYPES.map((type) => {
                const used = rows.some((r) => r.city === city && r.house_type === type && r.status === "published");
                return (
                  <div
                    key={`${city}-${type}`}
                    className="flex items-center justify-between rounded-xl border border-border bg-secondary/30 px-3 py-2 text-xs"
                  >
                    <span className="text-muted-foreground">
                      {city} · {type}
                    </span>
                    <span className={used ? "text-amber-400" : "text-teal"}>{used ? "Slot used" : "Slot free"}</span>
                  </div>
                );
              }),
            )}
          </div>

          {listings.isLoading ? (
            <p className="mt-4 text-sm text-muted-foreground">Loading your listings…</p>
          ) : rows.length === 0 ? (
            <div className="glass mt-4 grid place-items-center gap-2 rounded-3xl p-8 text-center">
              <Building2 className="size-6 text-muted-foreground" aria-hidden />
              <p className="text-sm font-medium">No listings yet</p>
              <p className="text-xs text-muted-foreground">
                Post your home in five guided steps — tenants call you directly.
              </p>
            </div>
          ) : (
            <ul className="mt-4 space-y-2">
              {rows.map((row) => (
                <li key={row.id} className="glass gap-3 rounded-2xl p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{row.title}</p>
                    <p className="text-xs text-muted-foreground">
                      {row.listing_category !== "entire_property" ? accommodationTypes[row.accommodation_type as keyof typeof accommodationTypes] : `${row.bhk} BHK ${row.house_type}`} · {row.area}, {row.city} · {inr(row.rent)}/mo · {row.votes} upvotes
                      {row.owner_verified ? " · Owner verified" : ""}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button asChild size="sm" variant="secondary" className="rounded-xl">
                      <Link to="/listing/$id" params={{ id: row.id }}>
                        View
                      </Link>
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={`Remove ${row.title}`}
                      className="size-8 rounded-xl text-muted-foreground hover:text-destructive"
                      onClick={() => remove(row)}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                  </div>

                  {row.listing_category === "entire_property" && (
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <span className="w-full text-xs text-muted-foreground">
                        {availabilityText({
                          occupancyStatus: row.availability_status === "occupied" ? "occupied" : "vacant",
                          availabilityDate: row.available_from_date ?? "",
                        })}
                        {row.status !== "published" ? " · Not listed — hidden from tenants" : ""}
                      </span>
                      {row.availability_status === "occupied" ? (
                        <Button size="sm" variant="secondary" onClick={() => markVacant(row)}>
                          Tenant vacated — mark vacant
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => void updateState(row, { availability_status: "occupied", available_from_date: null })}
                        >
                          Mark occupied
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void updateState(row, { status: row.status === "published" ? "delisted" : "published" })}
                      >
                        {row.status === "published" ? "Unlist temporarily" : "Relist"}
                      </Button>
                    </div>
                  )}
                  {row.listing_category !== "entire_property" && <div className="mt-3 flex flex-wrap gap-2"><span className="w-full text-xs text-muted-foreground">{row.listing_category === "flatmate" ? "Looking for a Flatmate" : "Shared accommodation"} · {row.creator_relationship === "tenant" ? "Tenant-created" : "Advertiser-created"} · {row.availability_status === "occupied" ? "Occupied" : "Available"}</span><Button asChild size="sm" variant="outline"><Link to="/list-accommodation" search={{ category: row.listing_category === "flatmate" ? "flatmate" : "room_bed", edit: row.id }}>Edit</Link></Button><Button size="sm" variant="secondary" onClick={() => void updateState(row, { availability_status: row.availability_status === "occupied" ? "available" : "occupied" })}>{row.availability_status === "occupied" ? "Mark available" : "Mark occupied"}</Button><Button size="sm" variant="outline" onClick={() => void updateState(row, { status: row.status === "published" ? "delisted" : "published" })}>{row.status === "published" ? "Deactivate" : "Reactivate"}</Button></div>}
                  <ListingStats row={row} t={tracking.data?.[row.id] ?? emptyTracking()} />

                  {(row.lifecycle_state === "warned" || row.lifecycle_state === "delisted") && (
                    <div className="mt-3 rounded-xl border border-warning/40 bg-warning/10 p-3">
                      <p className="text-xs font-medium text-warning">
                        {row.lifecycle_state === "warned"
                          ? "This property will be delisted unless you take action."
                          : "This home is no longer shown to tenants."}
                      </p>
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        {row.lifecycle_state === "warned"
                          ? "Confirm it is still available to keep it visible in search."
                          : "Relist it in one tap whenever it is available again."}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          className="rounded-xl bg-brand text-brand-foreground hover:bg-brand/90"
                          onClick={() => confirmStillAvailable(row)}
                        >
                          {row.lifecycle_state === "warned" ? "Still available" : "Relist"}
                        </Button>
                        {row.lifecycle_state === "warned" && (
                          <Button size="sm" variant="secondary" className="rounded-xl" onClick={() => remove(row)}>
                            Mark as rented out
                          </Button>
                        )}
                      </div>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-border bg-secondary/30 p-4">
          <div>
            <p className="text-sm font-medium">Leaving for now?</p>
            <p className="text-xs text-muted-foreground">
              You can sign back in with the same mobile number — your listings stay right here.
            </p>
          </div>
          <Button
            variant="outline"
            className="rounded-xl border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
            onClick={async () => {
              await supabase.auth.signOut();
              navigate({ to: "/" });
            }}
          >
            <LogOut className="size-4" /> Sign out
          </Button>
        </section>
      </div>
    </main>
  );
}
