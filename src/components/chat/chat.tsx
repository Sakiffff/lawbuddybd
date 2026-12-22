import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { ArrowUp, BookOpen, Check, Copy, ExternalLink, Square, SquarePen } from "lucide-react";
import type { CaseSource, ChatMessage, ChatStreamEvent } from "@/lib/chat-types";

const SUGGESTIONS = [
  "My client stabbed a man during a sudden quarrel and he died two days later. Show similar cases where murder was reduced to culpable homicide or the sentence was reduced.",
  "My client is accused of possessing yaba, but the seizure witnesses did not support the police account. Show similar cases that resulted in acquittal.",
  "Death sentence confirmed by the High Court Division. What grounds have persuaded the Appellate Division to commute death to life imprisonment?",
  "What defence arguments have courts accepted in cheque dishonour cases under section 138?",
];

function Mark({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
      <rect width="64" height="64" rx="16" className="fill-primary" />
      <path
        d="M32 14v36M20 50h24M17 24h30M17 24l-7 14a7 7 0 0 0 14 0l-7-14Zm30 0-7 14a7 7 0 0 0 14 0l-7-14Z"
        fill="none"
        className="stroke-primary-foreground"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function newId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function Sources({ sources }: { sources: CaseSource[] }) {
  if (sources.length === 0) return null;
  return (
    <details className="group mt-5 rounded-xl border border-border bg-card" open>
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-2.5 text-sm font-medium text-muted-foreground select-none">
        <BookOpen className="size-4" />
        {sources.length} {sources.length === 1 ? "judgment" : "judgments"} consulted
        <span className="ml-auto text-xs group-open:hidden">Show</span>
        <span className="ml-auto hidden text-xs group-open:inline">Hide</span>
      </summary>
      <ol className="divide-y divide-border border-t border-border">
        {sources.map((s) => (
          <li key={s.n} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-3 px-4 py-3">
            <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md bg-brand-soft text-xs font-semibold text-primary">
              {s.n}
            </span>
            <div className="min-w-0">
              <p className="text-sm leading-snug font-medium text-foreground">{s.title}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {[s.citation, s.court, s.judge].filter(Boolean).join(" · ")}
              </p>
            </div>
            {s.url ? (
              <a
                href={s.url}
                target="_blank"
                rel="noreferrer"
                className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-primary hover:bg-brand-soft"
                aria-label={`Open judgment: ${s.title}`}
              >
                Open <ExternalLink className="size-3" />
              </a>
            ) : null}
          </li>
        ))}
      </ol>
    </details>
  );
}

function AssistantMessage({ message }: { message: ChatMessage }) {
  const [copied, setCopied] = useState(false);
  const waiting = message.status === "searching" || message.status === "reading";
  const finished = message.status === "done" || message.status === "stopped";
  return (
    <div className="flex gap-3 sm:gap-4" data-testid="assistant-message">
      <Mark className="mt-0.5 size-7 shrink-0" />
      <div className="min-w-0 flex-1">
        {waiting && !message.content ? (
          <p className="flex items-center gap-2 py-1 text-sm text-muted-foreground" role="status">
            <span className="lb-dot inline-block size-2 rounded-full bg-primary" />
            {message.status === "searching" ? "Searching the case library…" : "Reading the judgments…"}
          </p>
        ) : null}
        {message.content ? (
          <div className="answer">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{message.content}</ReactMarkdown>
          </div>
        ) : null}
        {message.status === "stopped" ? <p className="mt-2 text-xs text-muted-foreground">Stopped.</p> : null}
        {message.error ? (
          <p className="mt-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert">
            {message.error}
          </p>
        ) : null}
        {finished && message.sources ? <Sources sources={message.sources} /> : null}
        {finished && message.content ? (
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard.writeText(message.content).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              });
            }}
            className="mt-3 inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
            {copied ? "Copied" : "Copy"}
          </button>
        ) : null}
      </div>
    </div>
  );
}

function Composer({
  value,
  onChange,
  onSubmit,
  onStop,
  busy,
}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  busy: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [value]);

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Bangla keyboards compose characters; Enter while composing must not send.
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (!busy) onSubmit();
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) onStop();
    else onSubmit();
  };

  return (
    <form
      onSubmit={submit}
      className="rounded-3xl border border-border bg-card p-2 shadow-composer transition-colors focus-within:border-primary/50"
    >
      <textarea
        ref={ref}
        rows={1}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        aria-label="Message LawBuddy"
        placeholder="Describe your client's situation…"
        className="block max-h-[220px] w-full resize-none bg-transparent px-3 pt-2.5 pb-1 text-[0.975rem] leading-relaxed text-foreground outline-hidden placeholder:text-muted-foreground"
      />
      <div className="flex items-center justify-between gap-3 px-2 pt-1 pb-0.5">
        <span className="truncate text-xs text-muted-foreground">Bangladesh case research</span>
        <button
          type="submit"
          disabled={!busy && value.trim().length === 0}
          aria-label={busy ? "Stop" : "Send"}
          className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-30"
        >
          {busy ? <Square className="size-3.5 fill-current" /> : <ArrowUp className="size-4.5" />}
        </button>
      </div>
    </form>
  );
}

