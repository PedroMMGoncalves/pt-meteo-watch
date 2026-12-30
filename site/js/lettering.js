// The charts are drawn in their own units and stretch to the width of their box. Without this
// their text would stretch too: 10 px on a phone and 34 px on a large monitor.
const sized = new ResizeObserver((entries) => {
  for (const { target: svg, contentRect: box } of entries) if (box.width) svg.style.setProperty("--k", (svg.viewBox.baseVal.width / box.width).toFixed(3));
});
/** Keep the text of the charts inside `root` at the size of the smallest text of the page. */
export function keepLettering(root) {
  const known = new WeakSet();
  const look = () => { for (const svg of root.querySelectorAll("svg[role=img][viewBox]")) if (!known.has(svg)) { known.add(svg); sized.observe(svg); } };
  new MutationObserver(look).observe(root, { childList: true, subtree: true });
  look();
}
