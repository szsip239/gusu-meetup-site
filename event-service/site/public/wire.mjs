export const macIds = ['node1', 'node2', 'node3'];
export const reconnectDelay = attempt => {
  const cap = Math.min(20_000, 600 * 2 ** Math.min(attempt, 6));
  return Math.round(cap / 2 + Math.random() * cap / 2);
};
export const firstDelay = () => Math.floor(Math.random() * 4000);
