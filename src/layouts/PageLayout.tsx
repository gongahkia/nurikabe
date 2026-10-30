import { Button, ScrollArea } from "@/components";
import { ArrowLeftIcon } from "lucide-react";
import { useNavigate } from "react-router-dom";

export const PageLayout = ({
  children,
  title,
  rightSlot,
  allowBackButton = false,
}: {
  children: React.ReactNode;
  title: string;
  description: string;
  rightSlot?: React.ReactNode;
  allowBackButton?: boolean;
  isMainTitle?: boolean;
}) => {
  const navigate = useNavigate();
  return (
    <div className="flex min-h-0 flex-1 flex-col pt-12" aria-label={title}>
      {(allowBackButton || rightSlot) && (
        <div className="flex items-center justify-between pb-4">
          {allowBackButton && (
            <Button size="icon" variant="ghost" title="Go back" onClick={() => navigate(-1)}>
              <ArrowLeftIcon className="size-4" />
            </Button>
          )}
          {rightSlot}
        </div>
      )}

      <ScrollArea className="min-h-0 flex-1 pr-6">
        <div className="flex flex-col gap-6 pb-12 px-1">{children}</div>
      </ScrollArea>
    </div>
  );
};
