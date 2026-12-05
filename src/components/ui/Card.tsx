import React, { HTMLAttributes } from 'react';

interface CardProps extends HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
  className?: string;
  padding?: 'none' | 'sm' | 'md' | 'lg';
  interactive?: boolean;
}

export const Card: React.FC<CardProps> = ({ 
  children, 
  className = '',
  padding = 'md',
  interactive = false,
  ...props
}) => {
  const paddingClasses: Record<NonNullable<CardProps["padding"]>, string> = {
    none: "p-0",
    sm: "p-3",
    md: "p-4",
    lg: "p-6",
  };

  return (
    <div
      className={[
        "rounded-lg border border-line bg-surface",
        paddingClasses[padding],
        interactive ? "transition-colors hover:border-line-strong hover:bg-raised"  : "",
        className,
      ].join(" ")}
      {...props}
    >
      {children}
    </div>
  );
};

