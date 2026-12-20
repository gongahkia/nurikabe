import { GripVerticalIcon } from "lucide-react";
import { Button } from "@/components";
export const DragButton = () => <Button variant="ghost" size="icon" title="Move nurikabe" className="-ml-[2px] w-fit" data-tauri-drag-region><GripVerticalIcon className="h-4 w-4" /></Button>;
