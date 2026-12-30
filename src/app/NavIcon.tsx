import type { ReactNode } from 'react';

const icons: Record<string, ReactNode> = {
  events: <><path d="M8 21h8M12 17v4M7 4h10v4a5 5 0 0 1-10 0V4Z" /><path d="M7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3" /></>,
  create: <><rect x="3.5" y="3.5" width="17" height="17" rx="3" /><path d="M12 8v8M8 12h8" /></>,
  teams: <><circle cx="9" cy="8" r="3.2" /><path d="M3.5 20a5.5 5.5 0 0 1 11 0M16.2 5.4a3 3 0 0 1 0 5.6M17 14.2a5 5 0 0 1 3.5 4.6" /></>,
  archive: <><path d="M4 8h16v11a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19V8Z" /><path d="M3 3.5h18V8H3zM10 12h4" /></>,
  settings: <><path d="M4 7h10M18 7h2M4 17h2M10 17h10" /><circle cx="16" cy="7" r="2.2" /><circle cx="8" cy="17" r="2.2" /></>,
  overview: <><rect x="3.5" y="4" width="17" height="16" rx="2.5" /><path d="M3.5 9h17M9 9v11" /></>,
  regions: <><path d="M12 21s6.5-5.7 6.5-10.5a6.5 6.5 0 1 0-13 0C5.5 15.3 12 21 12 21Z" /><circle cx="12" cy="10.5" r="2.4" /></>,
  bracket: <><path d="M4 5h5v4H4zM4 15h5v4H4zM15 10h5v4h-5z" /><path d="M9 7h3v8h3M9 17h6" /></>,
  eco: <path d="M9 2h6v5H9zM2 16h6v5H2zM16 16h6v5h-6zM12 7v5m-7 4v-4h14v4" />,
  data: <><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></>,
  stage: <><path d="M5 4v16M5 5h13l-2.5 4L18 13H5" /></>,
};

export function NavIcon({ name }: { name: keyof typeof icons | string }) {
  return <svg className="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{icons[name] ?? icons.events}</svg>;
}
