'use client';

import { FileCheck2, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { LoadingSkeleton } from '@/components/ui/UiStates';
import type { CredentialTokenResponse } from '@/lib/public-api';

interface CredentialCanvasViewerProps {
  doctorId: string;
  type: 'str' | 'sip';
  initialDoctorName: string;
  initialCredentialLabel: string;
}

export function CredentialCanvasViewer({
  doctorId,
  type,
  initialDoctorName,
  initialCredentialLabel,
}: CredentialCanvasViewerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'expired' | 'error'>('loading');
  const [watermarkText, setWatermarkText] = useState(
    'Clinic Fourteens — Verification Preview Only',
  );
  const [pageCount, setPageCount] = useState(0);
  const [attempt, setAttempt] = useState(0);

  const loadAndRender = useCallback(async () => {
    setStatus('loading');
    setPageCount(0);

    try {
      const tokenRes = await fetch(
        `/api/public/doctors/${encodeURIComponent(doctorId)}/credentials/${type}/token`,
        { cache: 'no-store', referrerPolicy: 'no-referrer' },
      );
      if (tokenRes.status === 404) {
        setStatus('expired');
        return;
      }
      if (!tokenRes.ok) {
        setStatus('error');
        return;
      }
      const tokenData = (await tokenRes.json()) as CredentialTokenResponse;
      setWatermarkText(
        `Clinic Fourteens — Verification Preview Only — ${tokenData.wibTimestamp}`,
      );

      const streamRes = await fetch(
        `/api/public/doctors/${encodeURIComponent(doctorId)}/credentials/${type}/stream?token=${encodeURIComponent(tokenData.token)}`,
        { cache: 'no-store', referrerPolicy: 'no-referrer' },
      );
      if (streamRes.status === 404) {
        setStatus('expired');
        return;
      }
      if (!streamRes.ok) {
        setStatus('error');
        return;
      }

      const bytes = new Uint8Array(await streamRes.arrayBuffer());
      const pdfjsLib = await import('pdfjs-dist');
      pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.min.mjs';

      const loadingTask = pdfjsLib.getDocument({
        data: bytes,
      });
      const pdfDoc = await loadingTask.promise;
      const host = containerRef.current;
      if (!host) return;
      host.innerHTML = '';

      for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum += 1) {
        const page = await pdfDoc.getPage(pageNum);
        const viewport = page.getViewport({ scale: 1.5 });
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) continue;

        canvas.width = viewport.width;
        canvas.height = viewport.height;
        canvas.className = 'block h-auto w-full rounded-md bg-white';
        canvas.setAttribute('aria-label', `${initialCredentialLabel} page ${pageNum}`);
        canvas.setAttribute('draggable', 'false');

        await page.render({ canvasContext: ctx, viewport, canvas }).promise;
        host.appendChild(canvas);
      }

      setPageCount(pdfDoc.numPages);
      setStatus('ready');
    } catch {
      setStatus('error');
    }
  }, [doctorId, type, initialCredentialLabel]);

  useEffect(() => {
    void loadAndRender();
  }, [loadAndRender, attempt]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && ['s', 'p'].includes(event.key.toLowerCase())) {
        event.preventDefault();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const watermarkRows = Array.from({ length: 8 });

  return (
    <main
      className="cf-credential-preview min-h-screen select-none bg-cf-cyan/40 px-4 py-8 sm:px-6"
      onContextMenu={(e) => e.preventDefault()}
      onDragStart={(e) => e.preventDefault()}
    >
      <div className="mx-auto max-w-[900px]">
        <header className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-lg border border-cf-border bg-cf-surface px-5 py-4 shadow-card">
          <div className="flex items-start gap-3">
            <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-cf-sky text-cf-navy">
              <FileCheck2 className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h1 className="font-display text-lg font-bold text-cf-ink">
                {type.toUpperCase()} Verification Preview
              </h1>
              <p className="text-xs text-cf-muted">
                {initialDoctorName} ·{' '}
                <span className="font-mono font-semibold text-cf-navy tabular-nums">
                  {initialCredentialLabel}
                </span>
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border bg-cf-apricot px-3 py-1 text-xs font-semibold text-cf-umber">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            <span>View-Only · Non-Downloadable</span>
          </span>
        </header>

        {status === 'loading' ? (
          <LoadingSkeleton
            heightClass="h-[640px]"
            label="Loading watermarked credential preview"
          />
        ) : null}

        {status === 'expired' ? (
          <div
            role="alert"
            className="flex flex-col items-center justify-center rounded-lg border border-[#F5C690] bg-cf-apricot px-6 py-14 text-center text-cf-umber shadow-card"
          >
            <ShieldAlert className="h-8 w-8" aria-hidden="true" />
            <h2 className="mt-3 font-display text-lg font-bold">Preview Token Expired</h2>
            <p className="mt-1.5 max-w-md text-sm">
              For security, credential viewer tokens expire quickly. Request a fresh token to
              continue viewing this verification document.
            </p>
            <button
              type="button"
              onClick={() => setAttempt((n) => n + 1)}
              className="mt-5 inline-flex items-center gap-1.5 rounded-pill bg-cf-surface px-5 py-2 text-xs font-semibold text-cf-umber shadow-card hover:bg-cf-apricot-hover"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reload Preview</span>
            </button>
          </div>
        ) : null}

        {status === 'error' ? (
          <div
            role="alert"
            className="flex flex-col items-center justify-center rounded-lg border border-[#F5C690] bg-cf-apricot px-6 py-14 text-center text-cf-umber shadow-card"
          >
            <ShieldAlert className="h-8 w-8" aria-hidden="true" />
            <h2 className="mt-3 font-display text-lg font-bold">Unable to Render Credential</h2>
            <p className="mt-1.5 max-w-md text-sm">
              Please retry to load the official verification document.
            </p>
            <button
              type="button"
              onClick={() => setAttempt((n) => n + 1)}
              className="mt-5 inline-flex items-center gap-1.5 rounded-pill bg-cf-surface px-5 py-2 text-xs font-semibold text-cf-umber shadow-card hover:bg-cf-apricot-hover"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Try Again</span>
            </button>
          </div>
        ) : null}

        <div
          className={`relative overflow-hidden rounded-lg border border-cf-border bg-cf-surface p-3 shadow-card sm:p-5 ${
            status === 'ready' ? 'block' : 'hidden'
          }`}
        >
          <div
            ref={containerRef}
            data-testid="credential-canvas-container"
            className="space-y-4"
          />

          <div
            aria-hidden="true"
            data-testid="credential-watermark"
            className="pointer-events-none absolute inset-0 flex select-none flex-col justify-between overflow-hidden p-4"
          >
            {watermarkRows.map((_, idx) => (
              <div
                key={idx}
                style={{ transform: 'rotate(-24deg)', color: 'rgba(15, 41, 66, 0.22)' }}
                className="whitespace-nowrap text-center font-mono text-sm font-bold tracking-wider sm:text-base"
              >
                {watermarkText}
              </div>
            ))}
          </div>
        </div>

        {status === 'ready' ? (
          <p className="mt-4 text-center font-mono text-xs text-cf-muted tabular-nums">
            Showing {pageCount} page{pageCount === 1 ? '' : 's'} · {watermarkText}
          </p>
        ) : null}
      </div>
    </main>
  );
}
