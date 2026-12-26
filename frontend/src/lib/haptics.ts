/**
 * A short vibration on taps that do something (like, save, follow, vote, one-tap add,
 * pull to refresh). Android only: iPhone Safari and iPhone home-screen apps have no
 * `navigator.vibrate`, so there this does nothing.
 */
export function haptic(ms = 12): void {
  try {
    navigator.vibrate?.(ms);
  } catch { /* blocked by the browser; the tap still works */ }
}
