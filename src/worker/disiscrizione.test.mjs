import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leggiLinkNovita } from '../lib/novita-email.mjs';
import { emailDelGettone, gettoneEmail, linkDisiscrizione } from './disiscrizione.mjs';

const ENV = { TARGET: 'dev', SUPABASE_SECRET_KEY_DEV: 'segreto' };

test('a signed link gives back its email, through the page that reads it', async () => {
  const link = await linkDisiscrizione(' Zoë+1@Example.com ', ENV);
  assert.equal(link, await linkDisiscrizione('zoë+1@example.com', ENV), 'the same every time');
  assert.equal(await emailDelGettone(leggiLinkNovita(link), 'segreto'), 'zoë+1@example.com');
});

test('a changed email, a changed signature or another key is refused', async () => {
  const [email, firma] = (await gettoneEmail('a@example.com', 'segreto')).split('.');
  const [altra] = (await gettoneEmail('b@example.com', 'segreto')).split('.');
  for (const g of [`${altra}.${firma}`, `${email}.${'A'.repeat(43)}`, email, '', null, `%.${firma}`]) assert.equal(await emailDelGettone(g, 'segreto'), null);
  assert.equal(await emailDelGettone(`${email}.${firma}`, 'altro'), null);
});

test('without the key the link leads to the profile', async () => {
  assert.equal(await linkDisiscrizione('a@example.com', { TARGET: 'prod' }), 'https://marinaesempio.com/accedi/');
});
