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
  ...props
}: NumberFieldPrimitive.Root.Props & {
  onBlur?: () => void;
  "aria-invalid"?: boolean;
}) {
  return (
    <NumberFieldPrimitive.Root data-slot="number-field" id={id} {...props}>
      <NumberFieldPrimitive.Group className={cn("flex items-center gap-1", className)}>
        <NumberFieldPrimitive.Decrement render={<Button variant="outline" size="icon" />}>
          <MinusIcon aria-hidden="true" />
        </NumberFieldPrimitive.Decrement>
        <NumberFieldPrimitive.Input
          ref={inputRef}
          onBlur={onBlur}
          aria-invalid={invalid}
          render={<Input className="font-mono" />}
        />
        <NumberFieldPrimitive.Increment render={<Button variant="outline" size="icon" />}>
          <PlusIcon aria-hidden="true" />
        </NumberFieldPrimitive.Increment>
      </NumberFieldPrimitive.Group>
    </NumberFieldPrimitive.Root>
  );
}

export { NumberField };
