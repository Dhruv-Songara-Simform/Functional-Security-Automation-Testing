import type { Page } from '@playwright/test';

/** Parent of generated components that appear on several pages. */
export abstract class BaseComponent {
  constructor(readonly page: Page) {}
}
