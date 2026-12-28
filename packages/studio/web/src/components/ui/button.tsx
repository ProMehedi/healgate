import { cva, type VariantProps } from 'class-variance-authority';
import { Slot } from 'radix-ui';
import type * as React from 'react';

import { cn } from '../../lib/utils';

const buttonVariants = cva(
  "inline-flex cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-lg text-[0.8125rem] font-semibold transition-all outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-55 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-3.5 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground hover:bg-primary/90 shadow-xs',
        destructive: 'bg-destructive text-white hover:bg-destructive/90 shadow-xs',
        outline: 'border border-border-strong bg-card text-foreground hover:bg-muted shadow-xs',
        secondary: 'bg-muted text-foreground hover:bg-accent hover:text-accent-foreground',
        ghost: 'text-foreground-2 hover:bg-muted hover:text-foreground',
        destructiveGhost: 'text-destructive hover:bg-destructive-soft',
        link: 'text-foreground-2 underline-offset-4 hover:underline hover:text-foreground',
      },
      size: {
        default: 'min-h-9 px-3.5 py-2',
        sm: 'min-h-7.5 gap-1 rounded-md px-2.5 py-1 text-[0.75rem]',
        'icon-sm': "size-7 rounded-md [&_svg:not([class*='size-'])]:size-3.5",
        icon: 'size-9',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: React.ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot.Root : 'button';

  return (
    <Comp
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
