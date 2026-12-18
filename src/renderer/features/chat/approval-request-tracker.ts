const ignoredApprovalRequestIds = new Set<string>();

export function markApprovalRequestIgnored(requestId: string): void {
  ignoredApprovalRequestIds.add(requestId);
}

export function shouldIgnoreApprovalRequest(requestId: string): boolean {
  return ignoredApprovalRequestIds.has(requestId);
}

export function clearIgnoredApprovalRequests(): void {
  ignoredApprovalRequestIds.clear();
}
