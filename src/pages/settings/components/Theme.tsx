import { useTheme } from "@/contexts";
import { Header, Button } from "@/components";
export const Theme = () => {
  const { theme, setTheme } = useTheme();
  return <section id="theme" className="space-y-4 border-b pb-6">
    <Header title="Appearance" description="Choose a light, dark, or system theme." isMainTitle />
    <div className="flex gap-2" role="group" aria-label="Color theme">
      {(["light", "dark", "system"] as const).map(value => <Button key={value} variant={theme === value ? "default" : "outline"} aria-pressed={theme === value} onClick={() => setTheme(value)}>{value[0].toUpperCase() + value.slice(1)}</Button>)}
    </div>
  </section>;
};
