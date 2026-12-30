# =============================================================================
# Fiscal Monitor nowcast: full-year federal revenue, expenses and budgetary
# balance from fiscal-year-to-date monthly results
#
# Data:    ../fiscalmon-clean.csv, the same file as the rest of the explorer (Department of Finance Fiscal Monitor, 2000m1 on)
# Target:  the 12-month (April-March) totals reported in the March Fiscal
#          Monitor, i.e. Finance's preliminary unaudited year-end figures.
#          (Final Public Accounts figures add year-end adjustments and can
#          differ by several $B. Section 11 gives the range for those.)
#
# Method (chosen by pseudo-out-of-sample backtest, FY2006/07-FY2025/26):
#   Forecast the *remaining months* of the year for each of 9 series
#     revenue:  PIT, CIT, non-resident tax, GST, excise/duties, EI premiums,
#               other revenue
#     expenses: program expenses (incl. net actuarial losses), public debt charges
#   then add the known year-to-date amount. Three models for the remainder,
#   combined with equal weights:
#     (1) Seasonal naive: remaining months equal last year's remaining months.
#     (2) Bridge regression, by series and by month of the fiscal year, of
#         remainder growth on YTD growth, last year's annual growth and recent
#         3-month momentum; ridge-shrunk toward the "YTD growth continues" rule.
#     (3) Seasonal ARIMA "airline" model (0,1,1)(0,1,1)_12 on log monthly flows.
#   Revenue and expenses are the sums of their components (bottom-up);
#   balance = revenue - expenses.
#   Prediction intervals come from the empirical distribution of the
#   backtest's out-of-sample errors at each month of the fiscal year.
#
# ../build.R runs this script, so there is no separate step. To step through it,
# set the working directory to the explorer folder (paths start from there).
# The full backtest takes a minute or two (about 2,000 small ARIMA fits). It is
# saved to projections/output/backtest_cache.rds and reused until a new fiscal
# year closes or first_test_year / ridge_lambda change.
# The last section saves the results for projections/data.R.
# =============================================================================

library(tidyverse)
library(forecast)
library(ggrepel)

# ---- Settings ----------------------------------------------------------------
data_file       <- "../fiscalmon-clean.csv"
out_dir         <- "projections/output"
first_test_year <- 2006    # first fiscal year (2006 = FY2006/07) in the backtest
ridge_lambda    <- 0.05    # shrinkage toward the YTD-growth rule (picked in the backtest)
reuse_backtest  <- TRUE    # FALSE forces the backtest to re-run

dir.create(out_dir, showWarnings = FALSE)

fy_label <- function(fy) paste0(fy, "/", str_sub(fy + 1, 3, 4))
month_names <- c("April","May","June","July","August","September","October",
                 "November","December","January","February","March")
month_abb   <- str_sub(month_names, 1, 3)
series_labels <- c(PIT = "Personal income tax", CIT = "Corporate income tax",
                   NRIT = "Non-resident income tax", GST = "GST",
                   Excise = "Excise taxes and duties", EI = "EI premiums",
                   OtherRev = "Other revenues", ProgExp = "Program expenses",
                   PDC = "Public debt charges")

# ---- 1. Load data ------------------------------------------------------------
raw <- read_csv(data_file, col_types = cols(.default = "c")) %>%
  mutate(across(c(prior_year, this_year, prior_FY_to_date, current_FY_to_date),
                ~ parse_number(.x, na = c("", "NA", "-", "..."))),
         across(c(fyear, fymon, tablenum, id), as.integer))

# ---- 2. Series panel: YTD (C), prior-year YTD (P), monthly value (M) ---------
# Expenses are stored as negatives in Table 1, so flip their sign.
series_map <- tribble(
  ~series,    ~id, ~tablenum, ~sign,
  "PIT",      202, 2,  1,
  "CIT",      203, 2,  1,
  "NRIT",     204, 2,  1,
  "GST",      207, 2,  1,
  "Excise",   208, 2,  1,   # energy taxes
  "Excise",   209, 2,  1,   # customs import duties
  "Excise",   210, 2,  1,   # other excise taxes and duties
  "EI",       215, 2,  1,
  "OtherRev", 214, 2,  1,   # fuel charge proceeds (folded into other revenue from 2026/27)
  "OtherRev", 216, 2,  1,   # air travellers security charge (2002-2008)
  "OtherRev", 217, 2,  1,
  "ProgExp",  104, 1, -1,   # program expenses incl. net actuarial losses
  "PDC",      105, 1, -1    # public debt charges
)
rev_parts <- c("PIT","CIT","NRIT","GST","Excise","EI","OtherRev")
exp_parts <- c("ProgExp","PDC")

panel <- raw %>%
  inner_join(series_map, by = c("id", "tablenum")) %>%
  group_by(series, fyear, fymon) %>%
  summarise(C = if (all(is.na(current_FY_to_date))) NA_real_ else sum(sign * current_FY_to_date, na.rm = TRUE),
            P = if (all(is.na(prior_FY_to_date)))   NA_real_ else sum(sign * prior_FY_to_date, na.rm = TRUE),
            M = sum(sign * this_year, na.rm = TRUE),
            .groups = "drop")

