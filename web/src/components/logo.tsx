/** Anchorium Pulse mark: a pulse line struck into a flat gold coin. */
export function LogoMark({ className = "size-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden>
      <circle cx="24" cy="24" r="23" fill="#E2B044" />
      <path
        d="M8.5 25h7.5l3.2-8.4 6 16.8 4.2-11.6 2.9 3.2h7.2"
        fill="none"
        stroke="#0A0A0A"
        strokeWidth="3.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
