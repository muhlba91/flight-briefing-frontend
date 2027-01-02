import { NumberField as NumberFieldPrimitive } from "@base-ui/react/number-field";
import { cn } from "cn";
import { MinusIcon, PlusIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

function NumberField({
  className,
  id,
  inputRef,
  onBlur,
  "aria-invalid": invalid,
  "aria-describedby": describedBy,
  ...props
}: NumberFieldPrimitive.Root.Props & {
  onBlur?: () => void;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
}) {
  return (
    <NumberFieldPrimitive.Root data-slot="number-field" id={id} {...props}>
      <NumberFieldPrimitive.Group className={cn("flex items-center gap-1", className)}>
        <NumberFieldPrimitive.Decrement
          render={<Button variant="outline" size="icon" className="min-h-11 min-w-11 shrink-0" />}
        >
          <MinusIcon aria-hidden="true" />
        </NumberFieldPrimitive.Decrement>
        <NumberFieldPrimitive.Input
          ref={inputRef}
          onBlur={onBlur}
          aria-invalid={invalid}
          aria-describedby={describedBy}
          render={<Input className="min-h-11 font-mono" />}
        />
        <NumberFieldPrimitive.Increment
          render={<Button variant="outline" size="icon" className="min-h-11 min-w-11 shrink-0" />}
        >
          <PlusIcon aria-hidden="true" />
        </NumberFieldPrimitive.Increment>
      </NumberFieldPrimitive.Group>
    </NumberFieldPrimitive.Root>
  );
}

export { NumberField };
