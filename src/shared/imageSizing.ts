import type { Size } from './domain'

// Plan §8: the default image node keeps the image's aspect ratio with its longest side at 560, but never
// lets the shortest side fall below 240; for extreme aspect ratios the minimum wins over the ratio.
export const IMAGE_NODE_LONGEST_SIDE = 560
export const IMAGE_NODE_MIN_SHORTEST_SIDE = 240

export function fitImageNodeSize(image: Size): Size | null {
  const { width, height } = image
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null
  const shortest = Math.max(
    IMAGE_NODE_MIN_SHORTEST_SIDE,
    Math.round((IMAGE_NODE_LONGEST_SIDE * Math.min(width, height)) / Math.max(width, height))
  )
  return width >= height
    ? { width: IMAGE_NODE_LONGEST_SIDE, height: shortest }
    : { width: shortest, height: IMAGE_NODE_LONGEST_SIDE }
}

// The largest image area "Resize to image" gives a node, per axis; a larger image is shown at 1:1 and panned.
export const IMAGE_NODE_NATIVE_MAX_FRAME: Size = { width: 1600, height: 1200 }

// The node size that shows the image at one image pixel per canvas unit: the image plus the node's chrome
// (header, caption, borders) as measured on the node. Never smaller than the default's minimum side.
export function nativeImageNodeSize(image: Size, chrome: Size): Size | null {
  const { width, height } = image
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null
  return {
    width: Math.max(IMAGE_NODE_MIN_SHORTEST_SIDE, Math.round(Math.min(width, IMAGE_NODE_NATIVE_MAX_FRAME.width) + chrome.width)),
    height: Math.max(IMAGE_NODE_MIN_SHORTEST_SIDE, Math.round(Math.min(height, IMAGE_NODE_NATIVE_MAX_FRAME.height) + chrome.height))
  }
}
