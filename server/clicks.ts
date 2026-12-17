import { randomUUID } from 'node:crypto';
import type express from 'express';
import { kbc, runQuery } from './kbcQuery.ts';
import { PARTS, T, invalidatePlatform, type Cast } from './platform.ts';

/** States a rep can click (same as the artifact). */
export const CLICK_STATES = ['ceka', 'rozpracovano', 'odbaveno_tel', 'odbaveno_mail', 'neodpovidajici', 'duplicita', 'nerelevantni', 'nejde'] as const;

export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/**
 * Who clicks: the e-mail Okta verified, from the app user token (kbc.server.currentUser),
 * else the apps-proxy header x-kbc-user-email. X-Forwarded-* headers are never trusted.
 * Local dev (KBC_APP_MODE=dev) may set DEV_USER_EMAIL.
 */
export function whoIs(req: express.Request): string | null {
  const fromToken = kbc.server.currentUser()?.email;
  if (fromToken) return fromToken.toLowerCase();
  const header = req.header('x-kbc-user-email');
  if (header) return header.trim().toLowerCase();
  if (process.env.KBC_APP_MODE === 'dev' && process.env.DEV_USER_EMAIL) return process.env.DEV_USER_EMAIL.toLowerCase();
  return null;
}

const q = (v: string | null) => (v == null ? 'NULL' : `'${v.replace(/'/g, "''")}'`);
const ID = /^[A-Za-z0-9_.:-]{1,64}$/;

function parseTarget(body: unknown): { cast: Cast; id: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const cast = String(b.cast ?? '') as Cast;
  const id = String(b.polozkaId ?? '');
  if (!PARTS.includes(cast)) throw new HttpError(400, `neznámá část: ${cast}`);
  if (!ID.test(id)) throw new HttpError(400, 'chybí nebo je neplatné polozkaId');
  return { cast, id };
}

/** Name for display: "jan.novak@team.blue" -> "Jan Novak" (obchodnici table wins when it has the person). */
const nameOf = (email: string) =>
  email
    .split('@')[0]
    .split(/[._-]+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');

/** POST /api/prospekt/stav {cast, polozkaId, stav, predtim?, poznamka?} – stores one click. */
export async function postStav(req: express.Request, res: express.Response) {
  const email = whoIs(req);
  if (!email) throw new HttpError(401, 'nevím, kdo kliká – appka musí být za přihlášením přes Oktu');
  const { cast, id } = parseTarget(req.body);
  const b = req.body as Record<string, unknown>;
  const stav = String(b.stav ?? '');
  if (!(CLICK_STATES as readonly string[]).includes(stav)) throw new HttpError(400, `neznámý stav: ${stav}`);
  const predtim = b.predtim == null ? null : String(b.predtim).slice(0, 40);
  const note = b.poznamka == null ? '' : String(b.poznamka).trim().slice(0, 4000);
  if (stav === 'nejde' && !note) throw new HttpError(400, 'u stavu „nejde“ je poznámka povinná');

  const at = new Date().toISOString();
  const eventId = randomUUID();
  await runQuery(
    `INSERT INTO ${T.udalosti} ("event_id","cast","polozka_id","stav","predtim","obchodnik","kdo_email","kdo_jmeno","at","zdroj")
     VALUES (${q(eventId)},${q(cast)},${q(id)},${q(stav)},${q(predtim)},NULL,${q(email)},${q(nameOf(email))},${q(at)},'app')`,
  );
  if (note) await insertNote(cast, id, note, email, at);
  invalidatePlatform();
  res.json({ ok: true, eventId, at, kdo: email });
}

/** POST /api/prospekt/poznamka {cast, polozkaId, text} – stores one note. */
export async function postPoznamka(req: express.Request, res: express.Response) {
  const email = whoIs(req);
  if (!email) throw new HttpError(401, 'nevím, kdo píše – appka musí být za přihlášením přes Oktu');
  const { cast, id } = parseTarget(req.body);
  const text = String((req.body as Record<string, unknown>).text ?? '').trim().slice(0, 4000);
  if (!text) throw new HttpError(400, 'prázdná poznámka');
  const at = new Date().toISOString();
  await insertNote(cast, id, text, email, at);
  invalidatePlatform();
  res.json({ ok: true, at, kdo: email });
}

async function insertNote(cast: Cast, id: string, text: string, email: string, at: string) {
  await runQuery(
    `INSERT INTO ${T.poznamky} ("poznamka_id","cast","polozka_id","text","kdo_email","kdo_jmeno","at","zdroj")
     VALUES (${q(randomUUID())},${q(cast)},${q(id)},${q(text)},${q(email)},${q(nameOf(email))},${q(at)},'app')`,
  );
}
