import { LiveChatsListClient } from '../LiveChatsListClient';

export const dynamic = 'force-dynamic';

interface ChatRoomPageProps {
  params: Promise<{ id: string }>;
}

export default async function ChatRoomPage({ params }: ChatRoomPageProps) {
  const { id } = await params;
  return <LiveChatsListClient initialSessionId={id} />;
}
