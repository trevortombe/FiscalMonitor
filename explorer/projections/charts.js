/* =============================================================================
   charts.js -- formatting, the SVG chart toolkit and every chart in the Projections tab
   -----------------------------------------------------------------------------
   Plain JavaScript and hand-built SVG (no libraries). Each view draws one chart
   into an element from the state object S set up in interface.js. Titles,
   legends and the footer are drawn inside the SVG so a downloaded PNG matches
   the screen.
   ========================================================================== */
"use strict";
var MON = META.months, NAMES = META.names;
var FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
var MEAS = { bal: "Budgetary balance", rev: "Revenues", exp: "Expenses" };
var COL = { blue: "#396ab1", red: "#cc2529", ink: "#1f2328", grey: "#808585", orange: "#da7c30", purple: "#6b4c9a",
  b95: "#e8eef8", b80: "#c7d5ee", b50: "#97b2dc", rTint: "#f6d4d5", bTint: "#d5e1f3", grid: "#e6e8eb", axis: "#5b616b", past: "#8d939b" };
var MODEL_COL = { naive: COL.grey, bridge: COL.orange, arima: COL.purple };
var MODEL_LAB = { combo: "Combined projection", naive: "Same as last year", bridge: "Bridge regression", arima: "Seasonal ARIMA" };

