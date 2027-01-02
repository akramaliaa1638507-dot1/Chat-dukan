const PATHS: Record<string, string> = {
  home: "M3 11l9-8 9 8v10H3z",
  conversations: "M4 4h16v12H9l-5 4z",
  notifications: "M6 16V9a6 6 0 0112 0v7l2 2H4zM10 21h4",
  assistant: "M12 3l2 6 6 3-6 2-2 7-2-7-6-2 6-3z",
  customers: "M9 11a4 4 0 100-8 4 4 0 000 8zM2 21a7 7 0 0114 0M17 5a4 4 0 010 7M22 21a7 7 0 00-4-6",
  deliveries: "M2 6h12v11H2zM14 10h5l3 4v3h-8M6 20h.01M18 20h.01",
  products: "M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10",
  cashflow: "M3 6h18v12H3zM3 10h18",
  connections: "M9 15l6-6M8 12l-3 3a3 3 0 004 4l3-3M16 12l3-3a3 3 0 00-4-4l-3 3",
  settings: "M4 7h16M4 17h16M9 4v6M15 14v6",
};

export function NavIcon({ name }: { name: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={PATHS[name] ?? "M9 6l6 6-6 6"} />
    </svg>
  );
}
