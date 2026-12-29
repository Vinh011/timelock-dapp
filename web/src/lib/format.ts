import { formatEther } from 'viem';

export function shortAddress(addr: string): string {
  if (!addr || addr.length < 10) return addr;
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

export function formatTokenAmount(wei: bigint, maxDecimals = 6): string {
  const raw = formatEther(wei);
  const [intPart, decPart] = raw.split('.');
  if (!decPart) return intPart;
  const trimmed = decPart.slice(0, maxDecimals).replace(/0+$/, '');
  return trimmed ? `${intPart}.${trimmed}` : intPart;
}

export function formatTimestamp(unixSeconds: number): string {
  if (!unixSeconds) return '-';
  return new Date(unixSeconds * 1000).toLocaleString('vi-VN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatCountdown(remainingSeconds: number): string {
  if (remainingSeconds <= 0) return 'Đã mở khóa';
  const days = Math.floor(remainingSeconds / 86400);
  const hours = Math.floor((remainingSeconds % 86400) / 3600);
  const minutes = Math.floor((remainingSeconds % 3600) / 60);
  const seconds = remainingSeconds % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0 || days > 0) parts.push(`${String(hours).padStart(2, '0')}h`);
  if (minutes > 0 || hours > 0 || days > 0) parts.push(`${String(minutes).padStart(2, '0')}m`);
  parts.push(`${String(seconds).padStart(2, '0')}s`);
  return parts.join(' ');
}

export function extractErrorMessage(err: unknown): string {
  if (typeof err === 'string') return err;
  if (err && typeof err === 'object') {
    const e = err as { shortMessage?: string; details?: string; message?: string };
    return e.shortMessage || e.details || e.message || 'Giao dịch thất bại';
  }
  return 'Giao dịch thất bại';
}
