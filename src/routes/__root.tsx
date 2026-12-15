import { WebPushBridge } from "@/components/WebPushSettings";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Navigate,
  Link,
  createRootRouteWithContext,
  useRouter,
  useLocation,
  HeadContent,
  Scripts,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { FarmProvider, useFarm } from "@/lib/farm-data";
import { LoginScreen } from "@/components/LoginScreen";
import { AppShell } from "@/components/AppShell";
import { Toaster } from "@/components/ui/sonner";
import { CustomerShell } from "@/components/CustomerShell";
import { customerRouteAllowed } from "@/lib/account-access";
import { NativeBridge } from "@/lib/native";
import { AppOpening } from "@/components/AppOpening";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          This page didn't load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Something went wrong on our end. You can try refreshing or head back home.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Try again
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { name: "theme-color", content: "#c7162d" },
      { title: "STAR GOATS FARM — Animal care management" },
      { name: "description", content: "Track animals, customers, care charges and vaccines on your farm." },
      { property: "og:title", content: "STAR GOATS FARM — Animal care management" },
      { property: "og:description", content: "Track animals, customers, care charges and vaccines on your farm." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      { rel: "stylesheet", href: "https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,500;9..144,600;9..144,700&family=Figtree:wght@400;500;600;700&display=swap" },
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "apple-touch-icon", href: "/branding/pwa-180.png" },
      { rel: "icon", href: "/favicon.png", type: "image/png" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();

  return (
    <QueryClientProvider client={queryClient}>
      <FarmProvider>
        <NativeBridge />
        <WebPushBridge />
        <AppOpening />
        <AuthGate />

        <Toaster position="top-center" />
      </FarmProvider>
    </QueryClientProvider>
  );
}

function AuthGate() {
  const path = useLocation({ select: (l) => l.pathname });
  const { session, authReady, authError, retryAuth, retryAccount, role, roleReady, roleError } = useFarm();
  if (authError) return <div role="alert" className="space-y-4 p-8 text-center"><p>{authError}</p><button className="rounded-xl border px-4 py-3 font-semibold" onClick={retryAuth}>Retry session</button></div>;
  if (!authReady) return <div className="grid min-h-screen place-items-center text-muted-foreground">Loading…</div>;
  if (!session) return ["/about", "/privacy-policy", "/terms-conditions"].includes(path) ? <div className="mx-auto max-w-2xl px-5 py-6"><Outlet /></div> : <LoginScreen />;
  if (!roleReady) return <div className="grid min-h-screen place-items-center text-muted-foreground">Loading account…</div>;
  if (roleError || !role) return <div role="alert" className="p-8 text-center text-destructive"><p>{roleError || "Account permissions unavailable"}</p><button className="mt-4 rounded-xl border px-4 py-3 font-semibold" onClick={retryAccount}>Retry account</button></div>;
  if (role === "customer") {
    if (path !== "/admin" && !customerRouteAllowed(path)) return <Navigate to="/my-animals" replace />;
    return <CustomerShell><Outlet /></CustomerShell>;
  }
  if (path === "/my-animals") return <Navigate to="/" replace />;
  return (
    <AppShell>
      <Outlet />
    </AppShell>
  );
}
