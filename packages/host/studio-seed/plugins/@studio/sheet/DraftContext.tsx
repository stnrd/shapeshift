// The chat input's unsent text. Lives above the sheet, which unmounts its content when closed,
// so a half-typed message survives closing the sheet to look at the app (and switching tabs).
import React, { createContext, useContext, useMemo, useState } from 'react';

type Draft = [string, (text: string) => void];

const DraftContext = createContext<Draft | null>(null);

export function DraftProvider({ children }: { children: React.ReactNode }) {
  const [draft, setDraft] = useState('');
  const value = useMemo<Draft>(() => [draft, setDraft], [draft]);
  return <DraftContext.Provider value={value}>{children}</DraftContext.Provider>;
}

export function useDraft(): Draft {
  const ctx = useContext(DraftContext);
  if (!ctx) throw new Error('useDraft must be used inside <DraftProvider>');
  return ctx;
}
