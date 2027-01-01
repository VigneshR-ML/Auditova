'use client';

import { useEffect, useRef, type CSSProperties } from 'react';
import { useRouter } from 'next/navigation';

/** Landing views the embedded template may request via postMessage. */
const LANDING_ROUTES: Record<string, string> = {
  'new-case': '/app/new',
  'sign-in': '/login',
  'sign-up': '/signup',
  pricing: '/pricing',
  sources: '/how-it-works#sources',
  methodology: '/how-it-works',
  'showcase-public': '/sample',
  compare: '/sample',
  docket: '/app',
};

export function LandingEmbed() {
  const frame = useRef<HTMLIFrameElement>(null);
  const router = useRouter();

  useEffect(() => {
    function onLandingMessage(event: MessageEvent<unknown>) {
      if (
        event.origin !== window.location.origin ||
        event.source !== frame.current?.contentWindow ||
        !event.data ||
        typeof event.data !== 'object'
      ) {
        return;
      }
      const message = event.data as { type?: unknown; view?: unknown };
      if (message.type === 'auditova:landing:waitlist-success') return;
      if (message.type !== 'auditova:landing:navigate' || typeof message.view !== 'string') return;
      const target = LANDING_ROUTES[message.view];
      if (!target) return;
      router.push(target);
    }
    window.addEventListener('message', onLandingMessage);
    return () => window.removeEventListener('message', onLandingMessage);
  }, [router]);

  const style: CSSProperties = {
    display: 'block',
    width: '100%',
    height: '100dvh',
    minHeight: 560,
    border: 0,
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
