import { useEffect, useRef, useState } from "react";
import { ChevronDown, LogOut } from "lucide-react";
import { useAppDispatch, useAppSelector } from "../../app/hooks";
import { logout } from "../../features/auth/authSlice";

export function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? "").join("") || "?";
}

export function UserMenu() {
  const user = useAppSelector((state) => state.auth.user);
  const dispatch = useAppDispatch();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: MouseEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener("mousedown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  if (!user) return null;

  return (
    <div ref={root} className="relative">
      <button ref={trigger} type="button" aria-haspopup="menu" aria-expanded={open} aria-label={`Account menu for ${user.name}`}
        onClick={() => setOpen(!open)} className="flex min-h-11 items-center gap-2 rounded-full border border-line bg-panel p-1 pr-2 transition hover:border-slate-500 sm:gap-2.5 sm:pr-3">
        <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-full bg-green-400/15 text-xs font-bold text-green-300 ring-1 ring-green-300/25">{initials(user.name)}</span>
        <span className="hidden max-w-32 truncate text-sm font-semibold sm:block">{user.name}</span>
        <ChevronDown aria-hidden="true" size={15} className={`hidden text-muted transition sm:block ${open ? "rotate-180" : ""}`} />
      </button>
      {open && <div role="menu" aria-label="Account" className="absolute -right-11 md:right-0 top-[calc(100%+10px)] z-30 w-[min(18rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-line bg-panel p-2 shadow-2xl">
        <div className="border-b border-line px-3 py-3">
          <p className="truncate text-sm font-bold text-white">{user.name}</p>
          <p className="mt-1 truncate text-xs text-muted">{user.email}</p>
          <p className="mt-2 inline-flex rounded-full border border-line px-2 py-0.5 text-[11px] font-semibold capitalize text-slate-300">{user.role}</p>
        </div>
        <button role="menuitem" type="button" onClick={() => { setOpen(false); dispatch(logout()); }}
          className="mt-1 flex min-h-11 w-full items-center gap-2 rounded-xl px-3 text-left text-sm font-semibold text-red-200 transition hover:bg-red-400/10">
          <LogOut aria-hidden="true" size={16} />Sign out
        </button>
      </div>}
    </div>
  );
}
