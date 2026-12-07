import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { getVersion } from "@tauri-apps/api/app";
import { Button } from "@/components/ui/button";
import { api, errorMessage, type AppRelease } from "@/ipc";

const UPDATE_CHECK_MS = 6 * 60 * 60 * 1000;

type Status = "checking" | "ready" | "installing" | "installed" | "failed";

export function AppUpdates({ sessionActive, toastRoot }: { sessionActive: boolean; toastRoot: HTMLElement | null }) {
  const [version, setVersion] = useState<string>();
  const [release, setRelease] = useState<AppRelease | null>(null);
  const [status, setStatus] = useState<Status>("ready");
  const [message, setMessage] = useState("");
  // A dismissed version is not shown again by the periodic check; a newer one is.
  const dismissed = useRef<string | null>(null);

  async function check() {
    setStatus("checking");
    setMessage("");
    try {
      const latest = await api.checkAppUpdate();
      setRelease(latest);
      setStatus("ready");
    } catch {
      setRelease(null);
      setStatus("ready");
    }
  }

  useEffect(() => {
    let current = true;
    void getVersion().then((value) => {
      if (current) setVersion(value);
    }, () => {});
    const poll = () => void api.checkAppUpdate().then((latest) => {
      // A failed or empty check keeps any release already shown.
      if (current && latest && latest.version !== dismissed.current) setRelease(latest);
    }, () => {});
    poll();
    // Long-running windows still hear about new releases.
    const timer = window.setInterval(poll, UPDATE_CHECK_MS);
    return () => { current = false; window.clearInterval(timer); };
  }, []);

  async function openReleases() {
    try {
      await api.openAppReleases();
    } catch (error) {
      setMessage(errorMessage(error));
    }
  }

  async function install() {
    if (!release?.canInstall || sessionActive) return;
    setStatus("installing");
    setMessage("Downloading and verifying update…");
    try {
      await api.installAppUpdate(release.version);
      setStatus("installed");
      setMessage("Update installed. Close and reopen Orkivo to use it.");
    } catch (error) {
      setStatus("failed");
      setMessage(errorMessage(error));
    }
  }

  const busy = status === "checking" || status === "installing";

  return (
    <>
      {version && <p aria-label="Installed Orkivo version" className="relative mt-1.5 font-mono text-xs font-normal tracking-normal">v{version}</p>}
      {release && toastRoot && createPortal(
        <section aria-label="Orkivo update" className="pointer-events-auto border-2 border-border bg-card p-3 text-sm text-card-foreground shadow-lg">
          <div className="flex items-start justify-between gap-3">
            <div role="status" className="min-w-0 space-y-1 break-words">
              {status !== "installed" && <p className="font-semibold">Orkivo v{release.version} available</p>}
              {message && <p>{message}</p>}
              {release.canInstall && sessionActive && status !== "installed" && (
                <p>Stop active sessions to update.</p>
              )}
            </div>
            <Button variant="ghost" size="icon-xs" aria-label="Dismiss update notification"
              disabled={busy} onClick={() => { dismissed.current = release.version; setRelease(null); }}><X aria-hidden /></Button>
          </div>
          {status !== "installed" && (
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
              {release.canInstall && <Button size="xs" onClick={install}
                disabled={busy || sessionActive}>Update now</Button>}
              <Button variant="link" size="xs" className="h-auto p-0" onClick={openReleases}>Open releases</Button>
              <Button variant="link" size="xs" className="h-auto p-0" disabled={busy} onClick={check}>
                {status === "checking" ? "Checking…" : "Check for updates"}
              </Button>
            </div>
          )}
        </section>,
        toastRoot,
      )}
    </>
  );
}
