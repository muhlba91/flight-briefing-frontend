import { CSPProvider } from "@base-ui/react/csp-provider";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { config } from "zod";

import { ReloadPrompt } from "@/components/reload-prompt";
import { Toaster } from "@/components/ui/toast";
import { router } from "@/router";

import "@/index.css";

// zod probes for eval to compile parsers, which the CSP reports as a violation
config({ jitless: true });

const root = document.getElementById("root");
if (!root) {
  throw new Error("missing root element");
}

createRoot(root).render(
  <StrictMode>
    <CSPProvider disableStyleElements>
      <Toaster>
        <RouterProvider router={router} />
        <ReloadPrompt />
      </Toaster>
    </CSPProvider>
  </StrictMode>,
);
