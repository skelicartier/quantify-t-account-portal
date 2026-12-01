"use client";

import { Suspense, createContext, startTransition, useContext, useOptimistic } from "react";
import type { ReactNode } from "react";

import { RouteProgress } from "@/components/shell/route-progress";

import type { ShellSection } from "@/components/shell/shell-types";
import { DEFAULT_CONSOLE_THEME } from "@/lib/theme";
import type { ConsoleTheme } from "@/lib/theme";

type ThemeContextValue = {
  theme: ConsoleTheme;
  setTheme: (theme: ConsoleTheme) => void;
};

const ThemeContext = createContext<ThemeContextValue>({
  theme: DEFAULT_CONSOLE_THEME,
  setTheme: () => undefined,
});

type ThemeScopeProps = {
  section: ShellSection;
  theme: ConsoleTheme;
  /** Persists the choice; the frame flips optimistically and settles on the server value. */
  action?: ((formData: FormData) => Promise<void>) | undefined;
  children: ReactNode;
};

/**
 * The `.shell` element with the theme attribute the stylesheet keys on. Only the console
 * lives inside it. The sign-in pages sit outside and follow the same choice through the
 * `data-theme` the root layout puts on the page.
 */
export function ThemeScope({ section, theme, action, children }: ThemeScopeProps) {
  const [optimisticTheme, showTheme] = useOptimistic(theme);

  function setTheme(next: ConsoleTheme) {
    startTransition(async () => {
      showTheme(next);
      if (!action) return;
      const formData = new FormData();
      formData.set("theme", next);
      await action(formData);
    });
  }

  return (
    <ThemeContext.Provider value={{ theme: optimisticTheme, setTheme }}>
      <div className="shell" data-section={section} data-theme={optimisticTheme}>
        <Suspense fallback={null}>
          <RouteProgress />
        </Suspense>
        {children}
      </div>
    </ThemeContext.Provider>
  );
}

export function useConsoleTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