export function Chat() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);

  useEffect(() => {
    const onScroll = () => {
      const doc = document.documentElement;
      stickRef.current = doc.scrollHeight - window.scrollY - window.innerHeight < 160;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  useEffect(() => {
    if (stickRef.current) endRef.current?.scrollIntoView({ block: "end" });
  }, [messages]);

  const send = useCallback(
    async (text: string) => {
      const content = text.trim();
      if (!content || busy) return;
      const userMsg: ChatMessage = { id: newId(), role: "user", content };
      const botId = newId();
      const history = [...messages, userMsg];
      setMessages([...history, { id: botId, role: "assistant", content: "", status: "searching" }]);
      setInput("");
      setBusy(true);
      stickRef.current = true;
      const patch = (fn: (m: ChatMessage) => ChatMessage) =>
        setMessages((all) => all.map((m) => (m.id === botId ? fn(m) : m)));
      const controller = new AbortController();
      abortRef.current = controller;
      let finished = false;
      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            messages: history.filter((m) => m.content).map((m) => ({ role: m.role, content: m.content })),
          }),
          signal: controller.signal,
        });
        if (!res.ok || !res.body) throw new Error("request failed");
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        const handle = (line: string) => {
          if (!line.trim()) return;
          const ev = JSON.parse(line) as ChatStreamEvent;
          if (ev.t === "status") patch((m) => ({ ...m, status: ev.v }));
          else if (ev.t === "sources") patch((m) => ({ ...m, sources: ev.v }));
          else if (ev.t === "delta") patch((m) => ({ ...m, status: "writing", content: m.content + ev.v }));
          else if (ev.t === "error") {
            finished = true;
            patch((m) => ({ ...m, status: "error", error: ev.v }));
          } else {
            finished = true;
            patch((m) => ({ ...m, status: "done" }));
          }
        };
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let nl = buf.indexOf("\n");
          while (nl >= 0) {
            handle(buf.slice(0, nl));
            buf = buf.slice(nl + 1);
            nl = buf.indexOf("\n");
          }
        }
        handle(buf);
        if (!finished) throw new Error("stream ended early");
      } catch {
        if (controller.signal.aborted) patch((m) => ({ ...m, status: "stopped" }));
        else if (!finished)
          patch((m) => ({
            ...m,
            status: "error",
            error: "The answer was interrupted. Please check your connection and try again.",
          }));
      } finally {
        abortRef.current = null;
        setBusy(false);
      }
    },
    [busy, messages],
  );

  const stop = () => abortRef.current?.abort();
  const reset = () => {
    stop();
    setMessages([]);
    setInput("");
  };
  const empty = messages.length === 0;

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="sticky top-0 z-10 flex items-center justify-between bg-background/85 px-4 py-3 backdrop-blur-md sm:px-6">
        <button type="button" onClick={reset} className="flex items-center gap-2.5" aria-label="LawBuddy home">
          <Mark className="size-7" />
          <span className="text-[1.05rem] font-semibold tracking-tight text-foreground">LawBuddy</span>
        </button>
        {!empty ? (
          <button
            type="button"
            onClick={reset}
            className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-sm font-medium text-foreground hover:bg-accent"
          >
            <SquarePen className="size-4" /> New chat
          </button>
        ) : null}
      </header>

      {empty ? (
        <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center px-4 pb-16 sm:px-6">
          <h1 className="text-center font-display text-4xl leading-tight font-normal tracking-tight text-foreground sm:text-5xl">
            What are you arguing today?
          </h1>
          <p className="mt-3 text-center font-display text-xl text-muted-foreground sm:text-2xl">
            Find similar judgments and the arguments that worked.
          </p>
          <div className="mt-9">
            <Composer value={input} onChange={setInput} onSubmit={() => void send(input)} onStop={stop} busy={busy} />
          </div>
          <div className="mt-5 grid gap-2.5 sm:grid-cols-2">
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => void send(s)}
                className="rounded-2xl border border-border bg-card/60 px-4 py-3 text-left text-sm leading-relaxed text-muted-foreground transition-colors hover:border-primary/40 hover:bg-card hover:text-foreground"
              >
                <span className="line-clamp-3">{s}</span>
              </button>
            ))}
          </div>
          <p className="mt-8 text-center text-xs text-muted-foreground">
            Answers are grounded in reported judgments of the Supreme Court of Bangladesh. Read the full judgment
            before citing it.
          </p>
        </main>
      ) : (
        <>
          <main className="mx-auto w-full max-w-3xl flex-1 space-y-8 px-4 pt-4 pb-8 sm:px-6">
            {messages.map((m) =>
              m.role === "user" ? (
                <div key={m.id} className="flex justify-end">
                  <div className="max-w-[85%] rounded-3xl rounded-br-lg bg-secondary px-4 py-2.5 text-[0.975rem] leading-relaxed whitespace-pre-wrap text-secondary-foreground">
                    {m.content}
                  </div>
                </div>
              ) : (
                <AssistantMessage key={m.id} message={m} />
              ),
            )}
            <div ref={endRef} />
          </main>
          <div className="sticky bottom-0 bg-linear-to-t from-background from-70% to-transparent px-4 pt-6 pb-3 sm:px-6">
            <div className="mx-auto w-full max-w-3xl">
              <Composer value={input} onChange={setInput} onSubmit={() => void send(input)} onStop={stop} busy={busy} />
              <p className="mt-2 text-center text-xs text-muted-foreground">
                LawBuddy can make mistakes. Verify every citation against the full judgment.
              </p>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
