import { parseUserscriptPrRoute, type UserscriptPrRoute } from "./route";

let active: { route: UserscriptPrRoute; controller: AbortController } | undefined;

export function startUserscriptSession(route: UserscriptPrRoute): () => void {
    const controller = new AbortController();
    active?.controller.abort();
    active = { route, controller };

    return () => {
        controller.abort();
        if (active?.controller === controller) active = undefined;
    };
}

export function requireUserscriptSession(): NonNullable<typeof active> {
    const current = parseUserscriptPrRoute(new URL(window.location.href));

    if (!active || current?.pageUrl !== active.route.pageUrl) {
        throw new DOMException("The Azure DevOps pull request changed.", "AbortError");
    }

    return active;
}

function allowsRequest(url: URL, route: UserscriptPrRoute, method: string): boolean {
    const orgUrl = new URL(route.orgUrl);
    const orgPrefix = `${orgUrl.pathname.replace(/\/$/, "").toLowerCase()}/`;

    if (
        url.origin !== orgUrl.origin ||
        url.username !== "" ||
        url.password !== "" ||
        !url.pathname.toLowerCase().startsWith(orgPrefix)
    ) {
        return false;
    }

    if (method === "GET" || method === "HEAD") return true;

    if (
        method === "POST" &&
        /\/_apis\/(?:git\/repositories\/[^/]+\/filediffs|wit\/wiql)$/i.test(url.pathname)
    ) {
        return true;
    }

    const thread = /\/_apis\/git\/repositories\/[^/]+\/pullrequests\/(\d+)\/threads(?:\/|$)/i.exec(
        url.pathname,
    );

    return (
        Number(thread?.[1]) === route.pullRequestId && ["POST", "PATCH", "DELETE"].includes(method)
    );
}

/** Transport for the generated ADO REST clients, not the extension token transport. */
export async function issueRequest(
    requestUrl: string,
    options: RequestInit = {},
): Promise<Response> {
    const { route, controller } = requireUserscriptSession();
    const url = new URL(requestUrl, route.orgUrl);

    if (!allowsRequest(url, route, (options.method ?? "GET").toUpperCase())) {
        throw Object.assign(
            new Error("Markdown Review blocked a request outside the permitted PR scope."),
            {
                retryable: false,
            },
        );
    }

    const headers = new Headers(options.headers);
    headers.delete("Authorization");
    headers.set("X-TFS-FedAuthRedirect", "Suppress");
    headers.set("X-VSS-ReauthenticationAction", "Suppress");
    headers.set("X-Requested-With", "XMLHttpRequest");

    const response = await fetch(url, {
        ...options,
        headers,
        mode: "same-origin",
        credentials: "same-origin",
        redirect: "error",
        signal: options.signal
            ? AbortSignal.any([options.signal, controller.signal])
            : controller.signal,
    });

    const isHtml = response.headers.get("content-type")?.includes("text/html") === true;

    if (!response.ok || isHtml) {
        const status = isHtml && response.ok ? 401 : response.status;

        const message =
            status === 401
                ? "Sign in to Azure DevOps in this tab, then try again."
                : `Azure DevOps rejected the request (HTTP ${status}).`;

        throw Object.assign(new Error(message), {
            status,
            headers: response.headers,
            retryable: status !== 401 && status !== 403,
        });
    }

    return response;
}

export async function readUserscriptJson<T>(path: string): Promise<T> {
    const { route } = requireUserscriptSession();

    const response = await issueRequest(`${route.orgUrl}/${path}`, {
        headers: { Accept: "application/json" },
    });

    return (await response.json()) as T;
}
