import "@fontsource-variable/inter/wght.css";
import "@fontsource/jetbrains-mono/latin-400.css";
import "@fontsource/jetbrains-mono/latin-500.css";
import "./styles/index.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "react-router-dom";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { ToastProvider } from "./components/Toast";
import { router } from "./router";
import { WalletProvider } from "./state/wallet";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 2, staleTime: 10_000, refetchOnWindowFocus: true },
  },
});

const container = document.getElementById("root");
if (!container) throw new Error("Folio could not start: #root is missing from index.html.");

createRoot(container).render(
  <StrictMode>
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <WalletProvider>
          <ToastProvider>
            <RouterProvider router={router} />
          </ToastProvider>
        </WalletProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  </StrictMode>,
);
