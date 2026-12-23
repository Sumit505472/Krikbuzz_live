import type { ReactNode } from "react";
import { useAppDispatch, useAppSelector } from "../../app/hooks";
import { requestAuthentication } from "../../features/auth/authSlice";

interface Props {
  children: ReactNode;
  message?: string;
  className?: string;
  disabled?: boolean;
  onAuthenticated?: () => void;
}

/** Gate an upcoming account-only action without restricting public match viewing. */
export function AuthRequiredAction({ children, message = "Sign in to use this feature.", className = "", disabled, onAuthenticated }: Props) {
  const authenticated = useAppSelector((state) => state.auth.status === "authenticated");
  const dispatch = useAppDispatch();
  return <button type="button" className={className} disabled={disabled} onClick={() => {
    if (authenticated) onAuthenticated?.();
    else dispatch(requestAuthentication(message));
  }}>{children}</button>;
}
