import {
    parseUserscriptPrRoute,
    readReviewRoute,
    updateReviewRoute,
    type UserscriptPrRoute,
} from "./route";

const LAUNCHER_ID = "emr-userscript-launcher";
const PANEL_ID = "emr-userscript-panel";
let dispose: (() => void) | undefined;
let currentPage: string | undefined;

function setOpen(value: string): void {
    history.replaceState(
        history.state,
        "",
        updateReviewRoute(new URL(location.href), { open: value }),
    );
}

function launchOnPr(route: UserscriptPrRoute): () => void {
    const launcher = document.createElement("button");
    launcher.id = LAUNCHER_ID;
    launcher.type = "button";
    launcher.textContent = "Markdown Review";
    launcher.style.cssText =
        "position:fixed;right:16px;bottom:16px;z-index:10000;padding:8px 14px;border:1px solid ButtonBorder;border-radius:4px;background:ButtonFace;color:ButtonText;cursor:pointer";
    document.body.append(launcher);

    let panel: HTMLDialogElement | undefined;
    let controller: AbortController | undefined;

    function close(clearRoute: boolean): void {
        controller?.abort();
        controller = undefined;
        panel?.close();
        panel?.remove();
        panel = undefined;

        if (clearRoute) {
            const current = parseUserscriptPrRoute(new URL(location.href));
            if (current?.pageUrl === route.pageUrl) setOpen("");
            launcher.focus();
        }
    }

    async function open(): Promise<void> {
        if (panel) return;
        const dialog = document.createElement("dialog");
        dialog.id = PANEL_ID;
        dialog.setAttribute("aria-label", "Markdown Review");
        dialog.style.cssText =
            "width:100%;height:100%;max-width:none;max-height:none;margin:0;padding:0;border:0;overflow:hidden";
        const bar = document.createElement("header");
        bar.style.cssText =
            "display:flex;justify-content:space-between;align-items:center;padding:4px 14px;font:14px system-ui;background:var(--emr-bg,Canvas);color:var(--emr-fg,CanvasText)";
        bar.textContent = "Markdown Review";
        const dismiss = document.createElement("button");
        dismiss.type = "button";
        dismiss.textContent = "Close review";
        dismiss.addEventListener("click", () => close(true));
        bar.append(dismiss);
        const mount = document.createElement("div");
        mount.id = "emr-userscript-root";
        mount.style.cssText = "flex:1;min-height:0;overflow:hidden";
        mount.textContent = "Loading Markdown Review...";
        dialog.append(bar, mount);
        document.body.append(dialog);
        panel = dialog;
        const opening = new AbortController();
        controller = opening;
        dialog.addEventListener("cancel", (event) => {
            event.preventDefault();
            close(true);
        });
        dialog.addEventListener("keydown", (event) => {
            if (event.key !== "Escape" || event.defaultPrevented) return;
            event.preventDefault();
            close(true);
        });
        dialog.showModal();
        dialog.style.display = "flex";
        dialog.style.flexDirection = "column";
        dismiss.focus();
        setOpen("1");

        try {
            const { mountReview } = await import("./review");
            if (opening.signal.aborted) return;
            mount.textContent = "";
            await mountReview(dialog, mount, route, opening.signal);
        } catch (error) {
            if (opening.signal.aborted) return;
            console.error("[Markdown Review] Userscript could not start", error);
            mount.textContent = "Markdown Review could not start. Close the review and try again.";
        }
    }

    launcher.addEventListener("click", () => void open());
    if (readReviewRoute(new URL(location.href))["open"] === "1") void open();

    return () => {
        close(false);
        launcher.remove();
    };
}

function syncPage(): void {
    const route = parseUserscriptPrRoute(new URL(location.href));
    if (route?.pageUrl === currentPage) return;
    dispose?.();
    currentPage = route?.pageUrl;
    dispose = route ? launchOnPr(route) : undefined;
}

// Tampermonkey provides urlchange in the isolated world without patching ADO's history.
const urlChanges = window as Window & { onurlchange?: null };
if (urlChanges.onurlchange === null) window.addEventListener("urlchange", syncPage);
else window.setInterval(syncPage, 500);
window.addEventListener("popstate", syncPage);

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", syncPage, { once: true });
} else {
    syncPage();
}
