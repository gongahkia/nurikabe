import { Button, ScrollArea } from "@/components";
import { ArrowLeftIcon } from "lucide-react";
import { useNavigate } from "react-router-dom";

export const PageLayout = ({
  children,
  title,
  description,
  rightSlot,
  allowBackButton = false,
}: {
  children: React.ReactNode;
  title: string;
  description?: string;
  rightSlot?: React.ReactNode;
  allowBackButton?: boolean;
  isMainTitle?: boolean;
}) => {
  const navigate = useNavigate();
  return (
    <div className="flex min-h-0 flex-1 flex-col pt-12" aria-label={title}>
      <header className="flex items-start gap-3 pb-6 pr-12">
        {allowBackButton && (
          <Button size="icon" variant="ghost" title="Go back" onClick={() => navigate(-1)}>
            <ArrowLeftIcon className="size-4" />
          </Button>
        )}
        <div className="flex-1 min-w-0">
          <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
          {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
        </div>
        {rightSlot}
      </header>
      <ScrollArea className="min-h-0 flex-1 pr-6">
        <div className="flex flex-col gap-6 pb-12 px-1">{children}</div>
      </ScrollArea>
    </div>
  );
};
