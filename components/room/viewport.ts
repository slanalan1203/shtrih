import type { BoardArea } from '@/lib/wire';
import type { View } from './drawing';

export function visibleArea(canvas: SVGSVGElement) {
  const rect = canvas.getBoundingClientRect();
  const room = canvas.closest('.room-main');
  const box = (selector: string) => room?.querySelector(selector)?.getBoundingClientRect();
  const header = box('.room-header');
  const tools = box('.board-tools');
  const zoom = box('.board-zoom');
  const controls = box('.call-controls');
  const video = box('.video-stack:not(.expanded):not(.mini)');
  const margin = 20;
  let left = margin,
    top = Math.max(0, (header?.bottom ?? rect.top) - rect.top) + margin,
    right = rect.width - margin;
  const bottom =
    Math.min(rect.bottom, zoom?.top ?? rect.bottom, controls?.top ?? rect.bottom) - rect.top - margin;
  if (tools) {
    if (tools.width > tools.height) top = Math.max(top, tools.bottom - rect.top + margin);
    else left = Math.max(left, tools.right - rect.left + margin);
  }
  if (video) {
    // Use the area below the video row on phones, and the space to its left on desktops.
    if (
      (rect.width < 660 || video.left - rect.left < rect.width * 0.42) &&
      bottom - (video.bottom - rect.top) > 80
    )
      top = Math.max(top, video.bottom - rect.top + margin);
    else if (video.left - rect.left - left > 90) right = video.left - rect.left - margin;
  }
  const availableWidth = Math.max(40, right - left);
  const availableHeight = Math.max(40, bottom - top);
  return { left, top, availableWidth, availableHeight };
}

export function sharedArea(canvas: SVGSVGElement, view: View): BoardArea {
  const area = visibleArea(canvas);
  return {
    x: (area.left - view.x) / view.scale,
    y: (area.top - view.y) / view.scale,
    width: area.availableWidth / view.scale,
    height: area.availableHeight / view.scale,
  };
}
export function centerArea(canvas: SVGSVGElement, area: BoardArea): View {
  const { left, top, availableWidth, availableHeight } = visibleArea(canvas);
  const scale = Math.min(6, availableWidth / area.width, availableHeight / area.height);
  return {
    x: left + availableWidth / 2 - (area.x + area.width / 2) * scale,
    y: top + availableHeight / 2 - (area.y + area.height / 2) * scale,
    scale,
  };
}

// Use the drawn SVG geometry so long text, arrows and images fit the same way as they render.
export function fitView(canvas: SVGSVGElement): View {
  const layer = canvas.querySelector<SVGGElement>('[data-drawings]');
  if (!layer?.querySelector('[data-shape-id]')) return { x: 0, y: 0, scale: 1 };
  const bounds = layer.getBBox();
  const { left, top, availableWidth, availableHeight } = visibleArea(canvas);
  const scale = Math.min(
    1.5,
    availableWidth / (bounds.width + 24),
    availableHeight / (bounds.height + 24),
  );
  return {
    x: left + availableWidth / 2 - (bounds.x + bounds.width / 2) * scale,
    y: top + availableHeight / 2 - (bounds.y + bounds.height / 2) * scale,
    scale,
  };
}
