import {
    parseUserscriptPrRoute,
    readReviewRoute,
    updateReviewRoute,
    type UserscriptPrRoute,
} from "./route";

const TAB_ID = "emr-userscript-tab";
const PANEL_ID = "emr-userscript-panel";

interface PrSurface {
    tabs: HTMLElement;
    content: HTMLElement;
}

function findSurface(): PrSurface | undefined {
    const bar = document.querySelector(".repos-pr-details-page > .repos-pr-details-page-tabbar");
    const tabs = bar?.querySelector<HTMLElement>('[role="tablist"]');
    const content = bar?.nextElementSibling;

    if (tabs && content instanceof HTMLElement && content.classList.contains("page-content")) {
        return { tabs, content };
    }

    return undefined;
}

function setOpen(value: string): void {
    history.replaceState(
        history.state,
        "",
        updateReviewRoute(new URL(location.href), { open: value }),
    );
}

function hideNativeView({ content, tabs }: PrSurface): () => void {
    const display = content.style.getPropertyValue("display");
    const priority = content.style.getPropertyPriority("display");
    const selected = tabs.querySelector(`[role="tab"][aria-selected="true"]:not(#${TAB_ID})`);
    content.style.setProperty("display", "none", "important");
    selected?.setAttribute("aria-selected", "false");
    selected?.classList.remove("selected");

    return () => {
        if (display) content.style.setProperty("display", display, priority);
        else content.style.removeProperty("display");
        selected?.setAttribute("aria-selected", "true");
        selected?.classList.add("selected");
    };
}

function makePanel(): { panel: HTMLElement; mount: HTMLElement } {
    const panel = document.createElement("section");
    panel.id = PANEL_ID;
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", TAB_ID);
    panel.style.cssText =
        "display:flex;flex-direction:column;flex:1 1 0;min-height:320px;min-width:0;overflow:hidden;position:relative;isolation:isolate";
    const mount = document.createElement("div");
    mount.id = "emr-userscript-root";
    mount.style.cssText = "flex:1;min-height:0;overflow:hidden";
    mount.textContent = "Loading Markdown Review...";
    panel.append(mount);

    return { panel, mount };
}

function makeTab(): { tab: HTMLButtonElement; label: HTMLElement } {
    const tab = document.createElement("button");
    tab.id = TAB_ID;
    tab.type = "button";
    tab.className = "bolt-tab focus-treatment flex-noshrink";
    tab.style.cssText = "background:transparent;border:0;color:inherit;font:inherit;cursor:pointer";
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-selected", "false");
    tab.setAttribute("aria-controls", PANEL_ID);
    const label = document.createElement("span");
    label.className = "bolt-tab-text";
    tab.append(label);

    return { tab, label };
}

function attachReviewTab(route: UserscriptPrRoute, surface: PrSurface) {
    const { tabs, content } = surface;
    const { tab, label } = makeTab();
    tabs.append(tab);

    let active: { panel: HTMLElement; stop: () => void } | undefined;

    function close(): void {
        active?.stop();
        active = undefined;
        tab.classList.remove("selected");
        tab.setAttribute("aria-selected", "false");
    }

    async function open(): Promise<void> {
        if (active) return;

        const { panel, mount } = makePanel();
        content.after(panel);

        const restoreNative = hideNativeView(surface);
        const controller = new AbortController();
        active = {
            panel,
            stop: () => {
                controller.abort();
                panel.remove();
                restoreNative();
            },
        };
        tab.classList.add("selected");
        tab.setAttribute("aria-selected", "true");

        try {
            const { mountReview } = await import("./review");
            if (controller.signal.aborted) return;
            mount.textContent = "";
            await mountReview(panel, mount, route, controller.signal);
        } catch (error) {
            if (controller.signal.aborted) return;
            console.error("[Markdown Review] Userscript could not start", error);
            mount.textContent = "Markdown Review could not start. Switch tabs and try again.";
        }
    }

    const selectNativeTab = (event: Event): void => {
        const target =
            event.target instanceof Element ? event.target.closest('[role="tab"]') : null;

        if (!active || !target || target === tab) return;

        setOpen("");
        close();
    };

    tab.addEventListener("click", (event) => {
        event.stopPropagation();
        if (active) return;
        setOpen("1");
        void open();
    });
    tabs.addEventListener("click", selectNativeTab, true);

    return {
        route,
        surface,
        sync(url: URL) {
            const text = tabs.querySelector('[id$="-markdown-review-pr-tab"]')
                ? "Markdown Review (userscript)"
                : "Markdown Review";

            if (label.textContent !== text) label.textContent = text;
            if (readReviewRoute(url)["open"] === "1") {
                if (active && !active.panel.isConnected) close();
                void open();
            } else if (active) close();
        },
        dispose() {
            close();
            tabs.removeEventListener("click", selectNativeTab, true);
            tab.remove();
        },
    };
}

let attached: ReturnType<typeof attachReviewTab> | undefined;

function syncPage(): void {
    const url = new URL(location.href);
    const route = parseUserscriptPrRoute(url);
    const surface = route && findSurface();

    if (
        attached &&
        (!surface ||
            attached.route.pageUrl !== route.pageUrl ||
            attached.surface.tabs !== surface.tabs ||
            attached.surface.content !== surface.content ||
            document.getElementById(TAB_ID)?.parentElement !== surface.tabs)
    ) {
        attached.dispose();
        attached = undefined;
    }

    if (!route || !surface) return;
    attached ??= attachReviewTab(route, surface);
    attached.sync(url);
}

function start(): void {
    // ADO mounts and replaces the PR tab bar asynchronously.
    new MutationObserver(syncPage).observe(document.body, { childList: true, subtree: true });
    const urlChanges = window as Window & { onurlchange?: null };
    if (urlChanges.onurlchange === null) window.addEventListener("urlchange", syncPage);
    else window.setInterval(syncPage, 500);
    window.addEventListener("popstate", syncPage);
    syncPage();
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
} else {
    start();
}
