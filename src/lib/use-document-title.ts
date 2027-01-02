import { useEffect } from "react";

const APP_NAME = "Flight Briefing";

// the title of the browser tab while a page is shown
export function useDocumentTitle(title: string | null) {
  useEffect(() => {
    document.title = title ? `${title} · ${APP_NAME}` : APP_NAME;
    return () => {
      document.title = APP_NAME;
    };
  }, [title]);
}
