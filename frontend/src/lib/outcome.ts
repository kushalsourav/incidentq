/**
 * One outcome vocabulary for every screen (cards, case file, benchmark board, version race, postmortem).
 * An outcome says what happened to the diagnosis. The score is secondary and never replaces it.
 *
 * "Not enough evidence" is only a success when the case really has no determinable cause ("declined").
 * On a case with a known cause it is a miss ("nocause").
 */
import type { BenchmarkCase, Evaluation, Run } from './api'

export type OutcomeKind = 'proven' | 'declined' | 'nocause' | 'wrong' | 'guessing' | 'ranout' | 'unscored' | 'undetermined' | 'pending'
export const CRITICAL_CODES = ['WRONG_ROOT_CAUSE', 'UNSUPPORTED_DIAGNOSIS', 'INSUFFICIENT_EVIDENCE']
/** Outcomes that count as getting the case right. */
export const isGood = (k: OutcomeKind) => k === 'proven' || k === 'declined'
/** The investigator gets a fixed number of lookups. This is what it means when it used them all. */
export const RAN_OUT_TIP = 'The investigator gets a fixed number of lookups. It used them all without reaching a conclusion, so there is nothing for the referee to check. This usually means it lacked the right tool or kept searching instead of deciding.'
const MODEL_TIP = 'The model service answered with an error (for example HTTP 503) before the agent could answer, even after trying again. This says nothing about the evidence. Run it again.'
const TIME_TIP = 'The investigation took longer than the time it is given. Nothing was concluded, so there is nothing for the referee to check.'
const CUT_TIP = 'The model\u2019s answer was cut off by its output limit, so it could not be read. Nothing was concluded.'
/** Why a run ended without an answer, in the words the screen shows, with the sentence that explains it. Only a run that really used its lookups says so. */
export function stoppedWhy(reason: string | null | undefined, limit?: number | null): { label: string; tip: string } {
  if (reason === 'max_steps' || reason === 'max_tool_calls' || reason === 'limit_reached') return { label: ranOutLabel(limit), tip: RAN_OUT_TIP }
  if (reason === 'provider_error' || reason === 'rate_limited') return { label: 'Stopped: the model service failed', tip: MODEL_TIP }
  if (reason === 'total_timeout' || reason === 'model_timeout' || reason === 'timed_out') return { label: 'Stopped: it ran out of time', tip: TIME_TIP }
  if (reason === 'answer_truncated') return { label: 'Stopped: its answer was cut off', tip: CUT_TIP }
  return { label: 'Stopped without an answer', tip: 'The run ended without an answer, so there is nothing for the referee to check.' }
}
/** The explaining sentence for a stopped chip, read from its label. */
export const stopTip = (label: string) => (label.includes('model service') ? MODEL_TIP : label.includes('ran out of time') ? TIME_TIP : label.includes('cut off') ? CUT_TIP : RAN_OUT_TIP)
export const ranOutLabel = (limit?: number | null) => `Stopped without an answer: it used all ${limit ? limit : 'its'} lookups`
export const OUTCOME_WORDS: Record<OutcomeKind, string> = {
  proven: 'Proven', declined: 'Correctly declined', nocause: 'No cause found', wrong: 'Wrong cause', guessing: 'Caught guessing',
  ranout: 'Stopped without an answer', unscored: 'Not scored', undetermined: 'Not enough evidence', pending: 'Not investigated',
}
export type Outcome = { kind: OutcomeKind; label: string; score: number | null; run: Run | null }

type Facts = {
  hasAnswer: boolean; hasEvaluation: boolean; verification?: string | null; failures: string[]; capped: boolean
  accuracy?: string | null; handling?: string | null; answerStatus?: string | null
}
export function kindOf(f: Facts): OutcomeKind {
  if (!f.hasAnswer) return 'ranout'
  if (!f.hasEvaluation || f.verification === 'unverified') return 'unscored'
  if (f.failures.includes('WRONG_ROOT_CAUSE')) return 'wrong'
  // Held-out cases hide failure codes in some views, but the cap flag stays visible and only a critical failure sets it.
  if (f.capped || f.failures.some(c => CRITICAL_CODES.includes(c))) return 'guessing'
  if (f.accuracy === 'pass') return 'proven'
  // A known cause, no critical failure, accuracy failed: the run said there was not enough evidence.
  if (f.accuracy === 'fail') return 'nocause'
  if (f.handling === 'pass') return 'declined'
  return f.answerStatus === 'insufficient_evidence' ? 'undetermined' : 'unscored'
}

/** Outcome of one saved run from its stored answer and (ideally full) evaluation. */
export function classifyRun(run: Run | null, ev?: Evaluation | null): Outcome {
  if (!run) return { kind: 'pending', label: OUTCOME_WORDS.pending, score: null, run: null }
  if (!run.answer) return { kind: 'ranout', label: run.status === 'succeeded' ? 'No answer' : run.status === 'queued' || run.status === 'running' ? 'Run did not finish' : stoppedWhy(run.status === 'limit_reached' ? 'max_steps' : run.failure_reason, run.limits?.max_steps).label, score: null, run }
  const sum = run.latest_evaluation
  const metric = (id: string) => ev?.metrics.find(m => m.id === id)?.status ?? null
  const kind = kindOf({
    hasAnswer: true, hasEvaluation: !!(ev || sum), verification: ev?.verification_status ?? sum?.verification_status,
    failures: ev ? ev.failures.map(f => f.code) : sum?.failures ?? [], capped: !!ev?.score_cap_applied,
    accuracy: metric('root_cause_accuracy'), handling: metric('insufficient_evidence_handling'), answerStatus: run.answer.status,
  })
  const label = kind === 'unscored' && !(ev || sum) ? 'Not checked yet' : OUTCOME_WORDS[kind]
  return { kind, label, score: ev?.overall_score ?? sum?.overall_score ?? null, run }
}

/** Outcome of one case inside a stored benchmark. */
export function classifyBenchmarkCase(c: BenchmarkCase | undefined): Outcome {
  if (!c) return { kind: 'pending', label: 'Not run', score: null, run: null }
  // No score on a labelled case means the run gave no answer (the evaluation exists but scores nothing).
  const done = c.status === 'done' && !!c.evaluation_id && !(c.score == null && c.verification !== 'unverified')
  if (!done) return { kind: 'ranout', label: 'No answer', score: null, run: null }
  const kind = kindOf({
    hasAnswer: true, hasEvaluation: true, verification: c.verification, failures: c.failures ?? [], capped: false,
    accuracy: c.root_cause_accuracy, handling: c.insufficient_evidence_handling, answerStatus: null,
  })
  return { kind, label: OUTCOME_WORDS[kind], score: c.score ?? null, run: null }
}

/** Fixed = moved to a good outcome. Broken = moved away from one. Changed = different outcome, still unsolved. */
export type Move = 'fixed' | 'broken' | 'changed' | 'same'
export function moveOf(from: OutcomeKind, to: OutcomeKind): Move {
  if (from === to) return 'same'
  if (!isGood(from) && isGood(to)) return 'fixed'
  if (isGood(from) && !isGood(to)) return 'broken'
  return isGood(from) && isGood(to) ? 'same' : 'changed'
}