/* ---------- formatting ---------- */
function fyLab(fy) { return fy + "/" + String(fy + 1).slice(2); }
function monLab(m) { return MON[m - 1]; }
function monShort(m) { return MON[m - 1].slice(0, 3); }
function asofLab(m) { return m === 2 ? "April–May" : monLab(m); }
function monTick(k, phone) { return phone ? monShort(k).slice(0, 1) : (k === 2 ? "Apr–May" : monShort(k)); }
var NF1 = new Intl.NumberFormat("en-CA", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
var NF0 = new Intl.NumberFormat("en-CA", { maximumFractionDigits: 0 });
function minus(s) { return String(s).replace(/^-/, "−"); }
function fB(v, dp) { if (v == null || isNaN(v)) return "–"; var a = Math.abs(v) / 1000; return (v < -0.05 && Math.round(a * 10) > 0 ? "−" : "") + "$" + (dp === 0 ? NF0.format(a) : NF1.format(a)) + "B"; }
function fBs(v) { return (Math.round(v / 100) > 0 ? "+" : "") + fB(v); }
function fBal(v) { return fB(Math.abs(v)) + (v < 0 ? " deficit" : " surplus"); }
function fPct(v, dp) { if (v == null || isNaN(v)) return "–"; return minus((v > 0 ? "+" : "") + v.toFixed(dp == null ? 1 : dp) + "%"); }
function tickB(v) { var a = Math.abs(v / 1000); return (v < 0 ? "−$" : "$") + (a % 1 ? a.toFixed(1) : a.toFixed(0)); }

/* ---------- SVG toolkit ---------- */
var SVGNS = "http://www.w3.org/2000/svg";
function S(tag, attrs, parent, text) {
  var e = document.createElementNS(SVGNS, tag);
  if (attrs) for (var k in attrs) if (attrs[k] != null) e.setAttribute(k, attrs[k]);
  if (text != null) e.textContent = text;
  if (parent) parent.appendChild(e);
  return e;
}
function niceStep(span, n) { var st = Math.pow(10, Math.floor(Math.log10(span / n))), e = span / n / st; if (e >= 7.5) st *= 10; else if (e >= 3.5) st *= 5; else if (e >= 1.5) st *= 2; return st; }
function scale(d0, d1, r0, r1, n, nice) {
  if (d1 === d0) d1 = d0 + 1;
  if (nice !== false) { var st = niceStep(d1 - d0, n || 5); d0 = Math.floor(d0 / st + 1e-9) * st; d1 = Math.ceil(d1 / st - 1e-9) * st; }
  var f = function (v) { return r0 + (v - d0) / (d1 - d0) * (r1 - r0); };
  f.domain = [d0, d1];
  f.ticks = function (k) { var st = niceStep(d1 - d0, k || n || 5), t = []; for (var v = Math.ceil(d0 / st - 1e-9) * st; v <= d1 + st * 1e-6; v += st) t.push(Math.round(v / st) * st); return t; };
  return f;
}
function wrapText(str, max) { var w = str.split(" "), lines = [], cur = ""; w.forEach(function (x) { if ((cur + " " + x).trim().length > max && cur) { lines.push(cur); cur = x; } else cur = (cur + " " + x).trim(); }); if (cur) lines.push(cur); return lines; }
function path(pts) { return pts.map(function (p, i) { return (i ? "L" : "M") + p[0].toFixed(1) + "," + p[1].toFixed(1); }).join(""); }
function area(top, bot) { return path(top) + "L" + bot.slice().reverse().map(function (p) { return p[0].toFixed(1) + "," + p[1].toFixed(1); }).join("L") + "Z"; }
function isNarrowLayout() { return document.documentElement.classList.contains("narrow"); }

/* Chart frame: title, subtitle and legend at the top, logo and source at the bottom (all inside the SVG).
   Returns the plot box {x0, x1, y0, y1}. Charts whose height depends on their content call setHeight(). */
function footerLines(pa) { return ["Source: Finance Canada, The Fiscal Monitor" + (pa ? " and Fiscal Reference Tables" : "") + "; Finances of the Nation projections.", "See " + window.FM_DATA.settings.tool_url + " for details. CC BY 4.0"]; }
function frame(el, o) {
  el.innerHTML = "";
  var W = Math.max(300, Math.round(el.clientWidth || 700)), phone = W < 560;
  var Hh = o.h || 420;
  if (!phone && isNarrowLayout()) Hh = Math.round(Hh * 0.82);   // a little shorter on tablets so chart and settings fit together
  if (phone) Hh = Math.round(Hh * 1.1);
  var svg = S("svg", { viewBox: "0 0 " + W + " " + Hh, width: W, height: Hh, role: "img", "aria-label": o.title || "", "font-family": FONT, xmlns: SVGNS });
  var bg = S("rect", { x: 0, y: 0, width: W, height: Hh, fill: "#fff" }, svg);
  var y = 4, tfs = phone ? 15 : 17, sfs = phone ? 12 : 13;
  if (o.title) wrapText(o.title, Math.floor(W / (tfs * 0.55))).forEach(function (l) { y += tfs + 3; S("text", { x: 0, y: y, "font-size": tfs, "font-weight": 700, fill: COL.ink }, svg, l); });
  if (o.subtitle) { y += 4; wrapText(o.subtitle, Math.floor(W / (sfs * 0.52))).forEach(function (l) { y += sfs + 4; S("text", { x: 0, y: y, "font-size": sfs, fill: COL.axis }, svg, l); }); }
  if (o.legend && o.legend.length) {
    y += 22; var x = 0;
    o.legend.forEach(function (it) {
      var wTxt = it.label.length * 6.6 + 26;
      if (x + wTxt > W && x > 0) { x = 0; y += 18; }
      var g = S("g", { transform: "translate(" + x + "," + (y - 10) + ")" }, svg);
      if (it.type === "line") S("line", { x1: 0, x2: 16, y1: 6, y2: 6, stroke: it.color, "stroke-width": it.w || 2.5, "stroke-dasharray": it.dash || null }, g);
      else if (it.type === "dot") S("circle", { cx: 6, cy: 6, r: 5, fill: it.color, stroke: it.stroke || "none", "stroke-width": 1.8 }, g);
      else if (it.type === "marker") S("rect", { x: 0, y: 4.5, width: 16, height: 3, fill: it.color }, g);
      else if (it.type === "diamond") S("path", { d: "M6,0l6,6l-6,6l-6,-6z", fill: it.color }, g);
      else S("rect", { x: 0, y: 0, width: 12, height: 12, rx: 3, fill: it.color, stroke: it.stroke || "none" }, g);
      S("text", { x: it.type === "line" || it.type === "marker" ? 21 : 17, y: 10.5, "font-size": 12.5, fill: COL.ink }, g, it.label);
      x += wTxt + 10;
    });
  }
  var fl = footerLines(o.pa); if (phone) fl = [].concat.apply([], fl.map(function (l) { return wrapText(l, Math.floor(W / 5.6)); }));
  var footH = phone ? 18 + 18 + fl.length * 13 + 4 : 44;
  var foot = S("g", null, svg), lh = phone ? 18 : 22, lw = lh * 1109 / 140, logo = document.getElementById("fon-logo");
  if (logo && logo.getAttribute("src")) S("image", { href: logo.getAttribute("src"), x: 0, y: 8, width: lw, height: lh }, foot);
  fl.forEach(function (l, i) { S("text", { x: phone ? 0 : W, y: phone ? lh + 22 + i * 13 : 18 + i * 14, "text-anchor": phone ? "start" : "end", "font-size": phone ? 10.5 : 11, fill: "#6b717b" }, foot, l); });
  var ml = o.ml != null ? o.ml : (phone ? 44 : 58), mr = o.mr != null ? o.mr : 14, mb = o.mb != null ? o.mb : 36;
  var c = { svg: svg, bg: bg, foot: foot, footH: footH, W: W, H: Hh, phone: phone, x0: ml, x1: W - mr, y0: y + (o.gap || 20), mb: mb };
  c.y1 = Hh - mb - footH;
  foot.setAttribute("transform", "translate(0," + (Hh - footH) + ")");
  el.appendChild(svg);
  return c;
}
/* for charts sized by their content: plot area of height ph below the header */
function setHeight(c, ph) {
  var Hh = c.y0 + ph + c.mb + c.footH;
  c.H = Hh; c.y1 = c.y0 + ph;
  c.svg.setAttribute("viewBox", "0 0 " + c.W + " " + Hh); c.svg.setAttribute("height", Hh); c.bg.setAttribute("height", Hh);
  c.foot.setAttribute("transform", "translate(0," + (Hh - c.footH) + ")");
}
function yAxis(c, ys, fmt, title, n) {
  var g = S("g", null, c.svg);
  ys.ticks(n || (c.phone ? 4 : 6)).forEach(function (t) {
    var yy = ys(t);
    S("line", { x1: c.x0, x2: c.x1, y1: yy, y2: yy, stroke: t === 0 ? COL.ink : COL.grid, "stroke-width": t === 0 ? 1.5 : 1 }, g);
    S("text", { x: c.x0 - 7, y: yy + 4, "text-anchor": "end", "font-size": c.phone ? 10.5 : 11.5, fill: COL.axis, style: "font-variant-numeric:tabular-nums" }, g, fmt(t));
  });
  if (title) S("text", { transform: "translate(11," + ((c.y0 + c.y1) / 2) + ") rotate(-90)", "text-anchor": "middle", "font-size": 11.5, fill: COL.axis }, g, title);
}
function xGrid(c, xs, n, fmt) {
  var g = S("g", null, c.svg);
  xs.ticks(n).forEach(function (t) {
    S("line", { x1: xs(t), x2: xs(t), y1: c.y0 - 4, y2: c.y1, stroke: t === 0 ? COL.ink : COL.grid, "stroke-width": t === 0 ? 1.5 : 1 }, g);
    S("text", { x: xs(t), y: c.y1 + 16, "text-anchor": "middle", "font-size": c.phone ? 10.5 : 11.5, fill: COL.axis, style: "font-variant-numeric:tabular-nums" }, g, fmt(t));
  });
}
function xLabels(c, xs, ks, fmt) { var g = S("g", null, c.svg); ks.forEach(function (k) { S("text", { x: xs(k), y: c.y1 + 18, "text-anchor": "middle", "font-size": c.phone ? 10.5 : 12, "font-weight": 600, fill: COL.ink }, g, fmt(k)); }); }
function xTitle(c, t) { S("text", { x: (c.x0 + c.x1) / 2, y: c.y1 + 33, "text-anchor": "middle", "font-size": 11.5, fill: COL.axis }, c.svg, t); }
function halo(attrs) { attrs.stroke = "#fff"; attrs["stroke-width"] = 3; attrs["paint-order"] = "stroke"; return attrs; }

/* ---------- tooltip (placement uses the visible part of the page when embedded) ---------- */
var TIP;
function tip(evt, title, rows, note) {
  TIP = TIP || document.getElementById("tip");
  var h = '<div class="t">' + title + "</div>";
  (rows || []).forEach(function (r) { h += '<div class="r"><span>' + (r.color ? '<i class="sw" style="background:' + r.color + '"></i>' : "") + r.label + "</span><span>" + r.value + "</span></div>"; });
  if (note) h += '<div class="note">' + note + "</div>";
  TIP.innerHTML = h; TIP.classList.add("on");
  var p = evt.touches ? evt.touches[0] : evt, w = TIP.offsetWidth, hh = TIP.offsetHeight, vb = window.FC_VIS ? window.FC_VIS() : { top: 0, bottom: window.innerHeight };
  var x = p.clientX + 14, y = p.clientY + 14;
  if (x + w > window.innerWidth - 8) x = p.clientX - w - 14;
  if (y + hh > vb.bottom - 8) y = p.clientY - hh - 14;
  TIP.style.left = Math.max(8, x) + "px"; TIP.style.top = Math.max(vb.top + 8, y) + "px";
}
function untip() { if (TIP) TIP.classList.remove("on"); }
function hover(el, fn) {
  el.addEventListener("mousemove", fn); el.addEventListener("touchstart", fn, { passive: true });
  el.addEventListener("mouseleave", untip); el.addEventListener("touchend", function () { setTimeout(untip, 1800); });
}
function hoverCols(c, xs, keys, onShow) {
  var g = S("g", { "data-hit": 1 }, c.svg), guide = S("line", { y1: c.y0, y2: c.y1, stroke: "#9aa0a8", "stroke-dasharray": "3 3", opacity: 0 }, g);
  keys.forEach(function (k, i) {
    var x = xs(k), prev = i ? xs(keys[i - 1]) : x - ((keys.length > 1 ? xs(keys[1]) : x + 40) - x), next = i < keys.length - 1 ? xs(keys[i + 1]) : x + (x - prev);
    var r = S("rect", { x: (x + prev) / 2, y: c.y0, width: Math.max(4, (next - prev) / 2), height: c.y1 - c.y0, fill: "transparent" }, g);
    hover(r, function (e) { guide.setAttribute("x1", x); guide.setAttribute("x2", x); guide.setAttribute("opacity", 1); onShow(e, k); });
    r.addEventListener("mouseleave", function () { guide.setAttribute("opacity", 0); });
  });
}
function hitRow(c, y, h, fn) { var r = S("rect", { x: 0, y: y, width: c.x1, height: h, fill: "transparent", "data-hit": 1 }, c.svg); hover(r, fn); return r; }

/* =============================================================================
   PROJECTION: the running total, the projected path to March, earlier years
   ========================================================================== */
function trackerView(el, s) {
  var meas = s.meas, m = s.m, t = totals(m), fc = t[meas], i80 = interval(m, t, meas, .8), i95 = interval(m, t, meas, .95), bal = meas === "bal", phone = el.clientWidth < 560;
  var cur = curPath(m, meas), fan = projPath(m, meas).map(function (p) { var f = (p.k - m) / (12 - m); return { k: p.k, v: p.v, a80: p.v + f * (i80[0] - fc), b80: p.v + f * (i80[1] - fc), a95: p.v + f * (i95[0] - fc), b95: p.v + f * (i95[1] - fc) }; });
  var comps = (s.compare || []).slice().sort().map(function (fy) { return { fy: fy, pts: ytdPath(fy, meas), fin: bal ? finalFor(fy) : null }; }).filter(function (p) { return p.pts.length; });
  // the balance has one more step after March: the final figure in the Public Accounts, as a box and whiskers
  var box = bal ? interval(m, t, meas, .5, "pa") : null, whisk = bal ? interval(m, t, meas, .8, "pa") : null;
  var vals = bal ? [0].concat(whisk) : [];
  cur.forEach(function (p) { vals.push(p.v); }); fan.forEach(function (p) { vals.push(p.a95, p.b95); }); comps.forEach(function (cc) { cc.pts.forEach(function (p) { vals.push(p.v); }); if (cc.fin) vals.push(cc.fin.pa_bal); });
  var lg = [{ label: fyLab(FY) + " so far", color: COL.blue, type: "line", w: 3 }, { label: "Projected path", color: COL.blue, type: "line", dash: "5 4" }, { label: "80% range", color: COL.b80 }, { label: "95%", color: COL.b95 }];
  if (bal) lg.push({ label: "Projected final balance", color: COL.bTint, stroke: COL.blue });
  if (comps.length) lg.push({ label: "Earlier years", color: COL.past, type: "line", w: 1.5 });
  if (comps.some(function (cc) { return cc.fin; })) lg.push({ label: "Their final balance", color: COL.axis, type: "diamond" });
  var c = frame(el, { pa: bal, title: MEAS[meas] + " so far this fiscal year, and where it is heading",
    subtitle: "Billions of dollars, cumulative from April. The dashed line is the projection, spread across the remaining months using last year's pattern. The range widens toward March" +
      (bal ? ". Final is the balance in the Public Accounts, after year-end adjustments. The box covers the middle half of possible outcomes and the whiskers show the likely range" : ""),
    legend: lg, h: bal ? 480 : 460, mr: phone ? (bal ? 32 : 14) : (bal ? 86 : 62) });
  var ks = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].concat(bal ? [13] : []), xs = scale(2, ks[ks.length - 1], c.x0 + 8, c.x1 - 4, 5, false);
  var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals), pad = (hi - lo) * .05, ys = scale(lo - pad, hi + pad, c.y1, c.y0, 6);
  yAxis(c, ys, tickB, "Billions of dollars");
  xLabels(c, xs, ks, function (k) { return k === 13 ? "Final" : monTick(k, c.phone); });
  var g = S("g", null, c.svg), hw = c.phone ? 8 : 15, xd = xs(13) + hw + (c.phone ? 9 : 12);   // half the box's width; where earlier years' final balances go
  S("path", { d: area(fan.map(function (p) { return [xs(p.k), ys(p.b95)]; }), fan.map(function (p) { return [xs(p.k), ys(p.a95)]; })), fill: COL.b95 }, g);
  S("path", { d: area(fan.map(function (p) { return [xs(p.k), ys(p.b80)]; }), fan.map(function (p) { return [xs(p.k), ys(p.a80)]; })), fill: COL.b80 }, g);
  var labs = [];
  comps.forEach(function (cc) {
    var recent = cc.fy === FY - 1, col = recent ? "#6b717b" : "#b3b8bf", w = recent ? 1.8 : 1.3, e = cc.pts[cc.pts.length - 1];
    S("path", { d: path(cc.pts.map(function (p) { return [xs(p.k), ys(p.v)]; })), fill: "none", stroke: col, "stroke-width": w }, g);
    if (cc.fin) {
      S("line", { x1: xs(12), x2: xd, y1: ys(e.v), y2: ys(cc.fin.pa_bal), stroke: col, "stroke-width": w, "stroke-dasharray": "2 3" }, g);
      S("path", { d: "M" + xd + "," + (ys(cc.fin.pa_bal) - 6) + "l6,6l-6,6l-6,-6z", fill: recent ? "#6b717b" : COL.past, stroke: "#fff", "stroke-width": 1 }, g);
    }
    labs.push({ x: cc.fin ? xd + 9 : xs(e.k) + 8, y: ys(cc.fin ? cc.fin.pa_bal : e.v), t: fyLab(cc.fy) });
  });
  if (!c.phone) { labs.sort(function (a, b) { return a.y - b.y; }); for (var i = 1; i < labs.length; i++) if (labs[i].y - labs[i - 1].y < 12) labs[i].y = labs[i - 1].y + 12; labs.forEach(function (l) { S("text", { x: l.x, y: l.y + 4, "font-size": 11, fill: COL.axis }, g, l.t); }); }
  if (bal) {
    var x = xs(13), seg = function (x1, x2, v1, v2, w) { S("line", { x1: x1, x2: x2, y1: ys(v1), y2: ys(v2), stroke: COL.blue, "stroke-width": w || 1.8 }, g); };
    seg(x, x, whisk[0], whisk[1]); seg(x - hw / 2, x + hw / 2, whisk[0], whisk[0]); seg(x - hw / 2, x + hw / 2, whisk[1], whisk[1]);
    S("rect", { x: x - hw, y: ys(box[1]), width: 2 * hw, height: ys(box[0]) - ys(box[1]), rx: 2, fill: COL.bTint, stroke: COL.blue, "stroke-width": 1.8 }, g);
    seg(x - hw, x + hw, fc, fc, 3);
    [[whisk[1], -6], [whisk[0], 14]].forEach(function (q) { S("text", halo({ x: x, y: ys(q[0]) + q[1], "text-anchor": "middle", "font-size": c.phone ? 10 : 11, fill: COL.axis }), g, fB(q[0], c.phone ? 0 : 1)); });
  }
  S("path", { d: path(fan.map(function (p) { return [xs(p.k), ys(p.v)]; })), fill: "none", stroke: COL.blue, "stroke-width": 2, "stroke-dasharray": "5 4" }, g);
  S("path", { d: path(cur.map(function (p) { return [xs(p.k), ys(p.v)]; })), fill: "none", stroke: COL.blue, "stroke-width": 3 }, g);
  cur.forEach(function (p) { S("circle", { cx: xs(p.k), cy: ys(p.v), r: 4, fill: COL.blue, stroke: "#fff", "stroke-width": 1.5 }, g); });
  S("circle", { cx: xs(12), cy: ys(fc), r: 6, fill: "#fff", stroke: COL.blue, "stroke-width": 2.5 }, g);
  S("text", halo({ x: xs(12) - 10, y: ys(fc) - 10, "text-anchor": "end", "font-size": 13, "font-weight": 700, fill: COL.ink }), g, fB(fc) + (c.phone ? "" : " projected"));
  hoverCols(c, xs, ks, function (ev, k) {
    var rr = [], cp = cur.filter(function (p) { return p.k === k; })[0], fp = fan.filter(function (p) { return p.k === k; })[0];
    if (k === 13) rr.push({ label: "Projected", value: fB(fc), color: COL.blue }, { label: "Middle half (box)", value: fB(box[0]) + " to " + fB(box[1]) }, { label: "Likely range (whiskers)", value: fB(whisk[0]) + " to " + fB(whisk[1]) });
    else if (cp) rr.push({ label: fyLab(FY) + " so far", value: fB(cp.v), color: COL.blue });
    else if (fp) rr.push({ label: "Projected", value: fB(fp.v), color: COL.blue }, { label: "80% range", value: fB(fp.a80) + " to " + fB(fp.b80) });
    comps.slice().reverse().forEach(function (cc) { var p = cc.pts.filter(function (q) { return q.k === k; })[0]; if (p) rr.push({ label: fyLab(cc.fy), value: fB(p.v), color: COL.past }); if (k === 13 && cc.fin) rr.push({ label: fyLab(cc.fy), value: fB(cc.fin.pa_bal), color: COL.past }); });
    tip(ev, k === 13 ? "Final balance, Public Accounts" : "April to " + monLab(k), rr);
  });
}

