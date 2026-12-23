import { useRef, useState } from "react";
import { CheckCircle2, LockKeyhole, Target } from "lucide-react";
import type { PredictionData } from "../../features/predictions/usePredictions";
import { buckets, useSubmitPredictionMutation, type Bucket } from "../../services/predictionApi";
import { record } from "../../services/validation";
import { AuthRequiredAction } from "../auth/AuthRequiredAction";
import { RetryButton } from "../common/ErrorState";
import { LoadingSkeleton } from "../common/LoadingSkeleton";
import { PredictionOptions, bucketLabel } from "./PredictionOptions";
import { PredictionRules } from "./PredictionRules";
import { PredictionResult } from "./PredictionResult";

function submitError(error: unknown) {
  if (record(error) && error.status === 409) {
    return record(error.data) && error.data.code === "PREDICTION_ALREADY_EXISTS"
      ? "You already predicted this over. Check your history."
      : "This over is locked. Check the next open over.";
  }
  if (record(error) && error.status === 401) return "Sign in again to predict.";
  return "Couldn’t confirm your prediction. Check your history before retrying.";
}

export function PredictionCard({ data }: { data: PredictionData }) {
  const { window, canSubmit, rank, user, live, picks, session } = data;
  const [choice, setChoice] = useState<{ target: string; bucket: Bucket; session: number; guest: boolean }>();
  const [submit, mutation] = useSubmitPredictionMutation();
  const pending = useRef(false);
  const [feedback, setFeedback] = useState<{ session: number; message: string }>();
  const target = window?.isOpen ? `${window.innings}:${window.over}` : "";
  const selected = choice?.target === target && window?.availableBuckets.includes(choice.bucket) && (choice.session === session ||
    (choice.guest && user && choice.session + 1 === session)) ? choice.bucket : undefined;
  const current = picks?.find((pick) => pick.innings === window?.innings && pick.over === window?.over);
  const confirmed = current?.bucket ?? (mutation.isSuccess && mutation.data && choice?.session === session &&
    mutation.data.prediction.innings === window?.innings && mutation.data.prediction.over === window?.over
    ? mutation.data.prediction.bucket : undefined);
  const previous = picks?.filter((pick) => pick !== current).reverse() ?? [];
  const awaiting = previous.find((pick) => pick.status === "pending");
  const result = previous.find((pick) => pick.status !== "pending");
  const failed = data.opportunity.isError || (user && data.history.isError);
  const locked = !live || !window?.isOpen || !!confirmed || !!failed;
  const message = feedback?.session === session ? feedback.message : null;

  async function send() {
    if (pending.current || !user || !canSubmit || !selected || !window?.innings || !window.over || confirmed) return;
    pending.current = true;
    setFeedback(undefined);
    setChoice({ target, bucket: selected, session, guest: false });
    try {
      await submit({ matchId: data.matchId, innings: window.innings, over: window.over, bucket: selected }).unwrap();
    } catch (error) {
      setFeedback({ session, message: submitError(error) });
      if (record(error) && error.status === 409) setChoice(undefined);
    } finally {
      pending.current = false;
      data.refresh();
    }
  }

  return (
    <section aria-label="Predict next over" className="panel overflow-hidden">
      <div className="panel-heading">
        <Target size={20} className="text-primary" aria-hidden="true" />
        <h2>Predict Next Over</h2>
        {window && <span className={`ml-auto inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-bold uppercase
          ${locked ? "bg-slate-700/60 text-slate-200" : "bg-green-400/10 text-green-300"}`}>
          {locked && <LockKeyhole size={11} aria-hidden="true" />}
          {!live ? "Paused" : locked ? "Locked" : "Open"}
        </span>}
      </div>
      <div className="space-y-3 px-4 pb-4 sm:px-5 sm:pb-5">
        {!live && <p role="status" className="text-sm text-amber-200">Predictions paused until you reconnect.</p>}
        {failed && live && (
          <div className="flex items-center justify-between gap-2 text-sm text-amber-200">
            <p role="alert">Couldn’t verify this over.</p><RetryButton onRetry={data.refresh} />
          </div>
        )}
        {!window && live && !failed && <LoadingSkeleton kind="players" />}
        {window?.isOpen ? <>
          <div className="flex flex-wrap items-center justify-between gap-1 text-[13px] font-medium text-slate-300">
            <span>Innings {window.innings} · Over {window.over}</span>
            {rank && <span>{rank.rank ? `#${rank.rank}` : "Unranked"} · {rank.totalPoints} pts</span>}
          </div>
          <PredictionOptions buckets={window.availableBuckets ?? buckets} selected={confirmed ?? selected}
            disabled={locked || mutation.isLoading || !canSubmit}
            onSelect={(bucket) => {
              setChoice({ target, bucket, session, guest: !user });
              setFeedback(undefined);
            }} />
          {confirmed ? (
            <p role="status" className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-green-400/10 text-sm font-semibold text-green-300">
              <CheckCircle2 size={17} aria-hidden="true" />Confirmed · {bucketLabel(confirmed)} runs
            </p>
          ) : (
            <AuthRequiredAction message="Sign in to submit your prediction for this over." onAuthenticated={send}
              disabled={!canSubmit || mutation.isLoading || (!!user && !selected)}
              className="min-h-11 w-full rounded-xl bg-primary text-sm font-bold text-slate-950 transition-colors hover:bg-green-400 disabled:cursor-not-allowed disabled:bg-elevated disabled:text-muted">
              {mutation.isLoading ? "Submitting…" : user ? "Submit prediction" : "Sign in to predict"}
            </AuthRequiredAction>
          )}
          <PredictionRules />
        </> : window && (
          <p className="text-sm text-muted">{window.closedReason === "MATCH_NOT_ACTIVE"
            ? "Predictions are closed for this match." : "No upcoming over in this innings."}</p>
        )}
        {message && <p className="text-sm text-amber-200" role="alert">{message}</p>}
        {awaiting && <PredictionResult entry={awaiting} />}
        {result && <PredictionResult entry={result} />}
      </div>
    </section>
  );
}
