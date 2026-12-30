import { X } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef } from 'react';
import { Button } from './ui/button';

interface ModalDialogProps {
  open: boolean;
  title: string;
  description?: string;
  maxWidthClass?: string;
  onClose: () => void;
  children: ReactNode;
}

export function ModalDialog({
  open,
  title,
  description,
  maxWidthClass = 'max-w-xl',
  onClose,
  children,
}: ModalDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const pressedOutsideRef = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const isOutside = (e: React.PointerEvent<HTMLDialogElement>): boolean => {
    const dialog = dialogRef.current;
    if (!dialog) return false;
    const rect = dialog.getBoundingClientRect();
    return (
      e.clientX < rect.left ||
      e.clientX > rect.right ||
      e.clientY < rect.top ||
      e.clientY > rect.bottom
    );
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={() => {
        const dialog = dialogRef.current;
        if (dialog) dialog.returnValue = '';
        onClose();
      }}
      onPointerDown={(e) => {
        pressedOutsideRef.current = isOutside(e);
      }}
      onPointerUp={(e) => {
        if (pressedOutsideRef.current && isOutside(e)) {
          dialogRef.current?.close();
        }
        pressedOutsideRef.current = false;
      }}
      className={`w-full ${maxWidthClass} rounded-2xl p-0 shadow-2xl`}
    >
      <div
        className="flex items-start justify-between gap-4 border-b px-6 py-4"
        style={{ borderColor: 'var(--hg-border)' }}
      >
        <div>
          <h2 id={titleId} className="text-base font-semibold" style={{ color: 'var(--hg-text)' }}>
            {title}
          </h2>
          {description ? (
            <p className="mt-1 text-xs" style={{ color: 'var(--hg-text-2)' }}>
              {description}
            </p>
          ) : null}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={() => dialogRef.current?.close()}
          aria-label="Close dialog"
        >
          <X aria-hidden="true" />
        </Button>
      </div>
      <div className="p-6">{children}</div>
    </dialog>
  );
}
