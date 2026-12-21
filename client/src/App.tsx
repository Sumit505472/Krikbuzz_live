import { Radio } from "lucide-react";

export default function App() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-6 text-slate-950">
      <h1 className="flex items-center gap-3 text-3xl font-semibold tracking-tight sm:text-4xl">
        <Radio aria-hidden="true" className="size-8 text-emerald-600" />
        Krikbuzz Live
      </h1>
    </main>
  );
}
