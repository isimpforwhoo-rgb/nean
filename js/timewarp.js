/*
 * NEAN — time-travel warp shared by the ambient layers.
 *
 * Spinning the pixel clock (wheel, trackpad or drag) kicks a short warp: the
 * clouds, flowers, butterflies, falling hearts and ground characters speed up
 * (forward spin) or run backwards (rewind spin), easing back to normal speed.
 */
const WARP_MS = 1400;
const WARP_SPEED = 5;

let until = 0;
let dir = 1;
let timer = 0;

export function kickTimeWarp(sign) {
  dir = sign < 0 ? -1 : 1;
  until = (typeof performance !== 'undefined' ? performance.now() : Date.now()) + WARP_MS;
  const root = document.documentElement;
  root.classList.add('is-warp');
  root.classList.toggle('is-warp-back', dir < 0);
  clearTimeout(timer);
  timer = setTimeout(() => {
    root.classList.remove('is-warp', 'is-warp-back');
    timer = 0;
  }, WARP_MS);
}

/** Current motion multiplier: 1 normally, eases from ±WARP_SPEED back to 1. */
export function timeScale() {
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const left = until - now;
  if (left <= 0) return 1;
  const k = Math.min(1, left / WARP_MS);
  return dir * (1 + (WARP_SPEED - 1) * k);
}
