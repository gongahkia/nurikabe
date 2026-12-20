import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { useLocation, useNavigate } from "react-router-dom";
import { useMenuItems } from "@/hooks";
import { getAppVersion } from "@/lib/version";

const ROW = 38; // item height + gap, keeps the sliding highlight aligned

export const Sidebar = () => {
  const { menu } = useMenuItems();
  const navigate = useNavigate();
  const route = useLocation().pathname;
  const [version, setVersion] = useState("");
  useEffect(() => { getAppVersion().then(setVersion); }, []);
  const active = menu.findIndex((item) => route.startsWith(item.href));
  return (
    <aside className="flex w-40 sm:w-52 shrink-0 flex-col border-r bg-muted/40 pt-12 text-sm">
      <div className="flex items-baseline gap-2 px-5 pb-4">
        <span className="font-semibold text-base">nurikabe</span>
        {version && <span className="text-xs text-muted-foreground">v{version}</span>}
      </div>
      <nav aria-label="Main navigation" className="relative flex-1 px-2.5">
        {active >= 0 && (
          <span aria-hidden className="absolute left-2.5 right-2.5 top-0 h-9 rounded-md bg-muted transition-transform duration-200 ease-[cubic-bezier(.2,.8,.2,1)]"
            style={{ transform: `translateY(${active * ROW}px)` }} />
        )}
        {menu.map((item, i) => (
          <button key={item.href} onClick={() => navigate(item.href)} aria-current={i === active ? "page" : undefined}
            className={cn("relative mb-0.5 flex h-9 w-full items-center rounded-md px-3 text-left text-muted-foreground transition-colors duration-150 hover:text-foreground", i === active && "font-medium text-foreground")}>
            {item.label}
            {item.count ? <span className="ml-auto text-xs tabular-nums text-muted-foreground">{item.count}</span> : null}
          </button>
        ))}
      </nav>
    </aside>
  );
};
