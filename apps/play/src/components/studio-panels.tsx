// Sketch to design, the Nano Banana share card and voice defence. Gemini reads,
// draws and listens; the simulator's numbers are the only scores shown.
import { type DefenceTurn, type Design, type Format } from '@arena/core';
import { useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui';
import { defence, errorText, shareCards, sketches } from '@/lib/api';

/** Shrinks a photo to fit the upload limit: longest side 1280 px, JPEG. */
async function shrink(file: File): Promise<Uint8Array> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  for (const q of [0.82, 0.65, 0.5]) {
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', q));
    if (blob && blob.size < 850_000) return new Uint8Array(await blob.arrayBuffer());
  }
  throw new Error('That photo is too large even after shrinking. Try a closer crop.');
}

export function SketchButton({ format, onDesign }: { format: Format; onDesign: (design: Design, notes: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function read(file: File) {
    setBusy(true);
    setError(undefined);
    try {
      const image = await shrink(file);
      const r = await sketches.sketchToDesign({ image, mimeType: 'image/jpeg', format });
      if (!r.design) throw new Error('Gemini returned no design.');
      onDesign(r.design, r.notes);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="hidden"
        aria-hidden
        tabIndex={-1}
        onChange={(e) => e.target.files?.[0] && void read(e.target.files[0])}
      />
      <Button variant="secondary" className="w-full border-accent" disabled={busy} onClick={() => input.current?.click()}>
        {busy ? '✦ Reading your sketch…' : '✦ Sketch to design'}
      </Button>
      {error && <span className="px-1 text-xs text-fail">✕ {error}</span>}
    </div>
  );
}

export function ShareCardDialog({ submissionId, onClose }: { submissionId: string; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [card, setCard] = useState<{ url: string; file: File; caption: string }>();
  useEffect(() => () => card && URL.revokeObjectURL(card.url), [card]);

  async function make() {
    setBusy(true);
    setError(undefined);
    try {
      const r = await shareCards.getShareCard({ submissionId });
      const type = r.mimeType || 'image/png';
      const file = new File([new Uint8Array(r.image)],`system-design-arena.${type.split('/')[1] ?? 'png'}`, { type });
      setCard({ url: URL.createObjectURL(file), file, caption: r.caption });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function share() {
    if (!card) return;
    const data = { files: [card.file], text: `${card.caption} ${location.origin}/play/` };
    if (navigator.canShare?.(data)) {
      await navigator.share(data).catch(() => undefined);
    } else {
      await navigator.clipboard?.writeText(data.text).catch(() => undefined);
      setError('Caption copied. Download the card to attach it.');
    }
  }

  // Opening the dialog is the request: start drawing at once.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void make();
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-bg/80 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-title"
        className="flex w-full max-w-md flex-col gap-3 rounded-2xl border border-border bg-surface p-4"
        onClick={(e) => e.stopPropagation()}>
        <div className="flex items-baseline justify-between">
          <h2 id="share-title" className="text-sm font-semibold">
            ✦ Share card · made by Nano Banana
          </h2>
          <button type="button" onClick={onClose} className="text-sm text-text-muted hover:text-text" aria-label="Close">
            ✕
          </button>
        </div>
        {busy && (
          <div className="flex aspect-square w-full items-center justify-center rounded-xl border border-border bg-surface-2 text-sm text-text-muted motion-safe:animate-pulse">
            Nano Banana is drawing your card…
          </div>
        )}
        {card && (
          <>
            <img src={card.url} alt={`Share card: ${card.caption}`} className="w-full rounded-xl border border-border" />
            <p className="text-xs leading-relaxed text-text-muted">{card.caption}</p>
            <div className="flex gap-2">
              <Button onClick={share} className="flex-1">
                Share
              </Button>
              <a href={card.url} download={card.file.name} className="flex-1">
                <Button variant="secondary" className="w-full">
                  Download
                </Button>
              </a>
            </div>
          </>
        )}
        {error && <p className="text-xs text-text-muted">{error}</p>}
        {!busy && !card && (
          <Button variant="secondary" onClick={make}>
            Try again
          </Button>
        )}
      </div>
    </div>
  );
}

const MAX_SECONDS = 60;

export function VoiceDefencePanel({ submissionId }: { submissionId: string }) {
  const [turns, setTurns] = useState<DefenceTurn[]>([]);
  const [last, setLast] = useState<{ feedback: string; followUp: string }>();
  const [state, setState] = useState<'idle' | 'recording' | 'sending'>('idle');
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string>();
  const rec = useRef<MediaRecorder | undefined>(undefined);
  const chunks = useRef<Blob[]>([]);

  useEffect(() => {
    if (state !== 'recording') return;
    const h = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(h);
  }, [state]);
  useEffect(() => {
    if (state === 'recording' && seconds >= MAX_SECONDS) rec.current?.stop();
  }, [seconds, state]);

  async function start() {
    setError(undefined);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t)) ?? '';
      const r = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 48_000 } : undefined);
      chunks.current = [];
      r.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
      r.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        void send(new Blob(chunks.current, { type: r.mimeType || 'audio/webm' }));
      };
      rec.current = r;
      r.start();
      setSeconds(0);
      setState('recording');
    } catch (e) {
      setError(`Could not use the microphone: ${errorText(e)}`);
    }
  }

  async function send(blob: Blob) {
    setState('sending');
    try {
      const mimeType = blob.type.split(';')[0] || 'audio/webm';
      // The recording answers the open question (at first: walk me through it).
      const question = last?.followUp ?? 'Walk me through your design.';
      const history = [...turns, { question, answer: '' } as DefenceTurn];
      const r = await defence.defend({ submissionId, audio: new Uint8Array(await blob.arrayBuffer()), mimeType, history });
      setTurns((t) => [...t, { question, answer: r.transcript } as DefenceTurn]);
      setLast({ feedback: r.feedback, followUp: r.followUp });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setState('idle');
    }
  }

  return (
    <section aria-label="Voice defence" className="flex flex-col gap-3">
      <p className="text-sm leading-relaxed text-text-muted">
        {last ? 'Answer the question aloud.' : 'Explain your design aloud, like in an interview, for up to a minute. Gemini listens, gives feedback and asks a follow-up. It never scores you.'}
      </p>
      {turns.length > 0 && (
        <ol className="flex flex-col gap-2" aria-label="Interview so far">
          {turns.map((t, i) => (
            <li key={i} className="flex flex-col gap-0.5 text-sm">
              <span className="text-xs font-semibold text-text-muted">{t.question}</span>
              <span className="leading-relaxed">“{t.answer}”</span>
            </li>
          ))}
        </ol>
      )}
      {last && (
        <div className="flex flex-col gap-2 rounded-xl bg-surface-2 p-3 text-sm">
          <p className="leading-relaxed text-text-muted">{last.feedback}</p>
          <p className="font-semibold leading-relaxed">✦ {last.followUp}</p>
        </div>
      )}
      {state === 'recording' ? (
        <Button onClick={() => rec.current?.stop()}>■ Stop and send ({MAX_SECONDS - seconds}s left)</Button>
      ) : (
        <Button variant={last ? 'secondary' : 'primary'} onClick={start} disabled={state === 'sending' || turns.length >= 6}>
          {state === 'sending' ? 'Gemini is listening…' : last ? '● Record your answer' : '● Start explaining'}
        </Button>
      )}
      {error && <p className="text-xs text-fail">✕ {error}</p>}
    </section>
  );
}
