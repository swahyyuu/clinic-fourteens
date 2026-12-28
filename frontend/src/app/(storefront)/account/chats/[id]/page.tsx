import { LiveChatRoomClient } from './LiveChatRoomClient';

export const dynamic = 'force-dynamic';

interface ChatRoomPageProps {
  params: Promise<{ id: string }>;
}

export default async function ChatRoomPage({ params }: ChatRoomPageProps) {
  const { id } = await params;
  return <LiveChatRoomClient sessionId={id} />;
}
