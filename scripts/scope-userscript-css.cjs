module.exports = function scopeUserscriptCss(css) {
    let scoped = css;
    if (this.resourcePath.endsWith("styles.scss")) {
        scoped = css
            .replace(/^html,\s*body,\s*#root\s*\{/m, "#emr-userscript-root {")
            .replaceAll("#root", "#emr-userscript-root")
            .replaceAll(":root", ":scope");
        scoped +=
            "\n.emr-draft-guard-overlay, .emr-generated-source-overlay { position: absolute; }";
    } else if (this.resourcePath.endsWith("katex.min.css")) {
        // All supported browsers can use WOFF2; avoid embedding each font three times.
        scoped = css.replace(/,url\(fonts\/[^)]+\.(?:woff|ttf)\) format\("[^"]+"\)/g, "");
    }

    return `@scope (#emr-userscript-panel) {\n${scoped}\n}`;
};
