export function LoadingSkeleton({ kind }: { kind: "score" | "players" | "commentary" }) {
  return (
    <div role="status" aria-label={`Loading ${kind}`} className={`motion-safe:animate-pulse ${kind === "score"
      ? "panel min-h-84 p-5 sm:min-h-90 sm:p-7" : "space-y-4 p-5"}`}>
      {kind === "score" ? (
        <>
          <div className="h-5 w-32 rounded-md bg-line" />
          <div className="mt-6 h-10 w-4/5 rounded-md bg-line" />
          <div className="my-6 h-14 w-2/5 rounded-md bg-line" />
          <div className="h-10 w-3/5 rounded-md bg-line" />
          <div className="mt-6 h-10 w-4/5 rounded-md bg-line" />
        </>
      ) : Array.from({ length: kind === "players" ? 2 : 4 }, (_, i) => (
        <div key={i} className="flex items-center gap-4">
          {kind === "commentary" && <div className="size-9 rounded-full bg-line" />}
          <div className="flex-1 py-2">
            <div className="h-3 w-3/4 rounded bg-line" />
            {kind === "commentary" && <div className="mt-3 h-3 w-1/2 rounded bg-line" />}
          </div>
        </div>
      ))}
    </div>
  );
}
