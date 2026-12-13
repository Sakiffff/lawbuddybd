import { createFileRoute } from "@tanstack/react-router";
import { Chat } from "@/components/chat/chat";

const title = "LawBuddy — AI case research for Bangladesh lawyers";
const description =
  "Describe your client's situation in English or Bangla. LawBuddy finds similar Bangladesh Supreme Court judgments and the arguments that worked.";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Chat,
});
