import { LazyRoom } from '@/components/room/lazy-room';
export default async function BoardPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <LazyRoom key={id + '/board'} id={id} boardOnly />;
}
