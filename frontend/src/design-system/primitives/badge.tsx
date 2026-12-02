import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/shared/lib/utils"

const badgeVariants = cva(
  "group/badge inline-flex h-[1.375rem] w-fit shrink-0 items-center justify-center gap-1.5 overflow-hidden rounded-[6px] border border-transparent px-2 py-0.5 text-[11px] font-medium whitespace-nowrap transition-[color,background-color,border-color] duration-150 focus-visible:border-ring focus-visible:ring-[length:var(--focus-ring-width)] focus-visible:ring-ring/50 focus-visible:ring-offset-[length:var(--focus-ring-offset)] focus-visible:ring-offset-background has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 aria-invalid:border-destructive aria-invalid:ring-destructive/20 [&>svg]:pointer-events-none [&>svg]:size-3!",
  {
    variants: {
      variant: {
        default: "bg-cta-primary text-cta-primary-foreground [a]:hover:bg-cta-primary-hover",
        secondary:
          "border-border-subtle bg-neutral-surface text-text-secondary [a]:hover:bg-surface-raised",
        destructive:
          "border-danger-border/75 bg-danger-surface text-danger focus-visible:ring-destructive/20 [a]:hover:bg-danger/15",
        outline:
          "border-border-default bg-surface-panel text-text-secondary [a]:hover:bg-surface-raised [a]:hover:text-text-primary",
        ghost:
          "hover:bg-surface-raised hover:text-text-primary",
        link: "text-primary underline-offset-4 hover:underline",
        success: "border-success-border/75 bg-success-surface text-success [a]:hover:bg-success/15",
        warning: "border-warning-border/75 bg-warning-surface text-warning [a]:hover:bg-warning/15",
        info: "border-info-border/75 bg-info-surface text-info [a]:hover:bg-info/15",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

const badgeDotClasses: Record<NonNullable<VariantProps<typeof badgeVariants>["variant"]>, string> = {
  default: "bg-cta-primary-foreground",
  secondary: "bg-text-tertiary",
  destructive: "bg-danger",
  outline: "bg-text-tertiary",
  ghost: "bg-text-tertiary",
  link: "bg-primary",
  success: "bg-success",
  warning: "bg-warning",
  info: "bg-info",
}

function Badge({
  children,
  className,
  dot = false,
  variant = "default",
  render,
  ...props
}: useRender.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & {
    dot?: boolean
  }) {
  const resolvedVariant = variant ?? "default"
  const badgeProps = dot
    ? mergeProps<"span">(
        {
          className: cn(badgeVariants({ variant: resolvedVariant }), className),
          children: (
            <>
              <span
                aria-hidden="true"
                className={cn("size-1.5 shrink-0 rounded-full", badgeDotClasses[resolvedVariant])}
              />
              {children}
            </>
          ),
        },
        props
      )
    : mergeProps<"span">(
        {
          className: cn(badgeVariants({ variant: resolvedVariant }), className),
          children,
        },
        props
      )

  return useRender({
    defaultTagName: "span",
    props: badgeProps,
    render,
    state: {
      slot: "badge",
      variant: resolvedVariant,
    },
  })
}

export { Badge, badgeVariants }
