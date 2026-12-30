/** The name shown in Tribe rooms. Nobody gets to sign as the bot. */
export function displayName(user) {
  const full = user ? `${user.firstName || ''} ${user.lastName || ''}`.trim() : '';
  return /fin\W*bot/i.test(full) ? 'Member' : full || 'User';
}
