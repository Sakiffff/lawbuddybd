export type ChatRole = "user" | "assistant";

export type CaseSource = {
  n: number;
  title: string;
  citation: string | null;
  court: string | null;
  year: number | null;
  judge: string | null;
  url: string | null;
};

export type ChatMessage = {
  id: string;
  role: ChatRole;
  content: string;
  sources?: CaseSource[];
  status?: "searching" | "reading" | "writing" | "done" | "stopped" | "error";
  error?: string;
};

// One JSON object per line, streamed from /api/chat.
export type ChatStreamEvent =
  | { t: "status"; v: "searching" | "reading" }
  | { t: "sources"; v: CaseSource[] }
  | { t: "delta"; v: string }
  | { t: "error"; v: string }
  | { t: "done" };
