'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ArrowLeft, FileText, Table2, Target } from 'lucide-react';
import { Logo } from '@/components/Logo';

export function AuthShell({
  eyebrow,
  title,
  subtitle,
  children,
  footer,
}: {
  eyebrow: string;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  const [cloudsPaused, setCloudsPaused] = useState(false);

  return (
    <div className="auth-page">
      <section className="auth-principle">
        <span className={cloudsPaused ? 'auth-clouds is-paused' : 'auth-clouds'} aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <Link href="/" className="auth-brand" aria-label="Auditova home">
          <Logo />
        </Link>
        <div className="auth-story">
          <span className="auth-kicker">A LITTLE LESS GUESSWORK</span>
          <h2>
            Bring a question.
            <br />
            <em>Build a case.</em>
          </h2>
          <p>A place for your evidence, opposing arguments, and the unknowns still worth testing.</p>
          <div className="auth-case-file" aria-label="How your case is organised">
            <span className="auth-file-tab">YOUR RESEARCH DOCKET</span>
            <div>
              <span>01</span>
              <strong>Grill the idea until every assumption is explicit</strong>
              <FileText size={20} aria-hidden="true" />
            </div>
            <div>
              <span>02</span>
              <strong>Examine both sides of the public evidence</strong>
              <Table2 size={20} aria-hidden="true" />
            </div>
            <div>
              <span>03</span>
              <strong>Decide what to test before you spend</strong>
              <Target size={20} aria-hidden="true" />
            </div>
          </div>
        </div>
        <small>KEEP THE CURIOSITY. CHECK THE EVIDENCE.</small>
        <button
          type="button"
          className="auth-motion-toggle"
          aria-pressed={cloudsPaused}
          onClick={() => setCloudsPaused((paused) => !paused)}
        >
          {cloudsPaused ? 'Resume clouds' : 'Pause clouds'}
        </button>
      </section>
      <section className="auth-form-panel">
        <Link href="/" className="back-link">
          <ArrowLeft size={15} aria-hidden /> Back to Auditova
        </Link>
        <div className="auth-form">
          <span className="figure-label">{eyebrow}</span>
          <h1>{title}</h1>
          {subtitle ? <p>{subtitle}</p> : null}
          {children}
          {footer ? <p className="auth-switch">{footer}</p> : null}
        </div>
      </section>
    </div>
  );
}

export function FormError({ message }: { message?: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="auth-error">
      {message}
    </p>
  );
}

export function FormSuccess({ message }: { message?: string | null }) {
  if (!message) return null;
  return (
    <p role="status" className="auth-notice">
      {message}
    </p>
  );
}
