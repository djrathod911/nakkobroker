import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Logo } from "@/components/brand/Logo";
import {
  createFileRoute,
  Link,
  useNavigate,
  useRouter,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Search,
  SlidersHorizontal,
  Flame,
  Satellite,
  Camera,
  Plus,
  LogOut,
  X,
  PanelRight,
  UserRound,
  MessagesSquare,
  Home,
  MapPin,
  LayoutDashboard,
  Map,
  Moon,
} from "lucide-react";
import { ListingCard } from "@/components/listings/ListingCard";
import { SiteFooter } from "@/components/SiteFooter";
import { NotificationBell } from "@/components/alerts/NotificationBell";
import { SaveAlertPanel } from "@/components/alerts/SaveAlertPanel";
import {
  FilterPanel,
  activeFilterChips,
  defaultFilters,
  HOUSE_TYPES,
  RENT_MIN,
  RENT_MAX,
  type Filters,
} from "@/components/listings/FilterPanel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { formatRent } from "@/data/listings";
import {
  fetchLifecycleRules,
  fetchListings,
  fetchMyVotedIds,
  loadHomepageListings,
  toggleVote,
} from "@/lib/listings.api";
import { matchesListing } from "@/lib/listing-filters";
import { rankListings } from "@/lib/relevance";
import { fetchSavedListingIds } from "@/lib/saved.api";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";
import { CITIES, areaNames, canonicalCity, cityLabel, cityOf } from "@/lib/cities";

// Lazy-load the map — defers Google Maps SDK (~300kB) from the initial bundle.
// The map is visually below the results panel on mobile, so deferring it
// does not affect LCP (which is determined by the results panel text).
const MapView = lazy(() =>
  import("@/components/map/MapView").then((m) => ({ default: m.MapView }))
);

type Basemap = "map" | "dark" | "satellite";

/** Well-known localities, so search helps even before homes are listed there. */
const POPULAR_AREAS: Record<string, string[]> = Object.fromEntries(
  CITIES.map((c) => [c, areaNames(c)]),
);

const TITLE = "NakkoBroker | Find a Flat. Find a Flatmate. Zero Brokerage.";
const DESCRIPTION =
  "Find a flat, private room or flatmate in Hyderabad, Bengaluru, Chennai, Pune and Vizag. Split the rent and connect directly with zero brokerage.";

function HomeRouteError({ reset }: ErrorComponentProps) {
  const router = useRouter();

  return (
    <main className="grid min-h-screen place-items-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold text-foreground">Search could not load</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          The page ran into a problem. Please try again.
        </p>
        <Button
          className="mt-4"
          onClick={() => {
            void router.invalidate();
            reset();
          }}
        >
          Try again
        </Button>
      </div>
    </main>
  );
}

function HomeNotFound() {
  return (
    <main className="grid min-h-screen place-items-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold text-foreground">This page could not be found</h1>
        <Button asChild className="mt-4">
          <Link to="/">Back to search</Link>
        </Button>
      </div>
    </main>
  );
}

export const Route = createFileRoute("/")({
  validateSearch: (search: Record<string, unknown>): { city?: string } =>
    typeof search["city"] === "string" ? { city: search["city"] } : {},
  // Prefetch listings on the server so the results panel is populated on first paint
  // — eliminates the client waterfall (server renders → sends HTML → browser hydrates
  // with data already in the QueryClient cache).
  loader: ({ context: { queryClient } }) =>
    loadHomepageListings(() =>
      queryClient.ensureQueryData({
        queryKey: ["listings"],
        queryFn: fetchListings,
        retry: 0,
      }),
    ),
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:type", content: "website" },
      { property: "og:url", content: "https://nakkobroker.com/" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: TITLE },
      { name: "twitter:description", content: DESCRIPTION },
    ],
    links: [{ rel: "canonical", href: "https://nakkobroker.com/" }],
  }),
  errorComponent: HomeRouteError,
  notFoundComponent: HomeNotFound,
  component: Discover,
});

