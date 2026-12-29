import { useState } from "react";
import { db } from "../supabase";

export default function Account() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  if (!db)
    return (
      <p role="alert">
        Supabase is unconfigured. Connect a project to enable quotes and
        accounts.
      </p>
    );
  return (
    <form
      className="d-flex gap-2 flex-wrap align-items-center mb-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        setMessage("");
        try {
          const { error } = await db!.auth.signInWithOtp({
            email: email.trim(),
            options: {
              emailRedirectTo: new URL(import.meta.env.BASE_URL, location.origin).href,
            },
          });
          if (error) throw error;
          setSent(true);
        } catch {
          setMessage(
            "Could not send a link. Check your email address and retry later.",
          );
        } finally {
          setBusy(false);
        }
      }}
    >
      <input
        className="form-control addStockInput w-auto"
        type="email"
        aria-label="Account email"
        placeholder="Email address"
        value={email}
        onChange={(e) => {
          setSent(false);
          setEmail(e.target.value);
        }}
        required
      />
      <button className="btn btn-dark" disabled={busy || sent}>
        Email sign-in link
      </button>
      <span role="status">
        {message ||
          (sent
            ? "Check your inbox. Open the link here to import guest positions."
            : "Guest positions stay in this browser. Sign in to save or load a portfolio.")}
      </span>
    </form>
  );
}
