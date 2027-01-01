// Shared media helpers: which names/mimes are videos, and clock text for the player.
export function isVideoFile(name: string, mime?: string): boolean {
  return /^video\//i.test(mime ?? "") || /\.(mp4|m4v|webm|mov|ogv|ogg)$/i.test(name);
}
export function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.floor(seconds);
  const minutes = Math.floor(total / 60);
  return `${minutes}:${String(total % 60).padStart(2, "0")}`;
}
