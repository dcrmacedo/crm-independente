// Teste de contrato: cada chamada db.rpc('nome', { ... }) do frontend precisa existir nas migrations como função
// pública, com os mesmos nomes de parâmetro, e todo parâmetro obrigatório precisa ser enviado. Assim, uma troca de
// nome ou de assinatura no banco quebra aqui, antes de chegar à tela. Lê as migrations na ordem de aplicação;
// vale a última definição de cada função (como o create or replace faz no banco).
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS = resolve(here, '../../../supabase/migrations');
const SRC = resolve(here, '..');

interface Param { name: string; required: boolean }

function loadFunctions(): Map<string, Param[]> {
  const fns = new Map<string, Param[]>();
  const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort();
  const re = /create\s+or\s+replace\s+function\s+public\.(\w+)\s*\(([\s\S]*?)\)\s*returns/gi;
  for (const f of files) {
    const sql = readFileSync(join(MIGRATIONS, f), 'utf8');
    for (const m of sql.matchAll(re)) {
      const params: Param[] = [];
      for (const raw of m[2].split(',')) {
        const seg = raw.trim();
        if (!seg) continue;
        const name = seg.split(/\s+/)[0];
        params.push({ name, required: !/\sdefault\s/i.test(seg) });
      }
      fns.set(m[1], params);
    }
  }
  return fns;
}

function listSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listSourceFiles(p));
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.ts$/.test(entry.name)) out.push(p);
  }
  return out;
}

interface Call { file: string; fn: string; keys: string[]; spread: boolean }

function extractCalls(): Call[] {
  const calls: Call[] = [];
  for (const file of listSourceFiles(SRC)) {
    const text = readFileSync(file, 'utf8');
    const re = /\.rpc\(\s*'(\w+)'\s*(?:,\s*(\{)|\s*\))/g;
    for (const m of text.matchAll(re)) {
      if (!m[2]) {
        calls.push({ file, fn: m[1], keys: [], spread: false });
        continue;
      }
      // Lê o objeto literal por balanceamento de chaves.
      let depth = 0;
      let end = -1;
      for (let i = m.index! + m[0].length - 1; i < text.length; i++) {
        if (text[i] === '{') depth++;
        else if (text[i] === '}') {
          depth--;
          if (depth === 0) { end = i; break; }
        }
      }
      const body = text.slice(m.index! + m[0].length - 1, end + 1);
      const spread = /\.\.\./.test(body);
      const keys = [...body.matchAll(/(?:^|[{,\s])(p_\w+)\s*:/g)].map((k) => k[1]);
      calls.push({ file, fn: m[1], keys, spread });
    }
  }
  return calls;
}

describe('contrato das chamadas RPC do frontend', () => {
  const fns = loadFunctions();
  const calls = extractCalls();

  it('encontra as migrations e as chamadas RPC (sanidade da extração)', () => {
    expect(existsSync(MIGRATIONS)).toBe(true);
    expect(fns.size).toBeGreaterThan(40);
    expect(calls.length).toBeGreaterThan(30);
  });

  it('toda função chamada existe no banco como função pública', () => {
    const missing = calls.filter((c) => !fns.has(c.fn)).map((c) => `${c.fn} (${c.file.split('/src/')[1]})`);
    expect(missing).toEqual([]);
  });

  it('todo parâmetro enviado existe na assinatura da função', () => {
    const problems: string[] = [];
    for (const c of calls) {
      const sig = fns.get(c.fn);
      if (!sig) continue;
      const names = new Set(sig.map((p) => p.name));
      for (const k of c.keys) {
        if (!names.has(k)) problems.push(`${c.fn}: ${k} não existe (${c.file.split('/src/')[1]})`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('todo parâmetro obrigatório é enviado (quando não há espalhamento)', () => {
    const problems: string[] = [];
    for (const c of calls) {
      if (c.spread) continue;
      const sig = fns.get(c.fn);
      if (!sig) continue;
      for (const p of sig) {
        if (p.required && !c.keys.includes(p.name)) {
          problems.push(`${c.fn}: falta ${p.name} (${c.file.split('/src/')[1]})`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('a extração reconhece chamadas com espalhamento e as trata à parte', () => {
    expect(calls.some((c) => c.spread)).toBe(true);
  });
});
