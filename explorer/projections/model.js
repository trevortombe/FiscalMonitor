/* =============================================================================
   model.js -- the calculations behind the Projections tab
   -----------------------------------------------------------------------------
   Plain numbers only (no page or formatting code), so validate.R can run this
   file on its own and check it against the R forecast.

   The projection itself is computed in R (forecast.R) and passed
   in data.js as FC_DATA.comp: for each of the nine items and each report month
   of the current fiscal year, the year-to-date amount (C) and the full-year
   projection from each model (naive, bridge, arima) and their average (combo).
   This file adds them up and attaches ranges, mirroring sections 7 and 9 of the
   R script:
     revenues and expenses: projection x exp(quantile of past log errors)
     balance:               projection + quantile of past errors (as a share of
                            actual expenses) x projected expenses
   The final balance in the Public Accounts (basis "pa") has the same projection,
   with a range that adds the gaps between past March Fiscal Monitors and the
   final balances (FC_DATA.pa).
   All amounts are millions of dollars.
   ========================================================================== */
"use strict";
var D = window.FC_DATA;
var META = D.meta, FY = META.current_fy, LATEST = META.latest_m;
var REV = META.rev_parts, EXP = META.exp_parts, ORDER = REV.concat(EXP);
var PRIOR = D.prior;
var PANDEMIC = [2020, 2021, 2022];

function isRev(s) { return REV.indexOf(s) >= 0; }
function sum(a) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i]; return s; }

/* report months available for the current fiscal year (fymon: April = 1 ... March = 12) */
function months() {
  var s = {}; D.comp.forEach(function (r) { s[r.fymon] = 1; });
  return Object.keys(s).map(Number).sort(function (a, b) { return a - b; });
}
/* the nine items at report month m, revenues first */
function compAt(m) {
  return D.comp.filter(function (r) { return r.fymon === m; })
    .sort(function (a, b) { return ORDER.indexOf(a.series) - ORDER.indexOf(b.series); });
}
/* totals at report month m for one model: {rev, exp, bal, ytd_rev, ytd_exp, ytd_bal} */
function totals(m, model) {
  model = model || "combo";
  var o = { rev: 0, exp: 0, ytd_rev: 0, ytd_exp: 0 };
  compAt(m).forEach(function (r) { var g = isRev(r.series) ? "rev" : "exp"; o[g] += r[model]; o["ytd_" + g] += r.C; });
  o.bal = o.rev - o.exp; o.ytd_bal = o.ytd_rev - o.ytd_exp;
  return o;
}

/* past out-of-sample errors of the combined projection at report month m (one row per past year) */
function errsAt(m) { m = Math.min(Math.max(m, 2), 11); return D.errs.filter(function (r) { return r.fymon === m; }); }
/* quantile with linear interpolation (R's default, type 7) */
function quantile(a, p) {
  var s = a.slice().sort(function (x, y) { return x - y; }), h = (s.length - 1) * p, lo = Math.floor(h);
  return s[lo] + (h - lo) * (s[Math.min(lo + 1, s.length - 1)] - s[lo]);
}
/* past misses of the balance, as shares of expenses. For the final (Public Accounts) balance,
   every past miss is combined with every past year-end gap */
