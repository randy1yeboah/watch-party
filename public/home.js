{
  const nameEl = document.getElementById('name');
  try { nameEl.value = localStorage.getItem('wp-name') || ''; } catch {}

  const code = () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no look-alikes (0/O, 1/I)
    let s = '';
    const r = crypto.getRandomValues(new Uint8Array(6));
    for (const n of r) s += chars[n % chars.length];
    return s;
  };

  document.getElementById('create').addEventListener('submit', e => {
    e.preventDefault();
    try { localStorage.setItem('wp-name', nameEl.value.trim()); } catch {}
    location.href = '/room/' + code();
  });

  document.getElementById('join').addEventListener('submit', e => {
    e.preventDefault();
    const raw = document.getElementById('code').value.trim();
    const fromLink = raw.match(/\/room\/([A-Za-z0-9]+)/);
    const id = (fromLink ? fromLink[1] : raw).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (id) location.href = '/room/' + id;
  });
}
