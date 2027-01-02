// Loads the precomputed terrain and noise files.
async function pixels(url, onProgress) {
  const res = await fetch(url); if (!res.ok) throw new Error('Could not load ' + url);
  const bmp = await createImageBitmap(await res.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(bmp, 0, 0);
  onProgress();
  return { w: c.width, h: c.height, d: x.getImageData(0, 0, c.width, c.height).data };
}
export async function loadAssets(progress) {
  let done = 0; const tick = () => progress(++done / 6);
  const [t, s, ao, dep, rock, noise] = await Promise.all(['terrain', 'shadow', 'ao', 'deposit', 'rock', 'noise3d'].map(n => pixels(n + '.png', tick)));
  const N = t.w, cell = 16384 / N, heights = new Float32Array(N * N), info = new Uint8Array(N * N * 4);
  const decode = (d, i) => (d[i * 4] * 256 + d[i * 4 + 1]) / 65535 * 3500 - 500;
  for (let i = 0; i < N * N; i++) heights[i] = decode(t.d, i);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = j * N + i;
    const gx = (heights[j * N + Math.min(N - 1, i + 1)] - heights[j * N + Math.max(0, i - 1)]) / (2 * cell);
    const gz = (heights[Math.min(N - 1, j + 1) * N + i] - heights[Math.max(0, j - 1) * N + i]) / (2 * cell);
    const l = Math.hypot(gx, 1, gz);
    info[k * 4] = (-gx / l * .5 + .5) * 255 + .5; info[k * 4 + 1] = (-gz / l * .5 + .5) * 255 + .5; info[k * 4 + 2] = t.d[k * 4 + 2]; info[k * 4 + 3] = 255;
  }
  const shadow = new Float32Array(s.w * s.h * 2);
  for (let i = 0; i < s.w * s.h; i++) { shadow[i * 2] = decode(s.d, i); shadow[i * 2 + 1] = s.d[i * 4 + 2]; }
  const D = 128, vol = new Uint8Array(D * D * D * 4);
  for (let z = 0; z < D; z++) for (let y = 0; y < D; y++) {
    const src = ((Math.floor(z / 16) * D + y) * noise.w + (z % 16) * D) * 4;
    vol.set(noise.d.subarray(src, src + D * 4), (z * D + y) * D * 4);
  }
  const heightAt = (x, z) => {
    const u = Math.min(N - 1.01, Math.max(0, (x / 16384 + .5) * N - .5)), v = Math.min(N - 1.01, Math.max(0, (z / 16384 + .5) * N - .5));
    const i = u | 0, j = v | 0, fx = u - i, fz = v - j, k = j * N + i;
    return (heights[k] * (1 - fx) + heights[k + 1] * fx) * (1 - fz) + (heights[k + N] * (1 - fx) + heights[k + N + 1] * fx) * fz;
  };
  return { N, heights, info, shadow: { size: s.w, data: shadow }, ao, dep, rock, vol, heightAt };
}
