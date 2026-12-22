module.exports = function scopeUserscriptCss(css) {
    const scoped = this.resourcePath.endsWith("styles.scss")
        ? css
              .replace(/^html,\s*body,\s*#root\s*\{/m, "#emr-userscript-root {")
              .replaceAll("#root", "#emr-userscript-root")
              .replaceAll(":root", ":scope")
        : css;

    return `@scope (#emr-userscript-panel) {\n${scoped}\n}`;
};
