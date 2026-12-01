'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const aiAssistant = require('.');
const wiki = require('./wiki');
const { createKeyStore } = require('./envkey');

const KEY = 'sk-ant-' + 'test'.repeat(8); // fausse clé
const tempEnv = (content) => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'env-')), '.env');
  if (content !== undefined) fs.writeFileSync(file, content);
  return file;
};

/** Faux SDK : rejoue des réponses préparées et mémorise les requêtes. */
function fakeSdk(responses, requests = []) {
  class Fake {
    constructor() {
      this.beta = { messages: { create: async (p) => {
        requests.push(JSON.parse(JSON.stringify(p)));
        const next = responses.shift();
        if (next instanceof Error) throw next;
        return next;
      } } };
    }
  }
  Fake.AuthenticationError = class extends Error {};
  Fake.RateLimitError = class extends Error {};
  Fake.APIError = class extends Error {};
  return Fake;
}
const say = (text) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text }] });
const use = (calls, stop = 'tool_use') => ({ stop_reason: stop, content: calls.map(([id, name, input]) => ({ type: 'tool_use', id, name, input })) });
const readWiki = ['w', 'lire_page_wiki', { chemin: 'llms.txt', debut: 0 }];
const detail = ['d', 'detail_objet', { nom: 'PGMA' }];

async function withServer(options, fn) {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  // Jamais le vrai .env ni le vrai environnement
  aiAssistant(app, { envFile: tempEnv(), env: {}, reporter: { available: () => false }, ...options });
  const server = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (url, body, headers = {}) => {
    const r = await fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  try { await fn(post); } finally { server.close(); }
}
const withKey = (options, fn) => withServer({ env: { ANTHROPIC_API_KEY: KEY }, ...options }, fn);

test('.env : seule la ligne de la clé change, et la clé n\'est jamais renvoyée', async () => {
  const envFile = tempEnv('IBMI_HOST=exemple\n# commentaire\nANTHROPIC_API_KEY=ancienne\nPORT=3000\n');
  const env = {};
  await withServer({ sdk: fakeSdk([]), envFile, env }, async (post) => {
    const saved = await post('/api/ai/key', { apiKey: KEY });
    assert.ok(saved.body.hasKey);
    assert.ok(!JSON.stringify(saved.body).includes(KEY));
    assert.strictEqual(fs.readFileSync(envFile, 'utf8'), `IBMI_HOST=exemple\n# commentaire\nPORT=3000\nANTHROPIC_API_KEY=${KEY}\n`);
    assert.strictEqual(env.ANTHROPIC_API_KEY, KEY);
    assert.strictEqual((await post('/api/ai/key', { apiKey: '' })).body.hasKey, false);
    assert.strictEqual(fs.readFileSync(envFile, 'utf8'), 'IBMI_HOST=exemple\n# commentaire\nPORT=3000\n');
  });
});

test('.env : une clé piégée par un saut de ligne est refusée ; le fichier est créé au besoin', async () => {
  const envFile = tempEnv();
  await withServer({ sdk: fakeSdk([]), envFile }, async (post) => {
    assert.strictEqual((await post('/api/ai/key', { apiKey: KEY + '\nIBMI_HOST=pirate' })).status, 400);
    assert.ok(!fs.existsSync(envFile));
    await post('/api/ai/key', { apiKey: KEY });
    assert.strictEqual(createKeyStore({ file: envFile, env: {} }).valid(KEY), true);
    assert.strictEqual(fs.readFileSync(envFile, 'utf8'), `ANTHROPIC_API_KEY=${KEY}\n`);
  });
});

test('outils mixtes : le wiki est lu ici, le scan par la page, tous les résultats dans un message', async () => {
  const requests = [];
  const sdk = fakeSdk([use([readWiki, detail]), say('Réponse')], requests);
  await withKey({ sdk, readPage: async () => 'CARTE' }, async (post) => {
    const first = await post('/api/ai/chat', { question: 'Q ?' });
    assert.strictEqual(first.body.done, false);
    assert.deepStrictEqual(first.body.toolCalls.map((c) => c.name), ['detail_objet']);
    const second = await post('/api/ai/chat', { conversationId: first.body.conversationId, toolResults: [{ id: 'd', content: '{"nom":"PGMA"}' }] });
    assert.strictEqual(second.body.answer, 'Réponse');
    assert.strictEqual(requests[0].model, 'claude-opus-5-5');
    assert.deepStrictEqual(requests[1].messages.at(-1).content.map((r) => [r.tool_use_id, r.content]),
      [['w', 'CARTE'], ['d', '{"nom":"PGMA"}']]);
  });
});

test('une question interrompue ou en erreur ne casse pas la suivante', async () => {
  const requests = [];
  const sdk = fakeSdk([say('un'), use([detail]), say('deux'), new Error('panne'), say('trois')], requests);
  await withKey({ sdk }, async (post) => {
    const id = (await post('/api/ai/chat', { question: 'A' })).body.conversationId;
    await post('/api/ai/chat', { conversationId: id, question: 'abandonnée pendant un outil' });
    await post('/api/ai/chat', { conversationId: id, question: 'C' });
    assert.deepStrictEqual(requests[2].messages.map((m) => m.role), ['user', 'assistant', 'user']);
    assert.strictEqual(requests[2].messages[2].content, 'C');
    assert.strictEqual((await post('/api/ai/chat', { conversationId: id, question: 'D' })).status, 502);
    await post('/api/ai/chat', { conversationId: id, question: 'E' });
    assert.strictEqual(requests[4].messages.length, 5);
  });
});

test('un appel d\'outil coupé ou refusé n\'est pas exécuté', async () => {
  for (const stop of ['max_tokens', 'refusal']) {
    let read = false;
    await withKey({ sdk: fakeSdk([use([readWiki], stop)]), readPage: async () => { read = true; return ''; } }, async (post) => {
      assert.ok((await post('/api/ai/chat', { question: 'Q' })).status >= 400);
      assert.strictEqual(read, false);
    });
  }
});

test('sans clé, et depuis un autre site, rien ne part', async () => {
  await withServer({ sdk: fakeSdk([]) }, async (post) => {
    const r = await post('/api/ai/chat', { question: 'Q' });
    assert.deepStrictEqual([r.status, r.body.code], [401, 'AI_NO_KEY']);
    assert.strictEqual((await post('/api/ai/key', { apiKey: KEY }, { Origin: 'https://exemple.test' })).status, 403);
  });
});

test('lecture limitée aux pages texte du wiki', async () => {
  const urls = [];
  const fetchFn = async (u) => { urls.push(u); return { ok: true, text: async () => 'x' }; };
  await wiki.readPage({ chemin: 'docs/formation/06-rpg-iii.md', debut: 0 }, fetchFn);
  for (const chemin of ['https://exemple.test/a.md', 'docs/../../x.md', '../secret.md', '.env', 'docs/a.exe']) {
    await assert.rejects(wiki.readPage({ chemin, debut: 0 }, fetchFn), /refusé/);
  }
  assert.deepStrictEqual(urls, ['https://raw.githubusercontent.com/dylan-bialade/wiki-ibm/main/docs/formation/06-rpg-iii.md']);
});
