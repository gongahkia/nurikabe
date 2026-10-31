import { Button, DragButton } from "@/components";
export const ErrorLayout = ({ isCompact }: { isCompact?: boolean }) => (
  <div className={isCompact ? "flex h-screen w-screen items-center gap-4 border bg-background p-3" : "flex h-screen items-center justify-center bg-background p-8"}>
    <div className="space-y-4 max-w-md">
      <h1 className="text-base font-medium">Something went wrong</h1>
      {!isCompact && <p className="text-sm text-muted-foreground">Reload the app to try again.</p>}
      <Button variant="outline" onClick={() => window.location.reload()}>Reload</Button>
    </div>
    {isCompact && <DragButton />}
  </div>
);
