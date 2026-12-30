// Source: ml-service/models/metrics.json (model_version logit-ridge-20261119), "overall.direction":
// walk-forward test on 2020 to 2026, each year predicted by a model that never saw it.
// Update these when the model is retrained.
export const MODEL_TEST = {
  modelRight: 0.3978, // logistic.accuracy
  commonAnswerRight: 0.3727, // majority.accuracy
  calls: 40920, // overall.test_rows
  firstYear: 2020,
  lastYear: 2026,
};
