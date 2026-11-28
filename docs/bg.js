/* Background: a slowly growing "family tree".
   Branches sprout from the page edges, split into children like model
   lineages, then fade away and regrow. Drawn faintly behind the content.
   Turns itself off for visitors who ask for reduced motion. */
(function () {
  const canvas = document.getElementById("bg");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let W = 0, H = 0, dpr = Math.min(window.devicePixelRatio || 1, 2);
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  let inks = [];

  function resize() {
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = W * dpr; canvas.height = H * dpr;
    canvas.style.width = W + "px"; canvas.style.height = H + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    inks = [css("--accent"), css("--hot"), css("--gold"), css("--muted")];
  }
  resize();
  window.addEventListener("resize", resize);

  const trees = [];
  const MAX_TREES = 7;

  function newTree() {
    // start somewhere on the left, right or bottom edge, pointing inwards
    const side = Math.floor(Math.random() * 3);
    let x, y, a;
    if (side === 0) { x = -10; y = H * (0.15 + Math.random() * 0.8); a = (Math.random() - 0.5) * 0.9; }
    else if (side === 1) { x = W + 10; y = H * (0.15 + Math.random() * 0.8); a = Math.PI + (Math.random() - 0.5) * 0.9; }
    else { x = W * Math.random(); y = H + 10; a = -Math.PI / 2 + (Math.random() - 0.5) * 0.8; }
    const color = inks[Math.floor(Math.random() * inks.length)];
    return { color, tips: [{ x, y, a, w: 1.6, gen: 0, life: 90 + Math.random() * 120 }],
             segs: [], nodes: [], age: 0, fade: 1, done: false };
  }

  function step(t) {
    const next = [];
    for (const p of t.tips) {
      const speed = 1.1;
      p.a += (Math.random() - 0.5) * 0.12;
      const nx = p.x + Math.cos(p.a) * speed, ny = p.y + Math.sin(p.a) * speed;
      t.segs.push([p.x, p.y, nx, ny, p.w]);
      p.x = nx; p.y = ny; p.life -= 1;
      if (p.life <= 0) {
        t.nodes.push([p.x, p.y, 2.2 + Math.max(0, 3 - p.gen)]);
        // a "base model" gets several children; deeper generations get fewer (like the data)
        const kids = p.gen === 0 ? 2 + Math.floor(Math.random() * 3) : (Math.random() < 0.55 ? 1 + Math.floor(Math.random() * 2) : 0);
        for (let i = 0; i < kids && p.gen < 4; i++) {
          next.push({ x: p.x, y: p.y, a: p.a + (Math.random() - 0.5) * 1.6, w: Math.max(0.5, p.w * 0.7),
                      gen: p.gen + 1, life: 40 + Math.random() * 90 });
        }
      } else next.push(p);
    }
    t.tips = next;
    if (!t.tips.length) t.done = true;
  }

  function draw() {
    ctx.clearRect(0, 0, W, H);
    for (const t of trees) {
      ctx.globalAlpha = 0.16 * t.fade;
      ctx.strokeStyle = t.color; ctx.fillStyle = t.color; ctx.lineCap = "round";
      for (const s of t.segs) {
        ctx.lineWidth = s[4];
        ctx.beginPath(); ctx.moveTo(s[0], s[1]); ctx.lineTo(s[2], s[3]); ctx.stroke();
      }
      ctx.globalAlpha = 0.28 * t.fade;
      for (const n of t.nodes) { ctx.beginPath(); ctx.arc(n[0], n[1], n[2], 0, Math.PI * 2); ctx.fill(); }
      for (const p of t.tips) { ctx.beginPath(); ctx.arc(p.x, p.y, 1.6, 0, Math.PI * 2); ctx.fill(); }
    }
    ctx.globalAlpha = 1;
  }

  // reduced motion: draw a few finished trees once, no animation
  if (reduce) {
    for (let i = 0; i < 5; i++) { const t = newTree(); while (!t.done) step(t); trees.push(t); }
    draw();
    return;
  }

  let spawnTimer = 0;
  function frame() {
    spawnTimer -= 1;
    if (trees.length < MAX_TREES && spawnTimer <= 0) { trees.push(newTree()); spawnTimer = 120 + Math.random() * 180; }
    for (let i = trees.length - 1; i >= 0; i--) {
      const t = trees[i];
      if (!t.done) { step(t); step(t); }
      else { t.age += 1; if (t.age > 360) t.fade -= 0.01; }
      if (t.fade <= 0) trees.splice(i, 1);
    }
    draw();
    requestAnimationFrame(frame);
  }
  // start with a couple of trees already part-grown so the page is never empty
  for (let i = 0; i < 3; i++) { const t = newTree(); for (let k = 0; k < 160; k++) step(t); trees.push(t); }
  requestAnimationFrame(frame);
})();
