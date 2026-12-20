import type { Metadata } from "next";
import Link from "next/link";
import { AiAnalysis } from "@/components/ai-analysis";
import { IndexDetail } from "@/components/market/index-detail";

type Props = { params: Promise<{ key: string }> };

/** Index key from the route segment. It may arrive decoded already, and NSE names can hold a literal "%" (…25% CAP). */
function keyOf(raw: string): string {
  let k = raw;
  if (/%[0-9A-Fa-f]{2}/.test(raw)) {
    try { k = decodeURIComponent(raw); } catch { k = raw; }
  }
  return k.toUpperCase().slice(0, 120);
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: keyOf((await params).key) };
}

export default async function IndexDetailPage({ params }: Props) {
  const key = keyOf((await params).key);
  return (
    <>
      <nav aria-label="Breadcrumb" className="flex gap-3 text-xs text-muted">
        <Link href="/markets/indices" className="hover:text-white">← Indices</Link>
        <Link href="/markets/sectors" className="hover:text-white">Sectors</Link>
        <Link href={`/markets/indices?index=${encodeURIComponent(key)}`} className="hover:text-white">Components view</Link>
      </nav>
      <IndexDetail indexKey={key} />
      <AiAnalysis scope="index" target={key} />
    </>
  );
}
