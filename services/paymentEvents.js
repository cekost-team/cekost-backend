// Registry klien Server-Sent Events (SSE) per pemilik kos.
// Dipakai untuk mengirim notifikasi pembayaran secara real-time ke dashboard pemilik.
const clients = new Map();

function addClient(ownerId, res) {
  const key = String(ownerId);
  if (!clients.has(key)) clients.set(key, new Set());
  clients.get(key).add(res);

  return function removeClient() {
    const set = clients.get(key);
    if (!set) return;
    set.delete(res);
    if (set.size === 0) clients.delete(key);
  };
}

function sendToOwner(ownerId, event, data) {
  const set = clients.get(String(ownerId));
  if (!set || set.size === 0) return;

  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of set) {
    try {
      res.write(payload);
    } catch {
      set.delete(res);
    }
  }
}

module.exports = { addClient, sendToOwner };
