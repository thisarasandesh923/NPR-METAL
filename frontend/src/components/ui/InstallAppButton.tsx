import { useState } from "react";
import { usePwaInstall } from "../../hooks/usePwaInstall.ts";
import { useOptionalLanguage } from "../../i18n/LanguageContext.tsx";
import { translations, type Translations } from "../../i18n/translations.ts";

interface InstallAppButtonProps {
  variant?: "header" | "landing";
}

export function InstallAppButton({ variant = "header" }: InstallAppButtonProps) {
  const langCtx = useOptionalLanguage();
  const t = langCtx ? langCtx.t : (key: keyof Translations) => translations.en[key];
  const { canPromptInstall, isInstalled, triggerInstall } = usePwaInstall();
  const [showInstructions, setShowInstructions] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (canPromptInstall) {
      const accepted = await triggerInstall();
      if (!accepted) {
        setShowInstructions(true);
      }
      return;
    }
    setShowInstructions(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        aria-label={t("installAppBtn")}
        className={
          variant === "landing"
            ? "inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-[#092547] shadow-sm transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#f58220] sm:text-sm"
            : "hidden min-h-[40px] items-center gap-1.5 rounded-full border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-[#092547] shadow-sm transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#f58220] sm:inline-flex"
        }
      >
        <svg
          className="h-3.5 w-3.5 text-[#f58220]"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <polyline points="7 10 12 15 17 10" />
          <line x1="12" y1="15" x2="12" y2="3" />
        </svg>
        <span>{t("installAppBtn")}</span>
      </button>

      {showInstructions && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-install-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#071b35]/60 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-left text-[#092547] shadow-2xl">
            <div className="flex items-start gap-3">
              <img
                src="/icon-192.png"
                alt="NPR Metal Crusher"
                className="h-11 w-11 shrink-0 rounded-xl object-cover shadow-sm"
              />
              <div>
                <h2 id="pwa-install-title" className="text-base font-extrabold">
                  {t("installAppTitle")}
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-500">
                  {t("installAppSubtitle")}
                </p>
              </div>
            </div>

            <ul className="mt-4 space-y-2.5 rounded-xl bg-slate-50 p-3.5 text-xs leading-relaxed text-slate-700">
              <li>{t("installAppChromeEdge")}</li>
              <li>{t("installAppAndroid")}</li>
              <li>{t("installAppIos")}</li>
            </ul>

            <div className="mt-5 flex items-center justify-end gap-2">
              {canPromptInstall && (
                <button
                  type="button"
                  onClick={() => void triggerInstall()}
                  className="rounded-xl bg-[#f58220] px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-[#e07214]"
                >
                  {t("installAppPromptBtn")}
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowInstructions(false)}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                {t("installAppCloseBtn")}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