# Sanity check: components add up to Table 1 revenue and balance
check <- panel %>% filter(fymon == 12) %>%
  group_by(fyear) %>%
  summarise(rev = sum(C[series %in% rev_parts]), exp = sum(C[series %in% exp_parts])) %>%
  left_join(raw %>% filter(tablenum == 1, id %in% c(101, 108), fymon == 12) %>%
              select(fyear, id, current_FY_to_date) %>%
              pivot_wider(names_from = id, values_from = current_FY_to_date, names_prefix = "t1_"),
            by = "fyear") %>%
  mutate(rev_gap = rev - t1_101, bal_gap = (rev - exp) - t1_108)
check %>% filter(abs(rev_gap) > 2 | abs(bal_gap) > 2)   # should be empty (rounding only)

# ---- 3. Monthly flows (for the ARIMA model) ----------------------------------
# Flow = change in YTD. Most years have no stand-alone April report (April and
# May are combined), so April = (Apr+May YTD) - May.
monthly <- panel %>%
  filter(fyear >= 2000) %>%
  arrange(series, fyear, fymon) %>%
  group_by(series, fyear) %>%
  complete(fymon = 1:12) %>%
  mutate(flow = if_else(fymon == 1, C, C - lag(C)),
         flow = if_else(fymon == 2 & is.na(lag(C)), M, flow),
         flow = if_else(fymon == 1 & is.na(C), lead(C) - lead(M), flow)) %>%
  ungroup() %>%
  select(series, fyear, fymon, flow)

# ---- 4. Forecasting features -------------------------------------------------
# For series s, fiscal year T, latest month m:
#   C, P   = YTD this year and last year (P is on this year's accounting basis)
#   R      = last year's remaining months (last year's total - last year's YTD at m)
#   Target = remaining months this year (Y - C); modelled as z = log((Y - C) / R)
annual <- panel %>% filter(fymon == 12) %>% select(series, fyear, Y = C)

feat <- panel %>%
  filter(fymon %in% 2:11, !is.na(C)) %>%
  left_join(panel %>% transmute(series, fyear = fyear + 1L, fymon, Cprev = C), by = c("series","fyear","fymon")) %>%
  left_join(panel %>% transmute(series, fyear, fymon = fymon + 3L, C3 = C, P3 = P), by = c("series","fyear","fymon")) %>%
  left_join(annual, by = c("series","fyear")) %>%
  left_join(annual %>% transmute(series, fyear = fyear + 1L, Yprev = Y), by = c("series","fyear")) %>%
  left_join(annual %>% transmute(series, fyear = fyear + 2L, Yprev2 = Y), by = c("series","fyear")) %>%
  filter(!is.na(Cprev), !is.na(Yprev2)) %>%
  mutate(R    = Yprev - Cprev,
         x    = log(pmax(C / P, 0.2)),                       # YTD growth (floored: GST 2020 deferrals)
         x3   = if_else(fymon >= 5 & (C - C3) > 0 & (P - P3) > 0,
                        log(pmax((C - C3) / (P - P3), 1e-6)), x),  # last-3-month growth
         dx3  = pmin(pmax(x3, -1.5), 1.5) - x,                # momentum relative to YTD growth
         glag = log(Yprev / Yprev2),                          # last year's annual growth
         z    = log((Y - C) / R))

# ---- 5. Model pieces (used in the backtest and for the live forecast) --------
# Ridge regression of (z - x) on [1, x, glag, dx3]: lambda = 0 is OLS,
# lambda -> infinity is the rule "remaining months grow at the YTD rate".
ridge_coef <- function(X, y, lambda) {
  solve(crossprod(X) + lambda * nrow(X) * diag(ncol(X)), crossprod(X, y))
}

# Sum of the airline-model forecasts of the remaining 12 - m monthly flows
airline_remainder <- function(s, T, m) {
  y <- monthly %>%
    filter(series == s, fyear < T | (fyear == T & fymon <= m)) %>%
    pull(flow)
  floor_val <- 0.05 * median(abs(y), na.rm = TRUE)
  fit <- Arima(ts(log(pmax(y, floor_val)), frequency = 12),
               order = c(0, 1, 1), seasonal = c(0, 1, 1))
  sum(exp(forecast(fit, h = 12 - m)$mean))
}

# All three remainder forecasts (and their average) for one series/year/month
forecast_series <- function(row, train) {
  tr <- train %>% filter(series == row$series, fymon == row$fymon, fyear < row$fyear, is.finite(z))
  X  <- cbind(1, tr$x, tr$glag, tr$dx3)
  b  <- ridge_coef(X, tr$z - tr$x, ridge_lambda)
  z_bridge <- row$x + sum(c(1, row$x, row$glag, row$dx3) * b)
  tibble(naive   = row$C + row$R,
         bridge  = row$C + row$R * exp(z_bridge),
         arima   = row$C + airline_remainder(row$series, row$fyear, row$fymon),
         ratio   = row$C + row$R * exp(row$x)) %>%        # benchmark only: "YTD growth continues"
    mutate(combo = (naive + bridge + arima) / 3)
}

