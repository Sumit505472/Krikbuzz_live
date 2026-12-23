import { useRef, useState, type FormEvent } from "react";
import { Eye, EyeOff, LoaderCircle } from "lucide-react";
import { useSignupMutation } from "../../services/authApi";
import { record } from "../../services/validation";

interface Props {
  onSuccess: () => void;
  onSwitch: () => void;
}

function signupError(error: unknown) {
  if (record(error) && error.status === 409) return "An account with this email already exists. Try signing in instead.";
  if (record(error) && (error.status === "FETCH_ERROR" || error.status === "TIMEOUT_ERROR")) {
    return "Unable to connect. Check your internet connection and try again.";
  }
  if (record(error) && record(error.data) && typeof error.data.message === "string") return error.data.message;
  return "Account creation failed. Please try again.";
}

export function SignupForm({ onSuccess, onSwitch }: Props) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [fieldError, setFieldError] = useState("");
  const [requestError, setRequestError] = useState("");
  const [signup, { isLoading }] = useSignupMutation();
  const pending = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    setFieldError("");
    setRequestError("");
    if (!name.trim() || name.trim().length > 100) {
      setFieldError("Enter your name (up to 100 characters).");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setFieldError("Enter a valid email address.");
      return;
    }
    if (password.length < 8 || new TextEncoder().encode(password).length > 72) {
      setFieldError("Password must be at least 8 characters and no more than 72 bytes.");
      return;
    }
    if (password !== confirmPassword) {
      setFieldError("Passwords do not match.");
      return;
    }
    pending.current = true;
    try {
      // Confirmation is client-only; the server assigns the fan role.
      await signup({ name: name.trim(), email: email.trim().toLowerCase(), password }).unwrap();
      onSuccess();
    } catch (error) {
      setRequestError(signupError(error));
    } finally {
      pending.current = false;
    }
  }

  return (
    <form className="space-y-3" onSubmit={submit} noValidate>
      <label className="block space-y-1 text-sm font-medium text-slate-200">Full name
        <input autoComplete="name" autoFocus name="name" value={name} onChange={(event) => setName(event.target.value)}
          className="min-h-11 w-full rounded-xl border border-line bg-page px-3.5 text-base text-white placeholder:text-slate-500 focus:border-green-400 focus:outline-none" placeholder="Your name" />
      </label>
      <label className="block space-y-1 text-sm font-medium text-slate-200">Email
        <input autoComplete="email" name="email" type="email" value={email} onChange={(event) => setEmail(event.target.value)}
          className="min-h-11 w-full rounded-xl border border-line bg-page px-3.5 text-base text-white placeholder:text-slate-500 focus:border-green-400 focus:outline-none" placeholder="you@example.com" />
      </label>
      <label className="block space-y-1 text-sm font-medium text-slate-200">Password
        <span className="relative block">
          <input autoComplete="new-password" name="password" type={showPassword ? "text" : "password"} value={password}
            onChange={(event) => setPassword(event.target.value)} className="min-h-11 w-full rounded-xl border border-line bg-page px-3.5 pr-12 text-base text-white placeholder:text-slate-500 focus:border-green-400 focus:outline-none" placeholder="At least 8 characters" />
          <button type="button" className="absolute inset-y-0 right-1 grid w-11 place-items-center rounded-lg text-muted hover:text-white"
            aria-label={showPassword ? "Hide password" : "Show password"} onClick={() => setShowPassword(!showPassword)}>
            {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
          </button>
        </span>
      </label>
      <label className="block space-y-1 text-sm font-medium text-slate-200">Confirm password
        <input autoComplete="new-password" name="confirmPassword" type={showPassword ? "text" : "password"} value={confirmPassword}
          onChange={(event) => setConfirmPassword(event.target.value)} className="min-h-11 w-full rounded-xl border border-line bg-page px-3.5 text-base text-white placeholder:text-slate-500 focus:border-green-400 focus:outline-none" placeholder="Enter password again" />
      </label>
      {(fieldError || requestError) && <p role="alert" className="rounded-lg border border-red-400/25 bg-red-950/30 px-3 py-2 text-sm text-red-200">{fieldError || requestError}</p>}
      <button type="submit" disabled={isLoading}
        className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 font-bold text-slate-950 transition hover:bg-green-400 disabled:cursor-not-allowed disabled:opacity-60">
        {isLoading && <LoaderCircle aria-hidden="true" className="animate-spin" size={18} />}
        {isLoading ? "Creating account…" : "Create account"}
      </button>
      <p className="text-center text-sm text-muted">Already have an account? <button type="button" onClick={onSwitch} className="min-h-10 px-1 font-semibold text-green-300 hover:text-green-200">Sign in</button></p>
    </form>
  );
}
