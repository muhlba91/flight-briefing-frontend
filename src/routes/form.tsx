import { zodResolver } from "@hookform/resolvers/zod";
import { useLiveQuery } from "dexie-react-hooks";
import { Controller, useForm } from "react-hook-form";

import { Button } from "@/components/ui/button";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { NumberField } from "@/components/ui/number-field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { db } from "@/lib/db";
import { aerodromes, flightTypes, type Plan, planSchema } from "@/lib/plan";

export function FormPage() {
  const plans = useLiveQuery(() => db.plans.orderBy("savedAt").reverse().toArray());
  const {
    control,
    handleSubmit,
    register,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<Plan>({
    resolver: zodResolver(planSchema),
    defaultValues: { departure: "", flightType: "local", note: "" },
  });

  const save = handleSubmit(async (plan) => {
    try {
      const id = await db.plans.add({ ...plan, savedAt: new Date() });
      reset();
      const toastId = toast.add({
        title: "Saved on this device",
        actionProps: {
          children: "Undo",
          onClick: () => {
            void db.plans.delete(id);
            toast.close(toastId);
          },
        },
      });
    } catch {
      toast.add({ title: "Could not save on this device", type: "error", timeout: 0 });
    }
  });

  return (
    <>
      <form onSubmit={save} noValidate>
        <FieldGroup>
          <Field data-invalid={!!errors.departure}>
            <FieldLabel htmlFor="departure">Departure</FieldLabel>
            <Controller
              control={control}
              name="departure"
              render={({ field }) => (
                <Combobox
                  items={aerodromes}
                  value={field.value || null}
                  onValueChange={(value) => field.onChange(value ?? "")}
                >
                  <ComboboxInput
                    id="departure"
                    ref={field.ref}
                    onBlur={field.onBlur}
                    aria-invalid={!!errors.departure}
                  />
                  <ComboboxContent>
                    <ComboboxEmpty>No match</ComboboxEmpty>
                    <ComboboxList>
                      {(item: string) => (
                        <ComboboxItem key={item} value={item}>
                          {item}
                        </ComboboxItem>
                      )}
                    </ComboboxList>
                  </ComboboxContent>
                </Combobox>
              )}
            />
            <FieldError errors={[errors.departure]} />
          </Field>
          <Field>
            <FieldLabel htmlFor="flightType">Flight type</FieldLabel>
            <Controller
              control={control}
              name="flightType"
              render={({ field }) => (
                <Select items={flightTypes} value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger id="flightType" ref={field.ref} onBlur={field.onBlur}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {flightTypes.map((type) => (
                      <SelectItem key={type.value} value={type.value}>
                        {type.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </Field>
          <Field data-invalid={!!errors.fuelLiters}>
            <FieldLabel htmlFor="fuel">Fuel (liters)</FieldLabel>
            <Controller
              control={control}
              name="fuelLiters"
              render={({ field }) => (
                <NumberField
                  id="fuel"
                  min={0}
                  value={field.value ?? null}
                  onValueChange={field.onChange}
                  onBlur={field.onBlur}
                  inputRef={field.ref}
                  aria-invalid={!!errors.fuelLiters}
                />
              )}
            />
            <FieldError errors={[errors.fuelLiters]} />
          </Field>
          <Field data-invalid={!!errors.note}>
            <FieldLabel htmlFor="note">Note</FieldLabel>
            <Textarea id="note" aria-invalid={!!errors.note} {...register("note")} />
            <FieldError errors={[errors.note]} />
          </Field>
          <Button type="submit" disabled={isSubmitting}>
            Save
          </Button>
        </FieldGroup>
      </form>
      <section aria-label="Saved plans" className="flex flex-col gap-2">
        <h2 className="font-semibold">Saved plans</h2>
        {plans?.length === 0 && <p className="text-sm text-muted-foreground">None yet</p>}
        <ul className="flex flex-col gap-1 text-sm">
          {plans?.map((plan) => (
            <li key={plan.id} className="font-mono">
              {plan.departure}, {flightTypes.find((type) => type.value === plan.flightType)?.label},{" "}
              {plan.fuelLiters} l
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
