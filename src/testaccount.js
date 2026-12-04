/* "View as → a student" uses a real, temporary student account: a random
   test account made for that one preview, so everything an account can do
   (My Stuff, attendance, the planner...) can be tried for real. It is deleted,
   with everything made in it, when the preview is left; any left behind are
   swept away after 12 hours. It never shows in Accounts. */
const crypto = require('crypto');
const { db, now } = require('./db');

function sweep() {
  const old = new Date(Date.now() - 12 * 36e5).toISOString();
  for (const s of db.prepare('SELECT id FROM students WHERE is_test = 1 AND created_at < ?').all(old)) remove(s.id);
}
function create() {
  sweep();
  let username = '';
  for (let i = 0; i < 20 && !username; i++) { const u = `teststudent${crypto.randomInt(1000, 9999)}`; if (!db.prepare('SELECT 1 FROM students WHERE username_key = ?').get(u)) username = u; }
  if (!username) username = `teststudent${Date.now() % 1e6}`;
  /* No password works on it (the hash is not one), and nobody can sign in to it: it only exists inside the owner's preview. */
  const info = db.prepare("INSERT INTO students (username, username_key, pass_hash, first_name, last_name, email, created_at, last_seen_at, is_test) VALUES (?,?,?,'','',?,?,?,1)")
    .run(username, username, `test:${crypto.randomBytes(16).toString('hex')}`, `${username}@test.invalid`, now(), now());
  return db.prepare('SELECT * FROM students WHERE id = ?').get(info.lastInsertRowid);
}
const find = (id) => db.prepare('SELECT * FROM students WHERE id = ? AND is_test = 1').get(Number(id) || 0) || null;
function remove(id) {
  const s = find(id);
  if (!s) return false;
  for (const sql of ['DELETE FROM personal_docs WHERE student_id = ?', 'DELETE FROM planner_items WHERE student_id = ?', 'DELETE FROM grade_books WHERE student_id = ?', 'DELETE FROM sessions WHERE student_id = ?']) { try { db.prepare(sql).run(s.id); } catch { /* no such table here */ } }
  try { db.prepare('DELETE FROM push_subs WHERE who = ?').run(`student:${s.id}`); db.prepare('DELETE FROM dnd WHERE who = ?').run(`student:${s.id}`); } catch { /* fine */ }
  db.prepare('DELETE FROM students WHERE id = ? AND is_test = 1').run(s.id);
  return true;
}

module.exports = { create, find, remove, sweep };
