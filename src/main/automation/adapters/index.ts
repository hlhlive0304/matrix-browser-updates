import { PlatformRegistry } from './base'
import { YouTubeAdapter } from './youtube'
import { TikTokAdapter } from './tiktok'
import { FacebookAdapter } from './facebook'

/**
 * Central platform adapter registry.
 * To support a 4th platform in the future (e.g., Instagram, X, Threads, Pinterest),
 * simply implement `IPlatformAdapter` and call `platformRegistry.register(new YourAdapter())` below.
 */
export function createPlatformRegistry(): PlatformRegistry {
  const registry = new PlatformRegistry()
  registry.register(new YouTubeAdapter())
  registry.register(new TikTokAdapter())
  registry.register(new FacebookAdapter())
  return registry
}
