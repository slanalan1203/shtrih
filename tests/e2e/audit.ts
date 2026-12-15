import { expect, type Page } from '@playwright/test';
import type { AxeResults } from 'axe-core';
import { resolve } from 'node:path';

export async function audit(page: Page, name: string) {
  // The dialog fades in. axe blends the text with the backdrop if it samples
  // a partially transparent frame. Finite transitions can finish or be cancelled.
  await page.evaluate(async () => {
    await document.fonts.ready;
    const transitions = document
      .getAnimations()
      .filter(
        (a) => a.playState === 'running' && Number.isFinite(a.effect?.getComputedTiming().endTime),
      );
    await Promise.allSettled(transitions.map((a) => a.finished));
  });
  await page.addScriptTag({ path: resolve('node_modules/axe-core/axe.min.js') });
  const result = await page.evaluate(async () => {
    const check = window as unknown as { axe: { run: (config: object) => Promise<AxeResults> } };
    const report = await check.axe.run({
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
    });
    return report.violations.map((v) => ({
      rule: v.id,
      impact: v.impact,
      count: v.nodes.length,
      examples: v.nodes
        .slice(0, 6)
        .map((n) => ({ element: n.target, why: n.failureSummary?.slice(-170) })),
    }));
  });
  expect.soft(result, name).toEqual([]);
}
