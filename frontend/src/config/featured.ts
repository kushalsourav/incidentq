/**
 * Cases pinned to the top of the "Real AWS data" tab, in this order. Ids that are not imported are ignored.
 * - The first three were picked for clean latency signals (a clear jump on PetSite against a flat baseline, found in the dataset's own
 *   metric series). Their saved runs are mostly misses, and the page says so.
 * - The last one was added after the metric-aware investigator v4 ran: it is the only one of the 16 sampled held-out PetShop cases
 *   (and of the 3 dev cases) that any version got right. It is featured because the product can solve it, not because it is typical.
 */
export const FEATURED_CASES: string[] = [
  'petshop_temporal_traffic2_train_issue_0',
  'petshop_high_traffic_train_issue_0',
  'petshop_temporal_traffic1_train_issue_0',
  'petshop_high_traffic_test_issue_6',
]

/** The tour follows this case when it exists (it ends in a proven verdict, so the judge's stamp has something to confirm); otherwise the first featured case. */
export const TOUR_CASE = 'petshop_high_traffic_test_issue_6'
