"use client";

import { useActionState, useEffect, useState } from "react";
import { useFormStatus } from "react-dom";
import { signInAction } from "@/app/actions/auth";
import type { SignInState } from "@/app/actions/auth";
import { Button, Icon, IconButton } from "@/components/ui";
import { ORGANIZATION } from "@/lib/data/workspace";
import { BootScreen, cancelBootScreen, queueBootScreen } from "./boot-screen";

const INITIAL: SignInState = { error: null };

/** Full-screen sign-in, rendered by /login when there is no session. */
export function LoginScreen() {
  const [state, formAction] = useActionState(signInAction, INITIAL);
  const [showPassword, setShowPassword] = useState(false);

  // A sign-in that came back with an error is not going into the app, so
  // the start-up screen queued for it is taken back.
  useEffect(() => {
    if (state.error) cancelBootScreen();
  }, [state]);

  return (
    <>
    <BootScreen />
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center overflow-y-auto"
      style={{ background: "var(--bg-app)", padding: "32px 24px" }}
    >
      <form
        action={formAction}
        // The start-up screen plays again as the app opens after signing in.
        onSubmit={() => queueBootScreen()}
        className="flex w-full max-w-[380px] flex-col gap-4"
      >
        <div className="flex justify-center">
          {/* eslint-disable-next-line @next/next/no-img-element -- a small fixed brand image */}
          <img
            src="/brand/aegis-logo.png"
            alt="AEGIS, Autonomous Enterprise Guidance & Intelligence Suite"
            width={150}
            height={144}
            style={{ borderRadius: "var(--radius-xl)", boxShadow: "var(--shadow-card)" }}
          />
        </div>

        <div
          className="flex flex-col gap-4"
          style={{
            background: "var(--surface-card)",
            border: "1px solid var(--border-default)",
            borderRadius: "var(--radius-xl)",
            boxShadow: "var(--shadow-card)",
            padding: "26px",
          }}
        >
          <div className="flex flex-col gap-1">
            <h1
              style={{
                margin: 0,
                fontFamily: "var(--font-display)",
                fontSize: "22px",
                lineHeight: "28px",
                fontWeight: 700,
                letterSpacing: "-.02em",
              }}
            >
              Sign in
            </h1>
            <p style={{ margin: 0, fontSize: "13px", color: "var(--text-secondary)" }}>
              {ORGANIZATION.name} workspace
            </p>
          </div>

          {state.error && (
            <div
              role="alert"
              className="flex items-start gap-2.5"
              style={{
                padding: "11px 13px",
                border: "1px solid var(--status-negative-border)",
                background: "var(--status-negative-soft)",
                borderRadius: "var(--radius-md)",
              }}
            >
              <span style={{ color: "#D92D20", flex: "0 0 auto", marginTop: 1 }}>
                <Icon name="circle-alert" size={15} />
              </span>
              <span
                style={{
                  fontSize: "12px",
                  color: "var(--status-negative-ink)",
                  textWrap: "pretty",
                  overflowWrap: "anywhere",
                }}
              >
                {state.error}
              </span>
            </div>
          )}

          <label className="flex flex-col gap-1.5">
            <span style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-primary)" }}>
              Username
            </span>
            <span
              className="flex items-center"
              style={{
                border: "1px solid var(--border-default)",
                borderRadius: "var(--radius-md)",
                padding: "0 13px",
                background: "var(--surface-card)",
              }}
            >
              <input
                name="username"
                autoComplete="username"
                placeholder="Enter your username"
                style={{
                  flex: 1,
                  minWidth: 0,
                  font: "inherit",
                  fontSize: "13.5px",
                  color: "var(--text-primary)",
                  background: "transparent",
                  border: 0,
                  padding: "11px 0",
                  outline: "none",
                }}
              />
            </span>
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="flex items-center gap-2">
              <span style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-primary)" }}>
                Password
              </span>
              <span
                style={{
                  marginLeft: "auto",
                  fontWeight: 600,
                  color: "var(--accent-primary)",
                  cursor: "pointer",
                  fontSize: "12px",
                }}
              >
                Forgot?
              </span>
            </span>
            <span
              className="flex items-center gap-2"
              style={{
                border: "1px solid var(--border-default)",
                borderRadius: "var(--radius-md)",
                padding: "0 11px 0 13px",
                background: "var(--surface-card)",
              }}
            >
              <input
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                placeholder="••••••••••"
                style={{
                  flex: 1,
                  minWidth: 0,
                  font: "inherit",
                  fontSize: "13.5px",
                  color: "var(--text-primary)",
                  background: "transparent",
                  border: 0,
                  padding: "11px 0",
                  outline: "none",
                }}
              />
              <IconButton
                icon={showPassword ? "eye-off" : "eye"}
                size={30}
                label="Toggle password"
                onClick={() => setShowPassword((show) => !show)}
              />
            </span>
          </label>

          <SubmitButton />
        </div>

        <p
          style={{
            margin: 0,
            textAlign: "center",
            fontSize: "11.5px",
            color: "var(--text-muted)",
          }}
        >
          Trouble signing in?{" "}
          <span style={{ fontWeight: 600, color: "var(--accent-primary)", cursor: "pointer" }}>
            Contact your workspace admin
          </span>
        </p>
      </form>
    </div>
    </>
  );
}

/** Split out so `useFormStatus` can read the parent form's pending state. */
function SubmitButton() {
  const { pending } = useFormStatus();

  return (
    <Button variant="primary" size="lg" fullWidth type="submit" disabled={pending}>
      {pending ? "Signing in…" : "Sign in"}
    </Button>
  );
}