function balMisses(m, basis) {
  var eb = errsAt(m).map(function (r) { return r.e_bal; });
  if (basis !== "pa") return eb;
  return [].concat.apply([], eb.map(function (e) { return D.pa.map(function (r) { return e + r.gap_share; }); }));
}
/* the final Public Accounts figures for a fiscal year (undefined until they are published) */
function finalFor(fy) { return D.pa.filter(function (r) { return r.fyear === fy; })[0]; }
/* central range with probability p (0.5, 0.8, 0.95) around totals t, using errors at month m */
function interval(m, t, meas, p, basis) {
  var e = errsAt(m), lo = (1 - p) / 2, hi = 1 - lo;
  if (meas === "bal") {
    var eb = balMisses(m, basis);
    return [t.bal + quantile(eb, lo) * t.exp, t.bal + quantile(eb, hi) * t.exp];
  }
  var ev = e.map(function (r) { return r["e_" + meas]; });
  return [t[meas] * Math.exp(quantile(ev, lo)), t[meas] * Math.exp(quantile(ev, hi))];
}
/* one possible outcome per past year: today's projection plus that year's error at month m */
function scenarios(m, t, meas) {
  return errsAt(m).map(function (r) {
    return { fyear: r.fyear, v: meas === "bal" ? t.bal + r.e_bal * t.exp : t[meas] * Math.exp(r["e_" + meas]) };
  });
}
/* smoothed probability that the balance is below thr (a Gaussian kernel over the scenarios) */
function normCdf(z) { var t = 1 / (1 + .2316419 * Math.abs(z)), d = .3989423 * Math.exp(-z * z / 2), p = d * t * (.3193815 + t * (-.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - p : p; }
function bandwidth(v) {
  var n = v.length, mu = sum(v) / n, sd = Math.sqrt(sum(v.map(function (x) { return (x - mu) * (x - mu); })) / (n - 1));
  return 0.9 * Math.min(sd, (quantile(v, .75) - quantile(v, .25)) / 1.34) * Math.pow(n, -0.2);   // Silverman's rule
}
function density(v, x, bw) { var s = 0; v.forEach(function (y) { var z = (x - y) / bw; s += Math.exp(-.5 * z * z); }); return s / (v.length * bw * Math.sqrt(2 * Math.PI)); }
function outcomes(m, meas) { return scenarios(m, totals(m), meas).map(function (d) { return d.v; }); }
function probBelow(m, meas, thr) {
  var v = outcomes(m, meas), bw = bandwidth(v), p = 0;
  v.forEach(function (x) { p += normCdf((thr - x) / bw); });
  return p / v.length;
}

/* what moved the projection from report month m-1 to m, by item (effects on the balance) */
function changesAt(m) {
  return D.decomp.filter(function (r) { return r.asof === m; }).map(function (r) {
    var sg = isRev(r.series) ? 1 : -1;
    return { series: r.series, surprise: sg * r.surprise, outlook: sg * r.outlook, change: sg * r.change,
             actual: r.actual, expected: r.expected, fc_change: r.change };
  });
}
/* from last year's outcome to this year's projection, by item (effects on the balance) */
function fromLastYear(m) {
  return compAt(m).map(function (r) {
    var sg = isRev(r.series) ? 1 : -1;
    return { series: r.series, prior: r.Yprev, proj: r.combo, effect: sg * (r.combo - r.Yprev) };
  });
}
/* year-to-date path in a past fiscal year: [{k, v}] for fymon 2..12 */
function ytdPath(fy, meas) { return D.ytd_hist.filter(function (r) { return r.fyear === fy; }).map(function (r) { return { k: r.fymon, v: r[meas] }; }); }
/* this year's year-to-date path up to month m */
function curPath(m, meas) { return months().filter(function (k) { return k <= m; }).map(function (k) { return { k: k, v: totals(k)["ytd_" + meas] }; }); }
/* projected path to March from month m: the remaining amount spread with last year's monthly pattern */
function projPath(m, meas) {
  var cum = totals(m)["ytd_" + meas], out = [{ k: m, v: cum }];
  for (var k = m + 1; k <= 12; k++) {
    D.proj_path.forEach(function (r) { if (r.asof === m && r.fymon === k) cum += flowFor(r.series, r.flow, meas); });
    out.push({ k: k, v: cum });
  }
  return out;
}
function flowFor(s, v, meas) { if (meas === "bal") return isRev(s) ? v : -v; return (meas === "rev") === isRev(s) ? v : 0; }
/* monthly amounts {fymon: value} from a list of {series, fymon, flow} rows */
function monthlyOf(rows, meas) { var o = {}; rows.forEach(function (r) { o[r.fymon] = (o[r.fymon] || 0) + flowFor(r.series, r.flow, meas); }); return o; }
/* what the same method projected in a past fiscal year, by report month */
function pastProjection(fy) { return D.bt.filter(function (r) { return r.fyear === fy; }).sort(function (a, b) { return a.fymon - b.fymon; }); }
function annualTotals(fy) { return D.annual.filter(function (r) { return r.fyear === fy; })[0]; }
/* typical error (one standard deviation) of each item's projection at month m, as an effect on the balance */
function itemUncertainty(m) {
  var mm = Math.min(Math.max(m, 2), 11);
  return compAt(m).map(function (r) {
    var e = D.comp_err.filter(function (x) { return x.series === r.series && x.fymon === mm; })[0] || { sd_xp: 0, sd_all: 0 };
    return { series: r.series, normal: e.sd_xp * r.combo, all: e.sd_all * r.combo, sd: e.sd_xp, remaining: r.combo - r.C };
  }).sort(function (a, b) { return b.normal - a.normal; });
}
