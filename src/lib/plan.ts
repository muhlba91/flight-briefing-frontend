import { z } from "zod";

// invented entries, not real aerodromes
export const aerodromes = ["Alpha Field", "Bravo Field", "Charlie Field"];

export const flightTypes = [
  { value: "local", label: "Local" },
  { value: "cross-country", label: "Cross country" },
] as const;

export const planSchema = z.object({
  departure: z.string({ error: "select a departure" }).min(1, { error: "select a departure" }),
  flightType: z.enum(flightTypes.map((type) => type.value)),
  fuelLiters: z
    .number({ error: "enter the fuel in liters" })
    .int({ error: "enter whole liters" })
    .positive({ error: "enter more than 0 liters" }),
  note: z.string().max(200, { error: "use at most 200 characters" }),
});

export type Plan = z.infer<typeof planSchema>;
