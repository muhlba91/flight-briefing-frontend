import {
  type UseMutationOptions,
  type UseMutationResult,
  useMutation,
} from "@tanstack/react-query";

import { inSession, SessionEndedError } from "@/lib/briefing-runs";

// a mutation whose answer is dropped once the session of its request has ended
export function useSessionMutation<TData, TVariables>({
  mutationFn,
  onSuccess,
  onError,
}: Pick<UseMutationOptions<TData, Error, TVariables>, "onSuccess" | "onError"> & {
  mutationFn: (variables: TVariables) => Promise<TData>;
}): UseMutationResult<TData, Error, TVariables> {
  const mutation = useMutation<TData, Error, TVariables>({
    mutationFn: (variables) => inSession(mutationFn(variables)),
    onSuccess,
    onError: (error, ...rest) => {
      if (!(error instanceof SessionEndedError)) {
        return onError?.(error, ...rest);
      }
    },
  });
  // the next user sees no error of a request they did not make
  return mutation.error instanceof SessionEndedError
    ? ({ ...mutation, error: null, isError: false } as UseMutationResult<TData, Error, TVariables>)
    : mutation;
}