# ---- 6. Pseudo-out-of-sample backtest ----------------------------------------
# Expanding window: each forecast uses only data published by that month.
# The backtest only changes when a fiscal year closes (a new March report) or
# a setting changes, so it is saved and reused otherwise.
last_full_year <- max(annual$fyear)
bt_rows <- feat %>% filter(fyear >= first_test_year, fyear <= last_full_year)

cache_file <- file.path(out_dir, "backtest_cache.rds")
cache_key  <- list(last_full_year  = as.integer(last_full_year),
                   first_test_year = as.numeric(first_test_year),
                   ridge_lambda    = as.numeric(ridge_lambda))
cache <- if (reuse_backtest && file.exists(cache_file)) readRDS(cache_file) else NULL

if (!is.null(cache) && identical(cache$key, cache_key)) {
  bt <- cache$bt
  message("Reusing the saved backtest (FY", fy_label(first_test_year), " to FY", fy_label(last_full_year),
          "). Set reuse_backtest <- FALSE to re-run it.")
} else {
  bt <- vector("list", nrow(bt_rows))
  for (i in seq_len(nrow(bt_rows))) {
    bt[[i]] <- bind_cols(bt_rows[i, c("series","fyear","fymon","Y")],
                         forecast_series(bt_rows[i, ], feat))
    if (i %% 200 == 0) message("backtest ", i, " / ", nrow(bt_rows))
  }
  bt <- bind_rows(bt)
  saveRDS(list(key = cache_key, bt = bt), cache_file)
}

# Aggregate to revenue, expenses, balance
bt_long <- bt %>% pivot_longer(c(naive, bridge, arima, ratio, combo), names_to = "model", values_to = "fc")
bt_tot <- bt_long %>%
  mutate(group = if_else(series %in% rev_parts, "rev", "exp")) %>%
  group_by(model, fyear, fymon, group) %>%
  summarise(fc = sum(fc), actual = sum(Y), .groups = "drop") %>%
  pivot_wider(names_from = group, values_from = c(fc, actual)) %>%
  mutate(fc_bal = fc_rev - fc_exp, actual_bal = actual_rev - actual_exp,
         err_rev_pct = 100 * (fc_rev / actual_rev - 1),
         err_exp_pct = 100 * (fc_exp / actual_exp - 1),
         err_bal     = (fc_bal - actual_bal) / 1000)       # $ billions

write_csv(bt_tot, file.path(out_dir, "backtest_forecasts.csv"))

# Accuracy summary: RMSE averaged over forecast months (May-Feb)
pandemic <- 2020:2022
accuracy <- bt_tot %>%
  group_by(model) %>%
  summarise(rev_rmse_pct     = sqrt(mean(err_rev_pct^2)),
            exp_rmse_pct     = sqrt(mean(err_exp_pct^2)),
            bal_rmse_bn      = sqrt(mean(err_bal^2)),
            rev_rmse_pct_xp  = sqrt(mean(err_rev_pct[!fyear %in% pandemic]^2)),
            exp_rmse_pct_xp  = sqrt(mean(err_exp_pct[!fyear %in% pandemic]^2)),
            bal_rmse_bn_xp   = sqrt(mean(err_bal[!fyear %in% pandemic]^2))) %>%
  arrange(bal_rmse_bn_xp)
accuracy   # "_xp" columns exclude FY2020/21-2022/23
write_csv(accuracy, file.path(out_dir, "backtest_accuracy.csv"))

# Balance RMSE by month of the fiscal year
acc_month <- bt_tot %>%
  group_by(model, fymon) %>%
  summarise(all_years = sqrt(mean(err_bal^2)),
            excl_pandemic = sqrt(mean(err_bal[!fyear %in% pandemic]^2)), .groups = "drop")
write_csv(acc_month, file.path(out_dir, "backtest_accuracy_by_month.csv"))


# ---- 7. Prediction-interval quantiles from backtest errors -------------------
# Revenue and expenses: log forecast errors; balance: error as share of expenses.
# All backtest years are used (so the pandemic shock widens the tails).
pi_q <- bt_tot %>%
  filter(model == "combo") %>%
  mutate(e_rev = log(actual_rev / fc_rev), e_exp = log(actual_exp / fc_exp),
         e_bal = (actual_bal - fc_bal) / actual_exp) %>%
  group_by(fymon) %>%
  summarise(across(c(e_rev, e_exp, e_bal),
                   list(lo80 = ~ quantile(.x, 0.10), hi80 = ~ quantile(.x, 0.90),
                        lo95 = ~ quantile(.x, 0.025), hi95 = ~ quantile(.x, 0.975))))

# ---- 8. Fit charts -----------------------------------------------------------
model_labels <- c(combo = "Combination (used)", naive = "Seasonal naive", bridge = "Bridge regression",
                  arima = "Seasonal ARIMA", ratio = "YTD growth rule")
