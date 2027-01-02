import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { cn } from "cn";
import { XIcon } from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "area[href]",
  "button:not([disabled])",
  'input:not([disabled]):not([type="hidden"])',
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
  "summary",
].join(", ");

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) =>
      !element.hidden &&
      element.getAttribute("aria-hidden") !== "true" &&
      element.tabIndex >= 0 &&
      element.closest('[hidden], [aria-hidden="true"]') === null,
  );
}

const POPUP_SELECTOR =
  '[data-slot="dialog-content"], [data-slot="sheet-content"], [data-slot="drawer-popup"]';

function trapFocusEvent(event: KeyboardEvent, container: HTMLElement): void {
  if (event.key !== "Tab" || container.hidden || container.hasAttribute("data-closed")) {
    return;
  }
  const active = document.activeElement;
  if (active instanceof Element) {
    const activePopup = active.closest(POPUP_SELECTOR);
    if (activePopup && activePopup !== container) {
      return;
    }
  }

  const focusables = getFocusableElements(container);
  if (focusables.length === 0) {
    event.preventDefault();
    container.focus();
    return;
  }

  const first = focusables[0];
  const last = focusables[focusables.length - 1];

  if (event.shiftKey) {
    if (!container.contains(active) || active === container || active === first) {
      event.preventDefault();
      last.focus();
    }
    return;
  }

  if (!container.contains(active) || active === container || active === last) {
    event.preventDefault();
    first.focus();
  }
}

function usePopupFocusTrap(): (node: HTMLDivElement | null) => void {
  const [container, setContainer] = React.useState<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (!container) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      trapFocusEvent(event, container);
    };
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [container]);

  return setContainer;
}

function useMergedRef<T>(
  first: React.Ref<T> | undefined,
  second: React.Ref<T> | undefined,
): React.RefCallback<T> {
  return React.useCallback(
    (node: T | null) => {
      for (const ref of [first, second]) {
        if (!ref) {
          continue;
        }
        if (typeof ref === "function") {
          ref(node);
        } else {
          (ref as React.MutableRefObject<T | null>).current = node;
        }
      }
    },
    [first, second],
  );
}

// what cannot keep the focus, even while the document still names it as focused
function isUnfocusable(element: Element): boolean {
  return element.matches(":disabled") || element.closest("[hidden]") !== null;
}

// a pending request disables, hides or removes what has the focus, which then falls to the page. The popup
// takes it, so that it stays in the dialog
function useHeldFocus(): (node: HTMLDivElement | null) => void {
  const [container, setContainer] = React.useState<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (!container) {
      return;
    }
    let last = container.contains(document.activeElement) ? document.activeElement : null;
    const handleFocus = (event: FocusEvent) => {
      last = event.target as Element;
    };
    const observer = new MutationObserver(() => {
      // a closing dialog gives the focus back to the page
      if (!last || container.hasAttribute("data-closed")) {
        return;
      }
      const active = document.activeElement;
      const isStuck = active !== null && container.contains(active) && isUnfocusable(active);
      // elsewhere it was moved on purpose, as into the list of a select
      const isDropped =
        (active === null || active === document.body) &&
        (!container.contains(last) || isUnfocusable(last));
      if (isStuck || isDropped) {
        container.focus({ preventScroll: true });
      }
    });
    container.addEventListener("focusin", handleFocus);
    observer.observe(container, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["disabled", "hidden"],
    });
    return () => {
      container.removeEventListener("focusin", handleFocus);
      observer.disconnect();
    };
  }, [container]);

  return setContainer;
}

const DialogOpenContext = React.createContext<boolean | undefined>(undefined);

function Dialog({ open, ...props }: DialogPrimitive.Root.Props) {
  return (
    <DialogOpenContext.Provider value={open}>
      <DialogPrimitive.Root data-slot="dialog" open={open} {...props} />
    </DialogOpenContext.Provider>
  );
}

function DialogPortal({ ...props }: DialogPrimitive.Portal.Props) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
}

