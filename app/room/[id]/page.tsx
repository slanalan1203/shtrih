import { LazyRoom } from '@/components/room/lazy-room';
export default async function RoomPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <LazyRoom key={id} id={id} />;
}
