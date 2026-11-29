import * as React from "react"

import { cn } from "@/shared/lib/utils"

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "min-h-24 w-full min-w-0 resize-y rounded-[var(--radius-control)] border border-border-default bg-surface-panel px-3 py-2.5 text-base leading-relaxed text-text-primary transition-[color,border-color,box-shadow] duration-150 outline-none placeholder:text-text-tertiary hover:border-border-strong read-only:bg-surface-raised read-only:text-text-secondary focus-visible:border-ring focus-visible:ring-[length:var(--focus-ring-width)] focus-visible:ring-ring/50 focus-visible:ring-offset-[length:var(--focus-ring-offset)] focus-visible:ring-offset-background disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-surface-raised disabled:text-text-disabled aria-invalid:border-destructive aria-invalid:bg-danger-surface/40 aria-invalid:ring-[length:var(--focus-ring-width)] aria-invalid:ring-destructive/20 md:text-[13px]",
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
