// Webpack uses this host adapter only in the userscript build. The generated
// Azure DevOps clients are still responsible for REST routes and serialization.
import { CommonServiceIds } from "azure-devops-extension-api";

import { readReviewRoute, updateReviewRoute } from "./route";
import { readUserscriptJson, requireUserscriptSession } from "./session";

export interface UserscriptUser {
    id: string;
    displayName: string;
}

export async function readUserscriptUser(): Promise<UserscriptUser> {
    const { authorizedUser } = await readUserscriptJson<{
        authorizedUser?: { id?: string; providerDisplayName?: string; customDisplayName?: string };
    }>("_apis/connectionData?api-version=7.1-preview.1");

    const id = authorizedUser?.id;
    const displayName = authorizedUser?.customDisplayName ?? authorizedUser?.providerDisplayName;

    if (id == null || id === "" || displayName == null || displayName === "") {
        throw new Error("Azure DevOps did not return a signed-in identity.");
    }

    return { id, displayName };
}

export function getConfiguration(): { pullRequestId: number } {
    return { pullRequestId: requireUserscriptSession().route.pullRequestId };
}

export function getHost(): { name: string } {
    return { name: requireUserscriptSession().route.org };
}

export function getWebContext(): undefined {
    return undefined;
}

export function getExtensionContext(): never {
    throw new Error("The userscript does not have a Marketplace extension identity.");
}

export function getUser(): never {
    throw new Error("Read the signed-in Azure DevOps identity before mounting the userscript.");
}

export async function getAccessToken(): Promise<never> {
    throw new Error("The userscript uses same-origin Azure DevOps requests, not access tokens.");
}

const navigation = {
    getQueryParams: () => readReviewRoute(new URL(window.location.href)),
    setQueryParams: (updates: Record<string, string>) => {
        requireUserscriptSession();
        history.replaceState(history.state, "", updateReviewRoute(new URL(location.href), updates));
    },
    openNewWindow: (url: string) => window.open(url, "_blank", "noopener,noreferrer"),
};

export async function getService(id: CommonServiceIds): Promise<unknown> {
    const { route } = requireUserscriptSession();

    switch (id) {
        case CommonServiceIds.LocationService:
            return { getResourceAreaLocation: async () => `${route.orgUrl}/` };
        case CommonServiceIds.ProjectPageService:
            return {
                getProject: () =>
                    readUserscriptJson(
                        `_apis/projects/${encodeURIComponent(route.project)}?api-version=7.1`,
                    ),
            };
        case CommonServiceIds.HostNavigationService:
            return navigation;
        case CommonServiceIds.ExtensionDataService:
        case CommonServiceIds.GlobalMessagesService:
        case CommonServiceIds.HostPageLayoutService:
        default:
            throw new Error(
                `Azure DevOps extension service is unavailable in the userscript: ${id}`,
            );
    }
}
