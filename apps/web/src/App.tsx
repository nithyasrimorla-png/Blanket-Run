import { useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import {
  DEFAULT_COLD_EXPOSURE_PER_CELSIUS,
  type AllocationExplanation,
} from "@blanket-run/engine";
import {
  claimRun,
  ApiRequestError,
  getRuns,
  getShelters,
  getStock,
  previewPlan,
  publishPlan,
  releaseRun,
} from "./api";
import type {
  DeliveryRun,
  PlanPreview,
  PublishedPlan,
  ShelterRecord,
  StockRecord,
} from "./api";
import {
  getCognitoConfiguration,
  useCognitoAuth,
  type AuthIdentity,
} from "./auth";
import {
  calculateColdNightScenario,
  summarizeInventory,
  summarizeShelter,
  type ColdNightScenario,
  type ShelterSummary,
} from "./dashboard";

interface DashboardData {
  readonly shelters: ShelterRecord[];
  readonly stock: StockRecord[];
  readonly runs: DeliveryRun[];
}

interface PlanDraft {
  readonly preview: PlanPreview;
  readonly idempotencyKey: string;
}

const navigation = [
  { href: "#overview", label: "Overview", icon: "overview" },
  { href: "#shelters", label: "Shelters", icon: "shelter" },
  { href: "#inventory", label: "Inventory", icon: "inventory" },
  { href: "#cold-night", label: "Cold-night what-if", icon: "snow" },
  { href: "#planning", label: "Allocation planning", icon: "planning" },
] as const;

function App() {
  const auth = useCognitoAuth();
  const configuration = getCognitoConfiguration();

  if (!auth.isConfigured) {
    return (
      <CognitoConfigurationScreen
        missing={configuration.missing}
        error={auth.error}
      />
    );
  }
  if (!auth.isReady) {
    return <AuthLoadingScreen />;
  }
  if (!auth.identity) {
    return (
      <SignInScreen
        error={auth.error}
        notice={auth.notice}
        onSignIn={() => void auth.signIn()}
      />
    );
  }
  if (auth.identity.role === "unassigned") {
    return (
      <UnassignedRoleScreen
        identity={auth.identity}
        onSignOut={() => void auth.signOut()}
      />
    );
  }
  if (auth.identity.role === "volunteer") {
    return (
      <VolunteerDashboard
        identity={auth.identity}
        authError={auth.error}
        onSignOut={() => void auth.signOut()}
        onDemoRoleChange={auth.isDemoMode ? auth.setDemoRole : undefined}
      />
    );
  }
  return (
    <AdminDashboard
      identity={auth.identity}
      authError={auth.error}
      onSignOut={() => void auth.signOut()}
      isDemoMode={auth.isDemoMode}
      onDemoRoleChange={auth.isDemoMode ? auth.setDemoRole : undefined}
    />
  );
}

function AdminDashboard({
  identity,
  authError,
  onSignOut,
  isDemoMode,
  onDemoRoleChange,
}: {
  identity: AuthIdentity;
  authError: string | null;
  onSignOut: () => void;
  isDemoMode: boolean;
  onDemoRoleChange?: (role: "administrator" | "volunteer") => void;
}) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loadError, setLoadError] = useState<Error | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [selectedStockKey, setSelectedStockKey] = useState("");
  const [planDraft, setPlanDraft] = useState<PlanDraft | null>(null);
  const [publishedPlan, setPublishedPlan] = useState<PublishedPlan | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [isPlanning, setIsPlanning] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);
  const [baselineMinimum, setBaselineMinimum] = useState("");
  const [scenarioMinimum, setScenarioMinimum] = useState("");

  const refreshData = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const [shelters, stock, runs] = await Promise.all([
        getShelters(),
        getStock(),
        getRuns(),
      ]);
      setData({ shelters, stock, runs });
      setLastUpdated(new Date());
    } catch (error) {
      setLoadError(
        error instanceof Error
          ? error
          : new Error("The operations data could not be loaded."),
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshData();
  }, [refreshData]);

  useEffect(() => {
    if (!data) {
      return;
    }
    setSelectedStockKey((current) => {
      if (data.stock.some((stock) => stockKey(stock) === current)) {
        return current;
      }
      return data.stock[0] ? stockKey(data.stock[0]) : "";
    });
  }, [data]);

  const shelterRows =
    data?.shelters.map((shelter) => ({
      shelter,
      summary: summarizeShelter(shelter),
    })) ?? [];
  const inventoryRows = data
    ? summarizeInventory(data.shelters, data.stock)
    : [];
  const peopleNeedingSupplies = shelterRows.reduce(
    (total, row) =>
      row.summary.totalUnmetNeed > 0 ? total + row.shelter.headcount : total,
    0,
  );
  const claimedRuns = data?.runs.filter((run) => run.status === "CLAIMED").length;
  const totalAvailable = data?.stock.reduce(
    (total, record) => total + record.availableQuantity,
    0,
  );
  const selectedStock = data?.stock.find(
    (record) => stockKey(record) === selectedStockKey,
  );
  const baselineMinimumCelsius = readTemperature(baselineMinimum);
  const scenarioMinimumCelsius = readTemperature(scenarioMinimum);
  const coldNightScenario =
    data &&
    selectedStock &&
    baselineMinimumCelsius !== null &&
    scenarioMinimumCelsius !== null
      ? calculateColdNightScenario(
          data.shelters,
          selectedStock,
          baselineMinimumCelsius,
          scenarioMinimumCelsius,
        )
      : null;
  const demoLabel =
    data?.shelters.find((record) => record.demoData)?.demoLabel ??
    data?.stock.find((record) => record.demoData)?.demoLabel ??
    data?.runs.find((record) => record.demoData)?.demoLabel ??
    planDraft?.preview.demoLabel;
  const hasDemoData = Boolean(
    data?.shelters.some((record) => record.demoData) ||
      data?.stock.some((record) => record.demoData) ||
      data?.runs.some((record) => record.demoData) ||
      planDraft?.preview.demoData,
  );

  function handleStockSelection(key: string) {
    setSelectedStockKey(key);
    setPlanDraft(null);
    setPublishedPlan(null);
    setPlanError(null);
  }

  async function handlePreview() {
    if (!selectedStock) {
      return;
    }
    setIsPlanning(true);
    setPlanError(null);
    setPlanDraft(null);
    setPublishedPlan(null);
    try {
      const preview = await previewPlan({
        hubId: selectedStock.hubId,
        itemType: selectedStock.itemType,
      });
      if (!globalThis.crypto?.randomUUID) {
        throw new Error(
          "This browser cannot create a secure idempotency key for publishing.",
        );
      }
      setPlanDraft({
        preview,
        idempotencyKey: globalThis.crypto.randomUUID(),
      });
    } catch (error) {
      setPlanError(errorMessage(error));
    } finally {
      setIsPlanning(false);
    }
  }

  async function handlePublish() {
    if (!planDraft) {
      return;
    }
    setIsPublishing(true);
    setPlanError(null);
    try {
      const result = await publishPlan(
        {
          hubId: planDraft.preview.hubId,
          itemType: planDraft.preview.itemType,
        },
        planDraft.idempotencyKey,
      );
      setPublishedPlan(result);
      setIsConfirmOpen(false);
      await refreshData();
    } catch (error) {
      setIsConfirmOpen(false);
      setPlanError(errorMessage(error));
    } finally {
      setIsPublishing(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#f3f6f5] text-slate-900">
      <aside className="fixed inset-y-0 left-0 z-20 hidden w-64 flex-col border-r border-slate-200/80 bg-white lg:flex">
        <Brand />
        <nav aria-label="Main navigation" className="mt-8 space-y-1 px-4">
          {navigation.map((item) => (
            <a
              className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-slate-600 transition hover:bg-pine-50 hover:text-pine-900"
              href={item.href}
              key={item.href}
            >
              <Icon name={item.icon} className="h-4 w-4" />
              {item.label}
            </a>
          ))}
        </nav>
        <div className="mt-auto p-4">
          <div className="rounded-2xl bg-pine-900 p-4 text-white">
            <Icon name="snow" className="h-5 w-5 text-emerald-200" />
            <p className="mt-4 text-sm font-semibold">Relief, routed with care</p>
            <p className="mt-1 text-xs leading-5 text-pine-100">
              Coordinate resources around the needs reported by each shelter.
            </p>
          </div>
          <p className="px-1 pt-4 text-[11px] leading-5 text-slate-400">
            Blanket Run · Winter response operations
          </p>
        </div>
      </aside>

      <div className="lg:pl-64">
        <header className="sticky top-0 z-10 border-b border-slate-200/80 bg-white/95 backdrop-blur">
          <div className="mx-auto flex max-w-[1480px] items-center justify-between gap-4 px-4 py-3 sm:px-7 lg:px-10">
            <div className="lg:hidden">
              <Brand compact />
            </div>
            <div className="hidden lg:block">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-pine-700">
                Winter response
              </p>
              <p className="mt-0.5 text-sm text-slate-500">
                Operations dashboard
              </p>
            </div>
            <div className="flex items-center gap-3">
              <span className="hidden text-xs text-slate-500 sm:inline">
                {lastUpdated
                  ? `Updated ${lastUpdated.toLocaleTimeString([], {
                      hour: "numeric",
                      minute: "2-digit",
                    })}`
                  : isLoading
                    ? isDemoMode
                      ? "Loading local demo data"
                      : "Loading API data"
                    : "No data loaded"}
              </span>
              <button
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 shadow-sm transition hover:border-pine-200 hover:text-pine-900 disabled:cursor-wait disabled:opacity-60"
                disabled={isLoading}
                onClick={() => void refreshData()}
                type="button"
              >
                <Icon
                  name="refresh"
                  className={`h-4 w-4 ${isLoading ? "animate-spin" : ""}`}
                />
                <span className="hidden sm:inline">
                  {isLoading ? "Refreshing" : "Refresh"}
                </span>
              </button>
              <IdentityControl
                identity={identity}
                onSignOut={onSignOut}
                onDemoRoleChange={onDemoRoleChange}
              />
            </div>
          </div>
          <nav
            aria-label="Main navigation"
            className="flex gap-1 overflow-x-auto px-4 pb-3 lg:hidden"
          >
            {navigation.map((item) => (
              <a
                className="shrink-0 rounded-lg px-3 py-2 text-xs font-medium text-slate-600 hover:bg-pine-50 hover:text-pine-900"
                href={item.href}
                key={item.href}
              >
                {item.label}
              </a>
            ))}
          </nav>
        </header>

        <main className="mx-auto max-w-[1480px] space-y-8 px-4 py-7 sm:px-7 sm:py-9 lg:px-10">
          {isDemoMode && <LocalDemoNotice />}
          {authError && <InlineError message={authError} />}
          <section
            aria-labelledby="page-title"
            className="flex flex-col justify-between gap-5 md:flex-row md:items-end"
            id="overview"
          >
            <div>
              <p className="text-sm font-semibold text-pine-700">
                Community care, coordinated
              </p>
              <h1
                className="mt-2 text-3xl font-semibold tracking-tight text-slate-950 sm:text-4xl"
                id="page-title"
              >
                Winter relief overview
              </h1>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">
                A clear view of shelter needs, supplies on hand, and the next
                deliveries to plan in this single-organization demonstration
                workspace.
              </p>
            </div>
            <a
              className="inline-flex w-fit items-center gap-2 rounded-xl bg-pine-800 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-pine-900 focus:outline-none focus:ring-2 focus:ring-pine-700 focus:ring-offset-2"
              href="#planning"
            >
              Plan an allocation <Icon name="arrow" className="h-4 w-4" />
            </a>
          </section>

          {hasDemoData && (
            <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-amber-950">
              <Icon name="demo" className="mt-0.5 h-5 w-5 shrink-0" />
              <div>
                <p className="text-sm font-semibold">Synthetic demo data</p>
                <p className="mt-0.5 text-xs leading-5 text-amber-900">
                  {demoLabel ??
                    "These clearly labeled sample records are not real shelters, inventory, volunteers, or people."}
                </p>
              </div>
            </div>
          )}

          {loadError && data && (
            <ErrorNotice
              error={loadError}
              onRetry={() => void refreshData()}
              stale
            />
          )}

          <section
            aria-label="Operations overview"
            className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"
          >
            <MetricCard
              icon="shelter"
              label="Shelters"
              value={data ? formatNumber(data.shelters.length) : isLoading ? "…" : "—"}
              detail="In the connected dataset"
              color="pine"
            />
            <MetricCard
              icon="people"
              label="People needing supplies"
              value={data ? formatNumber(peopleNeedingSupplies) : isLoading ? "…" : "—"}
              detail="People at shelters with a listed unmet need"
              color="blue"
            />
            <MetricCard
              icon="inventory"
              label="Available inventory"
              value={data ? formatNumber(totalAvailable ?? 0) : isLoading ? "…" : "—"}
              detail="Units across configured supply stock"
              color="amber"
            />
            <MetricCard
              icon="delivery"
              label="Active delivery runs"
              value={data ? formatNumber(claimedRuns ?? 0) : isLoading ? "…" : "—"}
              detail={
                data
                  ? `Claimed of ${formatNumber(data.runs.length)} listed runs`
                  : "Claimed volunteer runs"
              }
              color="teal"
            />
          </section>

          {!data && loadError && (
            <ErrorNotice error={loadError} onRetry={() => void refreshData()} />
          )}

          <section className="space-y-4" id="shelters">
            <SectionHeading
              eyebrow="People first"
              title="Shelter needs"
              description="Coverage and urgency are derived with the shared allocation engine from the listed shelter needs and inventory."
              count={data ? `${data.shelters.length} shelters` : undefined}
            />
            {!data && isLoading ? (
              <LoadingPanel label="Loading shelter information…" />
            ) : !data ? null : data.shelters.length === 0 ? (
              <EmptyPanel
                title="No shelters in the connected dataset"
                detail="Shelter records will appear here when data is available."
              />
            ) : (
              <div className="grid gap-4 xl:grid-cols-2">
                {shelterRows.map(({ shelter, summary }) => (
                  <ShelterCard
                    key={shelter.id}
                    shelter={shelter}
                    summary={summary}
                  />
                ))}
              </div>
            )}
          </section>

          <section className="space-y-4" id="inventory">
            <SectionHeading
              eyebrow="Resources"
              title="Inventory and shortages"
              description="Hub stock and unmet shelter demand are shown separately; quantities are not presented as interchangeable across supply types."
              count={data ? `${inventoryRows.length} supply types` : undefined}
            />
            {!data && isLoading ? (
              <LoadingPanel label="Loading inventory…" />
            ) : !data ? null : inventoryRows.length === 0 ? (
              <EmptyPanel
                title="No supplies configured"
                detail="No stock records or shelter supply needs are available."
              />
            ) : (
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {inventoryRows.map((item) => (
                  <InventoryCard item={item} key={item.itemType} />
                ))}
              </div>
            )}
          </section>

          <section className="space-y-4" id="cold-night">
            <SectionHeading
              eyebrow="Simulated scenario"
              title="Cold-night what-if"
              description="Compare the current engine allocation with a colder or warmer hypothetical night. No weather readings are fetched or represented as live."
            />
            <ColdNightPanel
              stock={data?.stock ?? []}
              selectedStockKey={selectedStockKey}
              onSelectStock={handleStockSelection}
              baselineMinimum={baselineMinimum}
              scenarioMinimum={scenarioMinimum}
              onBaselineMinimumChange={setBaselineMinimum}
              onScenarioMinimumChange={setScenarioMinimum}
              scenario={coldNightScenario}
              isLoading={isLoading}
              hasData={Boolean(data)}
            />
          </section>

          <section className="space-y-4 pb-8" id="planning">
            <SectionHeading
              eyebrow="Plan with the engine"
              title="Allocation planning"
              description={
                isDemoMode
                  ? "Generate a simulated preview in this browser using the shared allocation engine. No AWS API or database is called."
                  : "Request a server-generated preview. Allocation quantities and explanations come from the API, not a second frontend algorithm."
              }
            />
            <div className="grid gap-5 xl:grid-cols-[minmax(0,0.78fr)_minmax(0,1.22fr)]">
              <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm sm:p-6">
                <div className="flex items-start gap-3">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-pine-50 text-pine-800">
                    <Icon name="planning" className="h-5 w-5" />
                  </span>
                  <div>
                    <h3 className="font-semibold text-slate-900">
                      Build a plan preview
                    </h3>
                    <p className="mt-1 text-sm leading-5 text-slate-500">
                      Choose a hub and supply type available from{" "}
                      {isDemoMode ? "the local demo fixtures" : "the API"}.
                    </p>
                  </div>
                </div>
                <label
                  className="mt-6 block text-xs font-semibold uppercase tracking-wide text-slate-600"
                  htmlFor="plan-stock"
                >
                  Hub and supply
                </label>
                <select
                  className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-3 py-3 text-sm text-slate-800 outline-none transition focus:border-pine-700 focus:ring-2 focus:ring-pine-100 disabled:bg-slate-50"
                  disabled={!data || data.stock.length === 0 || isPlanning}
                  id="plan-stock"
                  onChange={(event) => handleStockSelection(event.target.value)}
                  value={selectedStockKey}
                >
                  {data?.stock.length ? (
                    data.stock.map((item) => (
                      <option key={stockKey(item)} value={stockKey(item)}>
                        {formatItem(item.itemType)} · {item.hubId} ·{" "}
                        {formatNumber(item.availableQuantity)} available
                      </option>
                    ))
                  ) : (
                    <option value="">
                      {data
                        ? "No hub stock returned by the API"
                        : "Load API data to choose a supply"}
                    </option>
                  )}
                </select>
                <button
                  className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-pine-800 px-4 py-3 text-sm font-semibold text-white transition hover:bg-pine-900 focus:outline-none focus:ring-2 focus:ring-pine-700 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                  disabled={!selectedStock || isPlanning || isLoading}
                  onClick={() => void handlePreview()}
                  type="button"
                >
                  {isPlanning ? (
                    <>
                      <Icon name="refresh" className="h-4 w-4 animate-spin" />
                      Generating preview…
                    </>
                  ) : (
                    <>
                      Generate plan preview
                      <Icon name="arrow" className="h-4 w-4" />
                    </>
                  )}
                </button>
                {planError && <InlineError message={planError} />}
                <p className="mt-4 text-xs leading-5 text-slate-500">
                  {isDemoMode
                    ? "Publishing updates only this browser's temporary demo state. You will be asked to confirm first."
                    : "Publishing reserves hub stock and shelter inventory in a transaction. You will be asked to confirm first."}
                </p>
              </div>

              <div aria-live="polite">
                {!planDraft ? (
                  <div className="flex min-h-64 flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white/70 px-6 py-10 text-center">
                    <span className="grid h-12 w-12 place-items-center rounded-2xl bg-white text-slate-400 shadow-sm">
                      <Icon name="planning" className="h-6 w-6" />
                    </span>
                    <h3 className="mt-4 font-semibold text-slate-800">
                      Your plan preview will appear here
                    </h3>
                    <p className="mt-1 max-w-sm text-sm leading-6 text-slate-500">
                      Choose a supply and calculate a capacity-aware
                      allocation{isDemoMode ? " locally" : " with the API"}.
                    </p>
                  </div>
                ) : (
                  <PlanPreviewCard
                    draft={planDraft}
                    publishedPlan={publishedPlan}
                    shelters={data?.shelters ?? []}
                    isDemoMode={isDemoMode}
                    onPublish={() => setIsConfirmOpen(true)}
                    isPublishing={isPublishing}
                  />
                )}
              </div>
            </div>
          </section>
        </main>
      </div>

      {isConfirmOpen && planDraft && (
        <PublishConfirmation
          draft={planDraft}
          isPublishing={isPublishing}
          isDemoMode={isDemoMode}
          onCancel={() => setIsConfirmOpen(false)}
          onConfirm={() => void handlePublish()}
        />
      )}
    </div>
  );
}

function AuthLoadingScreen() {
  return (
    <AuthScreen title="Checking your session">
      <div className="flex items-center gap-3 text-sm text-slate-600">
        <Icon name="refresh" className="h-4 w-4 animate-spin text-pine-700" />
        Connecting to the configured Cognito session…
      </div>
    </AuthScreen>
  );
}

function CognitoConfigurationScreen({
  missing,
  error,
}: {
  missing: readonly string[];
  error: string | null;
}) {
  return (
    <AuthScreen
      title="Cognito configuration required"
      intro="Blanket Run does not provide demo sign-in or bypass authentication. Configure a public Cognito app client with authorization-code flow and PKCE to continue."
    >
      {error && <InlineError message={error} />}
      <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-4">
        <p className="text-sm font-semibold text-amber-950">
          Missing or invalid browser configuration
        </p>
        <ul className="mt-2 list-inside list-disc space-y-1 text-xs text-amber-900">
          {missing.map((name) => (
            <li key={name}>{name}</li>
          ))}
        </ul>
      </div>
      <p className="mt-4 text-xs leading-5 text-slate-500">
        The client ID is public configuration; never put a client secret,
        password, or token in Vite environment variables. Redirect and sign-out
        URLs must be allow-listed in the Cognito app client.
      </p>
    </AuthScreen>
  );
}

function SignInScreen({
  error,
  notice,
  onSignIn,
}: {
  error: string | null;
  notice: string | null;
  onSignIn: () => void;
}) {
  return (
    <AuthScreen
      title="Sign in to Blanket Run"
      intro="Continue through your organization’s Cognito Hosted UI. This demonstration workspace uses synthetic fixture data."
    >
      {notice && (
        <p className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {notice}
        </p>
      )}
      {error && <InlineError message={error} />}
      <button
        className="mt-5 w-full rounded-xl bg-pine-800 px-4 py-3 text-sm font-semibold text-white transition hover:bg-pine-900 focus:outline-none focus:ring-2 focus:ring-pine-700 focus:ring-offset-2"
        onClick={onSignIn}
        type="button"
      >
        Continue with Cognito
      </button>
      <p className="mt-4 text-xs leading-5 text-slate-500">
        Sign-in uses OAuth authorization code with PKCE. The browser session is
        held in session storage, not local storage.
      </p>
    </AuthScreen>
  );
}

function UnassignedRoleScreen({
  identity,
  onSignOut,
}: {
  identity: AuthIdentity;
  onSignOut: () => void;
}) {
  return (
    <AuthScreen
      title="Workspace role not assigned"
      intro="This authenticated account is not in the configured administrator or volunteer Cognito group."
    >
      <p className="text-sm text-slate-600">
        Signed in as {identity.email ?? identity.subject}.
      </p>
      <button
        className="mt-5 rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
        onClick={onSignOut}
        type="button"
      >
        Sign out
      </button>
    </AuthScreen>
  );
}

function AuthScreen({
  title,
  intro,
  children,
}: {
  title: string;
  intro?: string;
  children?: ReactNode;
}) {
  return (
    <main className="grid min-h-screen place-items-center bg-[#f3f6f5] px-4 py-10">
      <section className="w-full max-w-lg rounded-3xl border border-slate-200 bg-white p-6 shadow-xl sm:p-8">
        <Brand />
        <h1 className="mt-8 text-2xl font-semibold tracking-tight text-slate-950">
          {title}
        </h1>
        {intro && (
          <p className="mt-2 text-sm leading-6 text-slate-600">{intro}</p>
        )}
        <div className="mt-5">{children}</div>
      </section>
    </main>
  );
}

function IdentityControl({
  identity,
  onSignOut,
  onDemoRoleChange,
}: {
  identity: AuthIdentity;
  onSignOut: () => void;
  onDemoRoleChange?: (role: "administrator" | "volunteer") => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <span className="hidden text-right sm:block">
        <span className="block max-w-48 truncate text-xs font-medium text-slate-700">
          {identity.email ?? identity.subject}
        </span>
        <span className="block text-[10px] uppercase tracking-wide text-pine-700">
          {identity.role}
        </span>
      </span>
      {onDemoRoleChange ? (
        <label className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-950">
          Local demo
          <select
            aria-label="Switch simulated demo role"
            className="rounded-lg border border-amber-300 bg-white px-2 py-1 text-xs"
            onChange={(event) => {
              if (
                event.target.value === "administrator" ||
                event.target.value === "volunteer"
              ) {
                onDemoRoleChange(event.target.value);
              }
            }}
            value={identity.role}
          >
            <option value="administrator">Admin</option>
            <option value="volunteer">Volunteer</option>
          </select>
        </label>
      ) : (
        <button
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:border-slate-300 hover:bg-slate-50"
          onClick={onSignOut}
          type="button"
        >
          Sign out
        </button>
      )}
    </div>
  );
}

function VolunteerDashboard({
  identity,
  authError,
  onSignOut,
  onDemoRoleChange,
}: {
  identity: AuthIdentity;
  authError: string | null;
  onSignOut: () => void;
  onDemoRoleChange?: (role: "administrator" | "volunteer") => void;
}) {
  const [runs, setRuns] = useState<DeliveryRun[] | null>(null);
  const [shelters, setShelters] = useState<ShelterRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [busyRunId, setBusyRunId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [nextRuns, nextShelters] = await Promise.all([
        getRuns(),
        getShelters(),
      ]);
      setRuns(nextRuns);
      setShelters(nextShelters);
    } catch (loadError) {
      setError(errorMessage(loadError));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const shelterNames = new Map(
    shelters.map((shelter) => [shelter.id, shelter.name]),
  );
  const hasMyClaim = Boolean(
    runs?.some(
      (run) => run.status === "CLAIMED" && run.claimedBy === identity.subject,
    ),
  );

  async function handleRunAction(run: DeliveryRun) {
    setBusyRunId(run.id);
    setError(null);
    setNotice(null);
    try {
      const updated =
        run.status === "OPEN"
          ? await claimRun(run.id)
          : await releaseRun(run.id);
      setNotice(
        updated.status === "CLAIMED"
          ? `Run ${updated.id.slice(0, 8)} is now claimed by your account.`
          : `Run ${updated.id.slice(0, 8)} has been released and is available again.`,
      );
      await refresh();
    } catch (actionError) {
      const isConflict =
        actionError instanceof ApiRequestError &&
        actionError.statusCode === 409;
      if (isConflict) {
        await refresh();
      }
      setError(
        isConflict
          ? `${errorMessage(actionError)} Run status was refreshed; choose an available run to retry.`
          : errorMessage(actionError),
      );
    } finally {
      setBusyRunId(null);
    }
  }

  const demoRuns = runs?.filter((run) => run.demoData) ?? [];
  const demoRunLabel = demoRuns.find((run) => run.demoLabel)?.demoLabel;

  return (
    <div className="min-h-screen bg-[#f3f6f5] text-slate-900">
      <header className="sticky top-0 z-10 border-b border-slate-200/80 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-7">
          <Brand compact />
          <IdentityControl
            identity={identity}
            onSignOut={onSignOut}
            onDemoRoleChange={onDemoRoleChange}
          />
        </div>
      </header>
      <main className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-7 sm:py-10">
        <section>
          <p className="text-sm font-semibold text-pine-700">
            Volunteer deliveries · single-organization demonstration workspace
          </p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-950">
            Delivery runs
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">
            Review the destination and supplies, then claim a run using your
            {" "}
            {onDemoRoleChange
              ? "simulated local demo identity"
              : "Cognito identity"}
            .{" "}
            Runs have one destination; the API does not provide ordered
            multi-stop routes or distance estimates.
          </p>
        </section>

        {onDemoRoleChange && <LocalDemoNotice />}
        {authError && <InlineError message={authError} />}
        {demoRuns.length > 0 && (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
            <p className="text-sm font-semibold text-amber-950">
              Synthetic demonstration runs
            </p>
            <p className="mt-1 text-xs leading-5 text-amber-900">
              {demoRunLabel ??
                "These run, shelter, and supply records are synthetic; do not use them for real deliveries."}
            </p>
          </div>
        )}

        {notice && (
          <p
            className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
            role="status"
          >
            {notice}
          </p>
        )}
        {error && <InlineError message={error} />}

        {isLoading && !runs ? (
          <LoadingPanel label="Loading available delivery runs…" />
        ) : runs === null ? (
          <EmptyPanel
            title="Delivery runs are unavailable"
            detail={error ?? "No delivery runs are available."}
          />
        ) : runs.length === 0 ? (
          <EmptyPanel
            title="No delivery runs are available"
            detail="Published allocation plans create runs when supply is assigned to shelters."
          />
        ) : (
          <section aria-label="Delivery run list" className="grid gap-4 lg:grid-cols-2">
            {runs.map((run) => {
              const isMine =
                run.status === "CLAIMED" &&
                run.claimedBy === identity.subject;
              const claimedByAnother =
                run.status === "CLAIMED" && !isMine;
              const canClaim = run.status === "OPEN" && !hasMyClaim;
              return (
                <article
                  className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm sm:p-6"
                  key={run.id}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                        Run {run.id.slice(0, 8)}
                      </p>
                      <h2 className="mt-1 text-lg font-semibold text-slate-950">
                        {shelterNames.get(run.shelterId) ?? "Shelter destination"}
                      </h2>
                    </div>
                    <div className="flex items-center gap-2">
                      {run.demoData && <DemoBadge />}
                      <RunStatusBadge
                        status={isMine ? "Yours" : claimedByAnother ? "Claimed" : "Available"}
                      />
                    </div>
                  </div>
                  <dl className="mt-5 grid grid-cols-2 gap-4">
                    <Detail label="Destination">
                      {shelterNames.get(run.shelterId) ?? run.shelterId}
                    </Detail>
                    <Detail label="Supply">
                      {formatNumber(run.quantity)} {formatItem(run.itemType)}
                    </Detail>
                    <Detail label="Service hub">{run.hubId}</Detail>
                    <Detail label="Run created">
                      {formatDate(run.createdAt)}
                    </Detail>
                  </dl>
                  <p className="mt-4 rounded-xl bg-slate-50 px-3 py-2.5 text-xs leading-5 text-slate-600">
                    Shelter location/address is not included in the API
                    response. Confirm destination details through your
                    organization before travel.
                  </p>
                  <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
                    <p className="text-xs text-slate-500">
                      {isMine
                        ? onDemoRoleChange
                          ? "This run is claimed by your simulated demo identity."
                          : "This run is claimed by your Cognito account."
                        : claimedByAnother
                          ? "Another volunteer has claimed this run."
                          : hasMyClaim
                            ? "Release your current run before claiming another."
                            : onDemoRoleChange
                              ? "Claiming updates temporary state in this browser."
                              : "Claiming records your verified Cognito subject."}
                    </p>
                    {(canClaim || isMine) && (
                      <button
                        className={`rounded-xl px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-wait disabled:opacity-50 ${
                          isMine
                            ? "bg-slate-700 hover:bg-slate-800"
                            : "bg-pine-800 hover:bg-pine-900"
                        }`}
                        disabled={busyRunId !== null || isLoading}
                        onClick={() => void handleRunAction(run)}
                        type="button"
                      >
                        {busyRunId === run.id
                          ? "Updating…"
                          : isMine
                            ? "Release run"
                            : "Claim run"}
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </section>
        )}
        <button
          className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          disabled={isLoading}
          onClick={() => void refresh()}
          type="button"
        >
          {isLoading ? "Refreshing…" : "Refresh run list"}
        </button>
      </main>
    </div>
  );
}

function RunStatusBadge({ status }: { status: "Available" | "Claimed" | "Yours" }) {
  const styles =
    status === "Available"
      ? "bg-emerald-50 text-emerald-800"
      : status === "Yours"
        ? "bg-sky-50 text-sky-800"
        : "bg-slate-100 text-slate-700";
  return (
    <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${styles}`}>
      {status}
    </span>
  );
}

function ColdNightPanel({
  stock,
  selectedStockKey,
  onSelectStock,
  baselineMinimum,
  scenarioMinimum,
  onBaselineMinimumChange,
  onScenarioMinimumChange,
  scenario,
  isLoading,
  hasData,
}: {
  stock: readonly StockRecord[];
  selectedStockKey: string;
  onSelectStock: (key: string) => void;
  baselineMinimum: string;
  scenarioMinimum: string;
  onBaselineMinimumChange: (value: string) => void;
  onScenarioMinimumChange: (value: string) => void;
  scenario: ColdNightScenario | null;
  isLoading: boolean;
  hasData: boolean;
}) {
  const invalidTemperature =
    (baselineMinimum.trim() !== "" &&
      readTemperature(baselineMinimum) === null) ||
    (scenarioMinimum.trim() !== "" &&
      readTemperature(scenarioMinimum) === null);

  return (
    <div className="overflow-hidden rounded-2xl border border-sky-200 bg-white shadow-sm">
      <div className="grid gap-6 p-5 sm:p-6 xl:grid-cols-[minmax(0,0.75fr)_minmax(0,1.25fr)]">
        <div>
          <div className="inline-flex items-center gap-2 rounded-full bg-sky-50 px-3 py-1 text-xs font-semibold text-sky-900">
            <Icon name="snow" className="h-4 w-4" />
            Simulated only
          </div>
          <p className="mt-3 text-sm leading-6 text-slate-600">
            Enter a reference and hypothetical minimum temperature. The
            simulation adjusts the existing cold-exposure score by{" "}
            {DEFAULT_COLD_EXPOSURE_PER_CELSIUS} percentage points per degree
            colder (bounded from 0 to 100), then asks the
            shared allocation engine to recompute urgency and allocations.
            These values are not weather readings or forecasts.
          </p>
          <label
            className="mt-5 block text-xs font-semibold uppercase tracking-wide text-slate-600"
            htmlFor="cold-night-stock"
          >
            Hub and supply
          </label>
          <select
            className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-3 py-3 text-sm text-slate-800 outline-none focus:border-pine-700 focus:ring-2 focus:ring-pine-100"
            disabled={!hasData || stock.length === 0}
            id="cold-night-stock"
            onChange={(event) => onSelectStock(event.target.value)}
            value={selectedStockKey}
          >
            {stock.length > 0 ? (
              stock.map((item) => (
                <option key={stockKey(item)} value={stockKey(item)}>
                  {formatItem(item.itemType)} · {item.hubId} ·{" "}
                  {formatNumber(item.availableQuantity)} available
                </option>
              ))
            ) : (
              <option value="">
                {isLoading ? "Loading stock…" : "No stock available"}
              </option>
            )}
          </select>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <TemperatureInput
              id="cold-night-baseline"
              label="Reference minimum °C"
              value={baselineMinimum}
              onChange={onBaselineMinimumChange}
            />
            <TemperatureInput
              id="cold-night-scenario"
              label="What-if minimum °C"
              value={scenarioMinimum}
              onChange={onScenarioMinimumChange}
            />
          </div>
          {invalidTemperature && (
            <p className="mt-2 text-xs text-rose-700" role="alert">
              Enter a finite temperature between -90°C and 60°C.
            </p>
          )}
          {!hasData && isLoading && (
            <p className="mt-3 text-xs text-slate-500">
              Load the API data before calculating a scenario.
            </p>
          )}
        </div>

        <div aria-live="polite">
          {!scenario ? (
            <div className="flex min-h-56 flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-slate-50/60 px-5 py-8 text-center">
              <h3 className="font-semibold text-slate-800">
                Enter both simulated temperatures
              </h3>
              <p className="mt-1 max-w-md text-sm leading-6 text-slate-500">
                Shelter-by-shelter urgency and allocations will appear here.
                The baseline uses the current reported cold exposure.
              </p>
            </div>
          ) : scenario.comparisons.length === 0 ? (
            <EmptyPanel
              title="No matching shelter needs"
              detail="The selected hub and supply have no matching shelter records."
              compact
            />
          ) : (
            <ColdNightResults scenario={scenario} />
          )}
        </div>
      </div>
    </div>
  );
}

function TemperatureInput({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="block text-xs font-semibold text-slate-600" htmlFor={id}>
      {label}
      <input
        className="mt-2 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-medium text-slate-900 outline-none focus:border-pine-700 focus:ring-2 focus:ring-pine-100"
        id={id}
        max="60"
        min="-90"
        onChange={(event) => onChange(event.target.value)}
        placeholder="Enter a simulated value"
        step="0.5"
        type="number"
        value={value}
      />
    </label>
  );
}

function ColdNightResults({ scenario }: { scenario: ColdNightScenario }) {
  const comparisons = [...scenario.comparisons].sort((left, right) => {
    const change =
      Math.abs(right.scenario.allocatedQuantity - right.baseline.allocatedQuantity) -
      Math.abs(left.scenario.allocatedQuantity - left.baseline.allocatedQuantity);
    return change || left.shelter.name.localeCompare(right.shelter.name);
  });

  return (
    <div>
      <p className="mb-3 text-xs font-medium text-sky-900">
        Simulated minimum temperature: {scenario.baselineMinimumCelsius}°C
        reference → {scenario.scenarioMinimumCelsius}°C what-if
      </p>
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-xl bg-slate-50 p-4">
          <p className="text-xs font-medium text-slate-500">Baseline allocation</p>
          <p className="mt-1 text-xl font-semibold text-slate-900">
            {formatNumber(scenario.baseline.allocatedQuantity)} units
          </p>
        </div>
        <div className="rounded-xl bg-sky-50 p-4">
          <p className="text-xs font-medium text-sky-800">Simulated allocation</p>
          <p className="mt-1 text-xl font-semibold text-sky-950">
            {formatNumber(scenario.scenario.allocatedQuantity)} units
          </p>
        </div>
      </div>
      <div className="mt-4 space-y-3">
        {comparisons.map((comparison) => {
          const allocationDelta =
            comparison.scenario.allocatedQuantity -
            comparison.baseline.allocatedQuantity;
          const urgencyDelta =
            comparison.scenario.score - comparison.baseline.score;
          const exposureDelta =
            comparison.scenarioColdExposure -
            comparison.baselineColdExposure;
          return (
            <article
              className="rounded-xl border border-slate-200 p-4"
              key={comparison.shelter.id}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="font-semibold text-slate-900">
                    {comparison.shelter.name}
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {comparison.shelter.id}
                  </p>
                </div>
                <AllocationChange value={allocationDelta} />
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                <SmallStat
                  label="Baseline units"
                  value={formatNumber(comparison.baseline.allocatedQuantity)}
                />
                <SmallStat
                  label="Simulated units"
                  value={formatNumber(comparison.scenario.allocatedQuantity)}
                />
                <SmallStat
                  label="Urgency"
                  value={`${comparison.baseline.score} → ${comparison.scenario.score}`}
                />
                <SmallStat
                  label="Cold exposure"
                  value={`${comparison.baselineColdExposure} → ${comparison.scenarioColdExposure}`}
                />
              </div>
              <p className="mt-3 text-xs leading-5 text-slate-600">
                {exposureDelta === 0
                  ? "Simulated temperature did not change this shelter’s cold-exposure score."
                  : `Simulated cold exposure changed by ${signed(exposureDelta)} points; the shared engine changed urgency by ${signed(urgencyDelta)}.`}{" "}
                {allocationDelta === 0
                  ? "Allocation stayed the same under current stock and unmet need."
                  : `The engine assigned ${signed(allocationDelta)} units compared with baseline.`}
              </p>
              <p className="mt-2 text-[11px] leading-5 text-slate-500">
                Other engine factors: coverage deficit{" "}
                {comparison.scenario.components.coverageDeficit}%, vulnerable
                population{" "}
                {comparison.scenario.components.vulnerablePopulationShare}%,
                delivery age{" "}
                {comparison.scenario.components.daysSinceLastDelivery}%.
              </p>
            </article>
          );
        })}
      </div>
    </div>
  );
}

function AllocationChange({ value }: { value: number }) {
  const tone =
    value > 0
      ? "bg-emerald-50 text-emerald-800"
      : value < 0
        ? "bg-rose-50 text-rose-800"
        : "bg-slate-100 text-slate-600";
  const label = value > 0 ? "More" : value < 0 ? "Fewer" : "No change";
  return (
    <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${tone}`}>
      {label} · {value > 0 ? "+" : ""}
      {formatNumber(value)} units
    </span>
  );
}

function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <a
      aria-label="Blanket Run operations"
      className={`flex items-center gap-3 ${compact ? "" : "px-6 pt-6"}`}
      href="#overview"
    >
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-pine-800 text-white">
        <Icon name="blanket" className="h-5 w-5" />
      </span>
      <span>
        <span className="block text-base font-semibold tracking-tight text-pine-900">
          Blanket Run
        </span>
        {!compact && (
          <span className="block text-xs text-slate-500">
            Winter relief operations
          </span>
        )}
      </span>
    </a>
  );
}

function MetricCard({
  icon,
  label,
  value,
  detail,
  color,
}: {
  icon: IconName;
  label: string;
  value: string;
  detail: string;
  color: "pine" | "blue" | "amber" | "teal";
}) {
  const colorClasses = {
    pine: "bg-pine-50 text-pine-800",
    blue: "bg-sky-50 text-sky-800",
    amber: "bg-amber-50 text-amber-800",
    teal: "bg-teal-50 text-teal-800",
  }[color];

  return (
    <article className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm font-medium text-slate-600">{label}</p>
        <span className={`grid h-9 w-9 place-items-center rounded-xl ${colorClasses}`}>
          <Icon name={icon} className="h-4 w-4" />
        </span>
      </div>
      <p className="mt-4 text-3xl font-semibold tracking-tight text-slate-950">
        {value}
      </p>
      <p className="mt-1 text-xs leading-5 text-slate-500">{detail}</p>
    </article>
  );
}

function SectionHeading({
  eyebrow,
  title,
  description,
  count,
}: {
  eyebrow: string;
  title: string;
  description: string;
  count?: string;
}) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.15em] text-pine-700">
          {eyebrow}
        </p>
        <h2 className="mt-1 text-xl font-semibold tracking-tight text-slate-950">
          {title}
        </h2>
        <p className="mt-1 max-w-3xl text-sm leading-6 text-slate-500">
          {description}
        </p>
      </div>
      {count && (
        <span className="w-fit rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-600">
          {count}
        </span>
      )}
    </div>
  );
}

function ShelterCard({
  shelter,
  summary,
}: {
  shelter: ShelterRecord;
  summary: ShelterSummary;
}) {
  const urgent = summary.highestUrgency;
  const lowest = summary.lowestCoverage;
  return (
    <article className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm transition hover:shadow-md sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold text-slate-950">
              {shelter.name}
            </h3>
            {shelter.demoData && <DemoBadge />}
          </div>
          <p className="mt-1 text-xs text-slate-500">{shelter.id}</p>
        </div>
        <UrgencyBadge score={urgent?.urgency} itemType={urgent?.itemType} />
      </div>

      <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Detail label="Location">
          <span className="text-slate-500">Not supplied</span>
        </Detail>
        <Detail label="Service hub">{shelter.hubId}</Detail>
        <Detail label="Population">
          {formatNumber(shelter.headcount)} people
        </Detail>
        <Detail label="Lowest need coverage">
          {lowest ? `${lowest.coverage}% · ${formatItem(lowest.itemType)}` : "No needs listed"}
        </Detail>
        <Detail label="Unmet listed needs">
          {formatNumber(summary.totalUnmetNeed)} units
        </Detail>
      </div>

      <div className="mt-5 border-t border-slate-100 pt-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
          Current shelter stock
        </p>
        {summary.currentStock.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500">No inventory records</p>
        ) : (
          <div className="mt-2 flex flex-wrap gap-2">
            {summary.currentStock.map((item) => (
              <span
                className="rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700"
                key={item.itemType}
              >
                {formatItem(item.itemType)}: {formatNumber(item.onHand)} on
                hand · {formatNumber(item.inTransit)} in transit
              </span>
            ))}
          </div>
        )}
        {summary.needs.length > 0 && (
          <ul className="mt-3 space-y-1.5">
            {summary.needs.map((need) => (
              <li
                className="flex flex-wrap justify-between gap-x-4 text-xs text-slate-500"
                key={need.itemType}
              >
                <span>{formatItem(need.itemType)} need</span>
                <span>
                  {formatNumber(need.unmetNeed)} unmet ·{" "}
                  {need.coverage}% covered
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </article>
  );
}

function InventoryCard({
  item,
}: {
  item: ReturnType<typeof summarizeInventory>[number];
}) {
  return (
    <article className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-sky-50 text-sky-800">
            <Icon name="inventory" className="h-5 w-5" />
          </span>
          <div>
            <h3 className="font-semibold text-slate-900">
              {formatItem(item.itemType)}
            </h3>
            {item.demoData && <DemoBadge />}
          </div>
        </div>
        {item.unmetNeed > 0 ? (
          <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800">
            Need remains
          </span>
        ) : (
          <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800">
            No listed gap
          </span>
        )}
      </div>
      <div className="mt-5 grid grid-cols-2 gap-3">
        <div className="rounded-xl bg-slate-50 p-3">
          <p className="text-xs text-slate-500">Available at hubs</p>
          <p className="mt-1 text-xl font-semibold text-slate-900">
            {formatNumber(item.available)}
          </p>
          <p className="text-[11px] text-slate-500">units</p>
        </div>
        <div className="rounded-xl bg-amber-50/70 p-3">
          <p className="text-xs text-amber-900">Unmet shelter need</p>
          <p className="mt-1 text-xl font-semibold text-amber-950">
            {formatNumber(item.unmetNeed)}
          </p>
          <p className="text-[11px] text-amber-800">units</p>
        </div>
      </div>
      <p className="mt-3 text-xs leading-5 text-slate-500">
        Hub stock and shelter needs are independent API totals; this view does
        not assume stock has been allocated or can reach every location.
      </p>
    </article>
  );
}

function PlanPreviewCard({
  draft,
  publishedPlan,
  shelters,
  isDemoMode,
  onPublish,
  isPublishing,
}: {
  draft: PlanDraft;
  publishedPlan: PublishedPlan | null;
  shelters: readonly ShelterRecord[];
  isDemoMode: boolean;
  onPublish: () => void;
  isPublishing: boolean;
}) {
  const preview = draft.preview;
  const names = new Map(shelters.map((shelter) => [shelter.id, shelter.name]));
  const canPublish =
    preview.allocatedQuantity > 0 &&
    !publishedPlan &&
    preview.explanations.some((item) => item.allocatedQuantity > 0);

  return (
    <article className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm">
      <div className="flex flex-col gap-4 border-b border-slate-100 bg-slate-50/80 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-lg font-semibold text-slate-950">
              {publishedPlan
                ? isDemoMode
                  ? "Simulated allocation plan"
                  : "Published allocation plan"
                : "Recommended allocation"}
            </h3>
            {preview.demoData && <DemoBadge />}
          </div>
          <p className="mt-1 text-sm text-slate-500">
            {formatItem(preview.itemType)} · hub {preview.hubId}
          </p>
          {preview.demoLabel && (
            <p className="mt-2 text-xs leading-5 text-amber-800">
              {preview.demoLabel}
            </p>
          )}
        </div>
        {publishedPlan ? (
          <span className="w-fit rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800">
            {isDemoMode ? "Simulated · " : "Published · "}
            {publishedPlan.id.slice(0, 8)}
          </span>
        ) : (
          <button
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-pine-800 bg-white px-4 py-2.5 text-sm font-semibold text-pine-900 transition hover:bg-pine-50 disabled:cursor-not-allowed disabled:opacity-50"
            disabled={!canPublish || isPublishing}
            onClick={onPublish}
            type="button"
          >
            {isDemoMode ? "Simulate publish" : "Publish plan"}
            <Icon name="arrow" className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="grid grid-cols-3 divide-x divide-slate-100 border-b border-slate-100">
        <PlanMetric label="Available" value={preview.availableStock} />
        <PlanMetric label="Allocated" value={preview.allocatedQuantity} />
        <PlanMetric label="Unallocated" value={preview.unallocatedStock} />
      </div>

      {preview.explanations.length === 0 ? (
        <EmptyPanel
          title="No matching shelter needs"
          detail="The API returned no shelter explanations for this hub and supply."
          compact
        />
      ) : (
        <div className="divide-y divide-slate-100">
          {preview.explanations.map((explanation) => (
            <AllocationRow
              explanation={explanation}
              key={explanation.shelterId}
              shelterName={names.get(explanation.shelterId)}
            />
          ))}
        </div>
      )}

      {preview.allocatedQuantity === 0 && (
        <p className="border-t border-slate-100 bg-amber-50/70 px-5 py-3 text-xs leading-5 text-amber-900">
          No stock is currently allocatable to the listed unmet needs. There is
          nothing to publish from this preview.
        </p>
      )}
    </article>
  );
}

function AllocationRow({
  explanation,
  shelterName,
}: {
  explanation: AllocationExplanation;
  shelterName?: string;
}) {
  const components = [
    ["Coverage deficit", explanation.components.coverageDeficit],
    ["Cold exposure", explanation.components.coldExposure],
    ["Vulnerable share", explanation.components.vulnerablePopulationShare],
    ["Days since delivery", explanation.components.daysSinceLastDelivery],
  ] as const;

  return (
    <div className="p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h4 className="font-semibold text-slate-900">
            {shelterName ?? explanation.shelterId}
          </h4>
          <p className="mt-1 text-xs text-slate-500">
            {explanation.shelterId}
          </p>
        </div>
        <div className="text-right">
          <p className="text-xl font-semibold text-pine-900">
            {formatNumber(explanation.allocatedQuantity)}
          </p>
          <p className="text-[11px] uppercase tracking-wide text-slate-500">
            units allocated
          </p>
        </div>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <SmallStat label="Urgency score" value={`${explanation.score}/100`} />
        <SmallStat label="Unmet before plan" value={`${explanation.unmetNeed} units`} />
        <SmallStat label="Target demand" value={`${explanation.targetDemand} units`} />
        <SmallStat label="Coverage after" value={`${explanation.resultingCoverage}%`} />
      </div>
      <div className="mt-4">
        <p className="text-xs font-semibold text-slate-700">
          Why this recommendation
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          {components.map(([label, value]) => (
            <span
              className="rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-600"
              key={label}
            >
              {label}: {value}%
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

function PublishConfirmation({
  draft,
  isPublishing,
  isDemoMode,
  onCancel,
  onConfirm,
}: {
  draft: PlanDraft;
  isPublishing: boolean;
  isDemoMode: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-30 flex items-center justify-center bg-slate-950/45 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !isPublishing) {
          onCancel();
        }
      }}
    >
      <section
        aria-labelledby="publish-title"
        aria-modal="true"
        className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl"
        role="dialog"
      >
        <span className="grid h-11 w-11 place-items-center rounded-xl bg-amber-50 text-amber-800">
          <Icon name="warning" className="h-5 w-5" />
        </span>
        <h2 className="mt-4 text-lg font-semibold text-slate-950" id="publish-title">
          {isDemoMode
            ? "Simulate publishing this allocation plan?"
            : "Publish this allocation plan?"}
        </h2>
        <p className="mt-2 text-sm leading-6 text-slate-600">
          {isDemoMode ? (
            <>
              This simulates allocating{" "}
              <strong>{formatNumber(draft.preview.allocatedQuantity)} units</strong>{" "}
              of {formatItem(draft.preview.itemType)} from {draft.preview.hubId}{" "}
              and creating delivery runs. Changes stay in this browser and
              reset on reload.
            </>
          ) : (
            <>
              This will reserve{" "}
              <strong>{formatNumber(draft.preview.allocatedQuantity)} units</strong>{" "}
              of {formatItem(draft.preview.itemType)} from {draft.preview.hubId} and
              create delivery runs. This action cannot be undone from this dashboard.
            </>
          )}
        </p>
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            disabled={isPublishing}
            onClick={onCancel}
            type="button"
          >
            Cancel
          </button>
          <button
            className="rounded-xl bg-pine-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-pine-900 disabled:cursor-wait disabled:opacity-60"
            disabled={isPublishing}
            onClick={onConfirm}
            type="button"
          >
            {isPublishing
              ? isDemoMode
                ? "Simulating…"
                : "Publishing…"
              : isDemoMode
                ? "Confirm simulated publish"
                : "Confirm and publish"}
          </button>
        </div>
      </section>
    </div>
  );
}

function PlanMetric({ label, value }: { label: string; value: number }) {
  return (
    <div className="px-3 py-4 text-center sm:px-5">
      <p className="text-lg font-semibold text-slate-900">{formatNumber(value)}</p>
      <p className="mt-0.5 text-[11px] text-slate-500">{label}</p>
    </div>
  );
}

function SmallStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-slate-100 px-2.5 py-2">
      <p className="text-[10px] uppercase tracking-wide text-slate-400">{label}</p>
      <p className="mt-1 text-xs font-semibold text-slate-700">{value}</p>
    </div>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <p className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
        {label}
      </p>
      <p className="mt-1 break-words text-sm font-medium text-slate-800">
        {children}
      </p>
    </div>
  );
}

function UrgencyBadge({
  score,
  itemType,
}: {
  score?: number;
  itemType?: string;
}) {
  if (score === undefined) {
    return (
      <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-500">
        No needs listed
      </span>
    );
  }
  const tone =
    score >= 70
      ? "bg-rose-50 text-rose-800"
      : score >= 40
        ? "bg-amber-50 text-amber-800"
        : "bg-emerald-50 text-emerald-800";
  const level = score >= 70 ? "High" : score >= 40 ? "Elevated" : "Monitor";
  return (
    <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${tone}`}>
      {level} · {score.toFixed(0)}
      {itemType ? ` · ${formatItem(itemType)}` : ""}
    </span>
  );
}

function DemoBadge() {
  return (
    <span className="inline-flex rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800">
      Demo
    </span>
  );
}

function LocalDemoNotice() {
  return (
    <div
      className="rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-amber-950"
      role="status"
    >
      <p className="text-sm font-semibold">Local demo · simulated behavior</p>
      <p className="mt-1 text-xs leading-5">
        Synthetic data and actions live only in this browser session. No Cognito,
        AWS API, or DynamoDB is used; reloading the page restores the original
        sample data.
      </p>
    </div>
  );
}

function ErrorNotice({
  error,
  onRetry,
  stale = false,
}: {
  error: Error;
  onRetry: () => void;
  stale?: boolean;
}) {
  const needsCognito =
    error instanceof ApiRequestError &&
    (error.statusCode === 401 || error.statusCode === 403);
  return (
    <div
      className="flex flex-col gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-4 sm:flex-row sm:items-center sm:justify-between"
      role="alert"
    >
      <div>
        <p className="text-sm font-semibold text-rose-950">
          {stale ? "Could not refresh operations data" : "Operations data unavailable"}
        </p>
        <p className="mt-1 text-sm leading-5 text-rose-900">{error.message}</p>
        {needsCognito && (
          <p className="mt-1 text-xs leading-5 text-rose-800">
            Protected operations require an active Cognito session and an
            administrator or volunteer workspace role.
          </p>
        )}
        {stale && (
          <p className="mt-1 text-xs text-rose-800">
            The last successfully loaded response remains on screen.
          </p>
        )}
      </div>
      <button
        className="w-fit shrink-0 rounded-lg border border-rose-300 bg-white px-3 py-2 text-xs font-semibold text-rose-900 hover:bg-rose-100"
        onClick={onRetry}
        type="button"
      >
        Try again
      </button>
    </div>
  );
}

function InlineError({ message }: { message: string }) {
  return (
    <p
      className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm leading-5 text-rose-900"
      role="alert"
    >
      {message}
    </p>
  );
}

function LoadingPanel({ label }: { label: string }) {
  return (
    <div className="flex min-h-32 items-center gap-3 rounded-2xl border border-slate-200 bg-white px-5 text-sm text-slate-500">
      <Icon name="refresh" className="h-4 w-4 animate-spin text-pine-700" />
      {label}
    </div>
  );
}

function EmptyPanel({
  title,
  detail,
  compact = false,
}: {
  title: string;
  detail: string;
  compact?: boolean;
}) {
  return (
    <div
      className={`rounded-2xl border border-dashed border-slate-300 bg-white text-center ${
        compact ? "px-5 py-8" : "px-6 py-12"
      }`}
    >
      <p className="font-semibold text-slate-800">{title}</p>
      <p className="mx-auto mt-1 max-w-lg text-sm leading-6 text-slate-500">
        {detail}
      </p>
    </div>
  );
}

type IconName =
  | "overview"
  | "shelter"
  | "inventory"
  | "planning"
  | "people"
  | "delivery"
  | "blanket"
  | "snow"
  | "arrow"
  | "refresh"
  | "demo"
  | "warning";

function Icon({
  name,
  className,
}: {
  name: IconName;
  className?: string;
}) {
  const common = {
    fill: "none",
    stroke: "currentColor",
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    strokeWidth: 1.7,
  };

  switch (name) {
    case "overview":
    case "planning":
      return (
        <svg aria-hidden="true" className={className} viewBox="0 0 24 24" {...common}>
          <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
          <rect x="13.5" y="3.5" width="7" height="4" rx="1.5" />
          <rect x="13.5" y="10.5" width="7" height="10" rx="1.5" />
          <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
        </svg>
      );
    case "shelter":
      return (
        <svg aria-hidden="true" className={className} viewBox="0 0 24 24" {...common}>
          <path d="m3 10 9-7 9 7" />
          <path d="M5.5 9v11h13V9M9 20v-6h6v6" />
        </svg>
      );
    case "inventory":
      return (
        <svg aria-hidden="true" className={className} viewBox="0 0 24 24" {...common}>
          <path d="m12 3 8.5 4.5v9L12 21l-8.5-4.5v-9L12 3Z" />
          <path d="m3.8 7.7 8.2 4.5 8.2-4.5M12 12.2V21" />
        </svg>
      );
    case "people":
      return (
        <svg aria-hidden="true" className={className} viewBox="0 0 24 24" {...common}>
          <circle cx="9" cy="8" r="3.2" />
          <path d="M3.5 20v-1.5a5.5 5.5 0 0 1 11 0V20M16 5.2a3.2 3.2 0 0 1 0 6.2m1.3 3.3a5.4 5.4 0 0 1 3.2 4.9V20" />
        </svg>
      );
    case "delivery":
      return (
        <svg aria-hidden="true" className={className} viewBox="0 0 24 24" {...common}>
          <path d="M3 6h11v11H3zM14 10h4l3 3v4h-7" />
          <circle cx="7.5" cy="18" r="1.8" />
          <circle cx="17.5" cy="18" r="1.8" />
        </svg>
      );
    case "blanket":
      return (
        <svg aria-hidden="true" className={className} viewBox="0 0 24 24" {...common}>
          <path d="M5 6.5 12 3l7 3.5v11L12 21l-7-3.5v-11Z" />
          <path d="m5.5 7 6.5 3.3L18.5 7M12 10.3V20" />
        </svg>
      );
    case "snow":
      return (
        <svg aria-hidden="true" className={className} viewBox="0 0 24 24" {...common}>
          <path d="M12 3v18m-6.4-14.4 12.8 12.8m0-12.8L5.6 19.4M4 8l2.5.5L7 6m10 12 .5-2.5L20 15m-4-10 .5 2.5L19 8M5 16l2.5-.5L8 18" />
        </svg>
      );
    case "arrow":
      return (
        <svg aria-hidden="true" className={className} viewBox="0 0 20 20" {...common}>
          <path d="M3.5 10h13m-5-5 5 5-5 5" />
        </svg>
      );
    case "refresh":
      return (
        <svg aria-hidden="true" className={className} viewBox="0 0 24 24" {...common}>
          <path d="M20 7v5h-5M4.5 10a7.5 7.5 0 0 1 13-3L20 12M4 17v-5h5m10.5 2a7.5 7.5 0 0 1-13 3L4 12" />
        </svg>
      );
    case "demo":
    case "warning":
      return (
        <svg aria-hidden="true" className={className} viewBox="0 0 24 24" {...common}>
          <path d="m12 3 9 16H3l9-16Z" />
          <path d="M12 9v4m0 3h.01" />
        </svg>
      );
  }
  return null;
}

function stockKey(stock: StockRecord): string {
  return `${stock.hubId}|${stock.itemType}`;
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat().format(value);
}

function formatItem(value: string): string {
  return value
    .replace(/[-_]/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "The requested operation could not be completed.";
}

function readTemperature(value: string): number | null {
  if (value.trim() === "") {
    return null;
  }
  const temperature = Number(value);
  return Number.isFinite(temperature) && temperature >= -90 && temperature <= 60
    ? temperature
    : null;
}

function signed(value: number): string {
  return `${value > 0 ? "+" : ""}${formatNumber(value)}`;
}

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Date not provided"
    : date.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

export default App;
