/* AI Model Family Tree - interactive figures (D3 v7) */
// earthy, archival palette; neighbours differ in lightness as well as hue
const PALETTE = ["#1F4D3A", "#C2562F", "#D9A441", "#4A6FA5", "#8E5A8A", "#6E9E7B", "#7A4B2A", "#3E8A8F"];
const OTHER = "#B3A893";
const fmt = d3.format(",");
const pct = d3.format(".1%");
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

revealPlates();
Promise.all([d3.json("data/graph.json"), d3.json("data/stats.json")]).then(([graph, stats]) => {
  const S = stats.summary;
  const famCount = d3.rollup(graph.nodes, v => v.length, d => d.family);
  const families = [...famCount.entries()].filter(d => d[0] !== "mixed")
    .sort((a, b) => b[1] - a[1]).slice(0, PALETTE.length).map(d => d[0]);
  const color = f => { const i = families.indexOf(f); return i < 0 ? OTHER : PALETTE[i]; };

  kpis(S);
  network(graph, color, families, stats);
  ccdf(stats.indegree, S.M3_degree);
  paChart(stats.pa, S.M7_preferential_attachment);
  orgBars(stats.org_share, color, S.M6_concentration);
  famArea(stats.family_monthly, color);
  genChart(stats.generations, S.M4_generations);
  robChart(stats.robustness, S.M8_robustness);
  if (stats.uploaders) hands(stats.uploaders);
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
function revealPlates() {
  const plates = document.querySelectorAll(".plate");
  if (!("IntersectionObserver" in window)) { plates.forEach(p => p.classList.add("in")); return; }
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }),
    { threshold: 0.08, rootMargin: "0px 0px -8% 0px" });
  plates.forEach(p => io.observe(p));
}
function revealOnScroll(el, fn) {
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { fn(); io.disconnect(); } }),
    { threshold: 0.3 });
  io.observe(document.getElementById(el));
}

/* ---------------------------------------------------------------- KPIs */
function kpis(S) {
  const items = [
    [S.M1_basic.nodes, fmt, "models in the lineage graph"],
    [S.M1_basic.edges, fmt, "“built-from” links"],
    [S.M6_concentration.top5_orgs_cum_share, pct, "of derived models trace back to just 5 organisations"],
    [S.M4_generations.max_generation, fmt, "generations in the longest chain"],
  ];
  const k = d3.select("#kpis").selectAll("div").data(items).join("div").attr("class", "kpi")
    .html(d => `<div class="v">${d[1](d[0])}</div><div class="l">${d[2]}</div>`);
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  // the headline numbers count up from zero, one after another
  k.select(".v").text(d => d[1](0)).transition().delay((_, i) => 200 + i * 180).duration(1600).ease(d3.easeCubicOut)
    .textTween(d => t => d[1](d[1] === pct ? d[0] * t : Math.round(d[0] * t)));
}

