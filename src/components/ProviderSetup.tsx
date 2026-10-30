import { Button } from "@/components";
import { invoke } from "@tauri-apps/api/core";
export const ProviderSetup = ({ setState, buttonClassName = "" }: { setState?: React.Dispatch<React.SetStateAction<boolean>>; buttonText?: string; buttonClassName?: string }) => <Button className={buttonClassName} onClick={async () => { await invoke("open_dashboard"); setState?.(false); }}>Open setup</Button>;
