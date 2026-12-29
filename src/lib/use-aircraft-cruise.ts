import { useQuery } from "@tanstack/react-query";

import { cruiseOptions } from "@/lib/cruise-settings";
import { aircraftTypesQueryOptions, registrationsQueryOptions } from "@/lib/queries";

// the lists which say what an aircraft can be flown with
export function useAircraftCruise(isEnabled = true) {
  const registrationsQuery = useQuery({ ...registrationsQueryOptions, enabled: isEnabled });
  const typesQuery = useQuery({ ...aircraftTypesQueryOptions, enabled: isEnabled });

  const of = (registrationId: string | null | undefined) => {
    const registration = registrationsQuery.data?.items.find(({ id }) => id === registrationId);
    const type = typesQuery.data?.items.find(({ id }) => id === registration?.type_id);
    return { registration, type, options: cruiseOptions(type) };
  };

  return { registrationsQuery, typesQuery, of };
}
