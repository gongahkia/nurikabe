import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { useCallback, useEffect } from "react";

const BAR_HEIGHT = 54, MAX_HEIGHT = 600;
const POPPER = "[data-radix-popper-content-wrapper]";
let lastHeight = 0; // shared, since the bar and system audio both size the same window

const isAnyPopoverOpen = (): boolean => document.querySelector(POPPER) !== null;

/** Answer and listening panels hug their content, also while they fade out; anything else that opens gets the full height. */
const openHeight = (): number => {
  const panels = [...document.querySelectorAll<HTMLElement>("[data-fit-panel]")];
  const onlyPanels = document.querySelectorAll(POPPER).length === panels.length;
  if (panels.length === 0 || !onlyPanels || document.querySelector("[data-needs-room]")) return MAX_HEIGHT;
  const bar = document.querySelector<HTMLElement>("[data-overlay-bar]")?.offsetHeight ?? 0; // a long status wraps and makes it taller
  return Math.min(MAX_HEIGHT, Math.max(BAR_HEIGHT, bar) + 4 + Math.max(...panels.map((p) => p.offsetHeight))); // 4 is the popover's top margin
};

const setHeight = async (height: number) => {
  lastHeight = height;
  try {
    await invoke("set_window_height", { window: getCurrentWebviewWindow(), height });
  } catch (error) {
    console.error("Failed to resize window:", error);
  }
};

export const useWindowResize = () => {
  const resizeWindow = useCallback(async (expanded: boolean) => {
    if (!expanded && isAnyPopoverOpen()) return;
    await setHeight(expanded ? openHeight() : BAR_HEIGHT);
  }, []);

  // Setup drag handling and popover monitoring
  useEffect(() => {
    let isDragging = false;

    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      const isDragRegion = target.closest('[data-tauri-drag-region="true"]');

      if (isDragRegion) {
        isDragging = true;
      }
    };

    const handleMouseUp = async () => {
      if (isDragging) {
        isDragging = false;

        setTimeout(() => {
          if (!isAnyPopoverOpen()) {
            resizeWindow(false);
          }
        }, 100);
      }
    };

    const fit = () => { // follow the open panel as its content changes
      const height = openHeight();
      if (isAnyPopoverOpen() && height !== lastHeight) void setHeight(height);
    };
    const sizes = new ResizeObserver(fit);
    const observer = new MutationObserver(() => {
      if (!isAnyPopoverOpen()) {
        resizeWindow(false);
        return;
      }
      document.querySelectorAll("[data-fit-panel]").forEach((panel) => sizes.observe(panel)); // observing twice is a no-op
      fit();
    });

    // Observe the body for changes to detect popover open/close
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-state"],
    });

    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("mouseup", handleMouseUp);

    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("mouseup", handleMouseUp);
      observer.disconnect();
      sizes.disconnect();
    };
  }, [resizeWindow]);

  return { resizeWindow };
};

interface UseWindowFocusOptions {
  onFocusLost?: () => void;
  onFocusGained?: () => void;
}

export const useWindowFocus = ({
  onFocusLost,
  onFocusGained,
}: UseWindowFocusOptions = {}) => {
  const handleFocusChange = useCallback(
    async (focused: boolean) => {
      if (focused && onFocusGained) {
        onFocusGained();
      } else if (!focused && onFocusLost) {
        onFocusLost();
      }
    },
    [onFocusLost, onFocusGained]
  );

  useEffect(() => {
    let unlisten: (() => void) | null = null;

    const setupFocusListener = async () => {
      try {
        const window = getCurrentWebviewWindow();

        // Listen to focus change events
        unlisten = await window.onFocusChanged(({ payload: focused }) => {
          handleFocusChange(focused);
        });
      } catch (error) {
        console.error("Failed to setup focus listener:", error);
      }
    };

    setupFocusListener();

    // Cleanup
    return () => {
      if (unlisten) {
        unlisten();
      }
    };
  }, [handleFocusChange]);
};
