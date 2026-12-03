import type { Locator, Page } from 'patchright'

export function randomInt(min: number, max: number): number {
  return Math.floor(min + Math.random() * (max - min + 1))
}

export async function humanSleep(minMs = 400, maxMs = 1100): Promise<void> {
  const ms = randomInt(minMs, maxMs)
  await new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Move mouse naturally toward target element with randomized inner offset before clicking.
 */
export async function humanClick(page: Page, locator: Locator): Promise<void> {
  await locator.scrollIntoViewIfNeeded({ timeout: 8000 }).catch(() => {})
  const box = await locator.boundingBox()
  if (box && box.width > 4 && box.height > 4) {
    const targetX = box.x + box.width * (0.35 + Math.random() * 0.3)
    const targetY = box.y + box.height * (0.35 + Math.random() * 0.3)
    await page.mouse.move(targetX, targetY, { steps: randomInt(8, 16) })
    await humanSleep(70, 190)
    await page.mouse.click(targetX, targetY, { delay: randomInt(35, 95) })
  } else {
    await locator.click({ delay: randomInt(40, 90) })
  }
}

/**
 * Type text character-by-character with realistic human rhythm instead of instant programmatic fill().
 */
export async function humanType(
  page: Page,
  locator: Locator,
  text: string,
  options: { clearExisting?: boolean } = { clearExisting: true }
): Promise<void> {
  await humanClick(page, locator)
  await humanSleep(150, 320)

  if (options.clearExisting) {
    await page.keyboard.press('Control+A')
    await humanSleep(60, 140)
    await page.keyboard.press('Backspace')
    await humanSleep(120, 250)
  }

  for (const ch of text) {
    if (ch === '\n') {
      await page.keyboard.press('Enter')
      await humanSleep(140, 280)
      continue
    }
    await page.keyboard.type(ch, { delay: randomInt(25, 75) })
    if (ch === ' ' || ch === ',' || ch === '.' || ch === '。' || ch === '#') {
      await humanSleep(90, 220)
    } else {
      await humanSleep(20, 75)
    }
  }
}

/**
 * Probe multiple candidate CSS/text selectors and return the first visible Locator.
 */
export async function findFirstVisible(
  page: Page,
  selectors: string[],
  timeoutMs = 10000
): Promise<Locator | null> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    for (const sel of selectors) {
      try {
        const loc = page.locator(sel).first()
        if (await loc.isVisible()) {
          return loc
        }
      } catch {
        // ignore invalid or detached selector during DOM transitions
      }
    }
    await humanSleep(300, 500)
  }
  return null
}

export function formatCaptionWithTags(description: string, tags: string[]): string {
  const cleanTags = tags
    .map((t) => t.trim().replace(/^#+/, ''))
    .filter(Boolean)
    .map((t) => `#${t}`)
  if (cleanTags.length === 0) return description.trim()
  if (!description.trim()) return cleanTags.join(' ')
  return `${description.trim()}\n\n${cleanTags.join(' ')}`
}
