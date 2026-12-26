// Error messages which stay until they are closed, their action is tried again or the user changes,
// and other messages which the next user must not see.
import { toast } from "@/components/ui/toast";

const shown = new Set<string>();

// ids which more than one file uses
export const refreshToastId = (flightId: string) => `refresh:${flightId}`;
export const cancelToastId = (flightId: string) => `cancel:${flightId}`;
export const deleteFlightToastId = (flightId: string) => `delete-flight:${flightId}`;

export function closeErrorToast(id: string): void {
  shown.delete(id);
  toast.close(id);
}

// the message of one action replaces its earlier one instead of hiding others behind it
export function showErrorToast(id: string, title: string): void {
  toast.close(id);
  toast.add({ id, title, type: "error", timeout: 0 });
  shown.add(id);
}

// a passing message which names a profile
export function showSessionToast(title: string): void {
  shown.add(toast.add({ title }));
}

// they name flights and profiles, which the next user must not see
export function closeSessionToasts(): void {
  for (const id of shown) {
    closeErrorToast(id);
  }
}
