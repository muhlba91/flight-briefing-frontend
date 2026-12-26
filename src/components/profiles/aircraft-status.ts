import type { AircraftTypeDetail, RegistrationDetail } from "@/api";

export type ConfirmTarget =
  { kind: "type"; item: AircraftTypeDetail } | { kind: "registration"; item: RegistrationDetail };

export type DeleteTarget =
  { kind: "type"; item: AircraftTypeDetail } | { kind: "registration"; item: RegistrationDetail };

export function isRevisionUnverified(status: string | null | undefined): boolean {
  return status !== "confirmed";
}

export function isTypeUnverified(type: AircraftTypeDetail | undefined): boolean {
  return !type || isRevisionUnverified(type.current_revision.status);
}

export function isRegistrationEffectiveUnverified(
  reg: RegistrationDetail,
  typeById: ReadonlyMap<string, AircraftTypeDetail>,
): boolean {
  return (
    isRevisionUnverified(reg.current_revision.status) || isTypeUnverified(typeById.get(reg.type_id))
  );
}