model_cols   <- c(combo = "#0072B2", naive = "#999999", bridge = "#56B4E9",
                  arima = "#009E73", ratio = "#D55E00")

# Fit 1: balance error by month of data, combination vs individual models
p_fit1 <- acc_month %>%
  pivot_longer(c(all_years, excl_pandemic), names_to = "sample") %>%
  mutate(sample = recode(sample, all_years = "All years, FY2006/07 on",
                         excl_pandemic = "Excluding FY2020/21 to FY2022/23"),
         month = factor(month_names[fymon], levels = month_names)) %>%
  ggplot(aes(month, value, colour = model, group = model, linewidth = model == "combo")) +
  geom_line() + geom_point(size = 1.5) +
  facet_wrap(~ sample, scales = "free_y") +
  scale_colour_manual(values = model_cols, labels = model_labels, name = NULL) +
  scale_linewidth_manual(values = c(`TRUE` = 1.2, `FALSE` = 0.5), guide = "none") +
  labs(title = "Out-of-sample accuracy of full-year budget balance forecasts",
       subtitle = "Root mean squared error, $ billions, by latest month of data in hand",
       x = "Latest Fiscal Monitor month", y = NULL,
       caption = "Source: Fiscal Monitor; expanding-window backtest. Target is the March Fiscal Monitor 12-month total.") +
  theme_minimal(base_size = 11) +
  theme(legend.position = "bottom", axis.text.x = element_text(angle = 45, hjust = 1),
        panel.grid.minor = element_blank())
p_fit1
ggsave(file.path(out_dir, "fit_1_accuracy_by_month.png"), p_fit1, width = 10, height = 5.5, dpi = 200, bg = "white")

# Fit 2: how each past year's balance projection evolved, with its 80% range,
# against the March outcome
paths <- bt_tot %>%
  filter(model == "combo") %>%
  left_join(pi_q, by = "fymon") %>%
  mutate(fc   = fc_bal / 1000,
         lo80 = (fc_bal + e_bal_lo80 * fc_exp) / 1000,
         hi80 = (fc_bal + e_bal_hi80 * fc_exp) / 1000,
         actual = actual_bal / 1000,
         year = paste0("FY", fy_label(fyear)))

p_fit2 <- ggplot(paths, aes(fymon)) +
  geom_hline(yintercept = 0, colour = "grey75") +
  geom_ribbon(aes(ymin = lo80, ymax = hi80), fill = "#c6dbef") +
  geom_hline(aes(yintercept = actual, linetype = "March outcome"), colour = "#D55E00") +
  geom_line(aes(y = fc, colour = "Projection"), linewidth = 0.8) +
  geom_point(aes(y = fc, colour = "Projection"), size = 1) +
  facet_wrap(~ year, scales = "free_y", ncol = 5) +
  scale_x_continuous(breaks = c(2, 5, 8, 11), labels = month_abb[c(2, 5, 8, 11)]) +
  scale_colour_manual(values = c(Projection = "#0072B2"), name = NULL) +
  scale_linetype_manual(values = c(`March outcome` = "dashed"), name = NULL) +
  labs(title = "How each year's budget balance projection evolved",
       subtitle = "$ billions, by latest month of data in hand. Shading: 80% range. Dashed: March Fiscal Monitor outcome",
       x = "Latest Fiscal Monitor month", y = NULL,
       caption = "Source: Fiscal Monitor; expanding-window backtest. Each year's free y-axis differs.") +
  theme_minimal(base_size = 10) +
  theme(legend.position = "top", panel.grid.minor = element_blank())
p_fit2
ggsave(file.path(out_dir, "fit_2_forecast_paths.png"), p_fit2, width = 12, height = 8, dpi = 200, bg = "white")

# Fit 3: projected vs actual annual growth of revenues and expenses, with data
# through May, August, November and February. Growth is over the previous
# year's March Fiscal Monitor total. The pandemic years are left out here: their
# swings (up to +70% for expenses) would squash every other year into a corner.
# Only years missed by more than 2 percentage points are labelled.
prev_tot <- annual %>%
  mutate(group = if_else(series %in% rev_parts, "rev", "exp")) %>%
  group_by(fyear, group) %>%
  summarise(Y = sum(Y), .groups = "drop") %>%
  pivot_wider(names_from = group, values_from = Y, names_prefix = "prev_") %>%
  mutate(fyear = fyear + 1L)

growth_bt <- bt_tot %>%
  filter(model == "combo", fymon %in% c(2, 5, 8, 11)) %>%
  left_join(prev_tot, by = "fyear") %>%
  transmute(fyear, fymon,
            Revenues_fc = 100 * (fc_rev / prev_rev - 1), Revenues_actual = 100 * (actual_rev / prev_rev - 1),
            Expenses_fc = 100 * (fc_exp / prev_exp - 1), Expenses_actual = 100 * (actual_exp / prev_exp - 1)) %>%
  pivot_longer(-c(fyear, fymon), names_to = c("item", ".value"), names_sep = "_") %>%
  mutate(item = factor(item, levels = c("Revenues", "Expenses")),
         month = factor(paste("Data through", month_names[fymon]),
                        levels = paste("Data through", month_names[c(2, 5, 8, 11)])),
         lab = if_else(abs(fc - actual) > 2, paste0(str_sub(fyear, 3, 4), "/", str_sub(fyear + 1, 3, 4)), "")) %>%
  filter(!fyear %in% pandemic)

