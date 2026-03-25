export function toDate(v: Date | string): Date {
  return v instanceof Date ? v : new Date(v);
}

export function toHours(ms: number): number {
  return Math.round((ms / 3_600_000) * 100) / 100;
}

export function fmtRuntime(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return h > 0 ? `${h}h ${m}min` : `${m}min`;
}

export function fmtTime(d: Date | string): string {
  const dt = toDate(d);
  return dt.toTimeString().slice(0, 5);
}
