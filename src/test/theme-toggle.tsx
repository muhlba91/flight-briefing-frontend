import type { QueryClient } from "@tanstack/react-query";

import { useOptionalTheme } from "@/lib/theme";
import { saveTheme } from "@/lib/theme-save";

// stands for the theme toggle of the app shell, which saves as the router does
export function ThemeToggle({ queryClient }: { queryClient: QueryClient }) {
  const theme = useOptionalTheme();
  return (
    <button
      type="button"
      onClick={() => {
        theme?.setPreference("dark");
        void saveTheme("dark", queryClient, false);
      }}
    >
      Toggle dark
    </button>
  );
}
