# Racha · sorteio de times

HTML/JS puro em `public/`, uma função da Vercel em `api/group.js` e SQLite.

## Rodar local

```
npm install
npm run dev     # http://localhost:3000, salva em local.db
npm test
```

## Subir na Vercel

O disco da Vercel é apagado a cada deploy, então um arquivo `.db` não dura lá.
Em produção o banco fica no [Turso](https://turso.tech) (SQLite hospedado, plano grátis):

```
turso db create racha
turso db show racha --url        # -> TURSO_DATABASE_URL
turso db tokens create racha     # -> TURSO_AUTH_TOKEN
```

Coloque essas duas variáveis em *Project → Settings → Environment Variables* na Vercel e faça o deploy.
As tabelas são criadas sozinhas na primeira requisição.

## Regras

- Grupo tem nome e um código de 5 caracteres (letras e números). Quem tem o código (ou o link `/?g=CÓDIGO`) entra.
- Cada sorteio fica guardado 30 dias.
- Grupo sem nenhum sorteio por 30 dias é apagado junto com os jogadores. A limpeza roda a cada requisição, sem cron.
