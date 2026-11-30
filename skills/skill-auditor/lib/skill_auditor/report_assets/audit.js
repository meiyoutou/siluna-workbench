(() => {
  "use strict";
  const report = JSON.parse(document.getElementById("audit-data").textContent);
  const namespace = "http://www.w3.org/2000/svg";
  const basisLabels = {code: "代码可确认", instruction: "入口约定", unverified: "待核实"};
  const kindLabels = {actor: "使用方", agent: "宿主智能体", script: "执行脚本", schema: "数据契约", asset: "模板资源", input: "输入", process: "处理步骤", decision: "检查 / 分支", store: "中间数据", output: "输出", external: "外部依赖"};
  const diagrams = new Map();
  const measurement = document.createElement("canvas").getContext("2d");
  const svgElement = (name, attributes = {}) => {
    const element = document.createElementNS(namespace, name);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    return element;
  };
  const wrap = (text, width, maxLines = 3, font = "600 14px sans-serif") => {
    const lines = [];
    let current = "";
    measurement.font = font;
    for (const character of text) {
      if (measurement.measureText(current + character).width > width && current) { lines.push(current); current = ""; }
      current += character;
    }
    if (current) lines.push(current);
    if (lines.length > maxLines) {
      lines.length = maxLines;
      while (measurement.measureText(lines[maxLines - 1] + "…").width > width) lines[maxLines - 1] = lines[maxLines - 1].slice(0, -1);
      lines[maxLines - 1] += "…";
    }
    return lines;
  };
  function multiline(parent, lines, x, y, className, lineHeight) {
    const text = svgElement("text", {x, y, class: className, "text-anchor": "middle"});
    lines.forEach((line, index) => {
      const span = svgElement("tspan", {x, dy: index ? lineHeight : 0});
      span.textContent = line; text.append(span);
    });
    parent.append(text);
  }
  function inspect(tool, graphName, node) {
    const inspector = tool.querySelector(".node-inspector");
    inspector.hidden = false;
    inspector.replaceChildren();
    const title = document.createElement("h4"); title.textContent = node.label;
    const paragraph = document.createElement("p"); paragraph.textContent = node.responsibility + " · " + basisLabels[node.basis];
    const links = document.createElement("div"); links.className = "source-links";
    const evidenceDetails = document.createElement("details"); evidenceDetails.className = "evidence-details";
    evidenceDetails.id = "node-evidence-" + graphName + "-" + node.id;
    const evidenceSummary = document.createElement("summary"); evidenceSummary.textContent = "节点原文依据"; evidenceDetails.append(evidenceSummary);
    for (const evidence of node.evidence) {
      const source = document.createElement("a"); source.className = "source-link"; source.href = "#" + evidenceDetails.id;
      source.addEventListener("click", () => { evidenceDetails.open = true; });
      source.textContent = evidence.path + ":" + evidence.line; source.title = evidence.excerpt; links.append(source);
      const entry = document.createElement("div"); entry.className = "evidence-item";
      const path = document.createElement("span"); path.className = "evidence-path"; path.textContent = source.textContent;
      const excerpt = document.createElement("pre"); excerpt.textContent = evidence.excerpt;
      entry.append(path, excerpt); evidenceDetails.append(entry);
    }
    for (const [index, finding] of report.findings.entries()) {
      if (finding.review_state !== "dismissed" && finding.related_nodes?.[graphName]?.includes(node.id)) {
        const link = document.createElement("a"); link.className = "source-link"; link.href = "#issue-" + index;
        link.textContent = "问题：" + finding.title; links.append(link);
      }
    }
    inspector.append(title, paragraph, links, evidenceDetails);
    tool.querySelectorAll(".graph-node").forEach(element => element.classList.toggle("selected", element.dataset.node === node.id));
  }
  function renderDiagram(tool) {
    const name = tool.dataset.graph;
    const model = report.understanding?.[name];
    if (!model || !window.dagre) return;
    const viewport = tool.querySelector(".graph-viewport");
    const mobile = window.innerWidth < 781;
    const family = getComputedStyle(viewport).fontFamily;
    const graph = new dagre.graphlib.Graph({multigraph: true});
    graph.setGraph({rankdir: "TB", marginx: 24, marginy: 28, nodesep: 36, ranksep: 50, edgesep: 18, ranker: "network-simplex"});
    graph.setDefaultEdgeLabel(() => ({}));
    for (const node of model.nodes) {
      const width = mobile ? 208 : 188;
      const labels = wrap(node.label, width - 28, 3, "600 14px " + family);
      graph.setNode(node.id, {width, height: 75 + (labels.length - 1) * 18, labels});
    }
    model.edges.forEach((edge, index) => {
      const labels = wrap(edge.label, 78, 3, "11px " + family);
      graph.setEdge(edge.source, edge.target, {width: 86, height: labels.length * 14 + 8, labels, edge}, String(index));
    });
    dagre.layout(graph);
    const dimensions = graph.graph();
    const svg = svgElement("svg", {class: "graph-svg", role: "img", "aria-label": name === "architecture" ? "技能架构图" : "数据流转图", viewBox: `0 0 ${dimensions.width} ${dimensions.height}`});
    const definitions = svgElement("defs");
    for (const [id, fill] of [["normal", "#819a8d"], ["code", "#176c56"], ["unverified", "#b5862e"]]) {
      const marker = svgElement("marker", {id: `${name}-arrow-${id}`, viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: "auto-start-reverse"});
      marker.append(svgElement("path", {d: "M 0 0 L 10 5 L 0 10 z", fill})); definitions.append(marker);
    }
    svg.append(definitions);
    for (const reference of graph.edges()) {
      const positioned = graph.edge(reference), edge = positioned.edge;
      const points = positioned.points;
      const path = svgElement("path", {class: `graph-edge basis-${edge.basis}`, d: points.map((point, index) => `${index ? "L" : "M"}${point.x},${point.y}`).join(" "), "marker-end": `url(#${name}-arrow-${edge.basis === "instruction" ? "normal" : edge.basis})`});
      const title = svgElement("title"); title.textContent = edge.label + " · " + basisLabels[edge.basis]; path.append(title); svg.append(path);
      multiline(svg, positioned.labels, positioned.x, positioned.y - (positioned.labels.length - 1) * 7 + 4, "graph-edge-label", 14);
    }
    for (const node of model.nodes) {
      const location = graph.node(node.id);
      const group = svgElement("g", {class: `graph-node kind-${node.kind} basis-${node.basis}`, transform: `translate(${location.x - location.width / 2},${location.y - location.height / 2})`, tabindex: 0, role: "button", "aria-label": node.label + "：" + node.responsibility});
      group.dataset.node = node.id;
      group.append(svgElement("rect", {width: location.width, height: location.height, rx: 5}));
      group.append(svgElement("rect", {class: "node-band", x: 0, y: 8, width: 3, height: location.height - 16, rx: 1}));
      multiline(group, [kindLabels[node.kind]], location.width / 2, 20, "node-type", 12);
      multiline(group, location.labels, location.width / 2, 42, "node-label", 18);
      const issueCount = report.findings.filter(finding => finding.review_state !== "dismissed" && finding.related_nodes?.[name]?.includes(node.id)).length;
      if (issueCount) {
        group.append(svgElement("circle", {class: "issue-dot", cx: location.width - 3, cy: 4, r: 10}));
        multiline(group, [String(issueCount)], location.width - 3, 7.5, "issue-count", 10);
      }
      const title = svgElement("title"); title.textContent = node.responsibility; group.append(title);
      group.addEventListener("click", () => inspect(tool, name, node));
      group.addEventListener("keydown", event => { if (["Enter", " "].includes(event.key)) { event.preventDefault(); inspect(tool, name, node); } });
      svg.append(group);
    }
    viewport.replaceChildren(svg);
    const fitted = Math.min(1, (viewport.clientWidth - 24) / dimensions.width, mobile ? (550 - 24) / dimensions.height : 1);
    const state = {tool, name, svg, graph, model, dimensions, scale: mobile ? Math.max(fitted, .85) : fitted, fitted: Math.max(fitted, .22), mobile};
    diagrams.set(name, state);
    applyScale(state);
    tool.dataset.ready = "true";
  }
  function applyScale(state) {
    state.svg.setAttribute("width", Math.ceil(state.dimensions.width * state.scale));
    state.svg.setAttribute("height", Math.ceil(state.dimensions.height * state.scale));
    state.tool.querySelector(".graph-viewport").style.height = state.mobile ? "550px" : Math.ceil(state.dimensions.height * state.scale + 24) + "px";
    state.tool.querySelector(".zoom-value").textContent = Math.round(state.scale * 100) + "%";
  }
  document.querySelectorAll(".diagram-tool").forEach(tool => {
    renderDiagram(tool);
    tool.querySelectorAll("[data-action]").forEach(button => button.addEventListener("click", () => {
      const state = diagrams.get(tool.dataset.graph);
      if (!state) return;
      if (button.dataset.action === "zoom-in") state.scale = Math.min(2, state.scale * 1.2);
      if (button.dataset.action === "zoom-out") state.scale = Math.max(.22, state.scale / 1.2);
      if (button.dataset.action === "fit") state.scale = state.fitted;
      if (button.dataset.action === "fullscreen") {
        if (document.fullscreenElement) document.exitFullscreen?.(); else tool.requestFullscreen?.();
      }
      applyScale(state);
    }));
  });
  document.querySelectorAll("[data-node-link]").forEach(button => button.addEventListener("click", () => {
    const [diagram, identifier] = button.dataset.nodeLink.split(":");
    const state = diagrams.get(diagram);
    const node = state?.model.nodes.find(item => item.id === identifier);
    if (node) {
      inspect(state.tool, diagram, node);
      const viewport = state.tool.querySelector(".graph-viewport");
      const target = state.tool.querySelector('.graph-node[data-node="' + identifier + '"]');
      const bounds = viewport.getBoundingClientRect(), selected = target.getBoundingClientRect();
      viewport.scrollTo({left: viewport.scrollLeft + selected.left - bounds.left - (bounds.width - selected.width) / 2, top: viewport.scrollTop + selected.top - bounds.top - (bounds.height - selected.height) / 2, behavior: "instant"});
      state.tool.scrollIntoView({behavior: "smooth", block: "start"});
    }
  }));
  document.querySelector("[data-print]")?.addEventListener("click", () => window.print());
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) if (entry.isIntersecting) {
      document.querySelectorAll(".nav-link").forEach(link => link.classList.toggle("active", link.getAttribute("href") === "#" + entry.target.id));
    }
  }, {rootMargin: "-10% 0px -65% 0px", threshold: 0});
  document.querySelectorAll("main>section[id]").forEach(section => observer.observe(section));
  let resizeTimer;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer); resizeTimer = setTimeout(() => {
      document.querySelectorAll(".diagram-tool").forEach(tool => {
        const state = diagrams.get(tool.dataset.graph);
        if (!state || state.mobile !== (window.innerWidth < 781)) renderDiagram(tool);
      });
    }, 100);
  });
})();