/** Resolves to null once the server saved the message, else a plain sentence saying why not. */
export async function sendChatMessage(socket, roomId, content) {
  // Never emit while offline: socket.io would queue it and send it after we had reported failure.
  if (!socket?.connected) return 'You are offline. Check your connection and send again.';
  try {
    const res = await socket.timeout(8000).emitWithAck('send_message', { roomId, content });
    return res?.ok ? null : res?.error || 'Message not sent. Please try again.';
  } catch {
    return 'The server did not reply. Check your connection and send again.';
  }
}
