import { lazy } from "react";
import { createBrowserRouter, isRouteErrorResponse, useRouteError } from "react-router-dom";
import { CrashScreen } from "./components/ErrorBoundary";
import { Layout } from "./components/Layout";
import { Home } from "./pages/Home";
import { NotFound } from "./pages/NotFound";

const Explore = lazy(() => import("./pages/Explore"));
const ListingPage = lazy(() => import("./pages/Listing"));
const Library = lazy(() => import("./pages/Library"));
const Viewer = lazy(() => import("./pages/Viewer"));
const Sell = lazy(() => import("./pages/Sell"));
const Dashboard = lazy(() => import("./pages/Dashboard"));
const Send = lazy(() => import("./pages/Send"));
const Inbox = lazy(() => import("./pages/Inbox"));
const Account = lazy(() => import("./pages/Account"));
const Verify = lazy(() => import("./pages/Verify"));
const InspectIndex = lazy(() => import("./pages/InspectIndex"));
const Inspect = lazy(() => import("./pages/Inspect"));
const Arbiter = lazy(() => import("./pages/Arbiter"));
const HowItWorks = lazy(() => import("./pages/HowItWorks"));
const Status = lazy(() => import("./pages/Status"));

/** Route-level errors (thrown in render or by a loader): never a blank page. */
function RouteError() {
  const error = useRouteError();
  const message = isRouteErrorResponse(error) ? `${error.status} ${error.statusText}` : error instanceof Error ? error.message : String(error);
  return <CrashScreen message={message} />;
}

export const router = createBrowserRouter([
  {
    element: <Layout />,
    errorElement: <RouteError />,
    children: [
      {
        // Errors inside a page render within the layout, so navigation stays usable.
        errorElement: <RouteError />,
        children: [
          { path: "/", element: <Home /> },
          { path: "/explore", element: <Explore /> },
          { path: "/l/:id", element: <ListingPage /> },
          { path: "/library", element: <Library /> },
          { path: "/view/:purchaseId", element: <Viewer /> },
          { path: "/sell", element: <Sell /> },
          { path: "/dashboard", element: <Dashboard /> },
          { path: "/send", element: <Send /> },
          { path: "/inbox", element: <Inbox /> },
          { path: "/account", element: <Account /> },
          { path: "/verify", element: <Verify /> },
          { path: "/inspect", element: <InspectIndex /> },
          { path: "/inspect/:listingId", element: <Inspect /> },
          { path: "/arbiter", element: <Arbiter /> },
          { path: "/how-it-works", element: <HowItWorks /> },
          { path: "/status", element: <Status /> },
          { path: "*", element: <NotFound /> },
        ],
      },
    ],
  },
]);
