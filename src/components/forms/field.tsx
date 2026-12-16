import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils/cn";

const control =
  "block w-full rounded-md border bg-surface text-[0.9375rem] text-ink shadow-xs transition-[border-color,box-shadow] placeholder:text-ink-tertiary focus:outline-none focus:border-teal-500 focus:shadow-[var(--shadow-focus)] disabled:cursor-not-allowed disabled:bg-gray-50 disabled:text-ink-tertiary sm:text-sm";

const controlState = (invalid?: boolean) =>
  invalid ? "border-danger focus:border-danger focus:shadow-[0_0_0_3px_rgb(180_47_40/0.2)]" : "border-line-strong";

/**
 * Label + control + hint/error, wired with ids for assistive tech.
 * Pass the same `id` to the control and use `describedBy(id, …)` on it.
 */
export function Field({
  id,
  label,
  hint,
  error,
  required,
  optional,
  hideLabel = false,
  className,
  children,
}: {
  id: string;
  label: ReactNode;
  hint?: ReactNode;
  error?: string;
  required?: boolean;
  optional?: boolean;
  /** Keep the label for assistive tech but hide it visually. */
  hideLabel?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <label htmlFor={id} className={cn(hideLabel && "sr-only", "flex items-baseline justify-between gap-2 text-sm font-medium text-ink")}>
        <span>
          {label}
          {required && (
            <span className="ml-0.5 text-danger" aria-hidden>
              *
            </span>
          )}
        </span>
        {optional && <span className="text-xs font-normal text-ink-tertiary">Optional</span>}
      </label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="text-sm text-danger">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-sm text-ink-tertiary">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function describedBy(id: string, { error, hint }: { error?: string; hint?: ReactNode }) {
  return error ? `${id}-error` : hint ? `${id}-hint` : undefined;
}

export function Input({ className, invalid, ...props }: ComponentProps<"input"> & { invalid?: boolean }) {
  return <input className={cn(control, controlState(invalid), "h-11 px-3 sm:h-10", className)} aria-invalid={invalid || undefined} {...props} />;
}

export function Textarea({ className, invalid, ...props }: ComponentProps<"textarea"> & { invalid?: boolean }) {
  return <textarea className={cn(control, controlState(invalid), "min-h-24 px-3 py-2", className)} aria-invalid={invalid || undefined} {...props} />;
}

export function Select({ className, invalid, children, ...props }: ComponentProps<"select"> & { invalid?: boolean }) {
  return (
    <select
      className={cn(
        control,
        controlState(invalid),
        "h-11 appearance-none bg-[url('data:image/svg+xml;utf8,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 20 20%22 fill=%22%2377808f%22><path d=%22M5.5 7.5 10 12l4.5-4.5%22 stroke=%22%2377808f%22 stroke-width=%221.6%22 fill=%22none%22 stroke-linecap=%22round%22/></svg>')] bg-[length:18px] bg-[right_0.6rem_center] bg-no-repeat pr-9 pl-3 sm:h-10",
        className,
      )}
      aria-invalid={invalid || undefined}
      {...props}
    >
      {children}
    </select>
  );
}

export function Checkbox({
  id,
  label,
  description,
  invalid,
  className,
  ...props
}: Omit<ComponentProps<"input">, "type"> & { id: string; label: ReactNode; description?: ReactNode; invalid?: boolean }) {
  return (
    <div className={cn("flex gap-3", className)}>
      <input
        id={id}
        type="checkbox"
        className={cn(
          "mt-0.5 size-5 shrink-0 rounded border accent-[var(--color-teal-600)] sm:size-4",
          invalid ? "border-danger" : "border-line-strong",
        )}
        aria-invalid={invalid || undefined}
        {...props}
      />
      <label htmlFor={id} className="text-sm">
        <span className="font-medium text-ink">{label}</span>
        {description && <span className="mt-0.5 block text-ink-secondary">{description}</span>}
      </label>
    </div>
  );
}
