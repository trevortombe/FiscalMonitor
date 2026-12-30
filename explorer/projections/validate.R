# =============================================================================
# validate.R -- check the Projections tab against the R forecast
# -----------------------------------------------------------------------------
# Runs model.js (the tab's own calculations) on data.js with the V8 package and
# compares every total and range the tab can show with the same numbers computed
# here in R from projections/output/forecast_results.rds. Also checks that the
# projections use the same report and totals as the rest of the explorer.
#
# ../validate.R runs this at the end. Paths start from the explorer folder.
# Requires: dplyr, tidyr, jsonlite, V8
# =============================================================================
suppressPackageStartupMessages({ library(dplyr); library(tidyr); library(jsonlite); library(V8) })
fails <- character(0)
check <- function(ok, msg) {
  ok <- isTRUE(ok); if (!ok) fails <<- c(fails, msg)
  cat(if (ok) "  ok    " else "  FAIL  ", msg, "\n", sep = "")
}
TOL <- 1   # $1 million: the data file rounds amounts to $0.1 million

R <- readRDS("projections/output/forecast_results.rds")
live <- R$live; rev_parts <- R$rev_parts; exp_parts <- R$exp_parts

# ---- 1. The data file -------------------------------------------------------------
cat("\nProjections: data file\n")
ct <- v8()
ct$eval("var window = this;")
ct$source("data.js"); ct$source("projections/data.js"); ct$source("projections/model.js")
for (f in c("projections/charts.js", "projections/interface.js"))
  check(ct$validate(paste(readLines(f, warn = FALSE), collapse = "\n")), paste(f, "has no syntax errors"))
meta <- ct$get("META")
check(meta$current_fy == R$current_fy && meta$latest_m == R$latest_m,
      sprintf("latest report: FY%d, fiscal month %d", meta$current_fy, meta$latest_m))
check(identical(sort(ct$get("months()")), sort(unique(live$fymon))), "every report month of the year is included")
check(abs(ct$get("PRIOR.bal") - R$prior_year_actual$bal) < TOL, "last year's balance")

# the same newest month and the same year-to-date totals as Table 1 in the explorer
now <- ct$get("(function () { var F = window.FM_DATA, t = F.n - 1, k = F.y0 * 12 + F.mo0 - 1 + t, mo = k % 12 + 1,
  v = function (id) { var s = F.series[id]; return s.cf[t - s.s]; };
  return { m: (mo + 8) % 12 + 1, rev: v(101), bal: v(108) }; })()")
ytd <- ct$get("totals(LATEST)")
if (!R$year_closed) {
  check(now$m == R$latest_m, "the projections use the newest report in the explorer")
  check(abs(now$rev - ytd$ytd_rev) <= 2 && abs(now$bal - ytd$ytd_bal) <= 2, "year-to-date revenues and balance match Table 1")
}

# ---- 2. Totals and ranges, every report month ------------------------------------
# The same calculation as section 9 of forecast.R
cat("Totals and ranges (JavaScript vs R)\n")
q <- R$bt_tot %>% filter(model == "combo") %>%
  mutate(e_rev = log(actual_rev / fc_rev), e_exp = log(actual_exp / fc_exp), e_bal = (actual_bal - fc_bal) / actual_exp)
r_tot <- live %>% mutate(g = if_else(series %in% rev_parts, "rev", "exp")) %>%
  group_by(fymon, g) %>% summarise(fc = sum(combo), ytd = sum(C), .groups = "drop") %>%
  pivot_wider(names_from = g, values_from = c(fc, ytd)) %>% mutate(fc_bal = fc_rev - fc_exp)
worst <- 0
for (m in r_tot$fymon) {
  r <- r_tot[r_tot$fymon == m, ]
  e <- q %>% filter(fymon == min(max(m, 2), 11))
  for (p in c(0.5, 0.8, 0.95)) {
    lo <- (1 - p) / 2; hi <- 1 - lo
    want <- c(r$fc_rev, r$fc_exp, r$fc_bal, r$ytd_rev, r$ytd_exp,
              r$fc_rev * exp(quantile(e$e_rev, c(lo, hi))), r$fc_exp * exp(quantile(e$e_exp, c(lo, hi))),
              r$fc_bal + quantile(e$e_bal, c(lo, hi)) * r$fc_exp)
    got <- ct$get(sprintf("(function(){var t=totals(%d); return [t.rev,t.exp,t.bal,t.ytd_rev,t.ytd_exp]
      .concat(interval(%d,t,'rev',%s), interval(%d,t,'exp',%s), interval(%d,t,'bal',%s));})()", m, m, p, m, p, m, p))
    worst <- max(worst, abs(unname(want) - got))
  }
}
check(worst < TOL, sprintf("projections and 50/80/95%% ranges match for all %d report months (largest gap $%.2fM)", nrow(r_tot), worst))