p_fit3 <- ggplot(growth_bt, aes(fc, actual)) +
  geom_abline(slope = 1, intercept = 0, colour = "grey60") +
  geom_point(colour = "#0072B2", size = 1.8) +
  geom_text_repel(aes(label = lab), size = 2.8, colour = "grey30", min.segment.length = 0.2,
                  max.overlaps = Inf, seed = 1) +
  facet_grid(item ~ month, scales = "free_y") +
  labs(title = "Projected vs actual annual growth, excluding FY2020/21 to FY2022/23",
       subtitle = paste0("Per cent change from the previous year's March Fiscal Monitor total. ",
                         "Points on the grey line were projected exactly; years missed by over 2 points are labelled"),
       x = "Projected growth (%)", y = "Actual growth (%)",
       caption = "Source: Fiscal Monitor; expanding-window backtest.") +
  theme_minimal(base_size = 10) +
  theme(legend.position = "top", panel.grid.minor = element_blank())
p_fit3
ggsave(file.path(out_dir, "fit_3_growth_forecast_vs_actual.png"), p_fit3, width = 12, height = 7, dpi = 200, bg = "white")

# ---- 9. Forecast for the current fiscal year ---------------------------------
# Forecast from every month published so far this year (shows how it evolved).
# Between the March report and the next April-May report, the latest fiscal
# year has already closed: the projections made for it are shown, with a note.
current_fy  <- max(feat$fyear)
live_rows   <- feat %>% filter(fyear == current_fy)
latest_m    <- max(live_rows$fymon)
year_closed <- current_fy %in% annual$fyear

live <- vector("list", nrow(live_rows))
for (i in seq_len(nrow(live_rows))) {
  live[[i]] <- bind_cols(live_rows[i, c("series","fyear","fymon","C","P")],
                         forecast_series(live_rows[i, ], feat))
}
live <- bind_rows(live)

live_tot <- live %>%
  mutate(group = if_else(series %in% rev_parts, "rev", "exp")) %>%
  group_by(fymon, group) %>%
  summarise(ytd = sum(C), fc = sum(combo), .groups = "drop") %>%
  pivot_wider(names_from = group, values_from = c(ytd, fc)) %>%
  mutate(fc_bal = fc_rev - fc_exp) %>%
  left_join(pi_q, by = "fymon") %>%
  mutate(rev_lo80 = fc_rev * exp(e_rev_lo80), rev_hi80 = fc_rev * exp(e_rev_hi80),
         rev_lo95 = fc_rev * exp(e_rev_lo95), rev_hi95 = fc_rev * exp(e_rev_hi95),
         exp_lo80 = fc_exp * exp(e_exp_lo80), exp_hi80 = fc_exp * exp(e_exp_hi80),
         exp_lo95 = fc_exp * exp(e_exp_lo95), exp_hi95 = fc_exp * exp(e_exp_hi95),
         bal_lo80 = fc_bal + e_bal_lo80 * fc_exp, bal_hi80 = fc_bal + e_bal_hi80 * fc_exp,
         bal_lo95 = fc_bal + e_bal_lo95 * fc_exp, bal_hi95 = fc_bal + e_bal_hi95 * fc_exp,
         data_through = month_names[fymon])

# Headline table (latest month), $ billions
prior_year_actual <- annual %>% filter(fyear == current_fy - 1) %>%
  summarise(rev = sum(Y[series %in% rev_parts]), exp = sum(Y[series %in% exp_parts])) %>%
  mutate(bal = rev - exp)

latest <- live_tot %>% filter(fymon == latest_m)
headline <- tibble(
  item       = c("Revenues", "Expenses", "Budgetary balance"),
  prior_year = c(prior_year_actual$rev, prior_year_actual$exp, prior_year_actual$bal),
  ytd        = with(latest, c(ytd_rev, ytd_exp, ytd_rev - ytd_exp)),
  forecast   = with(latest, c(fc_rev, fc_exp, fc_bal)),
  lo80       = with(latest, c(rev_lo80, exp_lo80, bal_lo80)),
  hi80       = with(latest, c(rev_hi80, exp_hi80, bal_hi80)))

if (year_closed) {
  outcome <- annual %>% filter(fyear == current_fy) %>%
    summarise(rev = sum(Y[series %in% rev_parts]), exp = sum(Y[series %in% exp_parts])) %>%
    mutate(bal = rev - exp)
  headline <- headline %>% mutate(outcome = c(outcome$rev, outcome$exp, outcome$bal))
  cat("\nNote: FY", fy_label(current_fy), " has closed (March report published). Shown are the projections",
      " that were made for it; the next projection comes with the April-May report for FY",
      fy_label(current_fy + 1), ".\n", sep = "")
}
headline <- headline %>% mutate(across(-item, ~ round(.x / 1000, 1)))

