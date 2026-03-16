import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

const cardVariants = cva(
  "card",
  {
    variants: {
      elevation: {
        flat: "card--elevation-flat",
        raised: "card--elevation-raised",
        floating: "card--elevation-floating",
      },
    },
    defaultVariants: {
      elevation: "flat",
    },
  }
);

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  elevation?: "flat" | "raised" | "floating";
}

export const Card = React.forwardRef<HTMLDivElement, CardProps>(
  ({ className, elevation, ...props }, ref) => {
    return (
      <div
        ref={ref}
        className={cardVariants({ elevation })}
        {...props}
      />
    );
  }
);

Card.displayName = "Card";
