// node test.js — roda a API contra um SQLite temporário
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient } from '@libsql/client';

const file = join(tmpdir(), `racha-test-${process.pid}.db`);
process.env.TURSO_DATABASE_URL = 'file:' + file;
const { default: handler, newCode } = await import('./api/group.js');

const call = (method, code, body) => new Promise(done => {
  const res = { code: 200, status(c) { this.code = c; return this; }, json(o) { done({ status: this.code, body: o }); } };
  handler({ method, query: code ? { code } : {}, body }, res);
});

for (let i = 0; i < 200; i++) { const c = newCode(); assert.match(c, /^[A-Z2-9]{5}$/); assert.match(c, /\d/); assert.match(c, /[A-Z]/); }

let r = await call('POST', '', { name: '  Vôlei   de quinta ' });
assert.equal(r.status, 201);
const code = r.body.code;
assert.equal(r.body.name, 'Vôlei de quinta');

r = await call('POST', code.toLowerCase(), { action: 'add', names: ['Ana', 'Bruno', '<b>x</b>', ''], level: 9 });
assert.equal(r.body.players.length, 3);
assert.ok(r.body.players.every(p => p.level === 5));
const id = Object.fromEntries(r.body.players.map(p => [p.name, p.id]));
const [a, b, c] = [id.Ana, id.Bruno, id['<b>x</b>']];

r = await call('POST', code, { action: 'draw', teams: [[a, 999], [b, c]] });
assert.equal(r.body.draws.length, 1);
assert.deepEqual(r.body.draws[0].teams.map(t => t.length), [1, 2]); // id 999 descartado

r = await call('POST', code, { action: 'remove', id: a });
assert.equal(r.body.players.length, 2);
assert.equal(r.body.draws[0].teams[0][0].name, 'Ana'); // histórico mantém o nome

r = await call('POST', code, { action: 'swap', draw: r.body.draws[0].id, a, b: c });
assert.deepEqual(r.body.draws[0].teams.map(t => t.map(p => p.name)), [['<b>x</b>'], ['Bruno', 'Ana']]);
assert.equal((await call('POST', code, { action: 'swap', draw: 9999, a, b: c })).status, 404);

r = await call('POST', code, { action: 'draw', teams: [[b], [c]] });
assert.equal(r.body.draws.length, 2);
r = await call('POST', code, { action: 'deleteDraw', id: r.body.draws[0].id });
assert.equal(r.body.draws.length, 1);
assert.equal(r.body.draws[0].teams[1][1].name, 'Ana'); // sobrou o anterior

assert.equal((await call('GET', 'ZZZZ9')).status, 404);
assert.equal((await call('GET', 'abc')).status, 400);

// 31 dias sem sorteio: grupo, jogadores e sorteios somem
const db = createClient({ url: 'file:' + file });
const old = Date.now() - 31 * 864e5;
await db.execute({ sql: 'UPDATE groups SET last_draw_at = ?', args: [old] });
await db.execute({ sql: 'UPDATE draws SET created_at = ?', args: [old] });
assert.equal((await call('GET', code)).status, 404);
for (const t of ['groups', 'players', 'draws']) assert.equal((await db.execute(`SELECT count(*) n FROM ${t}`)).rows[0].n, 0, t);

db.close();
rmSync(file, { force: true });
console.log('ok');
