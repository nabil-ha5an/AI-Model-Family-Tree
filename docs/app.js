/* AI Model Family Tree - interactive figures (D3 v7) */
const PALETTE = ["#7aa2ff", "#ff8a65", "#5fd3a5", "#f6c453", "#c38bff", "#4fc3f7", "#ff6fa8", "#a3e05f"];
const OTHER = "#6b7385";
const fmt = d3.format(",");
const pct = d3.format(".1%");
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

Promise.all([d3.json("data/graph.json"), d3.json("data/stats.json")]).then(([graph, stats]) => {
  const S = stats.summary;
  const famCount = d3.rollup(graph.nodes, v => v.length, d => d.family);
  const families = [...famCount.entries()].filter(d => d[0] !== "mixed")
    .sort((a, b) => b[1] - a[1]).slice(0, PALETTE.length).map(d => d[0]);
  const color = f => { const i = families.indexOf(f); return i < 0 ? OTHER : PALETTE[i]; };

  kpis(S);
  network(graph, color, families);
  ccdf(stats.indegree, S.M3_degree);
  paChart(stats.pa, S.M7_preferential_attachment);
  orgBars(stats.org_share, color, S.M6_concentration);
  famArea(stats.family_monthly, color);
  genChart(stats.generations, S.M4_generations);
  robChart(stats.robustness, S.M8_robustness);
  explorer(graph, stats.top_models);
});

/* ---------------------------------------------------------------- helpers */
function frame(el, h = 320, m = { t: 12, r: 16, b: 42, l: 56 }) {
  const node = document.getElementById(el);
  node.innerHTML = "";
  const w = Math.max(300, node.clientWidth);
  const svg = d3.select(node).append("svg").attr("viewBox", `0 0 ${w} ${h}`);
  return { svg, w, h, m, iw: w - m.l - m.r, ih: h - m.t - m.b,
           g: svg.append("g").attr("transform", `translate(${m.l},${m.t})`) };
}
function axes(f, x, y, xl, yl, xf, yf) {
  f.g.append("g").attr("transform", `translate(0,${f.ih})`).call(d3.axisBottom(x).ticks(6, xf));
  f.g.append("g").call(d3.axisLeft(y).ticks(5, yf));
  f.g.append("text").attr("x", f.iw / 2).attr("y", f.ih + 36).attr("text-anchor", "middle").text(xl);
  f.g.append("text").attr("transform", "rotate(-90)").attr("x", -f.ih / 2).attr("y", -44)
    .attr("text-anchor", "middle").text(yl);
}
function rows(t) { return t.data.map(r => Object.fromEntries(t.columns.map((c, i) => [c, r[i]]))); }
function legendItem(svg, x, y, col, label, dash) {
  svg.append("line").attr("x1", x).attr("x2", x + 18).attr("y1", y).attr("y2", y)
    .attr("stroke", col).attr("stroke-width", 2.5).attr("stroke-dasharray", dash || null);
  svg.append("text").attr("x", x + 24).attr("y", y + 4).text(label);
}
function revealOnScroll(el, fn) {
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { fn(); io.disconnect(); } }),
    { threshold: 0.3 });
  io.observe(document.getElementById(el));
}

/* ---------------------------------------------------------------- KPIs */
function kpis(S) {
  const items = [
    [fmt(S.M1_basic.nodes), "models in the lineage graph"],
    [fmt(S.M1_basic.edges), "“built-from” links"],
    [pct(S.M6_concentration.top5_orgs_cum_share), "of derived models trace back to just 5 organisations"],
    [S.M4_generations.max_generation, "generations in the longest chain"],
  ];
  d3.select("#kpis").selectAll("div").data(items).join("div").attr("class", "kpi")
    .html(d => `<div class="v">${d[0]}</div><div class="l">${d[1]}</div>`);
}

