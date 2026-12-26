import { isReadAgain } from "@/lib/api-client";
import { useIsSessionExpired } from "@/lib/auth";
import { useLoadError } from "@/lib/use-load-error";

// what a page says of a failed read: nothing while a 401 is read again, so that it shows as loading
export function useShownLoadError(query: Parameters<typeof useLoadError>[0]): unknown {
  const error = useLoadError(query);
  const isSessionExpired = useIsSessionExpired();
  return isReadAgain(error, !isSessionExpired && query.isFetching) ? null : error;
}
