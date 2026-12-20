import { useSearchParams } from "react-router-dom";
import { Theme, AlwaysOnTopToggle, AppIconToggle, AutostartToggle } from "./components";
import { ResponseLength, LanguageSelector, AutoScrollToggle } from "@/pages/responses/components";
import { RequestLimits } from "@/pages/responses/components/RequestLimits";
import { ScreenshotConfigs } from "@/pages/screenshot/components";
import { AudioSelection } from "@/pages/audio/components";
import { CursorSelection, ShortcutManager } from "@/pages/shortcuts/components";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { useSettings } from "@/hooks";
import { PageLayout } from "@/layouts";
import { getPlatform } from "@/lib";

const TABS = ["general", "responses", "capture", "shortcuts"] as const;

const Settings = () => {
  const settings = useSettings();
  const linux = getPlatform() === "linux";
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((t) => t === params.get("tab")) ?? "general";
  return (
    <PageLayout title="Settings" description="How nurikabe looks, answers, captures and responds to keys.">
      <Tabs value={tab} onValueChange={(t) => setParams({ tab: t }, { replace: true })} className="gap-6">
        <TabsList className="h-10 rounded-lg">
          {TABS.map((t) => <TabsTrigger key={t} value={t} className="px-4 capitalize">{t}</TabsTrigger>)}
        </TabsList>
        <TabsContent value="general" className="flex flex-col gap-6">
          <Theme />
          <AutostartToggle />
          <AlwaysOnTopToggle />
          {!linux && <AppIconToggle />}{/* dock/taskbar icon hiding is a no-op on Linux */}
        </TabsContent>
        <TabsContent value="responses" className="flex flex-col gap-6">
          <ResponseLength />
          <LanguageSelector />
          <AutoScrollToggle />
          <RequestLimits />
        </TabsContent>
        <TabsContent value="capture" className="flex flex-col gap-6">
          <ScreenshotConfigs {...settings} />
          <AudioSelection />
          <p className="text-xs text-muted-foreground">If a device fails, nurikabe falls back to the system default.</p>
        </TabsContent>
        <TabsContent value="shortcuts" className="flex flex-col gap-6">
          {!linux && <CursorSelection />}{/* invisible cursor unsupported on Linux */}
          <ShortcutManager />
        </TabsContent>
      </Tabs>
    </PageLayout>
  );
};

export default Settings;
