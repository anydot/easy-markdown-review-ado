import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";

const directory = "build/userscript";
const name = "easy-markdown-review.user.js";
assert.deepEqual(await readdir(directory), [name], "The install must not require build sidecars");
const script = await readFile(join(directory, name), "utf8");
assert.ok(script.startsWith("// ==UserScript==\n"));
assert.match(script, /^\/\/ @grant +window\.onurlchange$/m);
assert.ok(script.includes((await readFile("LICENSE", "utf8")).trimEnd()));

const metadata = script.slice(0, script.indexOf("// ==/UserScript=="));
assert.doesNotMatch(metadata, /^\/\/ @include\b/m);
const matches = [...metadata.matchAll(/^\/\/ @match +(\S+)$/gm)].map(([, pattern]) => pattern);
assert.deepEqual(matches, [
    "https://dev.azure.com/*/pullrequest/*",
    "https://*.visualstudio.com/*/pullrequest/*",
]);

function matchesMetadata(href, patterns) {
    const url = new URL(href);
    return patterns.some((pattern) => {
        const [, host, path] = /^https:\/\/([^/]+)(\/.*)$/.exec(pattern);
        const domain = host.replace(/^\*\./, "");
        const hostMatches =
            url.hostname === domain ||
            (host.startsWith("*.") && url.hostname.endsWith(`.${domain}`));
        const pathPattern = path.split("*").map(RegExp.escape).join(".*");
        return (
            url.protocol === "https:" &&
            hostMatches &&
            new RegExp(`^${pathPattern}$`).test(url.pathname + url.search)
        );
    });
}

for (const prefix of [
    "https://dev.azure.com/team/Project",
    "https://team.visualstudio.com/Project",
]) {
    const pr = `${prefix}/_git/Docs/pullrequest/123`;
    for (const suffix of ["", "?_a=files&path=/docs/readme.md", "/#discussion"]) {
        assert.ok(matchesMetadata(pr + suffix, matches), pr + suffix);
    }

    for (const url of [
        prefix,
        `${prefix}/_git/Docs/pullrequests`,
        "https://dev.azure.com.example.com/team/Project/_git/Docs/pullrequest/123",
        "https://team.visualstudio.com.example.com/Project/_git/Docs/pullrequest/123",
    ]) {
        assert.ok(!matchesMetadata(url, matches), url);
    }
}

