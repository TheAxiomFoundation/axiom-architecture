import assert from "node:assert/strict";
import { after, test } from "node:test";
import { Children, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReactFlow } from "@xyflow/react";
import { createServer } from "vite";

const vite = await createServer({ server: { middlewareMode: true }, appType: "custom" });
after(() => vite.close());
const { App } = await vite.ssrLoadModule("/src/App.tsx");
const { DetailPanel } = await vite.ssrLoadModule("/src/components/DetailPanel.tsx");
const { SceneSwitcher } = await vite.ssrLoadModule("/src/components/SceneSwitcher.tsx");

function propsOf(element, type) {
  if (element.type === type) return element.props;
  for (const child of Children.toArray(element.props?.children)) {
    const props = propsOf(child, type);
    if (props) return props;
  }
}

// Call App inside React's server renderer so its hooks persist across render-phase
// updates. Each callback triggers the next render without mounting the canvas.
function ingestViews(...actions) {
  const views = [];
  function Probe() {
    const tree = App();
    const scenes = propsOf(tree, SceneSwitcher);
    if (scenes.activeId !== "ingest") {
      scenes.onChange("ingest");
      return null;
    }
    const view = { graph: propsOf(tree, ReactFlow), panel: propsOf(tree, DetailPanel) };
    const act = actions[views.length];
    views.push(view);
    act?.(view);
    return null;
  }
  renderToStaticMarkup(createElement(Probe));
  assert.equal(views.length, actions.length + 1);
  return views;
}

const clickFetchers = ({ graph }) => graph.onNodeClick(null, { id: "fetchers" });
const hoverParsers = ({ graph }) => graph.onNodeMouseEnter(null, { id: "parsers" });

function assertFetchers(panel) {
  assert.equal(panel.node.id, "fetchers");
  assert.deepEqual(panel.incoming.map(({ node }) => node.id),
    ["ecfr", "usc", "state-sources", "canada-source", "irs-bulk"]);
  assert.deepEqual(panel.outgoing.map(({ node }) => node.id), ["parsers"]);
}

test("the panel keeps the clicked relationships through hover and follows a new selection", () => {
  const [, selected, hovered, changed, closed] = ingestViews(
    clickFetchers,
    hoverParsers,
    ({ panel }) => panel.onSelectNode("ecfr"),
    ({ panel }) => panel.onClose(),
  );
  assertFetchers(selected.panel);
  assertFetchers(hovered.panel);

  assert.equal(changed.panel.node.id, "ecfr");
  assert.deepEqual(changed.panel.incoming, []);
  assert.deepEqual(changed.panel.outgoing.map(({ node }) => node.id), ["fetchers"]);
  assert.equal(closed.panel, undefined);
});

test("hovering Parsers highlights its neighbors and edges while Fetchers is selected", () => {
  const [, , hovered] = ingestViews(clickFetchers, hoverParsers);
  const { nodes, edges } = hovered.graph;
  assert.deepEqual(nodes.filter((n) => n.data.selected).map((n) => n.id), ["parsers"]);
  assert.deepEqual(nodes.filter((n) => n.data.related).map((n) => n.id), ["fetchers", "adapters"]);
  assert.deepEqual(edges.filter((e) => e.data.highlighted).map((e) => [e.source, e.target]),
    [["fetchers", "parsers"], ["parsers", "adapters"]]);
});

test("hovering without a selection highlights the graph without opening the panel", () => {
  const [, hovered] = ingestViews(hoverParsers);
  assert.ok(hovered.graph.nodes.some((n) => n.id === "parsers" && n.data.selected));
  assert.equal(hovered.panel, undefined);
});
