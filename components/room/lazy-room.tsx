'use client';
import dynamic from 'next/dynamic';
import { Loading } from '../ui';
export const LazyRoom = dynamic(() => import('./room').then((m) => m.RoomLoader), {
  ssr: false,
  loading: () => (
    <div className="full-loading">
      <Loading>Открываем занятие…</Loading>
    </div>
  ),
});
