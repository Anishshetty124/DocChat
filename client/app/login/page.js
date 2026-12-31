"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AudioLines } from "lucide-react";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000/api";

export default function LoginPage() {
  const router = useRouter();
  const [signup, setSignup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const form = new FormData(event.currentTarget);
    const body = Object.fromEntries(form.entries());
    try {
      const response = await fetch(`${API_URL}/auth/${signup ? "signup" : "login"}`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Couldn't sign in.");
      router.replace("/");
    } catch (submitError) {
      setError(submitError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-card">
        <div className="brand"><span className="brand-mark"><AudioLines size={20} /></span>docchat</div>
        <h1>{signup ? "Create your account" : "Welcome back"}</h1>
        <p>{signup ? "Your documents stay private to your account." : "Sign in to pick up where you left off."}</p>
        <form onSubmit={submit}>
          {signup && <div className="form-field"><label htmlFor="name">Name</label><input id="name" name="name" autoComplete="name" required maxLength={80} /></div>}
          <div className="form-field"><label htmlFor="email">Email</label><input id="email" name="email" type="email" autoComplete="email" required maxLength={254} /></div>
          <div className="form-field"><label htmlFor="password">Password</label><input id="password" name="password" type="password" autoComplete={signup ? "new-password" : "current-password"} required minLength={signup ? 8 : 1} maxLength={128} /></div>
          {error && <div className="alert" style={{ margin: "8px 0 12px" }} role="alert">{error}</div>}
          <button className="primary-button" disabled={busy}>{busy ? "One moment…" : signup ? "Create account" : "Sign in"}</button>
        </form>
        <div className="auth-switch">
          {signup ? "Already have an account? " : "New to DocChat? "}
          <Link href="#" onClick={(event) => { event.preventDefault(); setSignup((value) => !value); setError(""); }}>{signup ? "Sign in" : "Create an account"}</Link>
        </div>
      </section>
    </main>
  );
}