/* ---------------------------------------------------------------- network */
function network(graph, color, families) {
  const canvas = document.getElementById("net"), box = canvas.parentElement;
  const ctx = canvas.getContext("2d"), tip = document.getElementById("tip");
  let W, H, dpr = window.devicePixelRatio || 1;
  function resize() {
    W = box.clientWidth; H = box.clientHeight;
    canvas.width = W * dpr; canvas.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  resize(); window.addEventListener("resize", resize);

  const months = [...new Set(graph.nodes.map(d => d.t))].sort();
  const byId = new Map(graph.nodes.map(d => [d.id, d]));
  const links = graph.links.map(l => ({ ...l, source: byId.get(l.source), target: byId.get(l.target) }))
    .filter(l => l.source && l.target);
  const r = d => 1.4 + 2.6 * Math.log10(1 + d.children);
  const labelSet = new Set(graph.nodes.slice().sort((a, b) => b.children - a.children).slice(0, 18).map(d => d.id));
  graph.nodes.forEach(d => { d.x = W / 2 + (Math.random() - .5) * 50; d.y = H / 2 + (Math.random() - .5) * 50; });

  const sim = d3.forceSimulation(graph.nodes)
    .force("link", d3.forceLink(links).distance(l => 6 + r(l.target) * 0.8).strength(0.9))
    .force("charge", d3.forceManyBody().strength(d => -5 - 6 * Math.log10(1 + d.children)).distanceMax(220))
    .force("x", d3.forceX(() => W / 2).strength(0.03))
    .force("y", d3.forceY(() => H / 2).strength(0.03))
    .force("collide", d3.forceCollide(d => r(d) + 0.5))
    .alphaDecay(0.01).on("tick", draw);

  const slider = document.getElementById("month");
  slider.max = months.length - 1; slider.value = months.length - 1;
  let cur = months[months.length - 1], hover = null, transform = d3.zoomIdentity;

  function visible(d) { return d.t <= cur; }
  function draw() {
    ctx.save(); ctx.clearRect(0, 0, W, H);
    ctx.translate(transform.x, transform.y); ctx.scale(transform.k, transform.k);
    ctx.globalAlpha = 0.25; ctx.strokeStyle = css("--muted"); ctx.lineWidth = 0.5 / transform.k;
    ctx.beginPath();
    for (const l of links) if (visible(l.source) && visible(l.target)) {
      ctx.moveTo(l.source.x, l.source.y); ctx.lineTo(l.target.x, l.target.y);
    }
    ctx.stroke(); ctx.globalAlpha = 1;
    for (const d of graph.nodes) if (visible(d)) {
      ctx.beginPath(); ctx.arc(d.x, d.y, r(d), 0, 2 * Math.PI);
      ctx.fillStyle = color(d.family); ctx.fill();
      if (d.t === cur) { ctx.strokeStyle = "#fff"; ctx.lineWidth = 1 / transform.k; ctx.stroke(); }
    }
    ctx.fillStyle = css("--ink"); ctx.font = `${11 / transform.k}px Inter`;
    for (const d of graph.nodes) if (visible(d) && labelSet.has(d.id))
      ctx.fillText(d.id.split("/").pop(), d.x + r(d) + 2, d.y + 3);
    if (hover) { ctx.beginPath(); ctx.arc(hover.x, hover.y, r(hover) + 3, 0, 2 * Math.PI);
      ctx.strokeStyle = css("--hot"); ctx.lineWidth = 2 / transform.k; ctx.stroke(); }
    ctx.restore();
  }
  function setMonth(i) {
    cur = months[i]; slider.value = i;
    document.getElementById("monthLabel").textContent = cur;
    const n = graph.nodes.filter(visible).length;
    document.getElementById("countLabel").textContent = `${fmt(n)} models shown`;
    sim.alpha(Math.max(sim.alpha(), 0.15)).restart();
  }
  slider.addEventListener("input", () => { stop(); setMonth(+slider.value); });
  let timer = null; const btn = document.getElementById("play");
  function stop() { if (timer) { clearInterval(timer); timer = null; btn.textContent = "▶ Play"; } }
  btn.addEventListener("click", () => {
    if (timer) return stop();
    let i = +slider.value >= months.length - 1 ? 0 : +slider.value;
    btn.textContent = "❚❚ Pause";
    timer = setInterval(() => { setMonth(i); if (++i >= months.length) stop(); }, 450);
  });
  setMonth(months.length - 1);

  d3.select(canvas).call(d3.zoom().scaleExtent([0.3, 8]).on("zoom", e => { transform = e.transform; draw(); }));
  canvas.addEventListener("mousemove", e => {
    const [mx, my] = transform.invert([e.offsetX, e.offsetY]);
    hover = null; let best = 64 / transform.k;
    for (const d of graph.nodes) if (visible(d)) {
      const dd = (d.x - mx) ** 2 + (d.y - my) ** 2; if (dd < best) { best = dd; hover = d; } }
    if (hover) {
      tip.style.display = "block";
      tip.style.left = Math.min(e.offsetX + 12, W - 200) + "px"; tip.style.top = (e.offsetY + 12) + "px";
      tip.innerHTML = `<b>${hover.id}</b><br>${fmt(hover.children)} direct children · generation ${hover.gen}<br>family: ${hover.family} · since ${hover.t}`;
    } else tip.style.display = "none";
    draw();
  });
  canvas.addEventListener("mouseleave", () => { hover = null; tip.style.display = "none"; draw(); });

  d3.select("#legend").selectAll("span").data([...families, "mixed / other"]).join("span")
    .html(f => `<i style="background:${f.startsWith("mixed") ? OTHER : color(f)}"></i>${f}`);
  window.__net = { focus: id => { const d = byId.get(id); if (d) { hover = d; stop(); setMonth(months.length - 1);
    document.getElementById("grow").scrollIntoView({ behavior: "smooth" }); } } };
}

/* ---------------------------------------------------------------- degree CCDF */
function ccdf(table, M3) {
  const d = rows(table).filter(r => r.k > 0 && r.count > 0);
  const total = d3.sum(d, r => r.count);
  let acc = total; const pts = d.map(r => { const p = { k: r.k, p: acc / total }; acc -= r.count; return p; });
  const f = frame("ccdf");
  const x = d3.scaleLog().domain([1, d3.max(pts, p => p.k)]).range([0, f.iw]).nice();
  const y = d3.scaleLog().domain([d3.min(pts, p => p.p), 1]).range([f.ih, 0]).nice();
  axes(f, x, y, "number of direct children k", "P(K ≥ k)", "~s", "~e");
  const dots = f.g.append("g").selectAll("circle").data(pts).join("circle")
    .attr("cx", p => x(p.k)).attr("cy", p => y(p.p)).attr("r", 2.2).attr("fill", css("--accent")).attr("opacity", 0);
  const pl = M3.powerlaw;
  if (pl && pl.alpha) {
    const tail = d3.sum(d.filter(r => r.k >= pl.xmin), r => r.count) / total;
    const xs = d3.range(0, 41).map(i => pl.xmin * Math.pow(x.domain()[1] / pl.xmin, i / 40));
    const path = f.g.append("path").datum(xs).attr("fill", "none").attr("stroke", css("--hot")).attr("stroke-width", 2)
      .attr("d", d3.line().x(k => x(k)).y(k => y(tail * Math.pow(k / pl.xmin, 1 - pl.alpha)))(xs.filter(k => tail * Math.pow(k / pl.xmin, 1 - pl.alpha) >= y.domain()[0])));
    const L = path.node().getTotalLength(); path.attr("stroke-dasharray", L).attr("stroke-dashoffset", L);
    revealOnScroll("ccdf", () => { dots.transition().delay((_, i) => i * 2).attr("opacity", .8);
      path.transition().delay(600).duration(1200).attr("stroke-dashoffset", 0); });
    legendItem(f.g, f.iw - 210, 8, css("--hot"), `power law, α = ${pl.alpha.toFixed(2)} (k ≥ ${pl.xmin})`);
    document.getElementById("degreeText").innerHTML +=
      ` The fitted exponent is <b>α = ${pl.alpha.toFixed(2)}</b>. The top 1% of parent models receive <b>${pct(M3.share_of_edges_to_top_1pct_parents)}</b> of all “built-from” links.`;
  } else revealOnScroll("ccdf", () => dots.transition().attr("opacity", .8));
}

/* ---------------------------------------------------------------- PA */
function paChart(table, M7) {
  const d = rows(table).filter(r => r.Pi_k > 0);
  const f = frame("pachart");
  const x = d3.scaleLog().domain(d3.extent(d, r => r.k)).range([0, f.iw]).nice();
  const y = d3.scaleLog().domain(d3.extent(d, r => r.Pi_k)).range([f.ih, 0]).nice();
  axes(f, x, y, "children k at the start of a month", "new children per month, Π(k)", "~s", "~e");
  const bins = d3.bin().thresholds(d3.range(0, Math.log10(x.domain()[1]) + .2, .2)).value(r => Math.log10(r.k))(d)
    .filter(b => b.length).map(b => {
      const n = d3.sum(b, r => r.new_edges), m = d3.sum(b, r => r.node_months);
      return { k: Math.pow(10, (b.x0 + b.x1) / 2), p: n / m };
    }).filter(b => b.p > 0);
  f.g.append("g").selectAll("circle").data(d).join("circle").attr("cx", r => x(r.k)).attr("cy", r => y(r.Pi_k))
    .attr("r", 1.6).attr("fill", css("--muted")).attr("opacity", .35);
  const lx = bins.map(b => Math.log10(b.k)), ly = bins.map(b => Math.log10(b.p));
  const mx = d3.mean(lx), my = d3.mean(ly);
  const a = (M7 && typeof M7.alpha_Pi_k === "number") ? M7.alpha_Pi_k
    : d3.sum(lx, (v, i) => (v - mx) * (ly[i] - my)) / d3.sum(lx, v => (v - mx) ** 2);
  const c = my - a * mx;
  f.g.append("path").datum(x.domain()).attr("stroke", css("--muted")).attr("stroke-dasharray", "4 4").attr("fill", "none")
    .attr("d", d3.line().x(k => x(k)).y(k => y(Math.pow(10, c + mx * (a - 1)) * k)));  // slope-1 reference
  const fit = f.g.append("path").datum(x.domain()).attr("stroke", css("--hot")).attr("stroke-width", 2).attr("fill", "none")
    .attr("d", d3.line().x(k => x(k)).y(k => y(Math.pow(10, c) * Math.pow(k, a))));
  const bd = f.g.append("g").selectAll("circle").data(bins).join("circle").attr("cx", b => x(b.k)).attr("cy", f.ih)
    .attr("r", 4.5).attr("fill", css("--accent"));
  revealOnScroll("pachart", () => bd.transition().duration(900).delay((_, i) => i * 60).attr("cy", b => y(b.p)));
  legendItem(f.g, 10, 8, css("--hot"), `fit: Π(k) ∝ k^${a.toFixed(2)}`);
  legendItem(f.g, 10, 26, css("--muted"), "linear PA reference (slope 1)", "4 4");
  const word = a > 1.1 ? "super-linear: the rich get richer even faster than in the BA model"
    : a > 0.9 ? "almost exactly linear, as the Barabási–Albert model predicts"
    : "sub-linear: popularity helps, but less than the BA model assumes";
  document.getElementById("paText").innerHTML += ` Measured exponent: <b>${a.toFixed(2)}</b>, which is ${word}.`;
}

/* ---------------------------------------------------------------- orgs */
function orgBars(table, color, M6) {
  const d = rows(table).map(r => ({ org: r[table.columns[0]], s: r.share })).slice(0, 10);
  const f = frame("orgbars", 320, { t: 4, r: 40, b: 30, l: 110 });
  const y = d3.scaleBand().domain(d.map(r => r.org)).range([0, f.ih]).padding(.25);
  const x = d3.scaleLinear().domain([0, d3.max(d, r => r.s)]).range([0, f.iw]).nice();
  f.g.append("g").call(d3.axisLeft(y).tickSize(0)).select(".domain").remove();
  f.g.append("g").attr("transform", `translate(0,${f.ih})`).call(d3.axisBottom(x).ticks(4, "%"));
  const bars = f.g.selectAll("rect").data(d).join("rect").attr("y", r => y(r.org)).attr("height", y.bandwidth())
    .attr("width", 0).attr("rx", 3).attr("fill", r => color(r.org));
  const lab = f.g.selectAll(".v").data(d).join("text").attr("class", "v").attr("y", r => y(r.org) + y.bandwidth() / 2 + 4)
    .attr("x", 4).text(r => pct(r.s)).attr("opacity", 0);
  revealOnScroll("orgbars", () => { bars.transition().duration(900).attr("width", r => x(r.s));
    lab.transition().duration(900).attr("x", r => x(r.s) + 4).attr("opacity", 1); });
  document.getElementById("orgText").innerHTML +=
    ` Just <b>${M6.orgs_needed_for_50pct}</b> organisations account for half of all derived models, and <b>${M6.orgs_needed_for_80pct}</b> for 80%.`;
}
function famArea(table, color) {
  const cols = table.columns.slice(1);
  const d = rows(table).map(r => { const t = d3.sum(cols, c => r[c]) || 1;
    return { date: new Date(r.month + "-01"), ...Object.fromEntries(cols.map(c => [c, r[c] / t])) }; });
  const f = frame("famarea", 320, { t: 4, r: 8, b: 30, l: 40 });
  const x = d3.scaleTime().domain(d3.extent(d, r => r.date)).range([0, f.iw]);
  const y = d3.scaleLinear().domain([0, 1]).range([f.ih, 0]);
  f.g.append("g").attr("transform", `translate(0,${f.ih})`).call(d3.axisBottom(x).ticks(5));
  f.g.append("g").call(d3.axisLeft(y).ticks(4, "%"));
  const order = cols.filter(c => c !== "other" && c !== "(mixed)").concat(cols.filter(c => c === "(mixed)" || c === "other"));
  const series = d3.stack().keys(order)(d);
  const clip = f.svg.append("clipPath").attr("id", "famclip").append("rect").attr("width", 0).attr("height", f.h);
  f.g.append("g").attr("clip-path", "url(#famclip)").selectAll("path").data(series).join("path")
    .attr("fill", s => (s.key === "other" || s.key === "(mixed)") ? "#6b7385" : color(s.key)).attr("opacity", .9)
    .attr("d", d3.area().x(p => x(p.data.date)).y0(p => y(p[0])).y1(p => y(p[1])).curve(d3.curveMonotoneX))
    .append("title").text(s => s.key);
  revealOnScroll("famarea", () => clip.transition().duration(2200).ease(d3.easeLinear).attr("width", f.w));
}

/* ---------------------------------------------------------------- generations */
function genChart(table, M4) {
  const d = rows(table).map(r => ({ g: +r[table.columns[0]], n: r.count })).filter(r => r.g > 0);
  const f = frame("genchart", 280);
  const x = d3.scaleBand().domain(d3.range(1, d3.max(d, r => r.g) + 1)).range([0, f.iw]).padding(.15);
  const y = d3.scaleLog().domain([1, d3.max(d, r => r.n)]).range([f.ih, 0]).nice();
  f.g.append("g").attr("transform", `translate(0,${f.ih})`)
    .call(d3.axisBottom(x).tickValues(x.domain().filter(g => g <= 5 || g % 10 === 0)));
  f.g.append("g").call(d3.axisLeft(y).ticks(5, "~s"));
  f.g.append("text").attr("x", f.iw / 2).attr("y", f.ih + 36).attr("text-anchor", "middle").text("generation (steps from a root model)");
  f.g.append("text").attr("transform", "rotate(-90)").attr("x", -f.ih / 2).attr("y", -44).attr("text-anchor", "middle").text("models (log scale)");
  const b = f.g.selectAll("rect").data(d).join("rect").attr("x", r => x(r.g)).attr("width", x.bandwidth())
    .attr("y", f.ih).attr("height", 0).attr("fill", css("--accent")).attr("rx", 1);
  revealOnScroll("genchart", () => b.transition().duration(700).delay((_, i) => i * 70)
    .attr("y", r => y(r.n)).attr("height", r => f.ih - y(r.n)));
  const ch = M4.deepest_chain || [];
  document.getElementById("genText").innerHTML += ` On average a derived model sits <b>${M4.mean_generation_of_derived.toFixed(2)}</b> steps from its root, and <b>${pct(M4.share_gen1_of_derived)}</b> are direct children of a base model. The longest chain has <b>${M4.max_generation}</b> steps, from <code>${ch[0] || ""}</code> all the way back to <code>${ch[ch.length - 1] || ""}</code>.`;
}

/* ---------------------------------------------------------------- robustness */
function robChart(table, M8) {
  const d = rows(table);
  const f = frame("robchart", 300);
  const x = d3.scaleLinear().domain(d3.extent(d, r => r.k_roots_removed)).range([0, f.iw]);
  const y = d3.scaleLinear().domain([0, Math.max(.05, d3.max(d, r => r.targeted))]).range([f.ih, 0]).nice();
  axes(f, x, y, "number of root models removed", "derived models left orphaned", null, "%");
  [["targeted", css("--hot")], ["random", css("--accent")]].forEach(([k, c]) => {
    const p = f.g.append("path").datum(d).attr("fill", "none").attr("stroke", c).attr("stroke-width", 2.5)
      .attr("d", d3.line().x(r => x(r.k_roots_removed)).y(r => y(r[k])));
    const L = p.node().getTotalLength(); p.attr("stroke-dasharray", L).attr("stroke-dashoffset", L);
    revealOnScroll("robchart", () => p.transition().duration(1600).attr("stroke-dashoffset", 0));
  });
  legendItem(f.g, 10, 8, css("--hot"), "targeted: biggest families first");
  legendItem(f.g, 10, 26, css("--accent"), "random roots");
  const org = Object.entries(M8.orphaned_if_all_roots_of_org_removed || {})[0];
  document.getElementById("robText").innerHTML += ` Removing the single largest root orphans <b>${pct(M8.orphaned_if_top1_root_removed)}</b> of all derived models, and the top 10 orphan <b>${pct(M8.orphaned_if_top10_roots_removed)}</b>. Ten random roots orphan only <b>${pct(M8.orphaned_if_10_random_roots_removed)}</b>.` +
    (org ? ` If every root released by <b>${org[0]}</b> vanished, <b>${pct(org[1])}</b> of the ecosystem would lose its lineage.` : "");
}

/* ---------------------------------------------------------------- explorer */
function explorer(graph, top) {
  const byId = new Map(graph.nodes.map(d => [d.id, d]));
  const parents = d3.group(graph.links, l => l.source), kids = d3.group(graph.links, l => l.target);
  d3.select("#modelList").selectAll("option").data(graph.nodes.filter(d => d.children > 0)
    .sort((a, b) => b.children - a.children)).join("option").attr("value", d => d.id);
  const input = document.getElementById("search"), out = document.getElementById("lineage");
  function show(id) {
    const n = byId.get(id); if (!n) { out.innerHTML = '<span class="muted">Not in the website sample. Try one from the list.</span>'; return; }
    const chain = [{ id, rel: null }]; let cur = id, guard = 0;
    while (parents.get(cur) && guard++ < 40) {
      const p = parents.get(cur).slice().sort((a, b) => (byId.get(b.target)?.children || 0) - (byId.get(a.target)?.children || 0))[0];
      chain.push({ id: p.target, rel: p.rel }); cur = p.target;
    }
    const ch = (kids.get(id) || []).map(l => byId.get(l.source)).filter(Boolean).sort((a, b) => b.children - a.children).slice(0, 8);
    out.innerHTML = `<div class="chain">${chain.map((c, i) => (i ? `<span class="chip rel">─${c.rel === "unknown" ? "derived from" : c.rel}→</span>` : "") +
      `<span class="chip">${c.id}</span>`).join("")}</div>
      <p class="muted">${fmt(n.children)} direct children in the full graph · generation ${n.gen} · family <b>${n.family}</b></p>
      ${ch.length ? `<p class="muted">Largest children: ${ch.map(c => `<code>${c.id}</code>`).join(", ")}</p>` : ""}`;
  }
  input.addEventListener("change", () => show(input.value.trim()));
  const t = rows(top).slice(0, 15);
  document.getElementById("toptable").innerHTML = `<table><thead><tr><th>model</th><th class="n">children</th><th class="n">all descendants</th><th class="n">generation</th></tr></thead><tbody>${
    t.map(r => `<tr><td><code>${r.model}</code></td><td class="n">${fmt(r.children)}</td><td class="n">${fmt(r.all_descendants)}</td><td class="n">${r.generation}</td></tr>`).join("")}</tbody></table>`;
  const first = t[0] && t[0].model; if (first) { input.value = first; show(first); }
}
