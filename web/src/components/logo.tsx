import { useId } from "react";

/** Anchorium Pulse mark: a pulse line struck into a gold coin. */
export function LogoMark({ className = "size-8" }: { className?: string }) {
  const id = `coin-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#F9E2A6" />
          <stop offset="0.42" stopColor="#E2B044" />
          <stop offset="0.78" stopColor="#B8862A" />
          <stop offset="1" stopColor="#F2CD72" />
        </linearGradient>
      </defs>
      <circle cx="24" cy="24" r="23" fill={`url(#${id})`} />
      <circle cx="24" cy="24" r="19" fill="none" stroke="#0B0B0B" strokeOpacity="0.28" strokeWidth="1" />
      <path
        d="M8.5 25h7.5l3.2-8.4 6 16.8 4.2-11.6 2.9 3.2h7.2"
        fill="none"
        stroke="#0B0B0B"
        strokeWidth="3.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
