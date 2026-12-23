import type { ReactNode } from "react";
import { useAppDispatch, useAppSelector } from "../../app/hooks";
import { requestAuthentication } from "../../features/auth/authSlice";

interface Props {
  children: ReactNode;
  message?: string;
  className?: string;
  onAuthenticated?: () => void;
}

/** Gate an upcoming account-only action without restricting public match viewing. */
export function AuthRequiredAction({ children, message = "Sign in to use this feature.", className = "", onAuthenticated }: Props) {
  const authenticated = useAppSelector((state) => state.auth.status === "authenticated");
  const dispatch = useAppDispatch();
  return <button type="button" className={className} onClick={() => {
    if (authenticated) onAuthenticated?.();
    else dispatch(requestAuthentication(message));
  }}>{children}</button>;
}
