import { SharedAccommodationDetails } from "@/components/listings/SharedAccommodationDetails";
import { AskOwnerButton } from "@/components/listings/AskOwnerButton";
import { accommodationTypes, isShared } from "@/lib/accommodation";
import { useEffect, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { toast } from "sonner";
import {
  ArrowLeft,
  ArrowBigUp,
  BadgeCheck,
  Building2,
  TrainFront,
  Share2,
  Phone,
  AlertTriangle,
  ImageOff,
  CheckCircle2,
  Ban,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { MapView } from "@/components/map/MapView";
import { availabilityLabel, availabilityStatusLabel, formatRent } from "@/data/listings";
import { isStale } from "@/lib/relevance";
import {
  fetchContactPhone,
  fetchListingPhotoBlobs,
  fetchListingById,
  fetchMyVotedIds,
  toggleVote,
} from "@/lib/listings.api";
import { useAuth } from "@/hooks/useAuth";
import { RequestViewingButton } from "@/components/listings/RequestViewingButton";
import { ListingChat } from "@/components/listings/ListingChat";
import { SaveListingButton } from "@/components/listings/SaveListingButton";
import { TourScheduler } from "@/components/listings/TourScheduler";

export const Route = createFileRoute("/listing/$id")({
  loader: ({ params }) => fetchListingById(params.id),
  head: ({ params, loaderData }) => {
    const url = `https://nakkobroker.com/listing/${params.id}`;
    if (!loaderData) {
      return {
        meta: [
          { title: "Listing unavailable — NakkoBroker" },
          { name: "description", content: "This NakkoBroker rental is no longer available. Browse zero-brokerage homes from owners." },
          { property: "og:title", content: "Listing unavailable — NakkoBroker" },
          { property: "og:description", content: "Browse available zero-brokerage homes from owners on NakkoBroker." },
          { property: "og:type", content: "website" },
          { name: "twitter:card", content: "summary" },
          { name: "robots", content: "noindex" },
        ],
      };
    }
    const l = loaderData;
    const city = l.city ?? "Hyderabad";
    const kind = l.houseType ?? "Flat";
    const title = `${isShared(l) ? accommodationTypes[l.accommodationType ?? "private_room"] : `${l.bhk} BHK ${kind}`} in ${l.area}, ${city} — ₹${l.rent.toLocaleString("en-IN")}/mo`;
    const description = `${l.title} in ${l.area}, ${city}. ${l.sqft} sqft, ${l.furnishing}, deposit ₹${l.deposit.toLocaleString("en-IN")}. Zero brokerage, listed directly by ${l.creatorRelationship === "tenant" ? "an existing tenant" : "the advertiser"}.`;

    return {
      meta: [
        { title },
        { name: "description", content: description },
        { property: "og:title", content: title },
        { property: "og:description", content: description },
        { property: "og:type", content: "article" },
        { property: "og:url", content: url },
        { name: "twitter:card", content: "summary_large_image" },
      ],
      links: [{ rel: "canonical", href: url }],
      scripts: [
        {
          type: "application/ld+json",
          children: JSON.stringify({
            "@context": "https://schema.org",
            "@type": "RealEstateListing",
            name: l.title,
            description,
            url,
            datePosted: new Date(Date.now() - l.postedDaysAgo * 86_400_000).toISOString(),
            numberOfRooms: l.bhk,
            floorSize: { "@type": "QuantitativeValue", value: l.sqft, unitCode: "FTK" },
            address: {
              "@type": "PostalAddress",
              addressLocality: l.area,
              addressRegion: city,
              addressCountry: "IN",
            },

            offers: {
              "@type": "Offer",
              price: l.rent,
              priceCurrency: "INR",
              availability: l.availabilityStatus === "occupied" ? "https://schema.org/OutOfStock" : "https://schema.org/InStock",
            },
          }),
        },
      ],
    };
  },
  component: ListingDetailPage,
});

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border bg-secondary/40 px-3 py-2.5">
      <p className="text-xs uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className="mt-0.5 text-sm font-semibold">{value}</p>
    </div>
  );
}

