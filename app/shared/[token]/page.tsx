import type { Metadata } from "next";
import { SharedConversation } from "../shared-conversation";

export const metadata: Metadata = {
  title: "محادثة مشتركة — SERA",
  description: "محادثة SERA مشتركة للقراءة فقط.",
  robots: { index: false, follow: false },
};

export default async function SharedConversationPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <SharedConversation token={token} />;
}
