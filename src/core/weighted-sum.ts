/**
 * Scoring as a weighted sum of "predicted actions" (the idea behind X's ranker: predict several things the person
 * might do with a post — engage, watch it to the end, "not interested" — and add them up with positive or negative
 * weights). Today the predictions may be heuristics; tomorrow, the output of a trained model: the weights stay where
 * they are.
 */

/** Prediction per action (one number per action; usually between 0 and 1). */
export type ActionPredictions<A extends string> = Readonly<Record<A, number>>

/** Weight per action. A negative weight subtracts (actions the person does not want). */
export type ActionWeights<A extends string> = Readonly<Record<A, number>>

/**
 * `Σ weight[a] · prediction[a]`, summed in the order of `actions` (so the result is bit-for-bit reproducible: floating
 * point addition depends on order). A prediction that is not a finite number counts as 0.
 */
export function weightedSum<A extends string>(actions: readonly A[], weights: ActionWeights<A>, predictions: ActionPredictions<A>): number {
  let total = 0
  for (const action of actions) {
    const prediction = predictions[action]
    if (Number.isFinite(prediction)) {
      total += weights[action] * prediction
    }
  }
  return total
}

/** Contribution of each action (`weight · prediction`), to explain the result. */
export function contributions<A extends string>(
  actions: readonly A[],
  weights: ActionWeights<A>,
  predictions: ActionPredictions<A>,
): Record<A, number> {
  const out = {} as Record<A, number>
  for (const action of actions) {
    const prediction = predictions[action]
    out[action] = Number.isFinite(prediction) ? weights[action] * prediction : 0
  }
  return out
}
