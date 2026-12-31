import { DataUtils } from 'three'
import { alpineRadiance, skyWindow } from './hdri'

// Inline worker keeps the high-resolution sky available in the offline bundle.
self.onmessage = ({ data: compact }: MessageEvent<boolean>) => {
  const resolution = compact ? 3072 : 6144
  const light = alpineRadiance(resolution, true)
  const pixels = new Uint16Array((light.length / 3) * 4)
  for (let i = 0, j = 0; i < light.length; i += 3, j += 4) {
    pixels[j] = DataUtils.toHalfFloat(light[i])
    pixels[j + 1] = DataUtils.toHalfFloat(light[i + 1])
    pixels[j + 2] = DataUtils.toHalfFloat(light[i + 2])
    pixels[j + 3] = 0x3c00
  }
  const width = resolution * skyWindow.span,
    height = (resolution * skyWindow.rise) / 2
  self.postMessage({ pixels, width, height }, { transfer: [pixels.buffer] })
}