/* =============================================================================
   MONTHLY: each month's result against the same month last year
   ========================================================================== */
function monthlyView(el, s) {
  var meas = s.meas, m = s.m, cur = monthlyOf(D.cur_flows.filter(function (r) { return r.fymon <= m; }), meas), pr = monthlyOf(D.prior_flows, meas);
  var pj = monthlyOf(D.proj_path.filter(function (r) { return r.asof === m; }), meas);
  var ks = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], vals = [0];
  ks.forEach(function (k) { var v = k <= m ? cur[k] : pj[k]; if (v != null) vals.push(v); if (pr[k] != null) vals.push(pr[k]); });
  var c = frame(el, { title: MEAS[meas] + " month by month, " + fyLab(FY),
    subtitle: "Billions of dollars in each month. Solid bars are reported results and light bars are projections for the months still to come. Black marks show the same month last year",
    legend: [{ label: "Reported", color: COL.blue }, { label: "Projected", color: COL.bTint, stroke: COL.blue }, { label: "Same month, " + fyLab(FY - 1), color: COL.ink, type: "marker" }], h: 440 });
  var bw = (c.x1 - c.x0) / 12, xs = function (k) { return c.x0 + bw * (k - .5); };
  var ys = scale(Math.min.apply(null, vals), Math.max.apply(null, vals), c.y1, c.y0, 6);
  yAxis(c, ys, tickB, "Billions of dollars");
  xLabels(c, xs, ks, function (k) { return c.phone ? monShort(k).slice(0, 1) : monShort(k); });
  var g = S("g", null, c.svg), w = Math.min(52, bw * .62);
  ks.forEach(function (k) {
    var v = k <= m ? cur[k] : pj[k]; if (v == null) return;
    var real = k <= m, neg = meas === "bal" && v < 0, col = neg ? COL.red : COL.blue;
    S("rect", { x: xs(k) - w / 2, y: Math.min(ys(0), ys(v)), width: w, height: Math.max(1, Math.abs(ys(v) - ys(0))), rx: 3, fill: real ? col : (neg ? COL.rTint : COL.bTint), stroke: real ? "none" : col, "stroke-dasharray": real ? null : "3 2" }, g);
    if (pr[k] != null) S("line", { x1: xs(k) - w / 2 - 4, x2: xs(k) + w / 2 + 4, y1: ys(pr[k]), y2: ys(pr[k]), stroke: COL.ink, "stroke-width": 2.5 }, g);
  });
  hoverCols(c, xs, ks, function (ev, k) {
    var v = k <= m ? cur[k] : pj[k];
    tip(ev, monLab(k), [{ label: k <= m ? "Reported" : "Projected", value: fB(v), color: COL.blue }, { label: fyLab(FY - 1), value: fB(pr[k]), color: COL.ink }, { label: "Difference", value: fBs(v - pr[k]) }],
      k === 12 ? "March is usually much larger because it includes year-end adjustments" : k === 1 && m >= 2 && !D.comp.some(function (r) { return r.fymon === 1; }) ? "April and May are reported together, so we work out April from the combined report" : null);
  });
}

