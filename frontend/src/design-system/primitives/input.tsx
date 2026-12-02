import * as React from "react"
import { Input as InputPrimitive } from "@base-ui/react/input"

import { cn } from "@/shared/lib/utils"

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <InputPrimitive
      type={type}
      data-slot="input"
      className={cn(
        "h-10 w-full min-w-0 rounded-[var(--radius-control)] border border-border-default bg-surface-panel px-3 py-2 text-base text-text-primary shadow-[0_1px_1.5px_rgba(15,23,42,0.03)] transition-[color,border-color,box-shadow] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-xs file:font-medium file:text-text-primary placeholder:text-text-tertiary hover:border-border-strong read-only:bg-surface-raised read-only:text-text-secondary focus-visible:border-ring focus-visible:ring-[length:var(--focus-ring-width)] focus-visible:ring-ring/45 focus-visible:ring-offset-[length:var(--focus-ring-offset)] focus-visible:ring-offset-background disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-surface-raised disabled:text-text-disabled aria-invalid:border-destructive aria-invalid:bg-danger-surface/40 aria-invalid:ring-[length:var(--focus-ring-width)] aria-invalid:ring-destructive/20 md:h-9 md:text-[13px]",
        className
      )}
      {...props}
    />
  )
}

export { Input }