cat("\nFY", fy_label(current_fy), "forecast using Fiscal Monitor data through", month_names[latest_m], "($ billions)\n")
print(headline)
write_csv(headline, file.path(out_dir, paste0("forecast_FY", current_fy, "_headline.csv")))

# Component detail (latest month), $ millions
components <- live %>% filter(fymon == latest_m) %>%
  left_join(annual %>% filter(fyear == current_fy - 1) %>% select(series, prior_year = Y), by = "series") %>%
  transmute(series, prior_year, ytd = C, ytd_growth_pct = round(100 * (C / P - 1), 1),
            naive, bridge, arima, forecast = combo,
            growth_pct = round(100 * (forecast / prior_year - 1), 1)) %>%
  mutate(across(c(naive, bridge, arima, forecast), round))
components
write_csv(components, file.path(out_dir, paste0("forecast_FY", current_fy, "_components.csv")))
write_csv(live_tot, file.path(out_dir, paste0("forecast_FY", current_fy, "_by_month.csv")))

# ---- 10. Projection charts ---------------------------------------------------
proj_caption <- "Source: Fiscal Monitor; author's calculations."

# Projection 1: how the projection has moved with each new month of data
proj_path <- live_tot %>%
  transmute(fymon,
            Revenues_fc = fc_rev, Revenues_lo80 = rev_lo80, Revenues_hi80 = rev_hi80,
            Revenues_lo95 = rev_lo95, Revenues_hi95 = rev_hi95,
            Expenses_fc = fc_exp, Expenses_lo80 = exp_lo80, Expenses_hi80 = exp_hi80,
            Expenses_lo95 = exp_lo95, Expenses_hi95 = exp_hi95,
            `Budgetary balance_fc` = fc_bal, `Budgetary balance_lo80` = bal_lo80,
            `Budgetary balance_hi80` = bal_hi80, `Budgetary balance_lo95` = bal_lo95,
            `Budgetary balance_hi95` = bal_hi95) %>%
  pivot_longer(-fymon, names_to = c("item", ".value"), names_sep = "_") %>%
  mutate(across(c(fc, lo80, hi80, lo95, hi95), ~ .x / 1000),
         item  = factor(item, levels = c("Revenues", "Expenses", "Budgetary balance")),
         month = factor(month_names[fymon], levels = month_names))
prior_ref <- tibble(item  = factor(c("Revenues", "Expenses", "Budgetary balance"), levels = levels(proj_path$item)),
                    value = c(prior_year_actual$rev, prior_year_actual$exp, prior_year_actual$bal) / 1000)

p_proj1 <- ggplot(proj_path, aes(month, fc, group = 1)) +
  geom_hline(data = prior_ref, aes(yintercept = value, linetype = paste0("FY", fy_label(current_fy - 1), " outcome")),
             colour = "#D55E00") +
  geom_linerange(aes(ymin = lo95, ymax = hi95), colour = "#c6dbef", linewidth = 4) +
  geom_linerange(aes(ymin = lo80, ymax = hi80), colour = "#6baed6", linewidth = 4) +
  geom_line(colour = "#08519c") +
  geom_point(colour = "#08519c", size = 2) +
  geom_text_repel(aes(label = sprintf("%.1f", fc)), size = 3, nudge_x = 0.3, direction = "y",
                  min.segment.length = 1, seed = 1) +
  facet_wrap(~ item, scales = "free_y") +
  scale_x_discrete(drop = TRUE) +
  scale_linetype_manual(values = "dashed", name = NULL) +
  labs(title = paste0("FY", fy_label(current_fy), " projection by month of data"),
       subtitle = "$ billions. Bars: 80% (dark) and 95% (light) ranges",
       x = "Latest Fiscal Monitor month", y = NULL, caption = proj_caption) +
  theme_minimal(base_size = 11) +
  theme(legend.position = "top", panel.grid.minor = element_blank(), panel.grid.major.x = element_blank())
p_proj1
ggsave(file.path(out_dir, paste0("projection_1_by_month_FY", current_fy, ".png")), p_proj1,
       width = 11, height = 5, dpi = 200, bg = "white")

# Projection 2: year-to-date balance this year vs the last five years, with the
# projected year-end and its 80% and 95% ranges
ytd_bal <- panel %>%
  filter(fyear >= current_fy - 5, fyear <= current_fy) %>%
  group_by(fyear, fymon) %>%
  summarise(bal = (sum(C[series %in% rev_parts]) - sum(C[series %in% exp_parts])) / 1000, .groups = "drop") %>%
  filter(!is.na(bal)) %>%
  mutate(this_year = fyear == current_fy, year = paste0("FY", fy_label(fyear)))
