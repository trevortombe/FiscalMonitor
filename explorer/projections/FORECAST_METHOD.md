# Projecting the federal year-end from the monthly Fiscal Monitor

*A plain-language summary of the method in `forecast.R`, which feeds the Projections tab of the Fiscal Monitor Explorer. The explorer's Notes tab carries a shorter version for readers.*

## What it does

Each month, Finance Canada's *Fiscal Monitor* reports federal revenues and expenses for the fiscal year to date. This tool uses those numbers to project where the full fiscal year (April to March) will land for **revenues, expenses and the budgetary balance**. Each projection comes with a range of likely outcomes.

The target is the 12-month total in the March *Fiscal Monitor*, which is Finance's preliminary, unaudited year-end figure. The audited Public Accounts, released in the fall, add year-end adjustments and can differ by several billion dollars. The tool can also show a range for that final balance (see "The final balance", below).

## The basic idea

By the time a *Fiscal Monitor* comes out, part of the year is already known. Only the **remaining months** need forecasting. So the projection is:

> **Full-year total = known year-to-date amount + forecast of the remaining months**

This is done separately for nine pieces of the budget:

- **Revenues:** personal income tax, corporate income tax, non-resident income tax, GST, excise taxes and duties, EI premiums, and other revenues.
- **Expenses:** program expenses and public debt charges.

The pieces are added up to get total revenues and total expenses. The balance is revenues minus expenses. Working piece by piece forecasts better than working with the totals directly, because each revenue source has its own timing and its own drivers.

## Three ways to forecast the remaining months

Each method has a different weakness, so the tool averages all three with equal weight.

1. **"Same as last year."** The rest of this year looks like the same months last year. It is simple and stable, but it misses growth.
2. **A learned rule from past years** (a "bridge regression"). If revenue is running 6% ahead of last year so far, how much faster do the remaining months usually grow? The rule is estimated from history, separately for each revenue or spending item and for each month of the year. It uses:
   - growth so far this year;
   - growth over the last three months, to catch turning points;
   - last year's full-year growth.

   The estimates are pulled toward the simple rule "growth so far will continue," which stops the model from over-reading a short history.
3. **A seasonal time-series model** (an "airline" ARIMA model). It looks at the month-by-month pattern of each item, including its regular seasonal swings, and extends that pattern to the end of the year.

## How we know it works

The tool replays history. For every fiscal year from 2006/07 to 2025/26, and for every monthly report from May to February, it makes the projection using **only the data that had been published at that time**. It then compares the projection with the eventual outcome. Economists call this a pseudo-out-of-sample test. It is the fairest way to judge a forecast, because the model never gets to see the answer.

Typical errors in normal years (that is, excluding the pandemic years 2020/21 to 2022/23), averaged over all months from May to February:

| | Revenues | Expenses | Budget balance |
|---|---|---|---|
| Combined forecast | 2.3% | 1.9% | $6.8 billion |
| "Same as last year" only | 3.1% | 3.1% | $8.0 billion |
| "Growth so far continues" only | 2.6% | 2.5% | $11.1 billion |

The combination beats each of its three parts, and every simple rule of thumb, at every month of the year. Errors shrink as the year goes on. With May data the typical balance error is about $11 billion; with February data it is about $3.5 billion. In the pandemic years, errors were much larger for every method.

## The range around the projection

The range is not a textbook formula. It comes from the tool's own track record. At each month of the year, the tool looks at how wrong its past projections were and applies that spread to this year's projection. The 80% range covers the middle 80% of past errors. The pandemic years are included, so the ranges are deliberately cautious and can be lopsided.

## The final balance

From 2000/01 to 2025/26, the final balance in the Public Accounts was better than the March *Fiscal Monitor* in 12 years and worse in 14. The average gap was -$1.1 billion, but single years ranged from -$17.6 billion to +$16.0 billion. Correcting the projection for the average gap, recent gaps or last year's gap did no better than leaving it alone, so the central projection is the same on both bases.

The range is wider. It combines every past miss of the projection with every past year-end gap and takes the middle 80% of the results. Tested on past years, a range built from all the other years held the final balance 79% of the time, but one built only from earlier years did so 65% of the time. The tool therefore calls it a "likely range". On the full-year chart it is the whiskers of the box for the final balance; the box spans the middle half of the same results, and the line in it is the projection.

This covers the balance only. Revenues and expenses are both usually higher in the Public Accounts, by amounts that largely offset.

## Limits to keep in mind

- **It only knows what is in the Fiscal Monitor.** It does not use the budget or fall update projections, economic forecasts, or announced policy changes. A new measure that takes effect partway through the year will only show up as it appears in the monthly numbers.
- **Year-end surprises.** Large March entries, such as accruals for contingent liabilities or actuarial losses, are hard to anticipate from monthly data.
- **Accounting changes.** When Finance reclassifies items, the year-to-date comparisons can be distorted for a while.
- The settings (how strongly the learned rule is pulled toward simple growth, and which models to combine) were chosen using the same historical test. Real-time accuracy may therefore be slightly worse than the table suggests.
