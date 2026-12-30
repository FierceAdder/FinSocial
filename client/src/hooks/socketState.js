// The one shared socket, kept apart from socket.io-client so signed-out pages do not download it.
export const shared = { socket: null, token: null };

export function disconnectSocket() {
  shared.socket?.disconnect();
  shared.socket = null;
  shared.token = null;
}