/* ---------------------------------------------------------------- network */
function network(graph, color, families, stats) {
  const canvas = document.getElementById("net"), box = canvas.parentElement;
  const ctx = canvas.getContext("2d"), tip = document.getElementById("tip"), selBox = document.getElementById("sel");
  let W, H, dpr = window.devicePixelRatio || 1;
  function resize() {
    W = box.clientWidth; H = box.clientHeight;
    canvas.width = W * dpr; canvas.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  resize(); window.addEventListener("resize", () => { resize(); draw(); });

  const months = [...new Set(graph.nodes.map(d => d.t))].sort();
  const byId = new Map(graph.nodes.map(d => [d.id, d]));
  const links = graph.links.map(l => ({ ...l, source: byId.get(l.source), target: byId.get(l.target) }))
    .filter(l => l.source && l.target);
  const parentOf = d3.group(links, l => l.source.id), kidsOf = d3.group(links, l => l.target.id);
  const r = d => 1.4 + 2.6 * Math.log10(1 + d.children);
  const labelSet = new Set(graph.nodes.slice().sort((a, b) => b.children - a.children).slice(0, 18).map(d => d.id));
  graph.nodes.forEach(d => { d.x = W / 2 + (Math.random() - .5) * 50; d.y = H / 2 + (Math.random() - .5) * 50; d.fade = 0; });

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
  let sel = null, lit = null, litLinks = null, pulse = 0;   // lineage highlight
  let attacking = false;                                   // any node fading or faded

  function visible(d) { return d.t <= cur; }
  const hot = () => css("--hot");
  function draw() {
    ctx.save(); ctx.clearRect(0, 0, W, H);
    ctx.translate(transform.x, transform.y); ctx.scale(transform.k, transform.k);
    const dim = !!sel, H0 = hot();
    // links
    ctx.globalAlpha = dim ? 0.07 : 0.35; ctx.strokeStyle = css("--muted"); ctx.lineWidth = 0.5 / transform.k;
    ctx.beginPath();
    for (const l of links) if (visible(l.source) && visible(l.target) && l.source.fade < 0.5 && l.target.fade < 1) {
      ctx.moveTo(l.source.x, l.source.y); ctx.lineTo(l.target.x, l.target.y);
    }
    ctx.stroke();
    if (dim) {
      ctx.globalAlpha = 0.9; ctx.strokeStyle = H0; ctx.lineWidth = 1.4 / transform.k; ctx.beginPath();
      for (const l of litLinks) { ctx.moveTo(l.source.x, l.source.y); ctx.lineTo(l.target.x, l.target.y); }
      ctx.stroke();
    }
    // nodes
    for (const d of graph.nodes) if (visible(d)) {
      let a = 1, fill = color(d.family);
      if (d.fade > 0) {
        fill = d3.interpolateRgb(fill, H0)(Math.min(1, d.fade * 2));
        a = 1 - 0.9 * Math.max(0, d.fade * 2 - 1);
      }
      if (dim && !lit.has(d)) a *= 0.12;
      ctx.globalAlpha = a;
      ctx.beginPath(); ctx.arc(d.x, d.y, r(d), 0, 2 * Math.PI);
      ctx.fillStyle = fill; ctx.fill();
      if (d.t === cur && !dim) { ctx.strokeStyle = css("--bg"); ctx.lineWidth = 1 / transform.k; ctx.stroke(); }
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = css("--ink"); ctx.font = `${11 / transform.k}px "IBM Plex Mono", monospace`;
    for (const d of graph.nodes) if (visible(d) && d.fade < 0.5 && (dim ? (lit.has(d) && (d === sel || labelSet.has(d.id) || !parentOf.get(d.id))) : labelSet.has(d.id)))
      ctx.fillText(d.id.split("/").pop(), d.x + r(d) + 2, d.y + 3);
    if (sel) {
      const p = 4 + 3 * Math.sin(pulse);
      ctx.beginPath(); ctx.arc(sel.x, sel.y, r(sel) + p, 0, 2 * Math.PI);
      ctx.strokeStyle = H0; ctx.lineWidth = 2 / transform.k; ctx.stroke();
    }
    if (hover) { ctx.beginPath(); ctx.arc(hover.x, hover.y, r(hover) + 3, 0, 2 * Math.PI);
      ctx.strokeStyle = H0; ctx.lineWidth = 2 / transform.k; ctx.stroke(); }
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
  function stop() { if (timer) { clearInterval(timer); timer = null; btn.textContent = "Play"; } }
  btn.addEventListener("click", () => {
    if (timer) return stop();
    let i = +slider.value >= months.length - 1 ? 0 : +slider.value;
    btn.textContent = "Pause";
    timer = setInterval(() => { setMonth(i); if (++i >= months.length) stop(); }, 450);
  });
  setMonth(months.length - 1);

  d3.select(canvas).call(d3.zoom().scaleExtent([0.3, 8]).on("zoom", e => { transform = e.transform; draw(); }));
  const maxChildren = d3.max(graph.nodes, d => d.children) || 1;
  let shown = null;
  function placeTip(e) {
    const tw = tip.offsetWidth || 320, th = tip.offsetHeight || 200;
    let x = e.offsetX + 18, y = e.offsetY + 18;
    if (x + tw > W - 8) x = e.offsetX - tw - 18;
    if (y + th > H - 8) y = Math.max(8, e.offsetY - th - 18);
    tip.style.left = Math.max(8, x) + "px"; tip.style.top = y + "px";
  }
  function showTip(d, e) {
    const [org, ...rest] = d.id.includes("/") ? d.id.split("/") : ["", d.id];
    const name = rest.join("/") || d.id;
    const ps = (parentOf.get(d.id) || []).slice(0, 2);
    const built = ps.length
      ? ps.map(l => `<span class="rel">${l.rel === "unknown" ? "derived" : l.rel}</span> from <code>${l.target.id}</code>`).join("<br>")
      : `<span class="rel">root</span> a base model, not built on another`;
    const share = Math.log10(1 + d.children) / Math.log10(1 + maxChildren);
    tip.innerHTML = `
      <div class="tip-head">
        <div class="logo" style="--fam:${color(d.family)}"><span>${(org || name)[0].toUpperCase()}</span></div>
        <div class="who"><div class="org">${org || "&nbsp;"}</div><div class="name">${name}</div></div>
      </div>
      <div class="tip-stats">
        <div><div class="k">children</div><div class="v" data-count="${d.children}">0</div></div>
        <div><div class="k">generation</div><div class="v">${d.gen}</div></div>
        <div><div class="k">first seen</div><div class="v">${d.t}</div></div>
      </div>
      <div class="tip-bar"><i style="--w:${(share * 100).toFixed(1)}%; background:${color(d.family)}"></i></div>
      <div class="tip-built">${built}</div>
      <div class="tip-fam"><i style="background:${color(d.family)}"></i>${d.family} family${d.downloads ? ` · ${fmt(d.downloads)} downloads` : ""}</div>`;
    tip.classList.remove("show"); void tip.offsetWidth; tip.classList.add("show");
    tip.style.display = "block";
    placeTip(e);
    // count-up for the children number
    const v = tip.querySelector("[data-count]"), target = d.children, t0 = performance.now();
    (function tick(now) {
      if (shown !== d) return;
      const p = Math.min(1, (now - t0) / 600), eased = 1 - Math.pow(1 - p, 3);
      v.textContent = fmt(Math.round(target * eased));
      if (p < 1) requestAnimationFrame(tick);
    })(t0);
    loadLogo(org || d.id.split("/")[0], tip.querySelector(".logo"));
  }
  function nearest(e) {
    const [mx, my] = transform.invert([e.offsetX, e.offsetY]);
    let best = 64 / transform.k, hit = null;
    for (const d of graph.nodes) if (visible(d) && d.fade < 0.5) {
      const dd = (d.x - mx) ** 2 + (d.y - my) ** 2; if (dd < best) { best = dd; hit = d; } }
    return hit;
  }
  function hideTip() { shown = null; tip.classList.remove("show"); tip.style.display = "none"; }
  canvas.addEventListener("mousemove", e => {
    hover = nearest(e);
    if (hover) { if (hover !== shown) { shown = hover; showTip(hover, e); } else placeTip(e); }
    else if (shown) hideTip();
    canvas.style.cursor = hover ? "pointer" : "";
    draw();
  });
  canvas.addEventListener("mouseleave", () => { hover = null; hideTip(); draw(); });

  /* ---- click: light up a model's whole lineage (ancestors and descendants) */
  function walk(start, next) {
    const seen = new Set(), stack = [start];
    while (stack.length) for (const l of next(stack.pop()) || []) {
      const o = l.other; if (!seen.has(o)) { seen.add(o); stack.push(o); } }
    return seen;
  }
  const up = d => (parentOf.get(d.id) || []).map(l => ({ other: l.target }));
  const down = d => (kidsOf.get(d.id) || []).map(l => ({ other: l.source }));
  let pulseTimer = null;
  function select(d) {
    sel = d;
    if (pulseTimer) { pulseTimer.stop(); pulseTimer = null; }
    if (!d) { lit = litLinks = null; selBox.classList.remove("show"); draw(); return; }
    const anc = walk(d, up), desc = walk(d, down);
    lit = new Set([d, ...anc, ...desc]);
    litLinks = links.filter(l => (l.target === d || anc.has(l.target)) && (l.source === d || anc.has(l.source))
                              || (l.source === d || desc.has(l.source)) && (l.target === d || desc.has(l.target)) && desc.has(l.source));
    const rootNames = [...anc].filter(a => !parentOf.get(a.id)).map(a => a.id);
    selBox.innerHTML = `<b>${d.id}</b><br><span class="muted">${fmt(anc.size)} ancestor${anc.size === 1 ? "" : "s"} · ${fmt(desc.size)} descendant${desc.size === 1 ? "" : "s"} in this sample` +
      (rootNames.length ? ` · root: <code>${rootNames.slice(0, 2).join(", ")}</code>` : " · this is a root") +
      ` · click empty space to clear</span>`;
    selBox.classList.remove("show"); void selBox.offsetWidth; selBox.classList.add("show");
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
      pulseTimer = d3.timer(el => { pulse = el / 260; draw(); });
    else draw();
  }
  canvas.addEventListener("click", e => { const d = nearest(e); select(d && d !== sel ? d : null); });

  /* ---- attack: remove a set of root models and watch their descendants lose their lineage */
  const rootsMemo = new Map();
  function rootsOf(d) {
    if (rootsMemo.has(d.id)) return rootsMemo.get(d.id);
    rootsMemo.set(d.id, new Set());            // guard (the graph is acyclic, but be safe)
    const ps = parentOf.get(d.id), s = new Set();
    if (!ps) s.add(d); else for (const l of ps) for (const x of rootsOf(l.target)) s.add(x);
    rootsMemo.set(d.id, s); return s;
  }
  const allRoots = graph.nodes.filter(d => !parentOf.get(d.id));
  const M8 = stats.summary.M8_robustness || {}, orgLoss = M8.orphaned_if_all_roots_of_org_removed || {};
  const topRoots = new Set(stats.top_roots || []);
  const names = { Qwen: "Qwen", google: "Google", "meta-llama": "Meta" };
  const out = document.querySelector(".attack-out"), big = document.getElementById("orphanPct"), txt = document.getElementById("orphanText");
  let fadeTimer = null, countTimer = null;
  function attack(kind) {
    document.querySelectorAll("#attack button").forEach(b => b.classList.toggle("on", kind !== "reset" && b.dataset.attack === kind));
    if (fadeTimer) fadeTimer.stop(); if (countTimer) countTimer.stop();
    select(null); stop(); setMonth(months.length - 1);
    let removed, value, label;
    if (kind === "reset") removed = new Set();
    else if (kind === "top10") { removed = new Set(allRoots.filter(d => topRoots.has(d.id))); value = M8.orphaned_if_top10_roots_removed; label = "the 10 biggest root models"; }
    else if (kind === "random") { removed = new Set(d3.shuffle(allRoots.slice()).slice(0, 10)); value = M8.orphaned_if_10_random_roots_removed; label = "10 root models picked at random"; }
    else { removed = new Set(allRoots.filter(d => d.org === kind)); value = orgLoss[kind]; label = `every root model released by ${names[kind] || kind}`; }
    const dead = new Set(graph.nodes.filter(d => [...rootsOf(d)].every(x => removed.has(x)) && rootsOf(d).size));
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    // fade ripples down the tree: roots first, then each generation after them
    graph.nodes.forEach(d => { d.from = d.fade; d.to = dead.has(d) ? 1 : 0; d.delay = d.to ? Math.min(d.gen, 12) * 110 : 0; });
    if (reduce) { graph.nodes.forEach(d => d.fade = d.to); draw(); }
    else fadeTimer = d3.timer(el => {
      let busy = false;
      for (const d of graph.nodes) if (d.fade !== d.to) {
        const p = Math.max(0, Math.min(1, (el - d.delay) / 700));
        d.fade = d.from + (d.to - d.from) * d3.easeCubicInOut(p); if (p < 1) busy = true; else d.fade = d.to;
      }
      draw(); if (!busy) fadeTimer.stop();
    });
    if (kind === "reset") {
      big.textContent = "0.0%"; txt.textContent = "Everything restored. Pick another set of base models to remove."; return;
    }
    const nShown = [...dead].filter(d => parentOf.get(d.id)).length;
    txt.innerHTML = `of all derived models on Hugging Face are left with no surviving ancestor if ${label} disappeared. In the sample above, ${fmt(nShown)} models fade out.`;
    const goal = value || 0, t0 = performance.now(), dur = reduce ? 0 : 1600;
    out.classList.remove("hit");
    countTimer = d3.timer(() => {
      const p = dur ? Math.min(1, (performance.now() - t0) / dur) : 1;
      big.textContent = (goal < 0.01 ? d3.format(".2%") : pct)(goal * d3.easeCubicOut(p));
      if (p >= 1) { countTimer.stop(); void out.offsetWidth; out.classList.add("hit"); }
    });
  }
  document.querySelectorAll("#attack button").forEach(b => b.addEventListener("click", () => attack(b.dataset.attack)));

  d3.select("#legend").selectAll("span").data([...families, "mixed / other"]).join("span")
    .html(f => `<i style="background:${f.startsWith("mixed") ? OTHER : color(f)}"></i>${f}`);
  window.__net = {
    has: id => byId.has(id),
    focus: id => { const d = byId.get(id); if (!d) return;
      if (d.fade) attack("reset");
      stop(); setMonth(months.length - 1); select(d);
      document.getElementById("grow").scrollIntoView({ behavior: "smooth" }); },
  };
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
  const f = frame("orgbars", 320, { t: 4, r: 40, b: 30, l: 138 });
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
    .attr("fill", s => (s.key === "other" || s.key === "(mixed)") ? OTHER : color(s.key)).attr("opacity", .95)
    .attr("d", d3.area().x(p => x(p.data.date)).y0(p => y(p[0])).y1(p => y(p[1])).curve(d3.curveMonotoneX))
    .append("title").text(s => s.key);
  revealOnScroll("famarea", () => clip.transition().duration(2200).ease(d3.easeLinear).attr("width", f.w));
  d3.select("#famarea").append("div").attr("class", "legend").selectAll("span").data(order.filter(k => color(k) !== OTHER).concat(["other"])).join("span")
    .html(k => `<i style="background:${k === "other" ? OTHER : color(k)}"></i>${k}`);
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

/* ---------------------------------------------------------------- uploaders */
function hands(U) {
  const RELS = [["quantized", "#1F4D3A"], ["adapter", "#C2562F"], ["finetune", "#4A6FA5"], ["merge", "#8E5A8A"], ["unknown", OTHER]];
  // 7a: leaders, stacked by kind of link
  const L = U.leaders;
  const f = frame("leaders", 340, { t: 4, r: 54, b: 30, l: 112 });
  const y = d3.scaleBand().domain(L.map(d => d.who)).range([0, f.ih]).padding(.22);
  const x = d3.scaleLinear().domain([0, d3.max(L, d => d.total)]).range([0, f.iw]).nice();
  f.g.append("g").call(d3.axisLeft(y).tickSize(0)).select(".domain").remove();
  f.g.append("g").attr("transform", `translate(0,${f.ih})`).call(d3.axisBottom(x).ticks(4, "~s"));
  const stack = d3.stack().keys(RELS.map(r => r[0])).value((d, k) => d[k] || 0)(L);
  const segs = f.g.append("g").selectAll("g").data(stack).join("g").attr("fill", (s, i) => RELS[i][1])
    .selectAll("rect").data(s => s).join("rect").attr("y", p => y(p.data.who)).attr("height", y.bandwidth())
    .attr("x", 0).attr("width", 0);
  const tot = f.g.selectAll(".v").data(L).join("text").attr("class", "v").attr("x", 4)
    .attr("y", d => y(d.who) + y.bandwidth() / 2 + 4).text(d => fmt(d.total)).attr("opacity", 0);
  revealOnScroll("leaders", () => {
    segs.transition().duration(900).delay(p => L.indexOf(p.data) * 70).attr("x", p => x(p[0])).attr("width", p => x(p[1]) - x(p[0]));
    tot.transition().duration(900).delay((_, i) => i * 70).attr("x", d => x(d.total) + 4).attr("opacity", 1);
  });
  d3.select("#leaders").append("div").attr("class", "legend").selectAll("span").data(RELS.slice(0, 4)).join("span")
    .html(r => `<i style="background:${r[1]}"></i>${r[0]}`);

  // 7b: monthly links, top 10 uploaders on top of everyone else
  const M = U.monthly.month.map((m, i) => ({ date: new Date(m + "-01"), rest: U.monthly.rest[i], top: U.monthly.top[i] }))
    .filter(d => d.date >= new Date("2023-01-01"));
  const g = frame("burst", 340, { t: 14, r: 12, b: 30, l: 48 });
  const bx = d3.scaleTime().domain(d3.extent(M, d => d.date)).range([0, g.iw]);
  const by = d3.scaleLinear().domain([0, d3.max(M, d => d.rest + d.top)]).range([g.ih, 0]).nice();
  g.g.append("g").attr("transform", `translate(0,${g.ih})`).call(d3.axisBottom(bx).ticks(5));
  g.g.append("g").call(d3.axisLeft(by).ticks(5, "~s"));
  const clip = g.svg.append("clipPath").attr("id", "burstclip").append("rect").attr("width", 0).attr("height", g.h);
  const area = (y0, y1) => d3.area().x(d => bx(d.date)).y0(y0).y1(y1).curve(d3.curveMonotoneX);
  const layer = g.g.append("g").attr("clip-path", "url(#burstclip)");
  layer.append("path").datum(M).attr("fill", OTHER).attr("opacity", .75).attr("d", area(by(0), d => by(d.rest)));
  layer.append("path").datum(M).attr("fill", css("--hot")).attr("d", area(d => by(d.rest), d => by(d.rest + d.top)));
  const peak = M.reduce((a, b) => b.top > a.top ? b : a, M[0]);
  const note = g.g.append("g").attr("opacity", 0).attr("transform", `translate(${bx(peak.date)},${by(peak.rest + peak.top)})`);
  note.append("circle").attr("r", 4).attr("fill", "none").attr("stroke", css("--ink"));
  const right = bx(peak.date) < g.iw * 0.55;
  note.append("text").attr("x", right ? 10 : -10).attr("y", 4).attr("text-anchor", right ? "start" : "end")
    .style("fill", css("--ink")).text(`${d3.timeFormat("%b %Y")(peak.date)}: ${pct(peak.top / (peak.top + peak.rest))} from 10 accounts`);
  revealOnScroll("burst", () => {
    clip.transition().duration(2200).ease(d3.easeLinear).attr("width", g.w);
    note.transition().delay(2000).duration(500).attr("opacity", 1);
  });
  d3.select("#burst").append("div").attr("class", "legend").html(
    `<span><i style="background:${css("--hot")}"></i>top 10 uploaders</span><span><i style="background:${OTHER}"></i>everyone else</span>`);

  const quant = L.filter(d => (d.quantized || 0) > d.total / 2).map(d => d.who);
  const adapt = L.filter(d => (d.adapter || 0) > d.total / 2).map(d => d.who);
  document.getElementById("handsText").innerHTML +=
    ` Of <b>${fmt(U.n_uploaders)}</b> accounts, the top 1% created <b>${pct(U.top1pct_share)}</b> of all links, and just ten accounts created <b>${pct(U.top10_share)}</b>.` +
    ` <code>${L[0].who}</code> alone created <b>${fmt(L[0].total)}</b> links, almost all of them quantized copies.` +
    ` Accounts such as ${adapt.slice(0, 3).map(w => `<code>${w}</code>`).join(", ")} posted thousands of near-identical adapters each, mostly onto small Qwen1.5 and Gemma models in a burst in autumn 2024.` +
    ` These look automated, so part of the “rich get richer” pattern is a few scripts rather than many people choosing the same base model.`;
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
      ${ch.length ? `<p class="muted">Largest children: ${ch.map(c => `<code>${c.id}</code>`).join(", ")}</p>` : ""}
      ${window.__net && window.__net.has(id) ? `<button class="chip-btn" type="button">Light it up on the network ↑</button>` : ""}`;
    const b = out.querySelector(".chip-btn"); if (b) b.addEventListener("click", () => window.__net.focus(id));
  }
  input.addEventListener("change", () => show(input.value.trim()));
  const t = rows(top).slice(0, 15);
  document.getElementById("toptable").innerHTML = `<table><thead><tr><th>model</th><th class="n">children</th><th class="n">all descendants</th><th class="n">generation</th></tr></thead><tbody>${
    t.map(r => `<tr><td><code>${r.model}</code></td><td class="n">${fmt(r.children)}</td><td class="n">${fmt(r.all_descendants)}</td><td class="n">${r.generation}</td></tr>`).join("")}</tbody></table>`;
  const first = (t.find(r => r.generation > 0) || t[0] || {}).model; if (first) { input.value = first; show(first); }
}

/* ---------------------------------------------------------------- logos
   Organisation avatars come from the public Hugging Face API when the page is
   online. Offline, or if a lookup fails, the coloured initial stays instead. */
const logoCache = new Map();
function loadLogo(org, el) {
  if (!org || !el) return;
  const apply = url => { if (url && el.isConnected) {
    const img = new Image(); img.alt = ""; img.referrerPolicy = "no-referrer";
    img.onload = () => { el.classList.add("has-img"); el.appendChild(img); };
    img.src = url; } };
  if (logoCache.has(org)) { const c = logoCache.get(org); c.then ? c.then(apply) : apply(c); return; }
  const lookup = kind => fetch(`https://huggingface.co/api/${kind}/${encodeURIComponent(org)}/avatar`)
    .then(r => r.ok ? r.json() : Promise.reject()).then(j => j.avatarUrl);
  const p = lookup("organizations").catch(() => lookup("users")).catch(() => null)
    .then(url => { if (url && url.startsWith("/")) url = "https://huggingface.co" + url; logoCache.set(org, url); return url; });
  logoCache.set(org, p);
  p.then(apply);
}
