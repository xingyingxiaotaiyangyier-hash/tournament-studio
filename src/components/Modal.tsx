import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';

export function Modal({ title, children, onCancel, className='' }: { className?: string; title: string; children: ReactNode; onCancel: () => void }) {
  const titleId=useId();
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const position = { left: window.scrollX, top: window.scrollY, behavior: 'instant' as const };
    dialog.showModal();
    window.scrollTo(position);
    return () => {
      dialog.close();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
      window.scrollTo(position);
    };
  }, []);
  return <dialog ref={ref} className={'confirmation '+className} aria-labelledby={titleId} onCancel={event => { event.preventDefault(); onCancel(); }}>
    <h2 id={titleId}>{title}</h2>{children}
  </dialog>;
}