const dependencies = [];
for (const [, entry] of metadata.matchAll(/^\/\/ @require +(\S+)$/gm)) {
    const pinned =
        /^https:\/\/cdn\.jsdelivr\.net\/npm\/([^@/]+)@([\d.]+)\/([^#]+)#sha256=([a-f0-9]{64})$/.exec(
            entry,
        );
    assert.ok(pinned, `Expected a version and SHA-256 pin for ${entry}`);
    const [, pkg, version, path, hash] = pinned;
    const root = join("node_modules", pkg);
    const bytes = await readFile(join(root, path));
    assert.equal(JSON.parse(await readFile(join(root, "package.json"), "utf8")).version, version);
    assert.equal(createHash("sha256").update(bytes).digest("hex"), hash);
    dependencies.push(bytes.toString("utf8"));
}
assert.ok(Buffer.byteLength(script) < 5 * 1024 ** 2, "Keep the userscript under 5 MiB");

const browser = await chromium.launch({ channel: process.env.EMR_BROWSER_CHANNEL });
const user = { id: "3d43770a-b82e-4154-9897-d5294e100afd", displayName: "Review User" };
const baseCommit = "a".repeat(40);
const sourceCommit = "b".repeat(40);
const prPath = "/team/Project/_git/Docs/pullrequest/";
const modern = "https://dev.azure.com";
const legacy = "https://team.visualstudio.com";
const posted = [];
const likes = [];
const unexpected = [];
const errors = [];
const warnings = [];
let rejecting = false;
let losingResponse = false;
let writeAttempts = 0;
const prHeading = "Markdown review fixture";

async function mockAdo(route) {
    const request = route.request();
    const { pathname, searchParams, origin } = new URL(request.url());
    const path = pathname.toLowerCase().replace(/\/$/, "");
    const prId = Number(/\/pullrequests?\/(\d+)/.exec(path)?.[1] ?? 1);
    const method = request.method();
    if (request.isNavigationRequest()) {
        return route.fulfill({
            contentType: "text/html",
            body: `<!doctype html><html lang="en"><body><main id="root">
                <div class="repos-pr-details-page" style="display:flex;flex-direction:column;height:95vh">
                    <h1>Native PR header</h1>
                    <div class="repos-pr-details-page-tabbar">
                        <div role="tablist">
                            <button role="tab" aria-selected="true" class="selected">Files</button>
                        </div>
                    </div>
                    <div class="page-content">Native PR content</div>
                </div>
            </main></body></html>`,
        });
    }

    if (!path.includes("/_apis/")) {
        // The shared comment back-link badge can reference the public image.
        if (origin === "https://img.shields.io") return route.fulfill({ status: 204 });
        unexpected.push(request.url());
        return route.abort();
    }

    assert.equal(request.headers()["authorization"], undefined);
    assert.equal(request.headers()["x-tfs-fedauthredirect"], "Suppress");
    const json = (body) => route.fulfill({ json: body });
    if (path.endsWith("/connectiondata")) {
        return json({ authorizedUser: { id: user.id, providerDisplayName: user.displayName } });
    }
    if (path.endsWith("/_apis/projects/project"))
        return json({ id: "project-id", name: "Project" });
    if (/\/_apis\/git\/pullrequests\/\d+$/.test(path)) {
        return json({
            pullRequestId: prId,
            title: `PR ${prId}`,
            repository: { id: "repo-id", name: "Docs" },
        });
    }
    if (path.endsWith("/iterations")) {
        return json([
            {
                id: 1,
                commonRefCommit: { commitId: baseCommit },
                sourceRefCommit: { commitId: sourceCommit },
            },
        ]);
    }
    if (path.endsWith("/iterations/1/changes")) {
        return json({
            changeEntries: ["/README.md", "/SECOND.md"].map((path) => ({
                changeType: 2,
                item: { path },
            })),
        });
    }
    if (path.endsWith("/filediffs")) {
        const diff = {
            changeType: 1,
            originalLineNumberStart: 2,
            originalLinesCount: 0,
            modifiedLineNumberStart: 3,
            modifiedLinesCount: 1,
        };
        return json([{ path: "/README.md", lineDiffBlocks: [diff] }]);
    }
    if (path.endsWith("/items")) {
        if (searchParams.get("path") === "/SECOND.md") {
            return route.fulfill({
                contentType: "application/octet-stream",
                body: "# Second document\n\nA second Markdown file.",
            });
        }
        const isBase = Array.from(searchParams.values()).includes(baseCommit);
        const paragraph = isBase ? "" : "Review this paragraph in the rendered document.";
        const generatedContent = [
            "Euler's identity: $e^{i\\pi}+1=0$",
            "```mermaid",
            "graph TD",
            "First --> Second",
            "```",
            "```mermaid",
            "mindmap",
            "  root",
            "    child",
            "```",
        ].join("\n");
        return route.fulfill({
            contentType: "application/octet-stream",
            body: `# ${prHeading}\n\n${paragraph}\n\n${generatedContent}\n`,
        });
    }
    if (path.endsWith("/threads") && method === "GET") return json(prId === 1 ? posted : []);
    if (path.endsWith("/threads") && method === "POST") {
        writeAttempts++;
        if (rejecting) return route.fulfill({ status: 403, json: { message: "Write denied" } });
        if (losingResponse) return route.abort("connectionreset");
        const thread = request.postDataJSON();
        const result = {
            ...thread,
            id: posted.length + 1,
            comments: [
                {
                    ...thread.comments[0],
                    id: 1,
                    author: user,
                    publishedDate: new Date().toISOString(),
                },
            ],
        };
        posted.push(result);
        return json(result);
    }
    if (path.endsWith("/likes") && method === "POST") {
        likes.push(prId);
        return route.fulfill({ status: 204 });
    }
    unexpected.push(`${method} ${request.url()}`);
    return route.fulfill({ status: 404 });
}

async function composeComment(panel, text) {
    const paragraph = panel.locator(".emr-rendered p").first();
    const bubble = panel.getByRole("button", { name: /add comment/i });
    await expect
        .poll(async () => {
            await paragraph.evaluate((element) => {
                const range = document.createRange();
                range.selectNodeContents(element);
                const selection = window.getSelection();
                selection.removeAllRanges();
                selection.addRange(range);
                element.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
            });
            return bubble.isVisible();
        })
        .toBe(true);
    await bubble.click();
    const draft = panel.locator(".emr-balloon.is-draft");
    await draft.locator("textarea").fill(text);
    await draft.getByRole("button", { name: "Comment", exact: true }).click();
}

try {
    const context = await browser.newContext({ locale: "en-US" });
    await context.route("**/*", mockAdo);
    await context.addInitScript({
        content: `if ((${matchesMetadata.toString()})(location.href, ${JSON.stringify(matches)})) {\n${[...dependencies, script].join("\n;\n")}\n}`,
    });
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
        if (message.type() === "warning" || message.type() === "error")
            warnings.push(message.text());
    });
    await page.goto(`${modern}${prPath}not-a-number`);
    await expect(page.getByRole("tab", { name: "Markdown Review" })).toHaveCount(0);
    const previousDraft = { path: "/SECOND.md", threadId: "__new__", body: "Existing draft" };
    await page.evaluate(
        (draft) => localStorage.setItem("emr:comment-draft:pr", JSON.stringify(draft)),
        previousDraft,
    );
    await page.goto(`${modern}${prPath}1?path=/native`);
    const tab = page.getByRole("tab", { name: "Markdown Review" });
    const filesTab = page.getByRole("tab", { name: "Files" });
    const panel = page.getByRole("tabpanel", { name: "Markdown Review" });
    const nativeContent = page.getByText("Native PR content");
    await expect(nativeContent).toBeVisible();
    await tab.click();
    await expect(panel.getByRole("heading", { name: prHeading })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Native PR header" })).toBeVisible();
    await expect(nativeContent).toBeHidden();
    await expect(tab).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("#root")).not.toHaveCSS("font-size", "14px");
    await expect(panel.locator(".emr-app")).toHaveCSS("display", "flex");
    await expect(panel.locator(".emr-diff-line-wash").first()).toBeVisible();
    await expect(panel.locator(".emr-math .katex")).toBeVisible();
    await expect(panel.locator('.emr-mermaid[data-hydrated="true"] svg')).toHaveCount(2);
    assert.equal(new URL(page.url()).searchParams.get("path"), "/native");

    await panel.getByText("SECOND.md", { exact: true }).click();
    await expect(panel.getByRole("heading", { name: "Second document" })).toBeVisible();
    await panel.getByText("README.md", { exact: true }).click();
    await expect(panel.getByRole("heading", { name: prHeading })).toBeVisible();

    await panel.getByRole("button", { name: "New comment", exact: true }).click();
    const fileDraft = panel.locator(".emr-balloon.is-draft");
    await expect(fileDraft.locator("textarea")).toBeVisible();
    await fileDraft.locator("textarea").fill("A draft to keep.");
    await panel.getByText("SECOND.md", { exact: true }).click();
    await expect(panel.getByRole("heading", { name: "Second document" })).toBeVisible();
    await panel.getByRole("button", { name: "New comment", exact: true }).click();
    const draftGuard = panel.getByRole("dialog", { name: "Unsaved comment draft" });
    await expect(draftGuard).toHaveCSS("position", "absolute");
    await draftGuard.getByRole("button", { name: "Keep editing" }).click();
    await panel.getByText("README.md", { exact: true }).click();
    await expect(fileDraft.locator("textarea")).toHaveValue("A draft to keep.");
    await fileDraft.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(fileDraft).toHaveCount(0);
    assert.deepEqual(
        await page.evaluate(() => JSON.parse(localStorage.getItem("emr:comment-draft:pr"))),
        previousDraft,
    );

    await composeComment(panel, "A comment sent by the userscript.");
    const comment = panel
        .locator(".emr-balloon:not(.is-draft)")
        .filter({ hasText: "A comment sent by the userscript." });
    await expect(comment).toBeVisible();
    assert.match(posted[0].comments[0].content, /emr-comment=/);
    await comment.getByRole("button", { name: "Like this comment" }).click();
    await expect.poll(() => likes).toEqual([1]);

    await page.reload();
    await expect(comment).toBeVisible();
    rejecting = true;
    await composeComment(panel, "A denied comment.");
    await expect(panel.locator(".emr-toast--error")).toBeVisible();
    assert.equal(writeAttempts, 2, "A permission failure must not be retried");
    rejecting = false;
    losingResponse = true;
    await panel
        .locator(".emr-balloon.is-draft")
        .getByRole("button", { name: "Comment", exact: true })
        .click();
    await expect.poll(() => writeAttempts).toBe(3);
    await expect(panel.locator(".emr-balloon.is-draft")).toBeVisible();
    assert.equal(posted.length, 1, "Failed writes must not appear as posted comments");

    await page.evaluate((path) => history.pushState({}, "", path), `${prPath}2`);
    await expect(panel).toHaveCount(0);
    await expect(tab).toHaveCount(1);
    await tab.click();
    await expect(panel.getByRole("heading", { name: prHeading })).toBeVisible();
    await expect(comment).toHaveCount(0);
    await filesTab.click();
    await expect(panel).toHaveCount(0);
    await expect(nativeContent).toBeVisible();
    await expect(filesTab).toHaveAttribute("aria-selected", "true");
    assert.equal(new URL(page.url()).searchParams.get("emr-open"), null);

    await page.goto(
        `${legacy}/Project/_git/Docs/pullrequest/2?_a=files&path=/docs/readme.md&emr-open=1`,
    );
    await expect(panel.getByRole("heading", { name: prHeading })).toBeVisible();
    assert.equal(new URL(page.url()).searchParams.get("path"), "/docs/readme.md");
    assert.equal(writeAttempts, 3, "An ambiguous network failure must not be retried");
    assert.deepEqual(
        unexpected,
        [],
        "The script must not fetch sibling bundle assets or other APIs",
    );
    assert.deepEqual(errors, [], "Uncaught errors in installed userscript");
    console.log("Userscript browser smoke test passed.");
} catch (error) {
    console.error({ writeAttempts, posted: posted.length, likes, unexpected, errors, warnings });
    throw error;
} finally {
    await browser.close();
}
