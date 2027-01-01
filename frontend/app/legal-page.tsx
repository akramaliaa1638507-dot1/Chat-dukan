import Link from "next/link";

export interface LegalSection {
  heading: string;
  points: readonly string[];
}

/** A public legal page (phase 292). English only for now; the text is a DRAFT until a lawyer has read it. */
export function LegalPage({ title, sections }: { title: string; sections: readonly LegalSection[] }) {
  return (
    <main className="mx-auto flex max-w-xl flex-col gap-4 p-6 text-start text-sm" lang="en" dir="ltr">
      <h1 className="text-2xl font-semibold">{title}</h1>
      <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-900">
        Draft of 1 January 2027. It has not been reviewed by a lawyer yet and may change.
      </p>
      {sections.map((s) => (
        <section key={s.heading} className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">{s.heading}</h2>
          <ul className="flex list-disc flex-col gap-1 ps-5">
            {s.points.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </section>
      ))}
      <p className="flex gap-4">
        <Link className="underline" href="/">Home</Link>
        <Link className="underline" href="/privacy">Privacy Policy</Link>
        <Link className="underline" href="/terms">Terms</Link>
      </p>
    </main>
  );
}
