import { createClient } from '@libsql/client';
import { randomInt } from 'node:crypto';

// Local: arquivo local.db. Vercel: Turso (SQLite hospedado), via env.
const db = createClient({
  url: process.env.TURSO_DATABASE_URL || 'file:local.db',
  authToken: process.env.TURSO_AUTH_TOKEN,
});

const TTL = 30 * 864e5;
const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sem 0/O/1/I pra não confundir
const MAX_PLAYERS = 80;

let ready;
const init = () => (ready ??= db.batch([
  `CREATE TABLE IF NOT EXISTS groups (code TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL, last_draw_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS players (id INTEGER PRIMARY KEY AUTOINCREMENT, group_code TEXT NOT NULL, name TEXT NOT NULL, level INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS draws (id INTEGER PRIMARY KEY AUTOINCREMENT, group_code TEXT NOT NULL, created_at INTEGER NOT NULL, teams TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS players_group ON players(group_code)`,
  `CREATE INDEX IF NOT EXISTS draws_group ON draws(group_code, created_at)`,
], 'write').catch(e => { ready = null; throw e; }));

// ponytail: limpeza roda em toda requisição (sem cron). Ok pra poucos grupos; vira cron da Vercel se crescer.
const cleanup = () => {
  const cut = Date.now() - TTL;
  return db.batch([
    { sql: 'DELETE FROM groups WHERE last_draw_at < ?', args: [cut] },
    'DELETE FROM players WHERE group_code NOT IN (SELECT code FROM groups)',
    { sql: 'DELETE FROM draws WHERE created_at < ? OR group_code NOT IN (SELECT code FROM groups)', args: [cut] },
  ], 'write');
};

export const newCode = () => {
  for (;;) {
    const c = Array.from({ length: 5 }, () => ABC[randomInt(ABC.length)]).join('');
    if (/[A-Z]/.test(c) && /\d/.test(c)) return c; // sempre letra e número
  }
};

const clean = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const lvl = n => Math.min(5, Math.max(1, Math.round(Number(n)) || 3));

async function load(code) {
  const [g, p, d] = (await db.batch([
    { sql: 'SELECT name, last_draw_at FROM groups WHERE code = ?', args: [code] },
    { sql: 'SELECT id, name, level FROM players WHERE group_code = ? ORDER BY id DESC', args: [code] },
    { sql: 'SELECT id, created_at, teams FROM draws WHERE group_code = ? ORDER BY id DESC LIMIT 40', args: [code] },
  ], 'read')).map(r => r.rows);
  if (!g.length) return null;
  return {
    code,
    name: g[0].name,
    expiresAt: Number(g[0].last_draw_at) + TTL,
    players: p.map(r => ({ id: Number(r.id), name: r.name, level: Number(r.level) })),
    draws: d.map(r => ({ id: Number(r.id), at: Number(r.created_at), teams: JSON.parse(r.teams) })),
  };
}

export default async function handler(req, res) {
  try {
    await init();
    await cleanup();
    const code = String(req.query.code || '').toUpperCase();
    const b = (req.body && typeof req.body === 'object') ? req.body : {};
    const now = Date.now();

    if (req.method === 'POST' && !code) {
      const name = clean(b.name, 40);
      if (!name) return res.status(400).json({ error: 'Dá um nome pro grupo.' });
      for (let i = 0; i < 10; i++) {
        const c = newCode();
        const r = await db.execute({ sql: 'INSERT OR IGNORE INTO groups (code, name, created_at, last_draw_at) VALUES (?, ?, ?, ?)', args: [c, name, now, now] });
        if (r.rowsAffected) return res.status(201).json(await load(c));
      }
      throw new Error('sem código livre');
    }

    if (!/^[A-Z0-9]{5}$/.test(code)) return res.status(400).json({ error: 'O código tem 5 letras/números.' });
    let g = await load(code);
    if (!g) return res.status(404).json({ error: 'Não achei esse grupo. Confere o código, ou ele pode ter expirado.' });
    if (req.method === 'GET') return res.json(g);
    if (req.method !== 'POST') return res.status(405).json({ error: 'Método não suportado.' });

    const id = Number(b.id);
    switch (b.action) {
      case 'add': {
        const names = (Array.isArray(b.names) ? b.names : []).map(n => clean(n, 30)).filter(Boolean)
          .slice(0, Math.max(0, MAX_PLAYERS - g.players.length));
        if (!names.length) return res.status(400).json({ error: g.players.length >= MAX_PLAYERS ? 'Lista cheia.' : 'Escreve um nome.' });
        await db.batch(names.map(n => ({ sql: 'INSERT INTO players (group_code, name, level) VALUES (?, ?, ?)', args: [code, n, lvl(b.level)] })), 'write');
        break;
      }
      case 'remove':
        await db.execute({ sql: 'DELETE FROM players WHERE id = ? AND group_code = ?', args: [id, code] });
        break;
      case 'level':
        await db.execute({ sql: 'UPDATE players SET level = ? WHERE id = ? AND group_code = ?', args: [lvl(b.level), id, code] });
        break;
      case 'draw': {
        // O cliente manda só ids; o snapshot (nome/nível) sai do banco.
        const byId = new Map(g.players.map(p => [p.id, p]));
        const teams = (Array.isArray(b.teams) ? b.teams : []).slice(0, 8)
          .map(t => (Array.isArray(t) ? t : []).map(i => byId.get(Number(i))).filter(Boolean))
          .filter(t => t.length);
        if (teams.length < 2) return res.status(400).json({ error: 'Precisa de pelo menos 2 times.' });
        await db.batch([
          { sql: 'INSERT INTO draws (group_code, created_at, teams) VALUES (?, ?, ?)', args: [code, now, JSON.stringify(teams)] },
          { sql: 'UPDATE groups SET last_draw_at = ? WHERE code = ?', args: [now, code] },
        ], 'write');
        break;
      }
      case 'deleteDraw':
        await db.execute({ sql: 'DELETE FROM draws WHERE id = ? AND group_code = ?', args: [id, code] });
        break;
      case 'swap': {
        const r = await db.execute({ sql: 'SELECT teams FROM draws WHERE id = ? AND group_code = ?', args: [Number(b.draw), code] });
        if (!r.rows.length) return res.status(404).json({ error: 'Esse sorteio não existe mais.' });
        const teams = JSON.parse(r.rows[0].teams);
        const at = pid => { for (const t of teams) { const j = t.findIndex(p => p.id === pid); if (j >= 0) return [t, j]; } };
        const x = at(Number(b.a)), y = at(Number(b.b));
        if (!x || !y) return res.status(400).json({ error: 'Esse jogador não está no sorteio.' });
        [x[0][x[1]], y[0][y[1]]] = [y[0][y[1]], x[0][x[1]]];
        await db.execute({ sql: 'UPDATE draws SET teams = ? WHERE id = ?', args: [JSON.stringify(teams), Number(b.draw)] });
        break;
      }
      default:
        return res.status(400).json({ error: 'Ação inválida.' });
    }
    g = await load(code);
    res.json(g);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Deu ruim no servidor. Tenta de novo.' });
  }
}
