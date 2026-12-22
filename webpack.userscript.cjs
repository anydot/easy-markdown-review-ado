const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const webpack = require("webpack");
const TerserPlugin = require("terser-webpack-plugin");

const extensionConfig = require("./webpack.config.cjs");
const { version, license } = require("./package.json");
const licenseNotice = readFileSync(path.resolve(__dirname, "LICENSE"), "utf8").trimEnd();

function pinnedRequire(pkg, file) {
    const manifest = require.resolve(`${pkg}/package.json`);
    const { version: dependencyVersion } = JSON.parse(readFileSync(manifest, "utf8"));
    const bytes = readFileSync(path.join(path.dirname(manifest), file));
    const hash = createHash("sha256").update(bytes).digest("hex");

    return `// @require      https://cdn.jsdelivr.net/npm/${pkg}@${dependencyVersion}/${file}#sha256=${hash}`;
}

const metadata = [
    "// ==UserScript==",
    "// @name         Easy Markdown Review for Azure DevOps",
    "// @namespace    easy-markdown-review-ado",
    `// @version      ${version}`,
    "// @description  Review rendered Markdown and discuss changes in Azure DevOps pull requests.",
    `// @license      ${license}`,
    "// @match        https://dev.azure.com/*/pullrequest/*",
    "// @match        https://*.visualstudio.com/*/pullrequest/*",
    "// @noframes",
    "// @run-at       document-idle",
    "// @sandbox      DOM",
    "// @grant        window.onurlchange",
    pinnedRequire("react", "umd/react.production.min.js"),
    pinnedRequire("react-dom", "umd/react-dom.production.min.js"),
    "// ==/UserScript==",
].join("\n");

module.exports = () => {
    const config = extensionConfig({}, { mode: "production" });
    const styleRule = config.module.rules.find((rule) => rule.test?.test("shell.scss"));
    const assetRule = config.module.rules.find((rule) => rule.test?.test("font.woff2"));

    styleRule.use = [
        "style-loader",
        styleRule.use[1],
        path.resolve(__dirname, "scripts/scope-userscript-css.cjs"),
        styleRule.use[2],
    ];
    assetRule.type = "asset/inline";

    return {
        ...config,
        entry: "./src/userscript/entry.ts",
        output: {
            path: path.resolve(__dirname, "build/userscript"),
            filename: "easy-markdown-review.user.js",
            publicPath: "",
            clean: true,
        },
        devtool: false,
        externals: { react: "React", "react-dom": "ReactDOM", "react-dom/client": "ReactDOM" },
        resolve: {
            ...config.resolve,
            alias: {
                ...config.resolve.alias,
                "azure-devops-extension-sdk$": path.resolve(__dirname, "src/userscript/hostSdk.ts"),
                "@excalidraw/excalidraw$": false,
            },
        },
        plugins: [
            new webpack.DefinePlugin({
                __EMR_USERSCRIPT__: "true",
                __EMR_DEV_FAULTS__: "false",
                __EMR_TELEMETRY_CONFIG__: "undefined",
                "import.meta.url": "undefined",
            }),
            new webpack.NormalModuleReplacementPlugin(/^\.\/Fetch$/, (resource) => {
                if (/[\\/]azure-devops-extension-api[\\/]Common$/.test(resource.context)) {
                    resource.request = path.resolve(__dirname, "src/userscript/session.ts");
                }
            }),
            new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 }),
            new webpack.BannerPlugin({
                banner: `${metadata}\n/*\n${licenseNotice}\n*/`,
                raw: true,
                entryOnly: true,
                stage: webpack.Compilation.PROCESS_ASSETS_STAGE_REPORT,
            }),
        ],
        optimization: {
            splitChunks: false,
            runtimeChunk: false,
            minimizer: [
                new TerserPlugin({
                    extractComments: false,
                    terserOptions: { format: { comments: /@preserve|@license|@cc_on|^!/i } },
                }),
            ],
        },
        performance: { hints: false },
    };
};
