// XChart Suite product mark (XA.02): renders the shared vector data from lib/xchart-suite/logos.ts.
import { PRODUCT_MARKS } from "@/lib/xchart-suite/logos";
import { SUITE_COLORS, type SuiteProductName } from "@/lib/xchart-pro/tokens";

export function ProductLogo({ name, size = 32, decorative = false }: { name: SuiteProductName; size?: number; decorative?: boolean }) {
  const m = PRODUCT_MARKS[name];
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" role={decorative ? undefined : "img"} aria-hidden={decorative || undefined} aria-label={decorative ? undefined : `${name} logo`} className="shrink-0">
      {!decorative && <title>{name}</title>}
      <rect width="24" height="24" rx="6" fill={SUITE_COLORS[name]} />
      {m.glyph.map((g, k) => g.fill
        ? <path key={k} d={g.d} fill="#FFFFFF" fillOpacity={g.opacity} />
        : <path key={k} d={g.d} fill="none" stroke="#FFFFFF" strokeWidth={g.width ?? 1.8} strokeLinecap="round" strokeLinejoin="round" strokeOpacity={g.opacity} />)}
    </svg>
  );
}
