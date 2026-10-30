import { cn } from "@/lib/utils";
import { useLocation, useNavigate } from "react-router-dom";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useMenuItems, useVersion } from "@/hooks";

export const Sidebar = () => {
  const { version } = useVersion();
  const { menu, footerLinks, footerItems } = useMenuItems();
  const navigate = useNavigate();
  const route = useLocation().pathname;
  return (
    <aside className="flex w-48 shrink-0 flex-col border-r bg-background pt-12 text-sm">
      <nav aria-label="Main navigation" className="flex-1 px-3 py-2 space-y-1">
        {menu.map(item => <button key={item.href} onClick={() => navigate(item.href)} aria-current={route.startsWith(item.href) ? "page" : undefined}
          className={cn("flex min-h-10 w-full items-center border-l-2 border-transparent px-3 text-left hover:bg-muted", route.startsWith(item.href) && "border-foreground bg-muted font-medium")}>
          {item.label}{item.count ? <span className="ml-auto tabular-nums">{item.count}</span> : null}
        </button>)}
      </nav>
      <div className="space-y-1 border-t px-6 py-4 text-xs text-muted-foreground">
        {footerLinks.map(item => <button key={item.link} className="block py-2 hover:text-foreground" onClick={() => openUrl(item.link)}>GitHub</button>)}
        {footerItems.map(item => <button key={item.label} className="block py-2 hover:text-foreground" onClick={item.action}>{item.label}</button>)}
        <p className="pt-2 tabular-nums">{version ? `v${version}` : ""}</p>
      </div>
    </aside>
  );
};
