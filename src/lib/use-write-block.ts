import { useIsSessionExpired } from "@/lib/auth";
import { useIsOffline } from "@/lib/online";

// why nothing can be sent to the server now. An expired session is named first, as it stays when the
// device is online again
export function useWriteBlock(action: string): string | null {
  const isOffline = useIsOffline();
  if (useIsSessionExpired()) {
    return `Sign in again to ${action}.`;
  }
  return isOffline ? `Reconnect to ${action}.` : null;
}
