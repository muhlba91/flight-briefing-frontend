import {
  type UseMutationOptions,
  type UseMutationResult,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";

import { isApiErrorCode, isApiErrorStatus, isNotSentError } from "@/lib/api-client";
import { inSession, readAfterProfileSave, SessionEndedError } from "@/lib/briefing-runs";

// any other failure may have reached the server; a 404 or 409 says that the data changed on another device
function hasChangedNothing(error: Error | null): boolean {
  return (
    error instanceof SessionEndedError ||
    isNotSentError(error) ||
    [400, 401, 422].some((status) => isApiErrorStatus(error, status)) ||
    (["account_not_allowed", "csrf_rejected", "request_timeout"] as const).some((code) =>
      isApiErrorCode(error, code),
    )
  );
}

// a mutation whose answer is dropped once the session of its request has ended
export function useSessionMutation<TData, TVariables>({
  mutationFn,
  onSuccess,
  onError,
  onMutate,
  changesBriefings = false,
}: Pick<UseMutationOptions<TData, Error, TVariables>, "onSuccess" | "onError" | "onMutate"> & {
  mutationFn: (variables: TVariables) => Promise<TData>;
  // saves what a briefing is rated against: personal minima or aircraft data
  changesBriefings?: boolean;
}): UseMutationResult<TData, Error, TVariables> {
  const queryClient = useQueryClient();
  const mutation = useMutation<TData, Error, TVariables>({
    mutationFn: (variables) => inSession(mutationFn(variables)),
    onSuccess,
    onMutate,
    onError: (error, ...rest) => {
      if (!(error instanceof SessionEndedError)) {
        return onError?.(error, ...rest);
      }
    },
    onSettled: (_data, error) => {
      if (changesBriefings && !hasChangedNothing(error)) {
        void readAfterProfileSave(queryClient);
      }
    },
  });
  // the next user sees no error of a request they did not make
  return mutation.error instanceof SessionEndedError
    ? ({ ...mutation, error: null, isError: false } as UseMutationResult<TData, Error, TVariables>)
    : mutation;
}
