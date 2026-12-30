# =============================================================================
# data.R -- turn the forecast results into the data behind the Projections tab
# -----------------------------------------------------------------------------
# Input    projections/output/forecast_results.rds   saved by projections/forecast.R
# Output   projections/data.js
#
# ../build.R runs this right after forecast.R, so there is no separate step.
# Paths start from the explorer folder.
# =============================================================================
suppressPackageStartupMessages({ library(dplyr); library(tidyr); library(purrr); library(jsonlite) })

RESULTS <- "projections/output/forecast_results.rds"

# ---- Read and check the forecast results -------------------------------------------
if (!file.exists(RESULTS)) stop("Can't find ", RESULTS, ". Run projections/forecast.R first (from the explorer folder).")
R <- readRDS(RESULTS)
need <- c("panel", "monthly", "annual", "live", "bt", "bt_tot", "accuracy", "current_fy", "latest_m",
          "last_full_year", "first_test_year", "year_closed", "rev_parts", "exp_parts", "series_labels", "prior_year_actual",
          "pa_gap", "pa_held")
miss <- setdiff(need, names(R))
if (length(miss)) stop("forecast_results.rds is missing: ", paste(miss, collapse = ", "), ". Re-run projections/forecast.R.")
for (nm in need) assign(nm, R[[nm]])
items <- c(rev_parts, exp_parts)
if (!setequal(unique(live$series), items)) stop("The current-year forecast does not cover all nine items.")
if (any(!is.finite(live$combo))) stop("Some projections are missing (NA). Check the forecast script's output.")
month_names <- c("April", "May", "June", "July", "August", "September", "October",
                 "November", "December", "January", "February", "March")
sgn <- function(s) if_else(s %in% rev_parts, 1, -1)

# ---- Current-year projections by item and report month ----------------------------
comp <- live %>%
  left_join(annual %>% transmute(series, fyear = fyear + 1L, Yprev = Y), by = c("series", "fyear")) %>%
  transmute(series, fymon, C, P, naive, bridge, arima, ratio, combo, Yprev)
if (any(is.na(comp$Yprev))) stop("Last year's totals are missing for some items.")

# ---- Past out-of-sample errors of the combined projection (for the ranges) --------
errs <- bt_tot %>% filter(model == "combo") %>%
  transmute(fymon, fyear, e_rev = log(actual_rev / fc_rev), e_exp = log(actual_exp / fc_exp),
            e_bal = (actual_bal - fc_bal) / actual_exp)

# ---- Monthly amounts: this year so far, and last year ------------------------------
flows    <- monthly %>% filter(!is.na(flow)) %>% select(series, fyear, fymon, flow)
prior_fl <- flows %>% filter(fyear == current_fy - 1)
cur_fl   <- flows %>% filter(fyear == current_fy, fymon <= latest_m)
if (nrow(prior_fl) != 12 * length(items)) stop("Last year's monthly amounts are incomplete.")

# ---- Projected path to March: the remaining amount spread with last year's monthly pattern
report_months <- sort(unique(live$fymon))
share_after <- function(m) prior_fl %>% filter(fymon > m) %>% group_by(series) %>%
  mutate(sh = flow / sum(flow)) %>% ungroup() %>% select(series, fymon, sh)
proj_path <- map_dfr(report_months, function(m) {
  live %>% filter(fymon == m) %>% select(series, C, combo) %>%
    inner_join(share_after(m), by = "series") %>%
    transmute(asof = m, series, fymon, flow = (combo - C) * sh)
})

