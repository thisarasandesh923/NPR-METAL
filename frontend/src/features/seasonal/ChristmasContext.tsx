import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  getInitialChristmasMode,
  isChristmasSeasonDate,
  saveChristmasModePreference,
} from "./christmasSeason.ts";

interface ChristmasContextValue {
  isChristmasActive: boolean;
  isSeasonWindow: boolean;
  setChristmasMode: (enabled: boolean) => void;
  toggleChristmasMode: () => void;
}

const ChristmasContext = createContext<ChristmasContextValue>({
  isChristmasActive: false,
  isSeasonWindow: false,
  setChristmasMode: () => {},
  toggleChristmasMode: () => {},
});

export function ChristmasProvider({ children }: { children: ReactNode }) {
  const [isChristmasActive, setIsChristmasActive] = useState<boolean>(() =>
    getInitialChristmasMode()
  );
  const isSeasonWindow = useMemo(() => isChristmasSeasonDate(), []);

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.dataset.christmasMode = isChristmasActive
        ? "true"
        : "false";
    }
  }, [isChristmasActive]);

  const setChristmasMode = useCallback((enabled: boolean) => {
    setIsChristmasActive(enabled);
    saveChristmasModePreference(enabled);
  }, []);

  const toggleChristmasMode = useCallback(() => {
    setIsChristmasActive((prev) => {
      const next = !prev;
      saveChristmasModePreference(next);
      return next;
    });
  }, []);

  const value = useMemo<ChristmasContextValue>(
    () => ({
      isChristmasActive,
      isSeasonWindow,
      setChristmasMode,
      toggleChristmasMode,
    }),
    [isChristmasActive, isSeasonWindow, setChristmasMode, toggleChristmasMode]
  );

  return (
    <ChristmasContext.Provider value={value}>
      {children}
    </ChristmasContext.Provider>
  );
}

export function useChristmas(): ChristmasContextValue {
  return useContext(ChristmasContext);
}
