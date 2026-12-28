import type { Page, Response } from '@playwright/test';
import { expect } from '@playwright/test';

/** Parent of every generated page object. */
export abstract class BasePage {
  abstract readonly url: string;

  /** The site renders this page although it answers HTTP 404, as single-page apps on static hosting do. */
  protected readonly servedAsNotFound: boolean = false;

  constructor(readonly page: Page) {}

  /** Opens the page and fails unless the server answered with a success status. */
  async open(): Promise<Response | null> {
    const response = await this.page.goto(this.url, { waitUntil: 'load' });
    // Hash-only navigations have no response of their own.
    if (response && !(this.servedAsNotFound && response.status() === 404)) expect(response.status(), `HTTP status of ${this.url}`).toBeLessThan(400);
    return response;
  }
}