# ---- What moved the projection from one report to the next, by item --------------
#   expected = last report's remaining-months projection x last year's share of the new month
#   surprise = the new month's result - expected; outlook = the rest of the change
decomp <- map_dfr(report_months[report_months >= 3], function(m) {
  prev <- live %>% filter(fymon == m - 1) %>% select(series, C0 = C, f0 = combo)
  now  <- live %>% filter(fymon == m) %>% select(series, C1 = C, f1 = combo)
  share <- prior_fl %>% filter(fymon >= m) %>% group_by(series) %>% summarise(sh = flow[fymon == m] / sum(flow), .groups = "drop")
  prev %>% inner_join(now, by = "series") %>% inner_join(share, by = "series") %>%
    transmute(asof = m, series, expected = (f0 - C0) * sh, actual = C1 - C0,
              surprise = actual - expected, change = f1 - f0, outlook = change - surprise)
})

# ---- Typical error of each item's projection, by report month ---------------------
comp_err <- bt %>% mutate(e = log(Y / combo)) %>% group_by(series, fymon) %>%
  summarise(sd_all = sd(e), sd_xp = sd(e[!fyear %in% 2020:2022]), .groups = "drop")

# ---- History -------------------------------------------------------------------------
tot <- function(df, v) df %>% mutate(g = if_else(series %in% rev_parts, "rev", "exp")) %>%
  group_by(across(-c(series, g, {{ v }})), g) %>% summarise(x = sum({{ v }}), .groups = "drop") %>%
  pivot_wider(names_from = g, values_from = x) %>% mutate(bal = rev - exp)
annual_tot <- tot(annual, Y)
ytd_hist   <- panel %>% filter(fymon >= 2, !is.na(C)) %>% select(series, fyear, fymon, C) %>% tot(C)
bt_combo   <- bt_tot %>% filter(model == "combo") %>% transmute(fyear, fymon, rev = fc_rev, exp = fc_exp, bal = fc_bal)

# ---- Assemble ---------------------------------------------------------------------------
r1 <- function(df) df %>% mutate(across(where(is.double) & !starts_with("e_") & !starts_with("sd_") & !any_of("sh"), ~ round(.x, 1)))
yr_of <- function(fy, m) if (m >= 10) fy + 1 else fy
DATA <- list(
  meta = list(current_fy = current_fy, latest_m = latest_m, last_full_year = last_full_year,
              first_test_year = first_test_year, year_closed = isTRUE(year_closed),
              months = month_names, rev_parts = rev_parts, exp_parts = exp_parts, names = as.list(series_labels),
              data_through = paste(month_names[latest_m], yr_of(current_fy, latest_m))),
  prior     = as.list(prior_year_actual),
  comp      = r1(comp),
  errs      = errs,
  cur_flows = r1(cur_fl %>% select(-fyear)),
  prior_flows = r1(prior_fl %>% select(-fyear)),
  proj_path = r1(proj_path),
  decomp    = r1(decomp),
  comp_err  = comp_err,
  annual    = r1(annual_tot),
  ytd_hist  = r1(ytd_hist),
  bt        = r1(bt_combo),
  pa        = pa_gap %>% select(fyear, fm_bal, pa_bal, gap, gap_share),   # final Public Accounts balances
  pa_held   = as.list(pa_held),
  accuracy  = accuracy %>% select(model, ends_with("_xp")) %>% mutate(across(where(is.double), ~ round(.x, 3)))
)

# ---- Write data.js -----------------------------------------------------------------
js <- paste0("/* Generated by build.R -- do not edit by hand. */\n",
             "window.FC_DATA = ",
             toJSON(DATA, digits = NA, dataframe = "rows", auto_unbox = TRUE, na = "null", null = "null"),
             ";\n")
writeBin(charToRaw(enc2utf8(js)), "projections/data.js")

lat <- comp %>% filter(fymon == latest_m)
bal <- sum(lat$combo[lat$series %in% rev_parts]) - sum(lat$combo[lat$series %in% exp_parts])
cat(sprintf("Projection for %d/%s with the %s report: balance %s$%.1fB.\n", current_fy, substr(current_fy + 1, 3, 4),
            month_names[latest_m], ifelse(bal < 0, "-", ""), abs(bal) / 1000))
if (isTRUE(year_closed)) cat("Note: that fiscal year has closed; the tab says so until the next April-May report.\n")
