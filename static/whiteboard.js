import {encrypt, decrypt} from './crypto.js';
import {createDrawing} from './drawing.js';

const field = document.querySelector('#board-text');
const status = document.querySelector('#board-status');
const reload = document.querySelector('#board-reload');
let active;

export function openBoard(api, roomId, key, canEdit) {
  if (active?.roomId === roomId && active.key === key) return;
  active?.stop();
  const board = {roomId, key, dirty:false};
  active = board;
  const path = `/rooms/${roomId}/board`;
  const scope = `tuition:${roomId}:whiteboard`;
  let version = -1, reading = false, saving = false, conflict = false;
  let timer, poll, pendingSave;
  const current = () => active === board;
  const ink = createDrawing(markDirty);
  board.stop = () => { clearInterval(poll); clearTimeout(timer); ink.destroy(); };
  field.value = '';
  field.readOnly = true;
  field.placeholder = key ? (canEdit ? 'Type here to share notes with the class…' : 'Your teacher’s notes will appear here as they type.') : 'Unlock the classroom to see the whiteboard.';
  reload.hidden = true;
  status.textContent = key ? 'Connecting…' : 'Locked';
  if (!key) return;

  async function read() {
    if (!current() || reading || board.dirty || saving || conflict || document.hidden) return;
    reading = true;
    try {
      const result = await api(path + '?since=' + version);
      if (!current() || board.dirty || result.version < version) return;
      if (result.version !== version) {
        const text = result.payload ? await decrypt(key, result.payload, scope) : '';
        if (!current() || board.dirty || result.version <= version) return;
        const notes = ink.load(text);
        const follow = field.scrollHeight - field.scrollTop - field.clientHeight < 32;
        const oldTop = field.scrollTop;
        if (field.value !== notes) field.value = notes;
        field.scrollTop = follow ? field.scrollHeight : oldTop;
        version = result.version;
        field.readOnly = !canEdit;
        ink.setEditable(canEdit);
      }
      status.textContent = canEdit ? 'Live · Auto-save on' : 'Live · Teacher’s board';
    } catch (err) {
      if (current() && !board.dirty) {
        status.textContent = err.status === 403 ? 'Refresh to sign in again' : 'Reconnecting…';
        if (err.status === 403) { field.readOnly = true; ink.setEditable(false); }
      }
    } finally { reading = false; }
  }

  function schedule(delay) {
    if (!timer && !saving && !conflict) timer = setTimeout(flush, delay);
  }
  function flush() {
    clearTimeout(timer);
    timer = null;
    if (saving) return pendingSave;
    if (!current() || conflict || !board.dirty) return;
    pendingSave = save();
    return pendingSave;
  }
  async function save() {
    saving = true;
    const text = ink.pack(field.value);
    let retryDelay = 300;
    try {
      const payload = await encrypt(key, text, scope);
      const result = await api(path, 'PUT', {version, payload});
      if (!current()) return;
      version = result.version;
      board.dirty = ink.pack(field.value) !== text;
      if (!board.dirty) status.textContent = 'Live · Saved';
    } catch (err) {
      if (!current()) return;
      if (err.status === 409 || err.status === 403) ink.setEditable(false);
      if (err.status === 409) {
        conflict = true;
        field.readOnly = true;
        status.textContent = 'Changed elsewhere · Copy unsaved notes before reloading';
        reload.hidden = false;
      } else if (err.status === 403) {
        conflict = true;
        field.readOnly = true;
        status.textContent = 'Copy unsaved notes and refresh to sign in again';
      } else {
        status.textContent = 'Unsaved · Retrying…';
        retryDelay = 3000;
      }
    } finally {
      saving = false;
      if (current() && board.dirty) schedule(retryDelay);
    }
  }
  function markDirty() {
    if (!canEdit || version < 0 || conflict) return;
    board.dirty = true;
    status.textContent = 'Sharing…';
    schedule(300);
  };
  field.oninput = markDirty;
  reload.onclick = () => {
    if (!confirm('Replace your unsaved text with the latest classroom board?')) return;
    board.dirty = conflict = false;
    reload.hidden = true;
    version = -1;
    read();
  };
  board.read = read;
  board.save = flush;
  read();
  poll = setInterval(read, canEdit ? 3000 : 850);
}

export async function canLeaveBoard() {
  const board = active;
  if (!board?.dirty) return true;
  await board.save();
  return !board.dirty || confirm('Your latest whiteboard changes have not been saved. Leave without saving them?');
}

export function closeBoard() {
  active?.stop();
  active = null;
  field.oninput = reload.onclick = null;
  field.value = '';
  field.readOnly = true;
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) active?.save?.();
  else active?.read?.();
});
window.addEventListener('beforeunload', e => {
  if (active?.dirty) { e.preventDefault(); e.returnValue = true; }
});
