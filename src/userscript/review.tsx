import "../shell/styles.scss";

import { createRoot } from "react-dom/client";

import { initLocaleFromHost } from "../i18n";
import { buildReposFileUrl } from "../markdown/docLinks";
import { PrTabApp, type PrPageHost } from "../pr-tab/PrTabApp";
import { prBranchVersion } from "../pr-tab/prContext.helpers";
import { prTabRoutePath } from "../pr-tab/prTabApp.helpers";
import { withDeepLinkTarget } from "../shell/deepLink";
import { ErrorBoundary } from "../telemetry";
import { syncHostTheme } from "../theme/theme";
import { readUserscriptUser } from "./hostSdk";
import { updateReviewRoute, type UserscriptPrRoute } from "./route";
import { startUserscriptSession } from "./session";

function pageHost(route: UserscriptPrRoute): PrPageHost {
    return {
        orgUrl: route.orgUrl,
        pageUrl: route.pageUrl,
        readUser: readUserscriptUser,
        reviewLink(path, target, range) {
            const url = new URL(route.pageUrl);
            const linked = new URL(withDeepLinkTarget(url.href, target) ?? url.href);

            return updateReviewRoute(url, {
                ...Object.fromEntries(linked.searchParams),
                open: "1",
                path: prTabRoutePath(path),
                ...(range && { iteration: String(range.iteration), base: String(range.base) }),
            }).href;
        },
        openDoc(ctx, target) {
            const url = buildReposFileUrl(
                { orgUrl: route.orgUrl, project: route.project, repoName: route.repository },
                target.path,
                prBranchVersion(ctx.pr),
            );

            const file = new URL(url);

            if (target.kind === "hub-doc" && target.hash) {
                file.searchParams.set("anchor", target.hash);
            }

            window.open(file, "_blank", "noopener,noreferrer");
        },
    };
}

export async function mountReview(
    panel: HTMLDialogElement,
    mount: HTMLElement,
    route: UserscriptPrRoute,
    signal: AbortSignal,
): Promise<void> {
    await initLocaleFromHost(() => document.documentElement.lang);
    if (signal.aborted) return;

    const stopSession = startUserscriptSession(route);
    const stopTheme = syncHostTheme(panel);
    const root = createRoot(mount);
    signal.addEventListener(
        "abort",
        () => {
            stopSession();
            stopTheme();
            root.unmount();
        },
        { once: true },
    );
    root.render(
        <ErrorBoundary source="pr-tab">
            <PrTabApp pageHost={pageHost(route)} />
        </ErrorBoundary>,
    );
}
