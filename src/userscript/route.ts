const REVIEW_PREFIX = "emr-";
const REVIEW_PARAMS = ["open", "path", "iteration", "base", "comment", "anchor", "text"];

export interface UserscriptPrRoute {
    org: string;
    orgUrl: string;
    project: string;
    repository: string;
    pullRequestId: number;
    pageUrl: string;
}

function decodeSegment(encoded: string): string {
    const text = decodeURIComponent(encoded);

    if (text.includes("/") || text.includes("\\")) {
        throw new URIError("Invalid Azure DevOps URL segment.");
    }

    return text;
}

function organizationScope(
    url: URL,
): { org: string; orgUrl: string; projectPath: string } | undefined {
    if (url.hostname === "dev.azure.com") {
        const parts = /^\/([a-z0-9][a-z0-9-]*)(\/.*)$/i.exec(url.pathname);
        if (!parts) return undefined;
        const [, org, projectPath] = parts;

        return { org, orgUrl: `${url.origin}/${org}`, projectPath };
    }

    const host = /^([a-z0-9][a-z0-9-]*)\.visualstudio\.com$/.exec(url.hostname);

    return host ? { org: host[1], orgUrl: url.origin, projectPath: url.pathname } : undefined;
}

export function parseUserscriptPrRoute(url: URL): UserscriptPrRoute | undefined {
    if (
        url.protocol !== "https:" ||
        url.port !== "" ||
        url.username !== "" ||
        url.password !== ""
    ) {
        return undefined;
    }

    const scope = organizationScope(url);
    if (!scope) return undefined;
    const parts = /^\/([^/]+)\/_git\/([^/]+)\/pullrequest\/([1-9]\d*)\/?$/i.exec(scope.projectPath);
    if (!parts) return undefined;

    const [, project, repository, id] = parts;
    const pullRequestId = Number(id);
    if (!Number.isSafeInteger(pullRequestId)) return undefined;

    try {
        return {
            org: scope.org,
            orgUrl: scope.orgUrl,
            project: decodeSegment(project),
            repository: decodeSegment(repository),
            pullRequestId,
            pageUrl: `${url.origin}${url.pathname.replace(/\/$/, "")}`,
        };
    } catch (error) {
        if (!(error instanceof URIError)) throw error;

        return undefined;
    }
}

export function readReviewRoute(url: URL): Record<string, string> {
    const route = Object.fromEntries(
        REVIEW_PARAMS.flatMap((name) => {
            const value = url.searchParams.get(`${REVIEW_PREFIX}${name}`);

            return value === null ? [] : [[name, value]];
        }),
    );

    const nativePath = url.searchParams.get("path");

    if (url.searchParams.get(`${REVIEW_PREFIX}path`) === null && nativePath !== null) {
        route["path"] = nativePath;
    }

    return route;
}

export function updateReviewRoute(url: URL, updates: Record<string, string>): URL {
    const result = new URL(url);

    for (const name of REVIEW_PARAMS) {
        const value = updates[name];
        const key = `${REVIEW_PREFIX}${name}`;
        if (value) result.searchParams.set(key, value);
        else if (value === "") result.searchParams.delete(key);
    }

    return result;
}
