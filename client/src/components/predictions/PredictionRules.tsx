export function PredictionRules() {
  return (
    <p className="flex flex-wrap justify-center gap-x-3 gap-y-1 text-xs text-slate-300">
      <span>Exact <b className="text-green-300">+10</b></span>
      <span>Adjacent <b className="text-blue-300">+3</b></span>
      <span>Miss <b>0 pts</b></span>
    </p>
  );
}