# the final balance (Public Accounts): same projection, wider range
gap_pa <- 0
for (m in r_tot$fymon) {
  r <- r_tot[r_tot$fymon == m, ]
  e <- q %>% filter(fymon == min(max(m, 2), 11))
  for (p in c(0.5, 0.8)) {   # the box and the whiskers
    want <- r$fc_bal + quantile(outer(e$e_bal, R$pa_gap$gap_share, "+"), c((1 - p) / 2, (1 + p) / 2)) * r$fc_exp
    gap_pa <- max(gap_pa, abs(unname(want) - ct$get(sprintf("interval(%d,totals(%d),'bal',%s,'pa')", m, m, p))))
  }
}
check(gap_pa < TOL, sprintf("the final balance box and whiskers match for all %d report months (largest gap $%.2fM)", nrow(r_tot), gap_pa))
check(all(R$pa_gap$pa_bal - R$pa_gap$fm_bal == R$pa_gap$gap) && !anyDuplicated(R$pa_gap$fyear), "one final balance per year, and each gap adds up")
if (!R$last_full_year %in% R$pa_gap$fyear)
  cat("  note  the final balance for FY", R$last_full_year, " is not in public_accounts_balance.csv yet. Add it when the Public Accounts are out\n", sep = "")

# each model's totals
gap_m <- 0
for (mod in c("naive", "bridge", "arima")) for (m in r_tot$fymon) {
  w <- live %>% filter(fymon == m) %>% summarise(rev = sum(.data[[mod]][series %in% rev_parts]), exp = sum(.data[[mod]][series %in% exp_parts]))
  g <- ct$get(sprintf("(function(){var t=totals(%d,'%s'); return [t.rev,t.exp];})()", m, mod))
  gap_m <- max(gap_m, abs(c(w$rev, w$exp) - g))
}
check(gap_m < TOL, "the three models' totals match")

# ---- 3. Probabilities and the 'what changed' split -------------------------------
cat("Probabilities and decompositions\n")
pr <- ct$get(sprintf("[-200000,-100000,-60000,-40000,-20000,0,20000].map(function(x){return probBelow(%d,'bal',x);})", R$latest_m))
check(all(pr >= 0 & pr <= 1) && all(diff(pr) >= 0), "chance of a deficit beyond a threshold is between 0 and 1 and rises with the threshold")
if (R$latest_m >= 3) {
  d <- ct$get(sprintf("(function(){var c=changesAt(%d),s=0; c.forEach(function(r){s+=r.change;}); return [s, totals(%d).bal-totals(%d).bal];})()", R$latest_m, R$latest_m, R$latest_m - 1))
  check(abs(d[1] - d[2]) < TOL, "the latest month's changes by item add up to the change in the projected balance")
  d2 <- ct$get(sprintf("(function(){var c=changesAt(%d),g=0; c.forEach(function(r){g=Math.max(g,Math.abs(r.surprise+r.outlook-r.change));}); return g;})()", R$latest_m))
  check(d2 < TOL, "surprise + revised outlook = total change, for every item")
}
b <- ct$get(sprintf("(function(){var s=PRIOR.bal; fromLastYear(%d).forEach(function(r){s+=r.effect;}); return [s, totals(%d).bal];})()", R$latest_m, R$latest_m))
check(abs(b[1] - b[2]) < TOL, "last year's balance plus each item's change gives this year's projection")
pp <- ct$get(sprintf("(function(){var p=projPath(%d,'bal'); return [p[p.length-1].v, totals(%d).bal];})()", R$latest_m, R$latest_m))
check(abs(pp[1] - pp[2]) < TOL * 5, "the projected year-to-date path ends at the projected balance")

# ---- 4. The built file -----------------------------------------------------------
cat("fiscal_monitor.html\n")
html <- rawToChar(readBin("fiscal_monitor.html", "raw", file.info("fiscal_monitor.html")$size))
check(file.info("fiscal_monitor.html")$mtime >= file.info("projections/data.js")$mtime, "built after projections/data.js")
check(!grepl('<script src=', html, fixed = TRUE), "all scripts are inlined (no external files)")
check(grepl("data:image/png;base64,", html, fixed = TRUE), "logo is inlined")
check(grepl(meta$data_through, html, fixed = TRUE), paste("contains the latest report:", meta$data_through))
check(!grepl("https?://(cdn|unpkg|fonts\\.googleapis)", html), "no CDNs or web fonts")

length(fails)   # the number of failed checks, added to the total in ../validate.R
