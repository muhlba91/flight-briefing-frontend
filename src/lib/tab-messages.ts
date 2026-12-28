// What one tab tells the others of this browser about the session: the kind of event only, never a
// name, a token or an id.
type SessionMessage = "signed_out" | "sign_out_failed" | "session_changed";

let channel: BroadcastChannel | null = null;

// one for sending and receiving, as a channel does not get its own messages
function sessionChannel(): BroadcastChannel | null {
  // without it, a tab still checks its session when it gets the focus
  if (typeof BroadcastChannel === "undefined") {
    return null;
  }
  try {
    channel ??= new BroadcastChannel("flight-briefing-session");
  } catch {
    // a browser may refuse it, as with blocked storage, which counts as none
  }
  return channel;
}

export function tellOtherTabs(message: SessionMessage): void {
  sessionChannel()?.postMessage(message);
}

export function listenToOtherTabs(listener: (message: SessionMessage) => void): () => void {
  const source = sessionChannel();
  const receive = ({ data }: MessageEvent<unknown>) => {
    if (data === "signed_out" || data === "sign_out_failed" || data === "session_changed") {
      listener(data);
    }
  };
  source?.addEventListener("message", receive);
  return () => source?.removeEventListener("message", receive);
}
