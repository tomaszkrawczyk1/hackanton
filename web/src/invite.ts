// The house code travels in the URL fragment, which browsers do not send to the server.

export function inviteLink(code: string): string {
  return new URL(`./#${new URLSearchParams({ code })}`, window.location.href).href;
}

export function readInviteCode(): string {
  return new URLSearchParams(window.location.hash.slice(1)).get('code') ?? '';
}

export function clearInviteCode(): void {
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
}
