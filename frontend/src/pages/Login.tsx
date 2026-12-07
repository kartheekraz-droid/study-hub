import { useState, type FormEvent } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

export default function Login({ client }: { client: SupabaseClient }) {
  const [mode, setMode] = useState<"in" | "up">("in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "error" | "info"; text: string } | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      if (mode === "in") {
        const { error } = await client.auth.signInWithPassword({ email: email.trim(), password });
        if (error) setMessage({ kind: "error", text: error.message });
      } else {
        const { data, error } = await client.auth.signUp({ email: email.trim(), password });
        if (error) setMessage({ kind: "error", text: error.message });
        else if (!data.session) setMessage({ kind: "info", text: "Account created. Check your email to confirm it, then sign in." });
      }
    } catch {
      setMessage({ kind: "error", text: "Can't reach Supabase. Check your internet connection and the URL in frontend/.env." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login">
      <form className="card login-card form" onSubmit={(e) => void submit(e)}>
        <div className="brand center">
          <img src="/icon.svg" alt="" width={40} height={40} />
          <span>Study Hub</span>
        </div>
        <h1 className="center">{mode === "in" ? "Welcome back" : "Create your account"}</h1>
        <label className="field">
          <span>Email</span>
          <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="field">
          <span>Password</span>
          <input
            type="password"
            autoComplete={mode === "in" ? "current-password" : "new-password"}
            required
            minLength={6}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {message && <p className={message.kind === "error" ? "callout callout-error" : "callout"}>{message.text}</p>}
        <button className="btn btn-primary btn-block" disabled={busy}>
          {busy ? "Please wait…" : mode === "in" ? "Sign in" : "Sign up"}
        </button>
        <button type="button" className="link-btn center" onClick={() => setMode(mode === "in" ? "up" : "in")}>
          {mode === "in" ? "New here? Create an account" : "Have an account? Sign in"}
        </button>
      </form>
    </div>
  );
}
