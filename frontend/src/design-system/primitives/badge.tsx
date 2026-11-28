import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/shared/lib/utils"

const badgeVariants = cva(
  "group/badge inline-flex h-[1.4375rem] w-fit shrink-0 items-center justify-center gap-1.5 overflow-hidden rounded-[5px] border border-transparent px-2 py-0.5 text-[11px] font-medium whitespace-nowrap transition-colors focus-visible:border-ring focus-visible:ring-[length:var(--focus-ring-width)] focus-visible:ring-ring/50 focus-visible:ring-offset-[length:var(--focus-ring-offset)] focus-visible:ring-offset-background has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 aria-invalid:border-destructive aria-invalid:ring-destructive/20 [&>svg]:pointer-events-none [&>svg]:size-3!",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground [a]:hover:bg-primary/90",
        secondary:
          "bg-[#f0f3f7] text-text-secondary before:size-1 before:shrink-0 before:rounded-full before:bg-current [a]:hover:bg-[#e5ebf2]",
        destructive:
          "bg-danger-surface text-danger before:size-1 before:shrink-0 before:rounded-full before:bg-current focus-visible:ring-destructive/20 [a]:hover:bg-danger/15",
        outline:
          "border-border-default bg-surface-panel text-text-secondary [a]:hover:bg-surface-raised [a]:hover:text-text-primary",
        ghost:
          "hover:bg-surface-raised hover:text-text-primary",
        link: "text-primary underline-offset-4 hover:underline",
        success: "bg-success-surface text-success before:size-1 before:shrink-0 before:rounded-full before:bg-current [a]:hover:bg-success/15",
        warning: "bg-warning-surface text-warning before:size-1 before:shrink-0 before:rounded-full before:bg-current [a]:hover:bg-warning/15",
        info: "bg-info-surface text-info before:size-1 before:shrink-0 before:rounded-full before:bg-current [a]:hover:bg-info/15",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function Badge({
  className,
  variant = "default",
  render,
  ...props
}: useRender.ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return useRender({
    defaultTagName: "span",
    props: mergeProps<"span">(
      {
        className: cn(badgeVariants({ variant }), className),
      },
      props
    ),
    render,
    state: {
      slot: "badge",
      variant,
    },
  })
}

export { Badge, badgeVariants }
