import { useEffect, useState } from "react";

type ApiHealth = {
  status: string;
};

type HealthState =
  | { kind: "checking" }
  | { kind: "online"; message: string }
  | { kind: "offline"; message: string };

const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/$/, "");

function App() {
  const [health, setHealth] = useState<HealthState>({ kind: "checking" });

  useEffect(() => {
    const controller = new AbortController();

    async function checkApi() {
      try {
        const response = await fetch(`${apiBaseUrl}/health`, {
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new Error(`Health check returned HTTP ${response.status}`);
        }

        const result = (await response.json()) as ApiHealth;
        if (result.status !== "ok") {
          throw new Error("Health check returned an unexpected status");
        }

        setHealth({ kind: "online", message: "API connected" });
      } catch (error) {
        if (controller.signal.aborted) {
          return;
        }
        setHealth({
          kind: "offline",
          message:
            error instanceof Error ? "API unavailable" : "Health check failed",
        });
      }
    }

    void checkApi();
    return () => controller.abort();
  }, []);

  const isOnline = health.kind === "online";

  return (
    <main className="min-h-screen bg-oat text-slate-900">
      <header className="border-b border-stone-200/80 bg-white/80">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-5 py-5 sm:px-8">
          <a className="flex items-center gap-3" href="/" aria-label="Blanket Run home">
            <span className="grid h-10 w-10 place-items-center rounded-2xl bg-pine-800 text-white">
              <BlanketMark />
            </span>
            <span>
              <span className="block text-base font-semibold tracking-tight text-pine-900">
                Blanket Run
              </span>
              <span className="block text-xs text-slate-500">
                Winter relief, together
              </span>
            </span>
          </a>
          <div
            aria-live="polite"
            className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium ${
              isOnline
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-stone-200 bg-white text-slate-600"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                isOnline
                  ? "bg-emerald-500"
                  : health.kind === "checking"
                    ? "animate-pulse bg-amber-400"
                    : "bg-slate-400"
              }`}
            />
            {health.kind === "checking" ? "Checking connection" : health.message}
          </div>
        </div>
      </header>

      <section className="mx-auto grid max-w-7xl gap-12 px-5 pb-20 pt-12 sm:px-8 sm:pt-20 lg:grid-cols-[1.05fr_0.95fr] lg:items-center lg:gap-16 lg:pb-28">
        <div className="max-w-2xl">
          <p className="mb-5 inline-flex items-center gap-2 text-sm font-semibold text-pine-700">
            <span className="h-px w-7 bg-pine-700" />
            A warmer way to work together
          </p>
          <h1 className="text-4xl font-semibold leading-[1.1] tracking-tight text-pine-900 sm:text-6xl">
            Every warm hand
            <br className="hidden sm:block" /> makes a difference.
          </h1>
          <p className="mt-6 max-w-xl text-base leading-7 text-slate-600 sm:text-lg sm:leading-8">
            A shared place for communities to bring winter essentials where
            they’re needed most. We’re building the tools to make every
            contribution count.
          </p>
          <div className="mt-9 flex flex-wrap items-center gap-4">
            <a
              className="inline-flex items-center gap-2 rounded-xl bg-pine-800 px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-pine-900 focus:outline-none focus:ring-2 focus:ring-pine-700 focus:ring-offset-2"
              href="#workspace"
            >
              Explore the workspace <ArrowRight />
            </a>
            <span className="text-sm text-slate-500">
              Community care starts here
            </span>
          </div>
        </div>

        <div
          id="workspace"
          className="relative overflow-hidden rounded-[2rem] border border-pine-100 bg-white p-7 shadow-card sm:p-10"
        >
          <div
            aria-hidden="true"
            className="absolute -right-20 -top-24 h-64 w-64 rounded-full bg-pine-50"
          />
          <div className="relative">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-slate-500">
                  Your coordination space
                </p>
                <h2 className="mt-2 text-2xl font-semibold tracking-tight text-pine-900">
                  Ready for what’s next
                </h2>
              </div>
              <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-pine-50 text-pine-800">
                <SnowflakeMark />
              </span>
            </div>
            <div className="my-8 h-px bg-stone-100" />
            <ul className="space-y-5">
              <WorkspaceStep number="01" title="Listen to local needs" />
              <WorkspaceStep number="02" title="Bring resources together" />
              <WorkspaceStep number="03" title="Get help where it matters" />
            </ul>
            <div className="mt-9 rounded-2xl bg-pine-50/80 px-5 py-4">
              <p className="text-sm font-semibold text-pine-900">
                A foundation for community-led relief
              </p>
              <p className="mt-1 text-sm leading-6 text-slate-600">
                The coordination tools are being prepared. This starter
                workspace is connected to the service health check.
              </p>
            </div>
          </div>
        </div>
      </section>

      <footer className="border-t border-stone-200/80">
        <div className="mx-auto flex max-w-7xl flex-col gap-2 px-5 py-6 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between sm:px-8">
          <span>Blanket Run · Community care, coordinated.</span>
          <span>Block 0 · Project foundation</span>
        </div>
      </footer>
    </main>
  );
}

function WorkspaceStep({ number, title }: { number: string; title: string }) {
  return (
    <li className="flex items-center gap-4">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-stone-200 bg-white text-xs font-semibold text-pine-700">
        {number}
      </span>
      <span className="text-sm font-medium text-slate-700">{title}</span>
    </li>
  );
}

function BlanketMark() {
  return (
    <svg
      aria-hidden="true"
      className="h-6 w-6"
      fill="none"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth="1.7"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M5 6.5 12 3l7 3.5v11L12 21l-7-3.5v-11Z"
      />
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="m5.5 7 6.5 3.3L18.5 7M12 10.3V20"
      />
    </svg>
  );
}

function ArrowRight() {
  return (
    <svg
      aria-hidden="true"
      className="h-4 w-4"
      fill="none"
      viewBox="0 0 20 20"
      stroke="currentColor"
      strokeWidth="1.8"
    >
      <path strokeLinecap="round" strokeLinejoin="round" d="M4 10h12m-5-5 5 5-5 5" />
    </svg>
  );
}

function SnowflakeMark() {
  return (
    <svg
      aria-hidden="true"
      className="h-6 w-6"
      fill="none"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth="1.6"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M12 3v18m-6.36-14.36 12.72 12.72M5.64 17.64 18.36 4.92M4 8l2.5.5.5-2.5M17 18l.5-2.5L20 15m-4-10 .5 2.5L19 8M5 16l2.5-.5L8 18"
      />
    </svg>
  );
}

export default App;