/* =============================================================================
   WHAT CHANGED: horizontal waterfall from one figure to another, by item
   ========================================================================== */
function labelWidth(el, labels, bold) { var W = Math.max(300, el.clientWidth), ph = W < 560, mx = 0; labels.forEach(function (l) { mx = Math.max(mx, l.length); }); return Math.min(W * (ph ? .5 : .4), mx * (ph ? 6.1 : 7) + (bold ? 22 : 16)); }
function hWaterfall(el, o) {
  var phone = el.clientWidth < 560, rowH = phone ? 30 : 32, n = o.steps.length + 2;
  var lw = labelWidth(el, o.steps.map(function (x) { return x.label; }).concat([o.start.label, o.end.label]), true);
  var lg = [{ label: "Improves the balance", color: COL.blue }, { label: "Worsens it", color: COL.red }];
  if (o.lightLabel) lg.push({ label: o.lightLabel, color: COL.bTint, stroke: COL.blue });
  var c = frame(el, { title: o.title, subtitle: o.subtitle, legend: lg, ml: lw, mr: phone ? 50 : 64, mb: 26 });
  setHeight(c, n * rowH);
  var cum = o.start.v, pts = [o.start.v, o.end.v];
  o.steps.forEach(function (st) { st.parts.forEach(function (p) { cum += p.v; pts.push(cum); }); });
  var lo = Math.min.apply(null, pts), hi = Math.max.apply(null, pts), pad = Math.max((hi - lo) * .08, 300);
  var xs = scale(lo - pad, hi + pad, c.x0, c.x1, c.phone ? 3 : 6), g = S("g", null, c.svg);
  xGrid(c, xs, c.phone ? 3 : 6, tickB);
  function label(i, txt, bold) { S("text", { x: c.x0 - 10, y: c.y0 + i * rowH + rowH / 2 + 4, "text-anchor": "end", "font-size": phone ? 11.5 : 12.5, "font-weight": bold ? 700 : 500, fill: COL.ink }, g, txt); }
  function marker(i, v, lab) {
    var y = c.y0 + i * rowH + rowH / 2;
    S("path", { d: "M" + xs(v) + "," + (y - 8) + "l7,8l-7,8l-7,-8z", fill: COL.ink }, g);
    S("text", halo({ x: xs(v) + 12, y: y + 4, "font-size": 12.5, "font-weight": 700, fill: COL.ink }), g, fB(v));
    label(i, lab, true);
  }
  marker(0, o.start.v, o.start.label);
  cum = o.start.v;
  o.steps.forEach(function (st, i) {
    var y = c.y0 + (i + 1) * rowH + 6, h = rowH - 12, before = cum;
    st.parts.forEach(function (p) {
      var a = cum, b = cum + p.v, neg = p.v < 0;
      S("rect", { x: xs(Math.min(a, b)), y: y, width: Math.max(1.5, Math.abs(xs(b) - xs(a))), height: h, rx: 3, fill: p.light ? (neg ? COL.rTint : COL.bTint) : (neg ? COL.red : COL.blue), stroke: p.light ? (neg ? COL.red : COL.blue) : "none", "stroke-width": 1 }, g);
      cum = b;
    });
    S("line", { x1: xs(before), x2: xs(before), y1: y - 6, y2: y + h + 6, stroke: "#9aa0a8" }, g);
    S("text", { x: xs(Math.max(before, cum)) + 6, y: y + h / 2 + 4, "font-size": 11.5, fill: COL.ink, style: "font-variant-numeric:tabular-nums" }, g, fBs(cum - before));
    label(i + 1, st.label);
    hitRow(c, y - 6, rowH, function (e) { tip(e, st.label, st.tip); });
  });
  marker(n - 1, o.end.v, o.end.label);
}
function changesView(el, s) {
  var m = s.m, dd = changesAt(m), b0 = totals(m - 1).bal, b1 = totals(m).bal, steps, phone = el.clientWidth < 560;
  if (s.split === "source") {
    var top = function (k) { return dd.slice().sort(function (a, b) { return Math.abs(b[k]) - Math.abs(a[k]); }).slice(0, 5).map(function (r) { return { label: NAMES[r.series], value: fBs(r[k]) }; }); };
    steps = [{ label: monLab(m) + " vs expected", parts: [{ v: sum(dd.map(function (r) { return r.surprise; })) }], tip: top("surprise") },
             { label: "Revised outlook", parts: [{ v: sum(dd.map(function (r) { return r.outlook; })), light: true }], tip: top("outlook") }];
  } else {
    steps = dd.slice().sort(function (a, b) { return Math.abs(b.change) - Math.abs(a.change); }).map(function (r) {
      return { label: NAMES[r.series], parts: [{ v: r.surprise }, { v: r.outlook, light: true }],
        tip: [{ label: monLab(m) + " result", value: fB(r.actual) }, { label: "Expected for " + monLab(m), value: fB(r.expected) },
              { label: "Surprise (effect on balance)", value: fBs(r.surprise) }, { label: "Revised outlook (effect on balance)", value: fBs(r.outlook) }, { label: "Total effect", value: fBs(r.change) }] };
    });
  }
  hWaterfall(el, { title: "Why the projected balance moved from " + asofLab(m - 1) + " to " + monLab(m),
    subtitle: "Billions of dollars. Solid bars show how much better or worse " + monLab(m) + " was than expected. Light bars show how the projection for the remaining months changed",
    start: { label: (phone ? "With " : "Projection with ") + asofLab(m - 1) + " data", v: b0 }, end: { label: (phone ? "With " : "Projection with ") + monLab(m) + " data", v: b1 },
    steps: steps, lightLabel: "Revised outlook (light)" });
}
function bridgeView(el, s) {
  var m = s.m, steps = fromLastYear(m).sort(function (a, b) { return Math.abs(b.effect) - Math.abs(a.effect); }).map(function (r) {
    return { label: NAMES[r.series], parts: [{ v: r.effect }], tip: [{ label: fyLab(FY - 1), value: fB(r.prior) }, { label: fyLab(FY) + " projected", value: fB(r.proj) }, { label: "Growth", value: fPct(100 * (r.proj / r.prior - 1)) }, { label: "Effect on balance", value: fBs(r.effect) }] };
  });
  hWaterfall(el, { title: "From " + fyLab(FY - 1) + "'s " + fBal(PRIOR.bal) + " to the " + fyLab(FY) + " projection",
    subtitle: "Billions of dollars. Projected change in each item from last year, using results to " + asofLab(m) + ". Higher revenues improve the balance and higher spending worsens it",
    start: { label: fyLab(FY - 1) + " outcome", v: PRIOR.bal }, end: { label: fyLab(FY) + " projection", v: totals(m).bal }, steps: steps });
}
/* =============================================================================
   HOW SURE: possible outcomes as dots, chance of a deficit above a threshold,
   and how the range narrows through the year
   ========================================================================== */
