"use client";

import { useEffect, useRef, type CSSProperties } from "react";
import type { View } from "./auditova-types";
import { trackEvent } from "@/lib/analytics";

const LANDING_VIEWS = new Set<View>([
  "new-case", "sign-in", "sign-up", "pricing", "sources",
  "methodology", "showcase-public", "compare", "docket",
]);

export function LandingEmbed({ go }: { go: (view: View) => void }) {
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    function onLandingMessage(event: MessageEvent<unknown>) {
      if (
        event.origin !== window.location.origin ||
        event.source !== frame.current?.contentWindow ||
        !event.data ||
        typeof event.data !== "object"
      ) return;

      const message = event.data as { type?: unknown; view?: unknown };
      if (message.type === "auditova:landing:waitlist-success") {
        trackEvent("waitlist_joined", { source: "landing" });
        return;
      }
      if (
        message.type !== "auditova:landing:navigate" ||
        typeof message.view !== "string" ||
        !LANDING_VIEWS.has(message.view as View)
      ) return;

      go(message.view as View);
    }
    window.addEventListener("message", onLandingMessage);
    return () => window.removeEventListener("message", onLandingMessage);
  }, [go]);

  const style: CSSProperties = {
    display: "block", width: "100%", height: "100dvh", minHeight: 560, border: 0,
  };

  return (
    <iframe
      ref={frame}
      src="/landing-template/index.html"
      title="Auditova — evidence, research, and decisions"
      style={style}
    />
  );
}
