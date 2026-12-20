import { Sidebar } from "@/components";
import { XIcon } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { Outlet, useLocation } from "react-router-dom";
import { ErrorBoundary } from "react-error-boundary";
import { ErrorLayout } from "./ErrorLayout";

export const DashboardLayout = () => {
  const { pathname } = useLocation();
  return (
    <ErrorBoundary
      fallbackRender={() => {
        return <ErrorLayout />;
      }}
      resetKeys={["dashboard-error"]}
      onReset={() => {
        console.log("Reset");
      }}
    >
      <div className="relative flex h-screen w-screen overflow-hidden bg-background">
        {/* Draggable region */}
        <div
          className="absolute left-0 right-0 top-0 z-50 h-10 select-none"
          data-tauri-drag-region={true}
        />

        <button aria-label="Quit nurikabe" title="Quit nurikabe" onClick={() => invoke("exit_app")}
          className="absolute right-3 top-3 z-[60] grid size-9 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
          <XIcon className="size-4" />
        </button>
        {/* Sidebar */}
        <Sidebar />
        {/* Main Content */}
        <main className="flex flex-1 flex-col overflow-hidden px-8">
          <div key={pathname} className="nk-page flex min-h-0 flex-1 flex-col">{/* remount per route to replay entry */}
            <Outlet />
          </div>
        </main>
      </div>
    </ErrorBoundary>
  );
};