function dotsView(el, s) {
  var m = s.m, meas = s.meas, t = totals(m), sc = scenarios(m, t, meas).sort(function (a, b) { return a.v - b.v; });
  var prior = PRIOR[meas], better = function (v) { return meas === "exp" ? v < prior : v > prior; };
  var W = Math.max(300, el.clientWidth), phone = W < 560, r = phone ? 9 : 12;
  var vals = sc.map(function (d) { return d.v; }).concat([prior, t[meas]]);
  var lo0 = Math.min.apply(null, vals), hi0 = Math.max.apply(null, vals), bin = (hi0 - lo0) * (2 * r + 2) / (W - 30) * 1.02, stacks = {}, maxS = 1;
  sc.forEach(function (d) { var b = Math.round(d.v / bin); stacks[b] = (stacks[b] || 0) + 1; d.b = b; d.n = stacks[b]; maxS = Math.max(maxS, stacks[b]); });
  var c = frame(el, { title: "Where " + (meas === "bal" ? "the balance" : MEAS[meas].toLowerCase()) + " could end up, based on past misses",
    subtitle: "Each dot is one possible " + fyLab(FY) + " outcome. We take the current projection and add how far off this method was at the same point in one past year (" + fyLab(D.errs[0].fyear) + " to " + fyLab(META.last_full_year) + "). Billions of dollars",
    legend: [{ label: (meas === "bal" ? "Smaller deficit" : meas === "rev" ? "Higher" : "Lower") + " than " + fyLab(FY - 1), color: COL.blue, type: "dot" }, { label: (meas === "bal" ? "Larger deficit" : meas === "rev" ? "Lower" : "Higher") + " than " + fyLab(FY - 1), color: COL.red, type: "dot" }, { label: "Miss from a pandemic year", color: "#fff", stroke: COL.ink, type: "dot" }],
    ml: 15, mr: 15, mb: 40 });
  setHeight(c, 46 + maxS * (2 * r + 2));
  var xs = scale(lo0 - bin, hi0 + bin, c.x0, c.x1, phone ? 4 : 7, false), g = S("g", null, c.svg);
  xs.ticks(phone ? 4 : 7).forEach(function (tk) { S("line", { x1: xs(tk), x2: xs(tk), y1: c.y0 + 34, y2: c.y1, stroke: COL.grid }, g); S("text", { x: xs(tk), y: c.y1 + 16, "text-anchor": "middle", "font-size": 11.5, fill: COL.axis }, g, tickB(tk)); });
  S("line", { x1: c.x0, x2: c.x1, y1: c.y1, y2: c.y1, stroke: COL.ink }, g);
  xTitle(c, "Possible " + fyLab(FY) + " " + MEAS[meas].toLowerCase() + ", billions of dollars");
  S("line", { x1: xs(t[meas]), x2: xs(t[meas]), y1: c.y0 + 4, y2: c.y1, stroke: COL.ink, "stroke-width": 2 }, g);
  S("text", halo({ x: xs(t[meas]) + 5, y: c.y0 + 14, "font-size": 12, "font-weight": 700, fill: COL.ink }), g, "Projection " + fB(t[meas]));
  S("line", { x1: xs(prior), x2: xs(prior), y1: c.y0 + (phone ? 34 : 20), y2: c.y1, stroke: COL.ink, "stroke-dasharray": "4 3" }, g);
  var close = prior < t[meas] && xs(t[meas]) - xs(prior) < 100;   // keep the label clear of the projection line
  S("text", halo({ x: xs(prior) + (close ? -5 : 5), y: c.y0 + (phone ? 44 : 30), "text-anchor": close ? "end" : null, "font-size": 11.5, fill: COL.ink }), g, fyLab(FY - 1) + " " + fB(prior));
  sc.forEach(function (d) {
    var cx = xs(d.b * bin), cy = c.y1 - r - 2 - (d.n - 1) * (2 * r + 2), pan = PANDEMIC.indexOf(d.fyear) >= 0, col = better(d.v) ? COL.blue : COL.red;
    var dot = S("circle", { cx: cx, cy: cy, r: r, fill: pan ? "#fff" : col, stroke: pan ? col : "#fff", "stroke-width": pan ? 2.5 : 2 }, g);
    hover(dot, function (e) { tip(e, "If the miss matched " + fyLab(d.fyear) + "'s", [{ label: MEAS[meas], value: fB(d.v) }, { label: "vs projection", value: fBs(d.v - t[meas]) }], pan ? "Pandemic year" : null); });
  });
}
function densityView(el, s) {
  var m = s.m, t = totals(m), prior = PRIOR.bal, v = outcomes(m, "bal"), bw = bandwidth(v), thr = s.thr, p = probBelow(m, "bal", thr);
  var lo = Math.min.apply(null, v.concat([thr])) - 2.5 * bw, hi = Math.max.apply(null, v.concat([thr])) + 2.5 * bw, pts = [];
  for (var i = 0; i <= 160; i++) { var x = lo + (hi - lo) * i / 160; pts.push([x, density(v, x, bw)]); }
  var atPrior = Math.abs(thr - prior) < 50, thrLab = atPrior ? fyLab(FY - 1) + " deficit: " + fB(-prior) : fB(-thr);
  var c = frame(el, { title: "Chance the " + fyLab(FY) + " deficit is larger than " + (atPrior ? fyLab(FY - 1) + "'s (" + fB(-prior) + ")" : fB(-thr)), subtitle: "Billions of dollars. A smoothed version of the possible outcomes, based on how far off this method was at the same point in past years",
    legend: [{ label: "Larger deficit: " + Math.round(100 * p) + "%", color: COL.rTint, stroke: COL.red }, { label: "Smaller: " + Math.round(100 * (1 - p)) + "%", color: COL.bTint, stroke: COL.blue }], h: 360, mb: 40, ml: 20, mr: 20 });
  var xs = scale(lo, hi, c.x0, c.x1, 6), ymax = Math.max.apply(null, pts.map(function (q) { return q[1]; })), ys = function (d) { return c.y1 - (d / ymax) * (c.y1 - c.y0 - 10); };
  var g = S("g", null, c.svg);
  xs.ticks(c.phone ? 4 : 7).forEach(function (tk) { S("line", { x1: xs(tk), x2: xs(tk), y1: c.y0, y2: c.y1, stroke: COL.grid }, g); S("text", { x: xs(tk), y: c.y1 + 16, "text-anchor": "middle", "font-size": 11.5, fill: COL.axis }, g, tickB(tk)); });
  var left = pts.filter(function (q) { return q[0] <= thr; }), right = pts.filter(function (q) { return q[0] >= thr; }), yt = density(v, thr, bw);
  if (left.length) S("path", { d: area(left.map(function (q) { return [xs(q[0]), ys(q[1])]; }).concat([[xs(thr), ys(yt)]]), [[xs(lo), c.y1], [xs(thr), c.y1]]), fill: COL.rTint }, g);
  if (right.length) S("path", { d: area([[xs(thr), ys(yt)]].concat(right.map(function (q) { return [xs(q[0]), ys(q[1])]; })), [[xs(thr), c.y1], [xs(hi), c.y1]]), fill: COL.bTint }, g);
  S("path", { d: path(pts.map(function (q) { return [xs(q[0]), ys(q[1])]; })), fill: "none", stroke: COL.ink, "stroke-width": 1.5 }, g);
  S("line", { x1: c.x0, x2: c.x1, y1: c.y1, y2: c.y1, stroke: COL.ink }, g);
  S("line", { x1: xs(thr), x2: xs(thr), y1: c.y0, y2: c.y1, stroke: COL.red, "stroke-width": 2 }, g);
  if (!atPrior && prior > lo && prior < hi) {   // last year's deficit, for reference
    S("line", { x1: xs(prior), x2: xs(prior), y1: c.y0 + 34, y2: c.y1, stroke: COL.ink, "stroke-dasharray": "2 3" }, g);
    S("text", halo({ x: xs(prior) - 5, y: c.y0 + 46, "text-anchor": "end", "font-size": 11.5, fill: COL.ink }), g, fyLab(FY - 1) + " deficit: " + fB(-prior));
  }
  S("text", halo({ x: xs(thr) - 5, y: c.y0 + 12, "text-anchor": "end", "font-size": 11.5, "font-weight": 650, fill: "#9b2226" }), g, thrLab);
  S("line", { x1: xs(t.bal), x2: xs(t.bal), y1: c.y0 + 18, y2: c.y1, stroke: COL.ink, "stroke-dasharray": "4 3" }, g);
  S("text", halo({ x: xs(t.bal) + 4, y: c.y0 + 30, "font-size": 11.5, fill: COL.ink }), g, "Projection " + fB(t.bal));
  xTitle(c, "Budgetary balance, billions of dollars");
}
function coneView(el, s) {
  var meas = s.meas, m = s.m, t = totals(m), ks = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  var rows = ks.map(function (k) { var a = interval(k, t, meas, .8), b = interval(k, t, meas, .95); return { k: k, a: [a[0] - t[meas], a[1] - t[meas]], b: [b[0] - t[meas], b[1] - t[meas]] }; });
  var c = frame(el, { title: "How the range narrows through the year",
    subtitle: "Billions of dollars above or below the projection. The 80% and 95% ranges at each report are based on how far off this method was in past years with results to the same month",
    legend: [{ label: "80% range", color: COL.b80 }, { label: "95% range", color: COL.b95 }, { label: "Latest report", color: COL.blue }], h: 380 });
  var bw = (c.x1 - c.x0) / ks.length, xs = function (k) { return c.x0 + bw * (k - 1.5); };
  var vals = [0]; rows.forEach(function (r) { vals.push(r.b[0], r.b[1]); });
  var ys = scale(Math.min.apply(null, vals), Math.max.apply(null, vals), c.y1, c.y0, 6);
  yAxis(c, ys, function (v) { return (v > 0 ? "+" : "") + tickB(v); }, "Billions of dollars");
  xLabels(c, xs, ks, function (k) { return monTick(k, c.phone); });
  var g = S("g", null, c.svg), w = Math.min(46, bw * .6);
  rows.forEach(function (r) {
    var on = r.k === Math.min(m, 11);
    S("rect", { x: xs(r.k) - w / 2, y: ys(r.b[1]), width: w, height: ys(r.b[0]) - ys(r.b[1]), rx: 3, fill: COL.b95, stroke: on ? COL.ink : "none", "stroke-width": 1.5 }, g);
    S("rect", { x: xs(r.k) - w / 2, y: ys(r.a[1]), width: w, height: ys(r.a[0]) - ys(r.a[1]), rx: 3, fill: on ? COL.blue : COL.b80 }, g);
  });
  hoverCols(c, xs, ks, function (e, k) { var r = rows[k - 2]; tip(e, "With results to " + asofLab(k), [{ label: "80% range", value: fBs(r.a[0]) + " to " + fBs(r.a[1]) }, { label: "95% range", value: fBs(r.b[0]) + " to " + fBs(r.b[1]) }]); });
}
/* =============================================================================
   UNCERTAINTY DRIVERS: which items' projections have been least reliable
   ========================================================================== */
