export const CSRF_HEADER_NAME = "X-CSRF-Token";

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function isMutatingMethod(method: string | undefined): boolean {
  if (!method) {
    return false;
  }
  return MUTATING_METHODS.has(method.toUpperCase());
}