year_end <- latest %>%
  transmute(fymon = 12, fc = fc_bal / 1000, lo80 = bal_lo80 / 1000, hi80 = bal_hi80 / 1000,
            lo95 = bal_lo95 / 1000, hi95 = bal_hi95 / 1000)
end_labels <- ytd_bal %>% group_by(year) %>% filter(fymon == max(fymon)) %>% ungroup()

p_proj2 <- ggplot(ytd_bal, aes(fymon, bal, group = year)) +
  geom_hline(yintercept = 0, colour = "grey60") +
  geom_line(aes(colour = this_year, linewidth = this_year)) +
  geom_point(data = filter(ytd_bal, this_year), colour = "#08519c", size = 1.8) +
  geom_linerange(data = year_end, aes(x = fymon, ymin = lo95, ymax = hi95), inherit.aes = FALSE,
                 colour = "#c6dbef", linewidth = 4) +
  geom_linerange(data = year_end, aes(x = fymon, ymin = lo80, ymax = hi80), inherit.aes = FALSE,
                 colour = "#6baed6", linewidth = 4) +
  geom_point(data = year_end, aes(x = fymon, y = fc), inherit.aes = FALSE, shape = 18, size = 4, colour = "#08519c") +
  geom_text_repel(data = end_labels, aes(label = year, colour = this_year), size = 3, nudge_x = 0.4,
                  direction = "y", hjust = 0, min.segment.length = 0.5, seed = 1) +
  annotate("text", x = 12, y = year_end$fc, label = sprintf("Projection: %.1f", year_end$fc),
           hjust = 1.15, size = 3, colour = "#08519c") +
  scale_x_continuous(breaks = 1:12, labels = month_abb, limits = c(1, 12.8)) +
  scale_colour_manual(values = c(`FALSE` = "grey65", `TRUE` = "#08519c"), guide = "none") +
  scale_linewidth_manual(values = c(`FALSE` = 0.6, `TRUE` = 1.2), guide = "none") +
  labs(title = "Year-to-date budgetary balance",
       subtitle = paste0("$ billions. FY", fy_label(current_fy), " in blue, with the projected year-end and its 80% and 95% ranges in March"),
       x = NULL, y = NULL, caption = proj_caption) +
  theme_minimal(base_size = 11) +
  theme(panel.grid.minor = element_blank())
p_proj2
ggsave(file.path(out_dir, paste0("projection_2_cumulative_FY", current_fy, ".png")), p_proj2,
       width = 10, height = 5.5, dpi = 200, bg = "white")

# Projection 3: projected growth by component, by model, with growth so far
comp_growth <- components %>%
  select(series, prior_year, ytd_growth_pct, naive, bridge, arima, combo = forecast) %>%
  pivot_longer(c(naive, bridge, arima, combo), names_to = "model", values_to = "value") %>%
  mutate(growth = 100 * (value / prior_year - 1),
         group  = if_else(series %in% rev_parts, "Revenues", "Expenses"),
         group  = factor(group, levels = c("Revenues", "Expenses")),
         label  = fct_reorder(series_labels[series], growth, .fun = max))
comp_range <- comp_growth %>% filter(model != "combo") %>%
  group_by(series, label, group, ytd_growth_pct) %>%
  summarise(lo = min(growth), hi = max(growth), .groups = "drop")

p_proj3 <- ggplot(comp_growth, aes(growth, label)) +
  geom_vline(xintercept = 0, colour = "grey60") +
  geom_segment(data = comp_range, aes(x = lo, xend = hi, y = label, yend = label),
               colour = "grey85", linewidth = 4) +
  geom_point(data = comp_range, aes(x = ytd_growth_pct, y = label, shape = "Growth so far this year"),
             colour = "black", size = 2.5) +
  geom_point(aes(colour = model, size = model == "combo")) +
  facet_grid(group ~ ., scales = "free_y", space = "free_y") +
  scale_colour_manual(values = model_cols, name = NULL,
                      breaks = c("combo", "naive", "bridge", "arima"),
                      labels = model_labels[c("combo", "naive", "bridge", "arima")]) +
  scale_size_manual(values = c(`TRUE` = 4, `FALSE` = 2.3), guide = "none") +
  scale_shape_manual(values = 4, name = NULL) +
  labs(title = paste0("FY", fy_label(current_fy), " projected growth by component, data through ", month_names[latest_m]),
       subtitle = paste0("Per cent change from FY", fy_label(current_fy - 1),
                         ". Grey bar: range across the three models; a wide bar means they disagree"),
       x = "Projected annual growth (%)", y = NULL, caption = proj_caption) +
  theme_minimal(base_size = 11) +
  theme(legend.position = "bottom", panel.grid.minor = element_blank(), panel.grid.major.y = element_blank())
p_proj3
ggsave(file.path(out_dir, paste0("projection_3_components_FY", current_fy, ".png")), p_proj3,
       width = 10, height = 6, dpi = 200, bg = "white")

# Projection 4: track record. Past years: projection made with data through the
# same month as now, vs the outcome; this year: projection with its ranges
track <- bt_tot %>% filter(model == "combo", fymon == latest_m, fyear < current_fy) %>%
  transmute(fyear, actual = actual_bal / 1000, forecast = fc_bal / 1000)
