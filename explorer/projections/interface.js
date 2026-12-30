/* =============================================================================
   interface.js -- the Projections tab: its settings, sentences, table and links
   -----------------------------------------------------------------------------
   The page (../template.html) holds the tab's HTML and calls this file through
   window.FMProjections:
     init(host)       once, with the page functions the tab uses
     setMonth(fy, m)  the Report month (fiscal year, and fiscal month: April = 1)
     render()         draw the open view; kpis() fills the headline cards
     has(fy, m)       is there a projection for this report?
     cardLine(m)      the line under the budgetary balance on the other tabs
     hash(), readHash(q), reset(), fileStem(id)
   model.js has the calculations and charts.js the charts. Every element id
   starts with "pj-" so nothing clashes with the rest of the explorer.
   ========================================================================== */
window.FMProjections = (function () {
  "use strict";
  var host;   // functions from the page: update, writeHash, postHeight, saveBlob, csvQ, citation
  function $(id) { return document.getElementById(id); }
  function esc(t) { return String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
  var MS = months(), VIEWS = ["proj", "month", "changed", "sure", "drivers", "table"];
  var CMP_YEARS = []; for (var y = FY - 1; y >= Math.max(FY - 10, META.first_test_year); y--) CMP_YEARS.push(y);

  /* ---------- State (the default view) ---------- */
  var DEFAULTS = { view: "proj", meas: "bal", m: LATEST, cmp: [FY - 1],
                   vs: LATEST >= 3 ? "month" : "year", split: "item", thr: Math.round(Math.abs(PRIOR.bal) / 1000) };
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  var S = clone(DEFAULTS);
  function has(fy, m) { return fy === FY && MS.indexOf(m) >= 0; }
  /* follow the page's Report month; a report with no projection shows the newest one */
  function setMonth(fy, m) {
    S.m = has(fy, m) ? m : LATEST;
    $("pj-month-note").hidden = has(fy, m) || META.year_closed;
    $("pj-month-note").innerHTML = "There is no projection for the report you chose, so this one uses the <b>" + asofLab(LATEST) + "</b> report. We have projections for " + fyLab(FY) + " only, starting with the April–May report.";
  }

  /* ---------- Controls ---------- */
  function seg(id, opts, key, after) {
    var el = $("pj-" + id); el.innerHTML = "";
    el.style.setProperty("--n", opts.length);
    opts.forEach(function (o) {
      var b = document.createElement("button"); b.type = "button"; b.setAttribute("role", "radio"); b.textContent = o[1]; b.dataset.v = o[0];
      b.addEventListener("click", function () { S[key] = o[0]; if (after) after(); host.update(); });
      el.appendChild(b);
    });
  }
  function buildControls() {
    seg("meas", [["bal", "Balance"], ["rev", "Revenues"], ["exp", "Expenses"]], "meas");
    seg("vs", [["month", "Previous report"], ["year", "Last year's outcome"]], "vs");
    seg("split", [["item", "Item"], ["source", "Surprise and outlook"]], "split");
    var yc = $("pj-years"); yc.innerHTML = "";
    CMP_YEARS.forEach(function (fy) {
      var b = document.createElement("button"); b.type = "button"; b.className = "chip"; b.textContent = fyLab(fy); b.dataset.fy = fy;
      b.addEventListener("click", function () { var i = S.cmp.indexOf(fy); if (i >= 0) S.cmp.splice(i, 1); else S.cmp.push(fy); host.update(); });
      yc.appendChild(b);
    });
    var thr = $("pj-thr"); thr.max = Math.max(100, Math.ceil(Math.abs(PRIOR.bal) / 10000) * 10 + 40);
    thr.addEventListener("input", function () { S.thr = +thr.value; drawDensity(); host.writeHash(); });
  }
  function syncControls() {
    [["meas", S.meas], ["vs", S.vs], ["split", S.split]].forEach(function (p) {
      Array.prototype.forEach.call($("pj-" + p[0]).children, function (b) { b.setAttribute("aria-checked", String(b.dataset.v === p[1])); });
    });
    Array.prototype.forEach.call($("pj-years").children, function (b) { b.setAttribute("aria-pressed", String(S.cmp.indexOf(+b.dataset.fy) >= 0)); });
    $("pj-cmp-hint").textContent = "Adds the running totals for the years you pick.";
    $("pj-thr").value = S.thr; $("pj-thr-v").textContent = fB(-S.thr * 1000).replace("−", "") + " deficit";
    // month-to-month comparisons need two reports this year
    var vsBtns = $("pj-vs").children; vsBtns[0].disabled = !(S.m >= 3);
    if (S.vs === "month" && S.m < 3) S.vs = "year";
    $("pj-split-box").hidden = S.vs !== "month";
    document.querySelectorAll("[data-pj-tab]").forEach(function (b) { b.setAttribute("aria-selected", String(b.dataset.pjTab === S.view)); });
    document.querySelectorAll("[data-pj-view]").forEach(function (v) { v.hidden = v.dataset.pjView !== S.view; });
    // show only the settings that apply to the open view
    Array.prototype.forEach.call(document.querySelectorAll("#pj-controls > [data-views]"), function (g) { g.hidden = g.dataset.views.split(" ").indexOf(S.view) < 0; });
  }


  /* ---------- Headline cards and sentences ---------- */
  function renderKPIs() {
    var t = totals(S.m), i = { rev: interval(S.m, t, "rev", .8), exp: interval(S.m, t, "exp", .8), bal: interval(S.m, t, "bal", .8) };
    var g = function (a, b) { return fPct(100 * (a / b - 1)); };
    $("kpi1-k").textContent = "Budgetary balance, " + fyLab(FY) + " (projected)";
    $("kpi1-v").textContent = fB(t.bal);
    var nw = function (x) { return '<span style="white-space:nowrap">' + x + "</span>"; };
    $("kpi1-d").innerHTML = nw("80% range " + fB(i.bal[0], 0) + " to " + fB(i.bal[1], 0)) + " · " + nw(fyLab(FY - 1) + ": " + fB(PRIOR.bal));
    $("kpi2-k").textContent = "Revenues, " + fyLab(FY) + " (projected)";
    $("kpi2-v").textContent = fB(t.rev); $("kpi2-d").innerHTML = nw(g(t.rev, PRIOR.rev) + " from " + fyLab(FY - 1)) + " · " + nw("80%: " + fB(i.rev[0], 0) + "–" + fB(i.rev[1], 0));
    $("kpi3-k").textContent = "Expenses, " + fyLab(FY) + " (projected)";
    $("kpi3-v").textContent = fB(t.exp); $("kpi3-d").innerHTML = nw(g(t.exp, PRIOR.exp) + " from " + fyLab(FY - 1)) + " · " + nw("80%: " + fB(i.exp[0], 0) + "–" + fB(i.exp[1], 0));
  }
  /* words for the sentences: "$37.6 billion", "a $55.3 billion deficit", "grow by 6.1 per cent" */
  function bn(v, dp) { return fB(v, dp).replace("B", " billion"); }
  function aBal(v) { return "a " + bn(Math.abs(v)) + (v < 0 ? " deficit" : " surplus"); }
  function grow(a, b) { var g = 100 * (a / b - 1); return (g >= 0 ? "grow" : "fall") + " by " + Math.abs(g).toFixed(1) + " per cent"; }
  function signed(v) { return fBs(v).replace("B", " billion"); }
  /* past year-end gaps in a sentence */
  function gapStats() {
    var v = D.pa.map(function (r) { return r.gap; }), up = v.filter(function (x) { return x > 0; }).length;
    return { n: v.length, up: up, down: v.length - up, mean: sum(v) / v.length, lo: Math.min.apply(null, v), hi: Math.max.apply(null, v) };
  }
  function ledeProj() {
    var m = S.m, t = totals(m), i80 = interval(m, t, "bal", .8), s = "";
    s += "Based on <i>Fiscal Monitor</i> results to " + asofLab(m) + ", we project a federal " + (t.bal < 0 ? "deficit" : "surplus") + " of <b>" + bn(Math.abs(t.bal)) + "</b> in " + fyLab(FY) + ". This compares with " + aBal(PRIOR.bal) + " in " + fyLab(FY - 1) + ". ";
    s += "Revenues are projected to " + grow(t.rev, PRIOR.rev) + ", while expenses " + grow(t.exp, PRIOR.exp) + ".";
    if (m >= 3) { var d = t.bal - totals(m - 1).bal; s += " The projected balance is " + bn(Math.abs(d)) + (d >= 0 ? " better" : " worse") + " than it was with the " + asofLab(m - 1) + " report."; }
    s += " There is of course a lot of uncertainty. Given how far off this method was at the same point in past years, there is an 80 per cent chance the balance ends up between <b>" + bn(i80[0]) + "</b> and <b>" + bn(i80[1]) + "</b>.";
    if (S.meas === "bal") {
      var r = interval(m, t, "bal", .8, "pa");
      s += " The final balance in the <i>Public Accounts</i> is less certain still, since year-end adjustments can go either way. Its likely range is <b>" + bn(r[0]) + "</b> to <b>" + bn(r[1]) + '</b> (<a href="#notes" data-goto="notes" data-section="n-pj-final">see the notes</a>).';
    }
    return s;
  }
  /* an item's name inside a sentence (GST and EI keep their capitals) */
  function low(series) { var n = NAMES[series]; return /^[A-Z]{2}/.test(n) ? n : n.toLowerCase(); }
  function ledeChanged() {
    var m = S.m;
    if (S.vs === "year") {
      var r = fromLastYear(m).sort(function (a, b) { return Math.abs(b.effect) - Math.abs(a.effect); }), d = totals(m).bal - PRIOR.bal;
      return "We project a " + fyLab(FY) + " balance that is <b>" + bn(Math.abs(d)) + (d >= 0 ? " better" : " worse") + "</b> than in " + fyLab(FY - 1) + ". The items that matter most are " +
        r.slice(0, 3).map(function (x) { return low(x.series) + " (" + signed(x.effect) + ")"; }).join(", ").replace(/, ([^,]*)$/, ", and $1") + ".";
    }
    var dd = changesAt(m), sur = sum(dd.map(function (r) { return r.surprise; })), out = sum(dd.map(function (r) { return r.outlook; })), net = sur + out;
    var top = dd.slice().sort(function (a, b) { return Math.abs(b.change) - Math.abs(a.change); }).slice(0, 2);
    var same = (sur >= 0) === (out >= 0), sB = " (" + signed(sur) + ")", oB = " (" + signed(out) + ")";
    return "The projected balance " + (net >= 0 ? "improved" : "worsened") + " by <b>" + bn(Math.abs(net)) + "</b> with the " + monLab(m) + " report. Results for " + monLab(m) + " were " + (sur >= 0 ? "better" : "worse") + " than expected" + sB +
      (same ? ", and" : ", but") + " the outlook for the rest of the year " + (out >= 0 ? "improved" : "weakened") + oB + ". The largest changes were in " +
      top.map(function (r) { return low(r.series) + " (" + signed(r.change) + ")"; }).join(" and ") + ".";
  }
  function odds(p) { var pct = Math.round(100 * p); if (pct >= 98) return "almost certain"; if (pct <= 2) return "very unlikely"; return "about " + pct + " per cent (" + (p < .5 ? "roughly 1 in " + Math.round(1 / p) : "roughly " + Math.round(10 * p) + " in 10") + ")"; }
  function heldText() { return "We tested this on past years. A range built from all the other years held the final balance " + Math.round(100 * D.pa_held.other_years) + " per cent of the time, but one built only from earlier years held it " + Math.round(100 * D.pa_held.earlier_years) + " per cent of the time"; }
  function ledeSure() {
    var t = totals(S.m), pP = probBelow(S.m, "bal", PRIOR.bal), pZ = 1 - probBelow(S.m, "bal", 0), i = interval(S.m, t, "bal", .8);
    return "How likely is it that " + fyLab(FY) + " ends up worse than " + fyLab(FY - 1) + ", with its " + bn(Math.abs(PRIOR.bal)) + (PRIOR.bal < 0 ? " deficit" : " surplus") + "? The answer is <b>" + odds(pP) + "</b>. A surplus is <b>" + odds(pZ) + "</b>. " +
      "Projections made at this point in the year have been within roughly " + bn((i[1] - i[0]) / 2, 0) + " of the outcome about eight times in ten.";
  }
  function ledeDrivers() {
    var r = itemUncertainty(S.m);
    return "We are least sure about <b>" + low(r[0].series) + "</b> and <b>" + low(r[1].series) + "</b>. In a typical year, the full-year totals for these items have ended up about " + bn(r[0].normal, 0) + " and " + bn(r[1].normal, 0) + " away from what was projected at this point.";
  }
  /* the line under the budgetary balance on the other tabs */
  function cardLine(m) { return '<a href="#projections" data-goto="projections">Projected for all of ' + fyLab(FY) + ": " + fB(totals(m).bal) + "</a>"; }

  /* ---------- Table ---------- */
  function tableData() {
    var cc = compAt(S.m), T = { rev: [0, 0, 0, 0], exp: [0, 0, 0, 0] }, rows = [];
    cc.forEach(function (r) { var g = isRev(r.series) ? "rev" : "exp"; T[g][0] += r.Yprev; T[g][1] += r.P; T[g][2] += r.C; T[g][3] += r.combo; });
    function row(lab, v, cls, isExp) { rows.push({ lab: lab, v: v, cls: cls || "", isExp: isExp }); }
    cc.forEach(function (r, i) {
      row(NAMES[r.series], [r.Yprev, r.P, r.C, r.combo], "", !isRev(r.series));
      if (i === REV.length - 1) row("Total revenues", T.rev, "total");
    });
    row("Total expenses", T.exp, "total", true);
    row("Budgetary balance", [0, 1, 2, 3].map(function (k) { return T.rev[k] - T.exp[k]; }), "total", null);
    var t = totals(S.m);
    return { rows: rows, head: ["Item", fyLab(FY - 1) + " ($B)", "April to " + monLab(S.m) + ", " + fyLab(FY - 1) + " ($B)", "April to " + monLab(S.m) + ", " + fyLab(FY) + " ($B)", "Year to date, change (%)", fyLab(FY) + " projected ($B)", "Projected change (%)"],
             ranges: { rev: interval(S.m, t, "rev", .8), exp: interval(S.m, t, "exp", .8), bal: interval(S.m, t, "bal", .8) } };
  }
  function nb(v) { return minus(NF1.format(v / 1000)); }
  function renderTable() {
    var d = tableData(), h = "<thead><tr>" + d.head.map(function (x) { return "<th>" + esc(x) + "</th>"; }).join("") + "</tr></thead><tbody>";
    d.rows.forEach(function (r) {
      var gy = r.isExp === null ? null : 100 * (r.v[2] / r.v[1] - 1), gp = r.isExp === null ? null : 100 * (r.v[3] / r.v[0] - 1);
      var cls = function (g) { return g == null || r.isExp ? "" : (g < 0 ? "neg" : "pos"); };
      h += '<tr class="' + r.cls + '"><td>' + esc(r.lab) + "</td><td>" + nb(r.v[0]) + "</td><td>" + nb(r.v[1]) + "</td><td>" + nb(r.v[2]) + '</td><td class="' + cls(gy) + '">' + (gy == null ? "" : fPct(gy)) + "</td><td>" + nb(r.v[3]) + '</td><td class="' + cls(gp) + '">' + (gp == null ? "" : fPct(gp)) + "</td></tr>";
    });
    $("pj-tbl").innerHTML = h + "</tbody>";
    $("pj-tbl-note").textContent = "Amounts are in billions of dollars. Year-to-date figures for " + fyLab(FY - 1) + " are as restated in the " + asofLab(S.m) + " report. The 80% ranges for the projections are: revenues " + fB(d.ranges.rev[0]) + " to " + fB(d.ranges.rev[1]) + ", expenses " + fB(d.ranges.exp[0]) + " to " + fB(d.ranges.exp[1]) + ", balance " + fB(d.ranges.bal[0]) + " to " + fB(d.ranges.bal[1]) + ".";
  }
  function renderAccuracy() {
    var a = {}; D.accuracy.forEach(function (r) { a[r.model] = r; });
    var rows = [["combo", "Combined projection"], ["naive", "Same as last year"], ["bridge", "Bridge regression"], ["arima", "Seasonal ARIMA"], ["ratio", "Growth so far continues"]];
    var h = "<thead><tr><th>Method</th><th>Revenues (%)</th><th>Expenses (%)</th><th>Balance ($B)</th></tr></thead><tbody>";
    rows.forEach(function (r) { var x = a[r[0]]; if (!x) return; h += "<tr" + (r[0] === "combo" ? ' class="total"' : "") + "><td>" + r[1] + "</td><td>" + x.rev_rmse_pct_xp.toFixed(1) + "</td><td>" + x.exp_rmse_pct_xp.toFixed(1) + "</td><td>" + x.bal_rmse_bn_xp.toFixed(1) + "</td></tr>"; });
    $("pj-acc-tbl").innerHTML = h + "</tbody>";
  }


  /* ---------- Drawing ---------- */
  function drawDensity() { syncControls(); densityView($("pj-c-density"), { m: S.m, thr: -S.thr * 1000 }); host.postHeight(); }
  function render() {
    syncControls();
    var st = { meas: S.meas, m: S.m, compare: S.cmp, split: S.split };
    if (S.view === "proj") { $("pj-lede-proj").innerHTML = ledeProj(); trackerView($("pj-c-proj"), st); }
    else if (S.view === "month") monthlyView($("pj-c-month"), st);
    else if (S.view === "changed") {
      $("pj-lede-changed").innerHTML = ledeChanged();
      if (S.vs === "month") changesView($("pj-c-changed"), st); else bridgeView($("pj-c-changed"), st);
    }
    else if (S.view === "sure") { $("pj-lede-sure").innerHTML = ledeSure(); dotsView($("pj-c-dots"), st); densityView($("pj-c-density"), { m: S.m, thr: -S.thr * 1000 }); coneView($("pj-c-cone"), st); }
    else if (S.view === "drivers") { $("pj-lede-drivers").innerHTML = ledeDrivers(); driversView($("pj-c-drivers"), st); }
    else if (S.view === "table") renderTable();
  }

  /* ---------- Downloads ---------- */
  function fileStem(id) { return "fiscal-monitor-projection-" + (S.m >= 10 ? FY + 1 : FY) + "-" + String((S.m + 2) % 12 + 1).padStart(2, "0") + "-" + id.replace("pj-c-", ""); }
  function downloadCSV() {
    var d = tableData(), lines = [d.head.map(function (x) { return host.csvQ(x.replace("($B)", "(millions of dollars)")); }).join(",")];
    d.rows.forEach(function (r) {
      var gy = r.isExp === null ? "" : (100 * (r.v[2] / r.v[1] - 1)).toFixed(2), gp = r.isExp === null ? "" : (100 * (r.v[3] / r.v[0] - 1)).toFixed(2);
      lines.push([host.csvQ(r.lab), Math.round(r.v[0]), Math.round(r.v[1]), Math.round(r.v[2]), gy, Math.round(r.v[3]), gp].join(","));
    });
    var pad = function (t) { return host.csvQ(t) + ",,,,,,"; };
    lines.push("", pad("Projection using the Fiscal Monitor report for " + asofLab(S.m) + " " + (S.m >= 10 ? FY + 1 : FY) + ". 80% range for the balance: " + Math.round(d.ranges.bal[0]) + " to " + Math.round(d.ranges.bal[1]) + " (millions of dollars)."),
      pad("Source: Department of Finance Canada, The Fiscal Monitor; projections by Finances of the Nation."), pad(host.citation()),
      pad("Licence: CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Source data remain under the Open Government Licence - Canada."));
    host.saveBlob(new Blob([lines.join("\n")], { type: "text/csv" }), fileStem("table") + ".csv");
  }

  /* ---------- Shareable links: this tab's part of the address ---------- */
  function hash() {
    var p = [];
    if (S.view !== DEFAULTS.view) p.push("pview=" + S.view);
    if (S.meas !== DEFAULTS.meas) p.push("pshow=" + S.meas);
    if (S.cmp.slice().sort().join(".") !== DEFAULTS.cmp.join(".")) p.push("pcmp=" + (S.cmp.length ? S.cmp.join(".") : "none"));
    if (S.vs !== DEFAULTS.vs) p.push("pvs=" + S.vs);
    if (S.split !== DEFAULTS.split) p.push("psplit=" + S.split);
    if (S.thr !== DEFAULTS.thr) p.push("pthr=" + S.thr);
    return p;
  }
  function readHash(q) {
    if (VIEWS.indexOf(q.pview) >= 0) S.view = q.pview;
    if (MEAS[q.pshow]) S.meas = q.pshow;
    if (q.pcmp) S.cmp = q.pcmp === "none" ? [] : q.pcmp.split(".").map(Number).filter(function (y) { return CMP_YEARS.indexOf(y) >= 0; });
    if (q.pvs === "month" || q.pvs === "year") S.vs = q.pvs;
    if (q.psplit === "item" || q.psplit === "source") S.split = q.psplit;
    if (q.pthr && isFinite(+q.pthr)) S.thr = Math.max(0, Math.min(200, Math.round(+q.pthr)));
  }
  function reset() { var v = S.view; S = clone(DEFAULTS); S.view = v; }

  /* ---------- Start ---------- */
  function init(h) {
    host = h;
    buildControls(); renderAccuracy();
    document.querySelectorAll(".pj-fy").forEach(function (e) { e.textContent = fyLab(FY); });
    document.querySelectorAll(".pj-bt0").forEach(function (e) { e.textContent = fyLab(META.first_test_year); });
    document.querySelectorAll(".pj-bt1").forEach(function (e) { e.textContent = fyLab(META.last_full_year); });
    var q = gapStats();
    $("pj-gaps").textContent = "From " + fyLab(D.pa[0].fyear) + " to " + fyLab(D.pa[q.n - 1].fyear) + ", it was better than the March figure in " + q.up + " years and worse in " + q.down + ". The average gap was " + bn(q.mean) + ", but individual years ranged from " + bn(q.lo) + " to " + signed(q.hi) + ".";
    $("pj-held").textContent = heldText() + ".";
    if (META.year_closed) {
      var o = annualTotals(FY);
      $("pj-closed").hidden = false;
      $("pj-closed").innerHTML = "<b>" + fyLab(FY) + " is over.</b> The March report shows " + aBal(o.bal) + ", with revenues of " + bn(o.rev) + " and expenses of " + bn(o.exp) + ". Below are the projections we would have made during the year. The first projection for " + fyLab(FY + 1) + " will come with the April–May report.";
    }
    document.querySelectorAll("[data-pj-tab]").forEach(function (b) { b.addEventListener("click", function () { S.view = b.dataset.pjTab; host.update(); }); });
    $("pj-csv").addEventListener("click", downloadCSV);
  }

  return { fy: FY, latest: LATEST, init: init, setMonth: setMonth, render: render, kpis: renderKPIs, has: has, cardLine: cardLine,
           hash: hash, readHash: readHash, reset: reset, fileStem: fileStem };
})();
