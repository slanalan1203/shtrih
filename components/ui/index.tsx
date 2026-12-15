'use client';
import type { ButtonHTMLAttributes, ReactNode, ComponentProps, ElementType } from 'react';
import { useState, useRef } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { AlertCircle, ArrowRight, LoaderCircle, X } from 'lucide-react';
import { messageOf } from '@/lib/http';

export const cn = (...args: ClassValue[]) => twMerge(clsx(args));
const buttonVariants = cva('btn', {
  variants: {
    variant: {
      primary: 'btn-primary',
      secondary: 'btn-secondary',
      ghost: 'btn-ghost',
      danger: 'btn-danger',
      soft: 'btn-soft',
      light: 'btn-light',
    },
    size: { sm: 'btn-sm', md: 'btn-md', icon: 'btn-icon', lg: 'btn-lg' },
  },
  defaultVariants: { variant: 'primary', size: 'md' },
});
type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> &
  VariantProps<typeof buttonVariants> & { asChild?: boolean; busy?: boolean };
export function Button({
  className,
  variant,
  size,
  asChild,
  busy,
  children,
  disabled,
  ...props
}: ButtonProps) {
  const Base = asChild ? Slot : 'button';
  return (
    <Base
      type={asChild ? undefined : 'button'}
      className={cn(buttonVariants({ variant, size }), className)}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      {...props}
    >
      {busy ? (
        <>
          <LoaderCircle size={17} className="spin" />
          Подождите…
        </>
      ) : (
        children
      )}
    </Base>
  );
}
export function IconButton({ label, children, ...rest }: ButtonProps & { label: string }) {
  return (
    <Button variant="ghost" size="icon" aria-label={label} title={label} {...rest}>
      {children}
    </Button>
  );
}
export function Mark({ small = false }: { small?: boolean }) {
  return (
    <span className="brand">
      <svg aria-hidden="true" width="48" height="40" viewBox="0 0 64 48">
        <path
          d="M12 9C-10 63 13 43 29 9Q13 61 43 10Q25 56 60 22"
          fill="none"
          stroke="currentColor"
          strokeWidth="6.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          transform="rotate(-8,32,24) translate(2,0)"
        />
      </svg>
      {!small && <span>Штрих</span>}
    </span>
  );
}
export { Avatar, portraits } from './portrait';
export function Modal({
  title,
  description,
  children,
  close,
  wide = false,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  close: () => void;
  wide?: boolean;
}) {
  const source = useRef<HTMLElement | null>(null);
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="modal-overlay" />
        <Dialog.Content
          className={cn('modal', wide && 'modal-wide')}
          aria-describedby={undefined}
          onOpenAutoFocus={() => {
            source.current =
              document.activeElement instanceof HTMLElement ? document.activeElement : null;
          }}
          onCloseAutoFocus={(e) => {
            if (source.current?.isConnected && !document.querySelector('[role=dialog]')) {
              e.preventDefault();
              source.current.focus({ preventScroll: true });
            }
          }}
        >
          <div className="modal-heading">
            <Dialog.Title>{title}</Dialog.Title>
            <Dialog.Close asChild>
              <IconButton label="Закрыть">
                <X />
              </IconButton>
            </Dialog.Close>
          </div>
          {description && <p className="muted modal-description">{description}</p>}
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
export function Loading({ children = 'Загружаем…' }: { children?: ReactNode }) {
  return (
    <div className="loading" role="status">
      <LoaderCircle className="spin" size={22} />
      {children}
    </div>
  );
}
export function ErrorNote({ message }: { message?: string }) {
  return message ? (
    <p className="error-note" role="alert">
      <AlertCircle size={17} />
      {message}
    </p>
  ) : null;
}
export function Empty({
  icon: Icon,
  title,
  hint,
  children,
}: {
  icon: ElementType;
  title: string;
  hint?: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty">
      <span>
        <Icon size={25} />
      </span>
      <h3>{title}</h3>
      {hint && <p className="muted">{hint}</p>}
      {children}
    </div>
  );
}
export function Field({
  label,
  hint,
  children,
  ...props
}: ComponentProps<'label'> & { label: string; hint?: string }) {
  return (
    <label {...props} className={cn('field', props.className)}>
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}
export function More({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button className="more" onClick={onClick}>
      {children}
      <ArrowRight size={15} />
    </button>
  );
}
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(fn: () => Promise<unknown>) {
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }
  return { run, error, busy, setError };
}
