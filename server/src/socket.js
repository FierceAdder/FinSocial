const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const prisma = require('./utils/prisma');
const logger = require('./utils/logger');
const { parseChatMessage, allowSend, MAX_LENGTH } = require('./utils/chatMessage');
const { createOriginCallback } = require('./utils/corsOrigins');
const finbot = require('./services/finbotService');

module.exports = (server) => {
  const io = new Server(server, {
    cors: {
      origin: createOriginCallback(process.env.CORS_ORIGIN),
      methods: ['GET', 'POST'],
      credentials: true,
    }
  });

  io.use((socket, next) => {
    const token = socket.handshake.auth.token;
    if (!token) {
      return next(new Error('Authentication error'));
    }
    jwt.verify(token, process.env.JWT_SECRET, (err, decoded) => {
      if (err) return next(new Error('Authentication error'));
      socket.user = decoded;
      next();
    });
  });

  io.on('connection', (socket) => {
    logger.info('Socket connected', { userId: socket.user.userId });
    // Join personal room for targeted notifications
    socket.join(`user:${socket.user.userId}`);

    // Tribe Rooms
    socket.on('join_room', async (roomId, ack) => {
      const joined = typeof ack === 'function' ? ack : () => {};
      if (!roomId || typeof roomId !== 'string') {
        socket.emit('error', { message: 'Invalid roomId' });
        return;
      }
      try {
        const channel = await prisma.tribeChannel.findUnique({ where: { id: roomId } });
        if (!channel) {
          socket.emit('error', { message: 'Channel not found' });
          return;
        }
        socket.join(roomId);
        joined();
        if (finbot.isWriting(roomId)) socket.emit('finbot:writing', { roomId, writing: true });
        logger.info('User joined room', { userId: socket.user.userId, roomId });
        io.to(roomId).emit('tribe:user_joined', { userId: socket.user.userId });
      } catch (error) {
        logger.error('join_room error', { error: error.message, roomId });
        socket.emit('error', { message: 'Failed to join room' });
      }
    });

    socket.on('leave_room', (roomId) => {
      if (!roomId || typeof roomId !== 'string') return;
      socket.leave(roomId);
      logger.info('User left room', { userId: socket.user.userId, roomId });
    });

    socket.on('tribe:typing', (data) => {
      if (!socket.rooms.has(data?.roomId)) return;
      socket.to(data.roomId).emit('tribe:typing', {
        userId: socket.user.userId,
        roomId: data.roomId,
      });
    });

    socket.on('send_message', async (data, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      const fail = (error) => reply({ ok: false, error });

      const parsed = parseChatMessage(data);
      if (!parsed) return fail(`Messages must be 1 to ${MAX_LENGTH} characters long.`);
      const { roomId, text } = parsed;
      if (!socket.rooms.has(roomId)) return fail('You are not in this room yet. Please try again.');
      if (!allowSend(socket.user.userId)) return fail('You are sending messages too fast. Wait a few seconds.');

      try {
        const savedMessage = await prisma.chatMessage.create({
          data: {
            content: text,
            channelId: roomId,
            userId: socket.user.userId,
          },
          include: {
            user: {
              select: { id: true, username: true, firstName: true, lastName: true, avatarUrl: true, isVerified: true },
            },
          },
        });

        io.to(roomId).emit('receive_message', {
          id: savedMessage.id,
          content: savedMessage.content,
          userId: socket.user.userId,
          user: savedMessage.user,
          channelId: roomId,
          timestamp: savedMessage.timestamp,
          isBot: false,
        });
        reply({ ok: true, id: savedMessage.id });
        finbot
          .onRoomMessage({
            channelId: roomId,
            userId: socket.user.userId,
            content: text,
            timestamp: savedMessage.timestamp,
          })
          .catch((error) => logger.error('FinBot room handling failed', { error: error.message }));
      } catch (error) {
        logger.error('Error saving chat message', { error: error.message });
        fail('Your message could not be saved. Please try again.');
      }
    });

    socket.on('disconnect', () => {
      logger.info('Socket disconnected', { userId: socket.user.userId });
    });
  });

  // Attach io to global object or app to use in controllers if needed
  global.io = io;
  
  return io;
};
