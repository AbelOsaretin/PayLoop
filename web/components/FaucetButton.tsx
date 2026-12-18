"use client";

import Script from "next/script";
import { useEffect, useRef, useState } from "react";
import { useWallet } from "./WalletProvider";
import { Spinner } from "./ui";
import { config } from "@/lib/config";
import { trackEvent } from "@/lib/analytics";
import { errorMessage } from "@/lib/async-resource";

const TURNSTILE_SCRIPT =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

type TurnstileWidget = {
  render: (
    node: HTMLElement,
    options: {
      sitekey: string;
      callback: (token: string) => void;
      "expired-callback"?: () => void;
      "error-callback"?: () => void;
      theme?: string;
    }
  ) => string;
  reset: (widgetId?: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileWidget;
  }
}

export function FaucetButton({ onDone }: { onDone?: () => void }) {
  const { address } = useWallet();
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [scriptReady, setScriptReady] = useState(false);
  const hostRef = useRef<HTMLDivElement>(null);
  const widgetRef = useRef<string | null>(null);

  const siteKey = config.turnstileSiteKey;

  useEffect(() => {
    if (!siteKey || !scriptReady || !hostRef.current || widgetRef.current) {
      return;
    }
    if (!window.turnstile) return;
    widgetRef.current = window.turnstile.render(hostRef.current, {
      sitekey: siteKey,
      callback: setToken,
      "expired-callback": () => setToken(null),
      "error-callback": () => setToken(null),
      theme: "dark",
    });
  }, [scriptReady, siteKey]);

  function resetWidget() {
    setToken(null);
    if (siteKey && widgetRef.current && window.turnstile) {
      window.turnstile.reset(widgetRef.current);
    }
  }

  async function request() {
    if (!address) return;
    if (siteKey && !token) {
      setMsg("Complete the bot check before requesting test USDC.");
      return;
    }
    setLoading(true);
    setMsg(null);
    try {
      const res = await fetch("/api/faucet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address, turnstileToken: token }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Faucet request failed.");
      setMsg("Sent 500 test USDC");
      trackEvent("faucet_requested");
      onDone?.();
    } catch (e) {
      setMsg(errorMessage(e, "Faucet failed."));
    } finally {
      resetWidget();
      setLoading(false);
      setTimeout(() => setMsg(null), 4000);
    }
  }

  if (!address || config.network !== "TESTNET") return null;

  return (
    <div className="relative">
      {siteKey && (
        <>
          <Script
            src={TURNSTILE_SCRIPT}
            strategy="afterInteractive"
            onReady={() => setScriptReady(true)}
          />
          <div ref={hostRef} />
        </>
      )}
      <button
        onClick={request}
        disabled={loading || (Boolean(siteKey) && !token)}
        className="btn-ghost text-sm"
        title="Mint test USDC to your wallet"
      >
        {loading ? <Spinner /> : "Get test USDC"}
      </button>
      {msg && (
        <span
          role="status"
          aria-live="polite"
          className="absolute left-0 top-full mt-1 whitespace-nowrap text-xs text-slate-400"
        >
          {msg}
        </span>
      )}
    </div>
  );
}