function driversView(el, s) {
  var rows = itemUncertainty(s.m), phone = el.clientWidth < 560, rowH = 30, lw = labelWidth(el, rows.map(function (r) { return NAMES[r.series]; }));
  var c = frame(el, { title: "Which items are hardest to project?", subtitle: "Billions of dollars. The typical error (one standard deviation) in each item's full-year projection at this point in the year, measured by its effect on the balance. Filled bars exclude 2020/21 to 2022/23 and outlined bars include them",
    legend: [{ label: "Typical error, normal years", color: COL.b80, stroke: COL.blue }, { label: "Including pandemic years", color: "#fff", stroke: COL.axis }], ml: lw, mr: phone ? 58 : 64, mb: 26 });
  setHeight(c, rows.length * rowH);
  var mx = Math.max.apply(null, rows.map(function (r) { return Math.min(r.all, r.normal * 3); }));
  var xs = scale(-mx, mx, c.x0, c.x1, 4), g = S("g", null, c.svg);
  xGrid(c, xs, c.phone ? 2 : 6, function (t) { return t === 0 ? "$0" : tickB(Math.abs(t)); });
  rows.forEach(function (r, i) {
    var y = c.y0 + i * rowH + 6, h = rowH - 12, ia = Math.min(r.all, mx);
    S("rect", { x: xs(-ia), y: y - 2, width: xs(ia) - xs(-ia), height: h + 4, rx: 3, fill: "none", stroke: COL.axis, "stroke-dasharray": r.all > mx ? "3 2" : null }, g);
    S("rect", { x: xs(-r.normal), y: y, width: xs(r.normal) - xs(-r.normal), height: h, rx: 3, fill: COL.b80, stroke: COL.blue }, g);
    S("text", { x: c.x0 - 10, y: y + h / 2 + 4, "text-anchor": "end", "font-size": 12.5, fill: COL.ink }, g, NAMES[r.series]);
    S("text", { x: xs(ia) + 6, y: y + h / 2 + 4, "font-size": 11.5, fill: COL.ink, style: "font-variant-numeric:tabular-nums" }, g, "±" + fB(r.normal));
    hitRow(c, y - 6, rowH, function (e) { tip(e, NAMES[r.series], [{ label: "Still to come this year", value: fB(r.remaining) }, { label: "Typical error, normal years", value: "±" + fB(r.normal) + " (" + (100 * r.sd).toFixed(1) + "%)" }, { label: "Including pandemic years", value: "±" + fB(r.all) }]); });
  });
}
