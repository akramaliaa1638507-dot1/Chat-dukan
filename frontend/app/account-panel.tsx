"use client";

import { useAuth } from "@chatdukan/shared/hooks";

/** Who is signed in: the first letter and the email (phase 309). */
export function AccountPanel() {
  const { user } = useAuth();
  return (
    <div className="mt-4 flex items-center gap-3">
      <span aria-hidden="true" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-slate-900 text-lg font-semibold text-white">
        {(user?.email ?? "?").charAt(0).toUpperCase()}
      </span>
      <span className="min-w-0 truncate text-sm" dir="ltr">{user?.email}</span>
    </div>
  );
}
