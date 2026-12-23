import { useId } from "react";
import { CircleCheck } from "lucide-react";
import type { Bucket } from "../../services/predictionApi";

const colors = {
  "0-5": "peer-checked:border-green-400 peer-checked:bg-green-400/10 peer-checked:text-green-300",
  "6-10": "peer-checked:border-blue-400 peer-checked:bg-blue-400/15 peer-checked:text-blue-200",
  "11+": "peer-checked:border-violet-400 peer-checked:bg-violet-400/15 peer-checked:text-violet-200",
};

export const bucketLabel = (bucket: Bucket) => bucket.replace("-", "–");

interface Props {
  buckets: Bucket[];
  selected?: Bucket;
  disabled: boolean;
  onSelect: (bucket: Bucket) => void;
}

export function PredictionOptions({ buckets, selected, disabled, onSelect }: Props) {
  const name = useId();
  return (
    <fieldset className="grid min-w-0 grid-cols-3 gap-2" disabled={disabled}>
      <legend className="sr-only">Predict runs in this over</legend>
      {buckets.map((bucket) => (
        <label key={bucket} className={disabled ? "cursor-default" : "cursor-pointer"}>
          <input className="peer sr-only" type="radio" name={name} value={bucket} checked={selected === bucket}
            onChange={() => onSelect(bucket)} />
          <span className={`relative flex min-h-15 flex-col items-center justify-center rounded-xl border border-slate-600
            bg-elevated text-lg leading-6 font-bold transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-green-300
            ${disabled ? "" : "hover:border-slate-400"} ${colors[bucket]}`}>
            {bucketLabel(bucket)}
            <span className="text-xs leading-4 font-medium text-slate-300">runs</span>
            {selected === bucket && <CircleCheck className="absolute top-1 right-1" size={13} aria-hidden="true" />}
          </span>
        </label>
      ))}
    </fieldset>
  );
}
