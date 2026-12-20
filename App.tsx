import { Outlet, RouterProvider, createBrowserRouter, useMatches } from "react-router";
import { cn } from "./lib/utils";
import { AiKeyGate } from "./components/AiKey";
import { ThemeToggle } from "./components/ThemeToggle";
import { AnswersPage } from "./pages/AnswersPage";
import { ApplyPage } from "./pages/ApplyPage";
import { EditProfilePage } from "./pages/EditProfilePage";
import { JobPage } from "./pages/JobPage";
import { NewProfilePage } from "./pages/NewProfilePage";
import { ProfilePage } from "./pages/ProfilePage";
import { ProfilesPage } from "./pages/ProfilesPage";

/** Pages laid out in two columns take a wider page. */
const wide = { handle: { wide: true } };

function Layout() {
  const isWide = useMatches().some((m) => (m.handle as { wide?: boolean } | undefined)?.wide);
  return (
    <>
      <div className="fixed top-3 right-3">
        <ThemeToggle />
      </div>
      <main className={cn("mx-auto p-8", isWide ? "max-w-6xl" : "max-w-3xl")}>
        <AiKeyGate>
          <Outlet />
        </AiKeyGate>
      </main>
    </>
  );
}

// A data router, so a form with unsaved changes can ask before the page changes.
const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      { path: "/", element: <ProfilesPage /> },
      { path: "/profiles/new", element: <NewProfilePage />, ...wide },
      { path: "/profiles/:id", element: <ProfilePage />, ...wide },
      { path: "/profiles/:id/edit", element: <EditProfilePage />, ...wide },
      { path: "/answers", element: <AnswersPage /> },
      { path: "/apply/job", element: <JobPage /> },
      { path: "/apply", element: <ApplyPage /> },
    ],
  },
]);

export function App() {
  return <RouterProvider router={router} />;
}