function Discover() {
  const loaderData = Route.useLoaderData();
  const search = Route.useSearch();
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<Filters>(() =>
    search.city ? { ...defaultFilters, city: canonicalCity(search.city) } : defaultFilters,
  );
  const [activeId, setActiveId] = useState<string | null>(null);
  const [heatmap, setHeatmap] = useState(false);
  const [basemap, setBasemap] = useState<Basemap>("map");
  const [resultsOpen, setResultsOpen] = useState(true);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  // Data is pre-populated by the route loader — no loading state on first render
  const {
    data: queriedListings,
    isLoading,
    isError,
    isFetching,
    refetch,
  } = useQuery({
    queryKey: ["listings"],
    queryFn: fetchListings,
    retry: 1,
    initialData: loaderData.unavailable ? undefined : loaderData.listings,
  });
  const allListings = queriedListings ?? loaderData.listings;
  const isInitialLoading = isLoading && allListings.length === 0;
  const listingsUnavailable =
    isError ||
    (loaderData.unavailable && queriedListings === undefined && !isLoading && !isFetching);

  const { data: votedIds = [] } = useQuery({
    queryKey: ["my-votes", user?.id],
    queryFn: () => fetchMyVotedIds(user!.id),
    enabled: !!user,
  });

  const { data: savedIds = [] } = useQuery({
    queryKey: ["saved-listing-ids", user?.id],
    queryFn: () => fetchSavedListingIds(user!.id),
    enabled: !!user,
  });

  async function onVote(listingId: string) {
    if (!user) {
      toast("Sign in to upvote listings");
      navigate({ to: "/auth", search: { next: "/" } });
      return;
    }
    try {
      await toggleVote(listingId, user.id, votedIds.includes(listingId));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["listings"] }),
        queryClient.invalidateQueries({ queryKey: ["my-votes", user.id] }),
      ]);
    } catch {
      toast.error("Could not register your vote");
    }
  }

  async function onSignOut() {
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    toast.success("Signed out");
  }

  const lifecycleRules = useQuery({
    queryKey: ["lifecycle-rules"],
    queryFn: fetchLifecycleRules,
    staleTime: 10 * 60 * 1000,
  });

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matched = allListings.filter((l) => matchesListing(l, filters, q));
    // Freshly confirmed homes rank first; stale ones sink instead of vanishing.
    return rankListings(matched, lifecycleRules.data ?? []);
  }, [query, filters, allListings, lifecycleRules.data]);

  // Type-ahead suggestions: matching areas first, then individual homes.
  // Known localities are always offered so search still helps while a city
  // has few or no published homes yet.
  const suggestions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [] as { kind: "area" | "listing"; label: string; sub: string; id?: string }[];
    const inCity = allListings.filter((l) => (l.city ?? "Hyderabad") === filters.city);
    const listedAreas = Array.from(new Set(inCity.map((l) => l.area)));
    const knownAreas = POPULAR_AREAS[filters.city] ?? [];
    const areaNames = Array.from(new Set([...listedAreas, ...knownAreas]));
    const areas = areaNames
      .filter((a) => a.toLowerCase().includes(q))
      .sort((a, b) => a.toLowerCase().indexOf(q) - b.toLowerCase().indexOf(q))
      .slice(0, 4)
      .map((a) => {
        const n = inCity.filter((l) => l.area === a).length;
        return {
          kind: "area" as const,
          label: a,
          sub: n ? `${n} ${n === 1 ? "home" : "homes"}` : "No homes here yet",
        };
      });
    const homes = inCity
      .filter((l) => `${l.title} ${l.area} ${l.bhk}bhk`.toLowerCase().includes(q))
      .slice(0, 5)
      .map((l) => ({
        kind: "listing" as const,
        label: l.title,
        sub: `${l.bhk} BHK · ${l.area} · ${formatRent(l.rent)}`,
        id: l.id,
      }));
    return [...areas, ...homes].slice(0, 7);
  }, [query, allListings, filters.city]);

  const listRef = useRef<HTMLDivElement>(null);

  // Keep the results list in sync with the map: scroll the selected home into view.
  useEffect(() => {
    if (!activeId) return;
    const el = listRef.current?.querySelector(`#listing-card-${CSS.escape(activeId)}`);
    el?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [activeId]);

  function onMapSelect(id: string) {
    setActiveId(id);
    setResultsOpen(true);
  }

  const avgRent = results.length
    ? Math.round(results.reduce((sum, l) => sum + l.rent, 0) / results.length)
    : 0;

  const activeFilterCount =
    filters.bhk.length +
    filters.furnishing.length +
    filters.amenities.length +
    filters.availabilityStatus.length +
    (filters.ownerOnly ? 1 : 0) +
    (filters.houseType !== "Any" ? 1 : 0) +
    (filters.maxRent < RENT_MAX || filters.minRent > RENT_MIN ? 1 : 0);

  return (
    <main className="relative h-dvh w-full overflow-hidden bg-background">
      {/* Map — lazy loaded, shown behind everything else */}
      <div className="absolute inset-0">
        <Suspense fallback={<div className="h-full w-full bg-background" />}>
          <MapView
            listings={results}
            activeId={activeId}
            onSelect={onMapSelect}
            onClose={() => setActiveId(null)}
            showHeatmap={heatmap}
            basemap={basemap}
            center={cityOf(filters.city).center}
          />
        </Suspense>
      </div>

      {/* Persistent page heading */}
      <div className="pointer-events-none absolute inset-x-0 top-32 z-20 px-3 sm:top-24 sm:px-5">
        <div className="mx-auto max-w-6xl">
          <h1 className="glass inline-block max-w-full rounded-2xl px-3 py-1.5 text-sm font-semibold sm:text-lg">
            Find a Flat. Find a Flatmate.

          </h1>
        </div>
      </div>

      {/* Top bar */}
      <header className="pointer-events-none absolute inset-x-0 top-0 z-30 p-3 sm:p-5">
        <div className="pointer-events-auto mx-auto grid max-w-6xl grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
          <Logo className="min-w-0 sm:hidden" />
          <div className="relative order-2 col-span-2 min-w-0 sm:order-none sm:col-span-1">
            <div className="glass flex min-w-0 items-center gap-2 rounded-2xl px-3 py-2">
              <Logo className="hidden shrink-0 pr-2 sm:inline-flex" />
              <div className="hidden h-6 w-px shrink-0 bg-border sm:block" />
              <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <Input
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setSuggestOpen(true);
                }}
                onFocus={() => setSuggestOpen(true)}
                onBlur={() => window.setTimeout(() => setSuggestOpen(false), 150)}
                placeholder="Search area, society or locality…"
                aria-label="Search areas and listings"
                role="combobox"
                aria-expanded={suggestOpen && suggestions.length > 0}
                aria-controls="search-suggestions"
                autoComplete="off"
                className="min-w-0 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0"
              />
              {query && (
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label="Clear search"
                  className="size-7 shrink-0 rounded-full"
                  onClick={() => setQuery("")}
                >
                  <X className="size-4" />
                </Button>
              )}
            </div>

            {suggestOpen && suggestions.length > 0 && (
              <ul
                id="search-suggestions"
                role="listbox"
                aria-label="Search suggestions"
                className="glass absolute left-0 right-0 top-full z-40 mt-2 max-h-80 overflow-y-auto rounded-2xl p-1.5"
              >
                {suggestions.map((s) => (
                  <li key={`${s.kind}-${s.label}`}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={false}
                      className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left transition-colors hover:bg-accent"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setSuggestOpen(false);
                        if (s.kind === "area") {
                          setQuery(s.label);
                        } else if (s.id) {
                          setQuery("");
                          navigate({ to: "/listing/$id", params: { id: s.id } });
                        }
                      }}
                    >
                      {s.kind === "area" ? (
                        <MapPin className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                      ) : (
                        <Home className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{s.label}</span>
                        <span className="block truncate text-xs text-muted-foreground">{s.sub}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            <Sheet open={filtersOpen} onOpenChange={setFiltersOpen}>
              <SheetTrigger asChild>
                <Button variant="secondary" aria-label="Filters" className="glass size-10 rounded-2xl border-0 p-0 sm:h-10 sm:w-auto sm:px-4">
                  <SlidersHorizontal className="size-4" />
                  <span className="hidden sm:inline">Filters</span>
                  {activeFilterCount > 0 && (
                    <span className="ml-1 rounded-full bg-brand px-1.5 text-xs text-brand-foreground">
                      {activeFilterCount}
                    </span>
                  )}
                </Button>
              </SheetTrigger>
              <SheetContent
                side="right"
                className="flex w-full flex-col gap-0 border-border bg-card/95 p-0 backdrop-blur-xl sm:max-w-md"
              >
                <SheetHeader className="shrink-0 border-b border-border/60 px-4 py-4 text-left">
                  <SheetTitle>Refine your search</SheetTitle>
                  <p className="text-xs text-muted-foreground">
                    {results.length === 1 ? "1 home matches" : `${results.length} homes match`} right now
                  </p>
                </SheetHeader>
                <div className="flex-1 overflow-y-auto px-4 py-5">
                  <FilterPanel filters={filters} onChange={setFilters} />
                  <SaveAlertPanel filters={filters} userId={user?.id} />
                </div>
                <div className="shrink-0 border-t border-border/60 bg-card/80 px-4 py-3">
                  <div className="flex items-center gap-2">
                    <Button
                      variant="ghost"
                      className="flex-1"
                      disabled={activeFilterCount === 0}
                      onClick={() => setFilters(defaultFilters)}
                    >
                      Reset all
                    </Button>
                    <Button
                      className="flex-1 bg-brand text-brand-foreground hover:bg-brand/90"
                      onClick={() => setFiltersOpen(false)}
                    >
                      {results.length === 1 ? "Show 1 home" : `Show ${results.length} homes`}
                    </Button>
                  </div>
                </div>
              </SheetContent>
            </Sheet>
            <Button asChild className="size-10 rounded-2xl bg-brand p-0 text-brand-foreground hover:bg-brand/90 sm:h-10 sm:w-auto sm:px-4">
              {user ? (
                <Link
                  to="/list-your-flat"
                  aria-label="List Property"
                  data-analytics-event="cta_click"
                  data-analytics-cta="list_your_flat"
                  data-analytics-location="home_header"
                  data-analytics-auth-state="signed_in"
                >
                  <Plus className="size-4" />
                  <span className="hidden sm:inline">List Property</span>
                </Link>
              ) : (
                <Link
                  to="/auth"
                  search={{ next: "/list-your-flat" }}
                  aria-label="List Property"
                  data-analytics-event="cta_click"
                  data-analytics-cta="list_your_flat"
                  data-analytics-location="home_header"
                  data-analytics-auth-state="signed_out"
                >
                  <Plus className="size-4" />
                  <span className="hidden sm:inline">List Property</span>
                </Link>
              )}
            </Button>
            {user ? (
              <>
                <NotificationBell userId={user.id} />
                <Button asChild variant="secondary" size="icon" className="glass relative hidden rounded-2xl border-0 sm:inline-flex">
                  <Link
                    to="/dashboard"
                    aria-label={savedIds.length ? `Your dashboard (${savedIds.length} saved homes)` : "Your dashboard"}
                  >
                    <LayoutDashboard className="size-4" />
                    {savedIds.length > 0 && (
                      <span className="absolute -right-1 -top-1 grid min-w-4 place-items-center rounded-full bg-brand px-1 text-[10px] font-bold text-brand-foreground">
                        {savedIds.length > 9 ? "9+" : savedIds.length}
                      </span>
                    )}
                  </Link>
                </Button>
                <Button asChild variant="secondary" size="icon" className="glass hidden rounded-2xl border-0 sm:inline-flex">
                  <Link to="/messages" aria-label="Your chats">
                    <MessagesSquare className="size-4" />
                  </Link>
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="secondary"
                      size="icon"
                      className="glass rounded-2xl border-0"
                      aria-label="Account menu"
                    >
                      <UserRound className="size-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="glass w-56 border-0">
                    <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
                      Signed in
                    </DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem asChild className="gap-2">
                      <Link to="/profile">
                        <UserRound className="size-4" /> Your profile
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild className="gap-2">
                      <Link to="/dashboard">
                        <LayoutDashboard className="size-4" /> Dashboard
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      className="gap-2 text-destructive focus:text-destructive"
                      onSelect={() => {
                        void onSignOut();
                      }}
                    >
                      <LogOut className="size-4" /> Sign out
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            ) : (
              <Button asChild variant="secondary" className="glass rounded-2xl border-0">
                <Link to="/auth" search={{ next: "/profile" }}>
                  Sign in
                </Link>
              </Button>
            )}
          </div>
        </div>
      </header>

      {/* Map layer controls */}
      <div className={cn("absolute left-3 z-20 sm:top-1/2 sm:-translate-y-1/2", resultsOpen ? "bottom-[calc(52dvh+12px)]" : "bottom-5", "sm:bottom-auto")}>
        <div className="glass flex gap-1 rounded-2xl p-1.5 sm:flex-col">
          <LayerButton
            icon={Map}
            label="Streets map"
            active={basemap === "map"}
            onClick={() => setBasemap("map")}
          />
          <LayerButton
            icon={Moon}
            label="Dark map"
            active={basemap === "dark"}
            onClick={() => setBasemap("dark")}
          />
          <LayerButton
            icon={Satellite}
            label="Satellite"
            active={basemap === "satellite"}
            onClick={() => setBasemap("satellite")}
          />
          <div className="mx-1 w-px bg-border/60 sm:h-px sm:w-auto" />
          <LayerButton icon={Flame} label="Price heatmap" active={heatmap} onClick={() => setHeatmap((v) => !v)} />
          <LayerButton
            icon={Camera}
            label="Spot a To-Let board"
            active={false}
            onClick={() => navigate({ to: user ? "/spot-a-board" : "/auth" })}
          />
        </div>
      </div>

      {/* Results panel — CSS transition replaces framer-motion AnimatePresence */}
      <section
        aria-label="Search results"
        className={cn(
          "pointer-events-none absolute inset-x-0 bottom-0 z-20 h-[52dvh] transition-all duration-300 ease-out",
          "sm:inset-y-0 sm:left-auto sm:right-0 sm:h-auto sm:max-h-none sm:w-[400px] sm:p-5 sm:pt-24",
          resultsOpen ? "translate-y-0 opacity-100 sm:translate-x-0" : "translate-y-full opacity-0 sm:translate-x-full sm:translate-y-0",
        )}
      >
        <div className="glass pointer-events-auto flex h-full min-h-0 flex-col rounded-t-3xl sm:rounded-3xl">
          <div className="shrink-0 border-b border-border/60 px-4 py-3">
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold tracking-tight">
                  {listingsUnavailable
                    ? `Listings temporarily unavailable in ${filters.city}`
                    : isInitialLoading
                    ? `Finding homes in ${filters.city}…`
                    : `${results.length} zero-brokerage ${results.length === 1 ? "home" : "homes"} in ${filters.city}`}
                </h2>
                <p className="text-xs text-muted-foreground">
                  {listingsUnavailable
                    ? "The listings service could not be reached. Try again shortly."
                    : avgRent
                      ? `Average ${formatRent(avgRent)}/month in this view`
                      : "Adjust filters to see homes"}
                </p>
              </div>
              <button
                aria-label="Hide results panel"
                className="inline-flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground"
                onClick={() => setResultsOpen(false)}
              >
                <X className="size-4" />
              </button>
            </div>

            <Button asChild variant="secondary" className="mt-3 h-auto min-h-9 w-full whitespace-normal text-xs"><Link to="/flatmates">Find a Flatmate or Shared Room →</Link></Button>
            {/* Quick filters */}
            <div className="mt-3 flex gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0">
              {CITIES.map((c) => (
                <QuickChip
                  key={c}
                  label={cityLabel(c)}
                  active={filters.city === c}
                  onClick={() => setFilters((f) => ({ ...f, city: c }))}
                />
              ))}
              <span className="mx-1 w-px bg-border" aria-hidden />
              {["Any", ...HOUSE_TYPES].map((t) => (
                <QuickChip
                  key={t}
                  label={t}
                  active={filters.houseType === t}
                  onClick={() => setFilters((f) => ({ ...f, houseType: t }))}
                />
              ))}
              <span className="mx-1 w-px bg-border" aria-hidden />
              {[1, 2, 3].map((bhk) => (
                <QuickChip
                  key={bhk}
                  label={`${bhk} BHK`}
                  active={filters.bhk.includes(bhk)}
                  onClick={() =>
                    setFilters((f) => ({
                      ...f,
                      bhk: f.bhk.includes(bhk) ? f.bhk.filter((b) => b !== bhk) : [...f.bhk, bhk],
                    }))
                  }
                />
              ))}
            </div>

            {/* Applied filters — each chip removes just that one */}
            {activeFilterChips(filters).length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {activeFilterChips(filters).map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => setFilters(chip.next)}
                    aria-label={`Remove filter ${chip.label}`}
                    className="inline-flex items-center gap-1 rounded-full border border-brand/40 bg-brand/10 px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-brand/20"
                  >
                    {chip.label}
                    <X className="size-3 opacity-70" aria-hidden />
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setFilters(defaultFilters)}
                  className="px-1.5 py-1 text-xs font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                >
                  Clear all
                </button>
              </div>
            )}
          </div>


          <div ref={listRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3">
            {isInitialLoading ? (
              <div className="space-y-3" role="status" aria-busy="true" aria-label="Loading listings">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="h-32 animate-pulse rounded-2xl border border-border bg-secondary/40" />
                ))}
              </div>
            ) : listingsUnavailable ? (
              <div className="grid h-full place-items-center px-6 text-center">
                <div>
                  <p className="text-sm font-medium">We couldn't load listings</p>
                  <p className="mt-1 text-xs text-muted-foreground">Check your connection and try again.</p>
                  <Button variant="secondary" className="mt-4" onClick={() => refetch()}>
                    Retry
                  </Button>
                </div>
              </div>
            ) : results.length === 0 ? (
              <div className="grid h-full place-items-center px-6 text-center">
                <div>
                  <div className="mx-auto mb-3 grid size-12 place-items-center rounded-2xl bg-brand/10">
                    <Home className="size-6 text-brand" aria-hidden />
                  </div>
                  {allListings.length === 0 ? (
                    <>
                      <p className="text-sm font-semibold">Be the first to list</p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        No listings yet in {filters.city}. If you have a flat to rent, add it now — your beta testers are waiting.
                      </p>
                      <Button asChild className="mt-4 rounded-xl bg-brand text-brand-foreground hover:bg-brand/90">
                        {user ? (
                          <Link to="/list-your-flat">List Property</Link>
                        ) : (
                          <Link to="/auth" search={{ next: "/list-your-flat" }}>List Property</Link>
                        )}
                      </Button>
                    </>
                  ) : (
                    <>
                      <p className="text-sm font-semibold">No homes match these filters</p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Try clearing a filter or widening your budget.
                      </p>
                      <Button variant="secondary" className="mt-4" onClick={() => setFilters(defaultFilters)}>
                        Reset filters
                      </Button>
                    </>
                  )}
                </div>
              </div>
            ) : (
              results.map((listing) => (
                <ListingCard
                  key={listing.id}
                  listing={listing}
                  active={activeId === listing.id}
                  onHover={setActiveId}
                  onSelect={setActiveId}
                  voted={votedIds.includes(listing.id)}
                  onVote={onVote}
                />
              ))
            )}
            <div className="flex items-center gap-3 rounded-2xl border border-border bg-card p-4">
              <img
                alt="NakkoBroker on Product Hunt"
                src="https://ph-files.imgix.net/968d2920-6315-4401-9a77-22b3810423ce.svg?auto=compress,format&codec=mozjpeg&cs=strip&fit=crop&h=80&w=80"
                width={48}
                height={48}
                loading="lazy"
                className="size-12 shrink-0 rounded-lg object-cover"
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-foreground">NakkoBroker</p>
                <p className="line-clamp-2 text-xs text-muted-foreground">
                  Zero-brokerage rental discovery across Indian tech hubs
                </p>
                <a
                  href="https://www.producthunt.com/products/nakkobroker?embed=true&utm_source=embed&utm_medium=post_embed"
                  target="_blank"
                  rel="noopener"
                  className="mt-2 inline-flex min-h-9 items-center rounded-full bg-brand px-3 text-xs font-semibold text-brand-foreground transition-colors hover:bg-brand/85"
                >
                  Check it out on Product Hunt →
                </a>
              </div>
            </div>
          </div>
          <SiteFooter className="shrink-0 border-t border-border/60 px-2 py-2" />
        </div>
      </section>

      {/* Reopen results button */}
      {!resultsOpen && (
        <div className="absolute bottom-5 right-5 z-20 animate-in fade-in zoom-in-90 duration-200 sm:bottom-8 sm:right-8">
          <Button
            onClick={() => setResultsOpen(true)}
            aria-label={`Show ${results.length} results`}
            className="gap-2 rounded-full bg-brand px-4 text-brand-foreground shadow-lg hover:bg-brand/90"
          >
            <PanelRight className="size-4" />
            <span className="hidden sm:inline">{results.length} results</span>
            <span className="sm:hidden">{results.length}</span>
          </Button>
        </div>
      )}
    </main>
  );
}

function LayerButton({
  icon: Icon,
  label,
  active,
  onClick,
}: {
  icon: typeof Flame;
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      title={label}
      aria-label={label}
      className={cn(
        "grid size-10 place-items-center rounded-xl transition-all duration-200",
        active ? "bg-brand text-brand-foreground glow-ring" : "text-muted-foreground hover:bg-accent hover:text-foreground",
      )}
    >
      <Icon className="size-4" />
    </button>
  );
}

function QuickChip({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "min-h-9 shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-medium transition-all duration-200 sm:min-h-0",
        active
          ? "border-transparent bg-brand text-brand-foreground"
          : "border-border bg-secondary/60 text-muted-foreground hover:text-foreground",
      )}
    >
      {label}
    </button>
  );
}
