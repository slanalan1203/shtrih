import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { corners, resizeImage, imagePlacement } from '../components/room/image-geometry';

test('Четыре угла сохраняют пропорции и положение противоположной точки при растягивании', () => {
  const img = {
    x: -80,
    y: 115,
    w: 320,
    h: 180,
    type: 'image',
    assetId: 'bbf2f368-a172-4b2d-87d1-e28c6d5aa9a2',
    color: '#212943',
    width: 1,
  } as const;
  for (const corner of corners) {
    const dx = corner.endsWith('w') ? -160 : 160;
    const dy = corner.startsWith('n') ? -90 : 90;
    const resized = resizeImage(img, corner, dx, dy, 1.5);
    assert.equal(resized.w, 480);
    assert.equal(resized.h, 270);
    assert.equal(resized.x, img.x + Math.min(dx, 0));
    assert.equal(resized.y, img.y + Math.min(dy, 0));
    const minimum = resizeImage(img, corner, -dx * 5, -dy * 5, 2);
    assert.equal(minimum.w * 2, 40);
    assert.equal(minimum.h / minimum.w, img.h / img.w);
    assert.equal(minimum.assetId, img.assetId);
  }
});

test('Несколько изображений остаются видимыми при разном масштабе и положении камеры', () => {
  const area = { left: 35, top: 75, availableWidth: 325, availableHeight: 480 };
  for (const scale of [0.15, 1, 1.5, 6]) {
    const view = { x: 142, y: -270, scale };
    const placed = [0.5, 1.25, 2, 0.68, 1].map((ratio, index) => {
      const box = imagePlacement(area, view, ratio, 5, index, { x: 10, y: 610 });
      const x = box.x * scale + view.x,
        y = box.y * scale + view.y;
      const right = x + box.w * scale,
        bottom = y + box.h * scale;
      assert.ok(x >= area.left - 0.01 && right <= area.left + area.availableWidth + 0.01);
      assert.ok(y >= area.top - 0.01 && bottom <= area.top + area.availableHeight + 0.01);
      assert.ok(Math.abs(box.h / box.w - ratio) < 0.0001);
      return { x, y, right, bottom };
    });
    for (const [i, a] of placed.entries())
      for (const b of placed.slice(i + 1)) {
        assert.ok(a.right <= b.x || b.right <= a.x || a.bottom <= b.y || b.bottom <= a.y);
      }
  }
});
