export function setOpencodeGoBaseUrls(urls: readonly string[]): void;
export function setOpencodeGoSessionId(id: string | undefined | null): void;
export function opencodeSessionHeaderValue(id: string): string;
export function requestNeedsOpencodeSessionHeader(requestUrl: string): boolean;
export function withOpencodeSessionHeader(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
): RequestInit | undefined;
