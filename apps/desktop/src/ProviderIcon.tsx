import { useId, type SVGProps } from "react";
import type { ProviderKind } from "@/ipc";

// Drawn for Orkivo to identify which provider answers; the marks belong to their owners.
const CLAUDE = "M13.47 12.55L12.69 1.72A1.05 1.05 0 0 0 10.59 1.79L10.57 12.65ZM12.83 13.22L17.39 5.17A0.95 0.95 0 0 0 15.78 4.16L10.54 11.79ZM12.07 13.57L21.46 8.75A1.05 1.05 0 0 0 20.57 6.84L10.84 10.94ZM11.22 13.2L20.24 14.12A0.95 0.95 0 0 0 20.5 12.24L11.59 10.63ZM10.61 12.73L19.1 19.33A1.05 1.05 0 0 0 20.45 17.72L12.47 10.5ZM10.53 11.85L13.83 20.71A0.95 0.95 0 0 0 15.64 20.12L13.1 11.01ZM10.74 11.07L8.48 21.79A1.05 1.05 0 0 0 10.51 22.3L13.55 11.77ZM11.58 10.63L5.01 17.02A0.95 0.95 0 0 0 6.28 18.43L13.32 12.56ZM12.34 10.47L2.02 12.69A1.05 1.05 0 0 0 2.38 14.76L12.84 13.32ZM13.08 10.99L4.22 7.67A0.95 0.95 0 0 0 3.48 9.42L12.02 13.48ZM13.5 11.71L7.35 3.32A1 1 0 0 0 5.69 4.43L11.17 13.28Z";
// Six bands, each tucked under the next where they cross (a mask cuts the gap).
const CODEX_BANDS = [
  "M7.46 7.92L14.29 3.98A4.66 4.66 0 0 1 21.27 8.01L21.27 13.56",
  "M13.27 6.03L20.09 9.97A4.66 4.66 0 0 1 20.09 18.04L15.29 20.81",
  "M17.8 10.11L17.8 17.99A4.66 4.66 0 0 1 10.81 22.02L6.01 19.25",
  "M16.54 16.08L9.71 20.02A4.66 4.66 0 0 1 2.73 15.99L2.73 10.44",
  "M10.73 17.97L3.91 14.03A4.66 4.66 0 0 1 3.91 5.96L8.71 3.19",
  "M6.2 13.89L6.2 6.01A4.66 4.66 0 0 1 13.19 1.98L17.99 4.75",
];
const BAND = 2.19;
const GAP = 4.59;

export function ProviderIcon({ provider, ...props }: { provider: ProviderKind } & SVGProps<SVGSVGElement>) {
  // React's ids contain characters that break `url(#…)` references.
  const id = `codex${useId().replace(/[^\w-]/g, "")}`;
  if (provider === "claudeCode") {
    return <svg aria-hidden="true" viewBox="0 0 24 24" fill="#D97757" {...props}><path d={CLAUDE} /></svg>;
  }
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={BAND} {...props}>
      <defs>
        {CODEX_BANDS.map((_, k) => (
          <mask key={k} id={`${id}${k}`} maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
            <rect width="24" height="24" fill="#fff" />
            <path d={CODEX_BANDS[(k + 1) % CODEX_BANDS.length]} stroke="#000" strokeWidth={GAP} />
          </mask>
        ))}
      </defs>
      {CODEX_BANDS.map((d, k) => <path key={k} d={d} mask={`url(#${id}${k})`} />)}
    </svg>
  );
}
