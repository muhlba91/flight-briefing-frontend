import { useRegisterSW } from "virtual:pwa-register/react";
import { useEffect } from "react";

import { toast } from "@/components/ui/toast";

const updateInterval = 60 * 60 * 1000;

type Update = (reloadPage?: boolean) => Promise<void>;

async function reload(updateServiceWorker: Update) {
  const registration = await navigator.serviceWorker.getRegistration().catch(() => undefined);
  // without a waiting worker, for example after another tab took the update, nothing would reload
  if (registration?.waiting) await updateServiceWorker(true);
  else window.location.reload();
}

export function ReloadPrompt() {
  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW();

  // the browser looks for a new version on navigation only, which an open app rarely does
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const check = () => {
      if (document.visibilityState !== "visible") return;
      navigator.serviceWorker
        .getRegistration()
        .then((registration) => registration?.update())
        // offline or server down: the next check tries again
        .catch(() => undefined);
    };
    const timer = setInterval(check, updateInterval);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);

  useEffect(() => {
    if (needRefresh) {
      toast.add({
        id: "reload",
        title: "New version available",
        timeout: 0,
        actionProps: { children: "Reload", onClick: () => void reload(updateServiceWorker) },
      });
    }
  }, [needRefresh, updateServiceWorker]);

  return null;
}
