import type { matrixApi } from './index'

declare global {
  interface Window {
    matrixApi: typeof matrixApi
  }
}