function ListingDetailPage() {
  const { id } = Route.useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [showPhone, setShowPhone] = useState(false);

  const { data: listing, isLoading } = useQuery({
    queryKey: ["listing", id],
    queryFn: () => fetchListingById(id),
  });

  // Each image request rechecks the signed-in viewer against current listing visibility.
  const photoBlobs = useQuery({
    queryKey: ["listing-photos", id, listing?.photoPaths, user?.id],
    queryFn: () => fetchListingPhotoBlobs(listing?.photoPaths ?? []),
    enabled: !!user && !!listing?.photoPaths.length,
  });
  const [photos, setPhotos] = useState<string[]>([]);
  useEffect(() => {
    const urls = (photoBlobs.data ?? [])
      .filter((blob): blob is Blob => blob !== null)
      .map((blob) => URL.createObjectURL(blob));
    setPhotos(urls);
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, [photoBlobs.data]);
  const photosHidden = !user && !!listing?.photoPaths.length;

  const { data: votedIds = [] } = useQuery({
    queryKey: ["my-votes", user?.id],
    queryFn: () => fetchMyVotedIds(user!.id),
    enabled: !!user,
  });

  const { data: contactPhone = null } = useQuery({
    queryKey: ["listing-phone", id, user?.id],
    queryFn: () => fetchContactPhone(id),
    enabled: !!user,
  });


  const voted = votedIds.includes(id);
  const ownerHidden = Boolean(user && listing?.ownerId === user.id && listing.status !== "published");

  async function onVote() {
    if (!user) {
      toast("Sign in to upvote listings");
      navigate({ to: "/auth", search: { next: `/listing/${id}` } });
      return;
    }
    try {
      await toggleVote(id, user.id, voted);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["listing", id] }),
        queryClient.invalidateQueries({ queryKey: ["listings"] }),
        queryClient.invalidateQueries({ queryKey: ["my-votes", user.id] }),
      ]);
    } catch {
      toast.error("Could not register your vote");
    }
  }

  async function onShare() {
    const url = window.location.href;
    try {
      if (navigator.share) await navigator.share({ url, title: listing?.title ?? "NakkoBroker" });
      else {
        await navigator.clipboard.writeText(url);
        toast.success("Link copied");
      }
    } catch {
      /* user dismissed */
    }
  }

  if (isLoading) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-background">
        <p className="text-sm text-muted-foreground">Loading listing…</p>
      </main>
    );
  }

  if (!listing) {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-background px-4 text-center">
        <h1 className="text-2xl font-semibold">Listing not available</h1>
        <p className="text-sm text-muted-foreground">
          It may have been unpublished or removed by the owner.
        </p>
        <Button asChild className="rounded-2xl bg-brand text-brand-foreground hover:bg-brand/90">
          <Link to="/">Back to the map</Link>
        </Button>
      </main>
    );
  }

  return (
    <main className="min-h-dvh bg-background">
      <div className="mx-auto w-full max-w-5xl px-4 pb-16 pt-6">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
          <Button asChild variant="ghost" className="rounded-2xl">
            <Link to="/">
              <ArrowLeft className="size-4" /> Back to map
            </Link>
          </Button>
          <div className="flex items-center gap-2">
            {!ownerHidden && <Button
              variant="secondary"
              className="glass rounded-2xl border-0"
              onClick={onVote}
              aria-pressed={voted}
              aria-label={`${voted ? "Remove your upvote from" : "Upvote"} this listing (${listing.votes} upvotes)`}
            >
              <ArrowBigUp className="size-4" /> {listing.votes}
            </Button>}
            <Button
              variant="secondary"
              size="icon"
              className="glass rounded-2xl border-0"
              aria-label="Share listing"
              onClick={onShare}
            >
              <Share2 className="size-4" />
            </Button>
          </div>
        </div>

        {ownerHidden && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/40 bg-warning/10 p-4" role="status">
            <div>
              <p className="text-sm font-semibold text-warning">This listing is hidden from tenants</p>
              <p className="mt-1 text-xs text-muted-foreground">Your photos remain available to you while you edit or relist it.</p>
            </div>
            <Button asChild size="sm" variant="outline">
              <Link to="/profile">Manage listing</Link>
            </Button>
          </div>
        )}

        <motion.header
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
          className="mt-4"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge className="rounded-full bg-accent text-accent-foreground">{isShared(listing) ? accommodationTypes[listing.accommodationType ?? "private_room"] : `${listing.bhk} BHK`}</Badge>
            <Badge variant="outline" className="rounded-full border-border text-muted-foreground">
              {listing.houseType ?? "Flat"}
            </Badge>
            <Badge variant="outline" className="rounded-full border-border text-muted-foreground">
              {listing.furnishing}
            </Badge>
            {listing.source === "To-Let Board" && (
              <Badge className="rounded-full bg-teal/15 text-teal">Board spotted</Badge>
            )}
            {listing.ownerVerified && (
              <span className="inline-flex items-center gap-1 rounded-full bg-success/15 px-2 py-0.5 text-xs text-success">
                <BadgeCheck className="size-3.5" aria-hidden /> Owner verified
              </span>
            )}
            {listing.suspiciousPrice && (
              <span className="inline-flex items-center gap-1 rounded-full bg-warning/15 px-2 py-0.5 text-xs text-warning">
                <AlertTriangle className="size-3.5" aria-hidden /> Price looks off
              </span>
            )}
            {/* Availability status — occupied vs vacant, never both */}
            {listing.availabilityStatus === "occupied" ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-warning/15 px-2.5 py-1 text-xs font-medium text-warning">
                  <Ban className="size-3.5" aria-hidden /> {availabilityStatusLabel(listing.availabilityStatus)}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-success/15 px-2.5 py-1 text-xs font-medium text-success">
                 <CheckCircle2 className="size-3.5" aria-hidden /> {availabilityStatusLabel(listing.availabilityStatus)}
              </span>
            )}
            {isStale(listing) && (
              <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground">
                Not recently confirmed
              </span>
            )}
          </div>
          {/* Full availability detail — one consistent line everywhere */}
          <p className="mt-2 text-sm text-muted-foreground">{availabilityLabel(listing)}</p>
          <h1 className="mt-3 break-words text-2xl font-bold sm:text-3xl">{listing.title}</h1>
          <p className="mt-1 text-muted-foreground">
            {listing.area}, {listing.city ?? "Hyderabad"} · {listing.sqft ? `${listing.sqft} sqft · ` : ""}posted{" "}
            {listing.postedDaysAgo}d ago
          </p>
        </motion.header>

        <section className="mt-6" aria-label="Photos">
          {photos.length ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {photos.map((src, i) => (
                <img
                  key={src}
                  src={src}
                  alt={`${listing.bhk} BHK in ${listing.area} — photo ${i + 1}`}
                  loading="lazy"
                  className="h-56 w-full rounded-2xl object-cover"
                />
              ))}
            </div>
          ) : photosHidden ? (
            <div className="glass flex h-40 flex-col items-center justify-center gap-2 rounded-2xl px-6 text-center text-sm text-muted-foreground">
              <ImageOff className="size-4" aria-hidden />
              <p>Photos are shared with signed-in members only.</p>
              <Link
                to="/auth"
                search={{ next: `/listing/${id}` }}
                className="text-xs font-semibold text-brand hover:underline"
              >
                Sign in to see {listing.photoPaths.length} photo
                {listing.photoPaths.length === 1 ? "" : "s"}
              </Link>
            </div>
          ) : photoBlobs.isError || photoBlobs.data?.some((blob) => blob === null) ? (
            <div className="glass flex h-40 flex-col items-center justify-center gap-2 rounded-2xl px-6 text-center text-sm text-muted-foreground">
              <ImageOff className="size-4" aria-hidden />
              <p>Photos are no longer available for this listing.</p>
            </div>
          ) : photoBlobs.isLoading && listing.photoPaths.length > 0 ? (
            <div className="glass flex h-40 items-center justify-center gap-2 rounded-2xl text-sm text-muted-foreground">
              <ImageOff className="size-4" aria-hidden /> Loading photos…
            </div>
          ) : (
            <div className="glass flex h-40 items-center justify-center gap-2 rounded-2xl text-sm text-muted-foreground">
              <ImageOff className="size-4" aria-hidden /> No photos shared yet
            </div>
          )}
        </section>

        <section className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label={isShared(listing) ? "Monthly contribution" : "Monthly rent"} value={`${formatRent(listing.rent)}${listing.negotiable ? " · neg." : ""}`} />
          <Stat label="Deposit" value={formatRent(listing.deposit)} />
          <Stat label="Maintenance" value={listing.maintenance ? formatRent(listing.maintenance) : "None"} />
          <Stat label="Availability" value={availabilityLabel(listing)} />
        </section>

        {isShared(listing) && <SharedAccommodationDetails listing={listing} />}
        {listing.description ? (
          <section className="mt-6">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
              About this home
            </h2>
            <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-foreground/90">
              {listing.description}
            </p>
          </section>
        ) : null}

        <section className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Home details">
          <Stat label="Bathrooms" value={String(listing.bathrooms ?? 1)} />
          <Stat label="Balconies" value={String(listing.balconies ?? 0)} />
          <Stat
            label="Floor"
            value={
              listing.totalFloors
                ? `${listing.floor ?? 0} of ${listing.totalFloors}`
                : String(listing.floor ?? 0)
            }
          />
          <Stat label="Parking" value={listing.parking ?? "None"} />
        </section>


        <section className="mt-6 grid gap-6 lg:grid-cols-[1.1fr_0.9fr]">
          <div className="min-w-0 space-y-5">
            <div>
              <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
                Amenities
              </h2>
              <div className="mt-2 flex flex-wrap gap-2">
                {listing.amenities.length ? (
                  listing.amenities.map((a) => (
                    <span
                      key={a}
                      className="rounded-full border border-border bg-secondary/60 px-3 py-1.5 text-xs"
                    >
                      {a}
                    </span>
                  ))
                ) : (
                  <p className="text-sm text-muted-foreground">Not specified</p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap gap-4 text-sm text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <TrainFront className="size-4" aria-hidden /> {listing.metroKm} km to metro
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Building2 className="size-4" aria-hidden /> {listing.itCorridorKm} km to IT corridor
              </span>
              <span>Preferred tenant: {listing.tenant}</span>
            </div>

            <div className="glass min-w-0 rounded-2xl p-3 sm:p-4">
              <h2 className="text-sm font-semibold">{isShared(listing) ? "Contact the advertiser" : "Contact the owner"}</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Zero brokerage — connect directly through messages.
              </p>
              {!user ? (
                <Button
                  asChild
                  className="mt-3 rounded-2xl bg-brand text-brand-foreground hover:bg-brand/90"
                >
                  <Link to="/auth" search={{ next: `/listing/${listing.id}` }}>
                    Sign in to view contact
                  </Link>

                </Button>
              ) : contactPhone ? (
                showPhone ? (
                  <a
                    href={`tel:${contactPhone}`}
                    className="mt-3 inline-flex items-center gap-2 text-lg font-semibold text-teal"
                  >
                    <Phone className="size-4" aria-hidden /> {contactPhone}
                  </a>

                ) : (
                  <Button
                    className="mt-3 rounded-2xl bg-brand text-brand-foreground hover:bg-brand/90"
                    onClick={() => setShowPhone(true)}
                  >
                    <Phone className="size-4" /> Reveal phone number
                  </Button>
                )
              ) : (
                <p className="mt-3 text-sm text-muted-foreground">
                  No phone shared. Use messages to connect privately.
                </p>
              )}

              {user && contactPhone && (
                <p className="mt-2 text-xs text-muted-foreground" role="status">
                  {listing.ownerVerified ? "Phone verified" : "Contact number not verified"}
                </p>
              )}

              {isShared(listing) && <AskOwnerButton listingId={listing.id} ownerId={listing.ownerId} tenantId={user?.id ?? ""} userId={user?.id} label="I’m Interested" />}
              {!ownerHidden && <ListingChat
                listingId={listing.id}
                ownerId={listing.ownerId}
                userId={user?.id ?? null}
                listingTitle={listing.title}
                sharedAccommodation={isShared(listing)}
              />}

              {!ownerHidden && <TourScheduler
                listingId={listing.id}
                ownerId={listing.ownerId}
                userId={user?.id ?? null}
                listingTitle={listing.title}
              />}

              {!ownerHidden && <div className="mt-4 border-t border-border pt-4">
                <h3 className="text-sm font-semibold">Want to see it in person?</h3>
                <p className="mt-1 text-sm text-muted-foreground">
                  Send a viewing request with your preferred time.
                </p>
                <RequestViewingButton
                  listingId={listing.id}
                  ownerId={listing.ownerId}
                  userId={user?.id ?? null}
                  listingTitle={listing.title}
                />
                <SaveListingButton listingId={listing.id} variant="full" className="mt-3 w-full" />
              </div>}
            </div>
          </div>

          <div className="h-80 min-w-0 overflow-hidden rounded-2xl border border-border lg:h-full">
            <MapView
              listings={[listing]}
              activeId={listing.id}
              onSelect={() => {}}
              showHeatmap={false}
              basemap="map"
            />
          </div>
        </section>
      </div>
    </main>
  );
}