now <- latest %>%
  transmute(fyear = current_fy, forecast = fc_bal / 1000,
            lo80 = bal_lo80 / 1000, hi80 = bal_hi80 / 1000, lo95 = bal_lo95 / 1000, hi95 = bal_hi95 / 1000)

p_proj4 <- ggplot() +
  geom_hline(yintercept = 0, colour = "grey60") +
  geom_col(data = track, aes(fy_label(fyear), actual, fill = actual >= 0), width = 0.7) +
  geom_point(data = track, aes(fy_label(fyear), forecast, shape = "Projection at the time"),
             colour = "black", size = 2) +
  geom_linerange(data = now, aes(fy_label(fyear), ymin = lo95, ymax = hi95), colour = "#c6dbef", linewidth = 3) +
  geom_linerange(data = now, aes(fy_label(fyear), ymin = lo80, ymax = hi80), colour = "#6baed6", linewidth = 3) +
  geom_point(data = now, aes(fy_label(fyear), forecast, shape = "Projection at the time"), colour = "black", size = 2.5) +
  scale_fill_manual(values = c(`TRUE` = "#c6dbef", `FALSE` = "#fcbba1"), guide = "none") +
  scale_shape_manual(values = 18, name = NULL) +
  labs(title = paste0("Budget balance: outcome vs projection from data through ", month_names[latest_m]),
       subtitle = paste0("$ billions. Bars: March Fiscal Monitor outcome. FY", fy_label(current_fy),
                         ": projection with 80% (dark) and 95% (light) ranges"),
       x = NULL, y = NULL, caption = proj_caption) +
  theme_minimal(base_size = 11) +
  theme(axis.text.x = element_text(angle = 45, hjust = 1), panel.grid.minor = element_blank(),
        panel.grid.major.x = element_blank(), legend.position = "top")
p_proj4
ggsave(file.path(out_dir, paste0("projection_4_track_record_FY", current_fy, ".png")), p_proj4,
       width = 10, height = 5.5, dpi = 200, bg = "white")

# ---- 11. The final balance in the Public Accounts ----------------------------
# The final balance differs from the March Fiscal Monitor because of year-end
# adjustments. Those gaps have no pattern that improves the projection, so the
# central projection stays the same and only the range gets wider: every past
# miss of the projection is combined with every past year-end gap.
# public_accounts_balance.csv has the balance as first published. Add one line
# each fall, when the Public Accounts come out.
pa_gap <- annual %>%
  group_by(fyear) %>%
  summarise(exp = sum(Y[series %in% exp_parts]), fm_bal = sum(Y[series %in% rev_parts]) - exp) %>%
  inner_join(read_csv("projections/public_accounts_balance.csv", show_col_types = FALSE), by = "fyear") %>%
  mutate(gap = pa_bal - fm_bal, gap_share = gap / exp)
pa_gap

# How often would the 80% range have held the final balance? Two versions: judge
# each year with all the other years, or with only the years before it (2013 on)
past <- bt_tot %>%
  filter(model == "combo") %>%
  inner_join(pa_gap, by = "fyear") %>%
  mutate(miss = (actual_bal - fc_bal) / actual_exp, final_miss = (pa_bal - fc_bal) / fc_exp)

range_held <- function(y, m, years) {
  misses <- past %>% filter(fymon == m, fyear %in% years) %>% pull(miss)
  gaps   <- pa_gap %>% filter(fyear %in% years) %>% pull(gap_share)
  range  <- quantile(outer(misses, gaps, "+"), c(0.1, 0.9))
  between(past$final_miss[past$fyear == y & past$fymon == m], range[1], range[2])
}
pa_held <- past %>%
  select(fyear, fymon) %>%
  rowwise() %>%
  mutate(other_years   = range_held(fyear, fymon, setdiff(pa_gap$fyear, fyear)),
         earlier_years = if (fyear >= 2013) range_held(fyear, fymon, pa_gap$fyear[pa_gap$fyear < fyear]) else NA) %>%
  ungroup() %>%
  summarise(other_years = mean(other_years), earlier_years = mean(earlier_years, na.rm = TRUE))
pa_held

# ---- 12. Save the results for the Projections tab -----------------------------
# projections/data.R reads this file.
saveRDS(list(panel = panel, monthly = monthly, annual = annual, live = live, bt = bt, bt_tot = bt_tot,
             accuracy = accuracy, acc_month = acc_month, current_fy = current_fy, latest_m = latest_m,
             last_full_year = last_full_year, first_test_year = first_test_year, year_closed = year_closed,
             rev_parts = rev_parts, exp_parts = exp_parts, series_labels = series_labels,
             prior_year_actual = prior_year_actual, pa_gap = pa_gap, pa_held = pa_held),
        file.path(out_dir, "forecast_results.rds"))
cat("\nSaved", file.path(out_dir, "forecast_results.rds"), "for projections/data.R.\n")
