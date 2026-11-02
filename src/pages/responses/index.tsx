import { RequestLimits } from "./components/RequestLimits";
import {
  ResponseLength,
  LanguageSelector,
  AutoScrollToggle,
} from "./components";
import { PageLayout } from "@/layouts";
import { useApp } from "@/contexts";

const Responses = () => {
  const { localFeaturesEnabled } = useApp();

  return (
    <PageLayout
      title="Response Settings"
      description="Customize how AI generates and displays responses"
    >
      {!localFeaturesEnabled && (
        <div className="p-4 bg-primary/10 border border-primary/20 rounded-none">
          <p className="text-[10px] lg:text-sm text-foreground font-medium mb-2">
            Premium Features
          </p>
          <p className="text-[10px] lg:text-sm text-muted-foreground">
            Response customization features (Response Length, Language
            Selection, and Auto-Scroll Control) require an active license to
            use.
          </p>
        </div>
      )}

      {/* Response Length */}
      <ResponseLength />

      {/* Language Selector */}
      <LanguageSelector />

      {/* Auto-Scroll Toggle */}
      <AutoScrollToggle />
      <RequestLimits />
    </PageLayout>
  );
};

export default Responses;
