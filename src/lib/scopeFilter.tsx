import { createContext, useContext, useState, ReactNode, useEffect } from "react";

type ScopeContextValue = {
  currentScope: string | null; // "all" or drive path like "D:\\"
  setScope: (scope: string) => void;
  getFilteredScopes: (allScopes: string[]) => string[];
};

const ScopeContext = createContext<ScopeContextValue | null>(null);

export function ScopeProvider({ children }: { children: ReactNode }) {
  const [currentScope, setCurrentScope] = useState<string | null>("all");

  const setScope = (scope: string) => {
    setCurrentScope(scope);
  };

  const getFilteredScopes = (allScopes: string[]): string[] => {
    if (currentScope === "all" || !currentScope) {
      return allScopes;
    }
    // When a specific drive is selected, only show scopes under that drive
    const drivePrefix = currentScope.replace(/[\\/]+$/, "");
    return allScopes.filter((s) => {
      const clean = s.replace(/[\\/]+$/, "");
      return clean === drivePrefix || clean.toLowerCase().startsWith(drivePrefix.toLowerCase() + "\\");
    });
  };

  // Listen for global scope changes from TopStrip
  useEffect(() => {
    const h = (e: Event) => {
      const s = (e as CustomEvent<string>).detail;
      setScope(s);
    };
    window.addEventListener("dfm:scope", h);
    return () => window.removeEventListener("dfm:scope", h);
  }, []);

  return (
    <ScopeContext.Provider value={{ currentScope, setScope, getFilteredScopes }}>
      {children}
    </ScopeContext.Provider>
  );
}

export function useScopeFilter() {
  const ctx = useContext(ScopeContext);
  if (!ctx) {
    // Fallback for tests/components not wrapped in ScopeProvider
    return {
      currentScope: "all",
      setScope: () => {},
      getFilteredScopes: (allScopes: string[]) => allScopes,
    };
  }
  return ctx;
}
