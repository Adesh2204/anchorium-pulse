"use client";

import qrcode from "qrcode-generator";
import { useMemo } from "react";

/** Scannable code for a link, drawn as one SVG path (dark modules on a white tile so every camera reads it). */
export function PayCode({ value, label, size = 168 }: { value: string; label: string; size?: number }) {
  const { d, n } = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(value);
    qr.make();
    const count = qr.getModuleCount();
    let path = "";
    for (let r = 0; r < count; r++) for (let c = 0; c < count; c++) if (qr.isDark(r, c)) path += `M${c + 2} ${r + 2}h1v1h-1z`;
    return { d: path, n: count + 4 };
  }, [value]);
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${n} ${n}`} width={size} height={size} className="rounded-lg bg-white" shapeRendering="crispEdges">
      <path d={d} fill="#0b0b0c" />
    </svg>
  );
}