function DialogOverlay({ className, ...props }: DialogPrimitive.Backdrop.Props) {
  return (
    <DialogPrimitive.Backdrop
      data-slot="dialog-overlay"
      className={cn(
        "fixed inset-0 isolate z-50 bg-black/10 duration-100 supports-backdrop-filter:backdrop-blur-xs data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
        className,
      )}
      {...props}
    />
  );
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  initialFocus,
  ref,
  ...props
}: DialogPrimitive.Popup.Props & {
  showCloseButton?: boolean;
}) {
  const isOpen = React.useContext(DialogOpenContext);
  const trapRef = usePopupFocusTrap();
  const contentRef = React.useRef<HTMLDivElement | null>(null);
  const innerRef = useMergedRef(contentRef, ref);
  const heldRef = useHeldFocus();
  const trappedRef = useMergedRef(trapRef, heldRef);
  const popupRef = useMergedRef(trappedRef, innerRef);

  const resolvedInitialFocus: DialogPrimitive.Popup.Props["initialFocus"] =
    initialFocus ??
    ((interactionType) => {
      const node = contentRef.current;
      if (node?.contains(document.activeElement)) {
        return false;
      }
      return interactionType === "touch" ? node : true;
    });

  React.useLayoutEffect(() => {
    if (isOpen === false) {
      return;
    }
    const node = contentRef.current;
    if (!node) {
      return;
    }
    node.scrollTop = 0;
    for (const scrollable of node.querySelectorAll<HTMLElement>('[data-slot="dialog-body"]')) {
      scrollable.scrollTop = 0;
    }
  }, [isOpen]);

  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Popup
        ref={popupRef}
        data-slot="dialog-content"
        initialFocus={resolvedInitialFocus}
        className={cn(
          "fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl bg-popover p-0 text-sm text-popover-foreground ring-1 ring-foreground/10 duration-100 outline-none has-[[data-slot=dialog-error]]:overflow-y-auto sm:max-w-sm data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
          className,
        )}
        {...props}
      >
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            render={
              <Button variant="ghost" className="absolute top-1 right-1 size-11" size="icon-sm" />
            }
          >
            <XIcon />
            <span className="sr-only">Close</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Popup>
    </DialogPortal>
  );
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex shrink-0 flex-col gap-2 px-4 py-4 pr-13", className)}
      {...props}
    />
  );
}

function DialogBody({ className, ref, ...props }: React.ComponentProps<"div">) {
  const isOpen = React.useContext(DialogOpenContext);
  const bodyRef = React.useRef<HTMLDivElement | null>(null);
  const mergedRef = useMergedRef(bodyRef, ref);

  React.useLayoutEffect(() => {
    if (isOpen !== false && bodyRef.current) {
      bodyRef.current.scrollTop = 0;
    }
  }, [isOpen]);

  return (
    <div
      ref={mergedRef}
      data-slot="dialog-body"
      className={cn(
        "min-h-0 flex-1 overflow-y-auto overscroll-contain border-t border-border/60 px-4 py-4 has-[~[data-slot=dialog-error]]:min-h-28",
        className,
      )}
      {...props}
    />
  );
}

// stands between body and footer, so that a refusal is in view however far the body is scrolled. On a
// short screen the body keeps room for a field, and the whole dialog scrolls
function DialogError({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div data-slot="dialog-error" className="shrink-0 border-t border-border/60 px-4 py-2.5">
      <div
        role="alert"
        className={cn(
          "flex max-h-[min(13rem,25dvh)] flex-col gap-2 overflow-y-auto rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive",
          className,
        )}
        {...props}
      />
    </div>
  );
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean;
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "flex shrink-0 flex-col-reverse gap-2 rounded-b-xl border-t bg-muted/50 px-4 py-3 sm:flex-row sm:justify-end",
        className,
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close render={<Button variant="outline" />}>Close</DialogPrimitive.Close>
      )}
    </div>
  );
}

function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("text-base leading-snug font-medium wrap-anywhere", className)}
      {...props}
    />
  );
}

function DialogDescription({ className, ...props }: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(
        "text-sm wrap-anywhere text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
        className,
      )}
      {...props}
    />
  );
}

export {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogError,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  useMergedRef,
  usePopupFocusTrap,
};
