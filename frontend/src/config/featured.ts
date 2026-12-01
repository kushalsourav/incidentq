/**
 * Cases pinned to the top of the "Real AWS data" tab, in this order. They were picked for clean latency signals
 * (a clear jump on PetSite against a flat baseline, found in the dataset's own metric series) and each has saved
 * runs of two investigator versions. Ids that are not imported are ignored.
 */
export const FEATURED_CASES: string[] = [
  'petshop_temporal_traffic2_train_issue_0',
  'petshop_high_traffic_train_issue_0',
  'petshop_temporal_traffic1_train_issue_0',
]
