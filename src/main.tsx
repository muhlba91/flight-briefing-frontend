import { CSPProvider } from "@base-ui/react/csp-provider";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { config } from "zod";

import { ReloadPrompt } from "@/components/reload-prompt";
import { Toaster } from "@/components/ui/toast";
import { configureApiClient } from "@/lib/api-client";
import { AuthProvider } from "@/lib/auth";
import { createQueryClient } from "@/lib/query";
import { ThemeProvider } from "@/lib/theme";
import { router } from "@/router";

import "@/index.css";

// zod probes for eval to compile parsers, which the CSP reports as a violation
config({ jitless: true });
configureApiClient();

const queryClient = createQueryClient();

const root = document.getElementById("root");
if (!root) {
  throw new Error("missing root element");
}

createRoot(root).render(
  <StrictMode>
    <CSPProvider disableStyleElements>
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>
          <AuthProvider
            onLogoutComplete={({ serverRevoked, isPending }) => {
              void router.navigate({
                to: "/login",
                search: serverRevoked || isPending ? undefined : { error: "logout_failed" },
                replace: true,
              });
            }}
          >
            <Toaster>
              <RouterProvider router={router} />
              <ReloadPrompt />
            </Toaster>
          </AuthProvider>
        </QueryClientProvider>
      </ThemeProvider>
    </CSPProvider>
  </StrictMode>,
);
