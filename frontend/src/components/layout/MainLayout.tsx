import type { ReactNode } from "react";
import { Sidebar } from "./Sidebar.tsx";
import { Header } from "./Header.tsx";
import type { AppScreen, AuthUser } from "../../types/auth.ts";

interface MainLayoutProps {
  children: ReactNode;
  user: AuthUser;
  menuOpen: boolean;
  onCloseMenu: () => void;
  onOpenMenu: () => void;
  currentScreen: AppScreen;
  onNavigate: (screen: AppScreen) => void;
  onLogout: () => Promise<void>;
  isLoggingOut: boolean;
  logoutError: string | null;
}

export function MainLayout({
  children,
  user,
  menuOpen,
  onCloseMenu,
  onOpenMenu,
  currentScreen,
  onNavigate,
  onLogout,
  isLoggingOut,
  logoutError,
}: MainLayoutProps) {
  return (
    <div className="min-h-screen bg-[#f4f7fb] text-slate-900">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-xl focus:bg-[#092547] focus:px-4 focus:py-2.5 focus:text-xs focus:font-bold focus:text-white focus:shadow-lg"
      >
        Skip to main content
      </a>
      <Sidebar
        open={menuOpen}
        onClose={onCloseMenu}
        user={user}
        currentScreen={currentScreen}
        onNavigate={onNavigate}
        onLogout={onLogout}
        isLoggingOut={isLoggingOut}
        logoutError={logoutError}
      />
      <main id="main-content" className="min-h-screen overflow-x-hidden lg:ml-[274px]">
        <Header user={user} onOpenMenu={onOpenMenu} currentScreen={currentScreen} />
        {children}
      </main>
    </div>
  );
}
