const PROFILE_LABELS: ReadonlyArray<[RegExp, string]> = [
  [/\bsolo_light\b/g, 'Solo / Light Bag'],
  [/\bluggage_elderly\b/g, 'Luggage / Elderly'],
  [/\bterminal_change\b/g, 'Terminal Change'],
];

function formatEvidenceText(text: string): string {
  return PROFILE_LABELS.reduce((acc, [pattern, label]) => acc.replace(pattern, label), text);
}

export function EvidenceList({ evidence }: { evidence: string[] }) {
  return (
    <section aria-labelledby="evidence-heading" className="ruled-section space-y-2.5">
      <h2 id="evidence-heading" className="section-heading">
        Why this score
      </h2>
      <ul className="divide-y divide-[var(--border-hairline)] border-t border-[var(--border-hairline)]">
        {evidence.map((item, idx) => (
          <li
            key={`${item}-${idx}`}
            className="py-2 text-xs leading-relaxed text-[var(--ink-secondary)]"
          >
            {formatEvidenceText(item)}
          </li>
        ))}
      </ul>
    </section>
  );
}
