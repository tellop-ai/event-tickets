/**
 * The Event Tickets page drawn by React itself, on the server, from the real
 * components and the real word files, in English and in Turkish.
 *
 * Held here:
 *  - the first page before publishing: the marker Tellop looks for, what the
 *    app is and what it shows about Stellar, "How it works", an example event
 *    and two example tickets marked as examples, and what goes into each of
 *    the five values, with the test money's address for copying;
 *  - that address comes from the kit's own constant: it is typed into none of
 *    the app's own files;
 *  - a published contract's first paint only says that it is reading;
 *  - "Buy a ticket" in each state: inside Tellop's preview (the kit's hint,
 *    no button), no wallet connected, no test XLM yet, sold out, the most
 *    tickets for one wallet, too little test XLM, and ready;
 *  - "My tickets" in each state, a ticket's give form, the door, the collected
 *    test XLM, a cleared test network and a reading that failed;
 *  - the small pieces those are drawn from: the poster while the event is
 *    read, the outline of a ticket that is not there yet, and the line that
 *    says how something ended;
 *  - each press of the wallet card reaches its own work with the wallet's own
 *    address (the card's drawing is pressed here, without a browser);
 *  - the working part as a whole in each state it is handed: which parts are
 *    drawn, that only the organizer's wallet sees the door, and their order;
 *  - every control is a kit piece, no bare message reaches the page, no link
 *    to Stellar Expert is drawn on a first paint, and nothing is written to
 *    the console or asked of the network while the server draws any of it
 *    (what the browser asks as the page opens, and after each change, is held
 *    by `tests/tickets-desk.test.mjs`, which runs those readings);
 *  - every one of the app's own words is used by a file, and none of them is
 *    a word the store keeps off a person's screen.
 *
 * The `.tsx` and `.jsx` files are turned into plain JavaScript with Next's
 * own compiler, as `tests/chart.test.mjs` does.
 *
 * The first page takes the project's language and the contract's record from
 * the project itself. Tellop changes both on a person's Mac (the language may
 * be Turkish; the record appears when they publish), so this file sets both:
 * it names the language through {@link inLanguage}, and it draws the page
 * from a folder of its own in the system's temporary folder, with no record
 * and then with one.
 */

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { BENEFICIARY, CONTRACT_ID, FRIEND, WALLET, captureConsole, installFakeNetwork } from './fixtures/stellar/fake-network.mjs';

const require = createRequire(import.meta.url);
const root = new URL('../', import.meta.url);
const swc = require('next/dist/build/swc/index.js');
await swc.loadBindings();

/** The project's language as the word lookup reads it, in this file only: the one {@link inLanguage} names, English otherwise. */
const NAMED_LANGUAGE = `data:text/javascript,${encodeURIComponent(
  `export { readWords } from ${JSON.stringify(new URL('../lib/i18n/language.node.js', import.meta.url).href)};
   export function readLanguage() { return JSON.stringify({ language: globalThis.eventTicketsTestLanguage ?? 'en' }); }`,
)}`;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '#project-language') return { url: NAMED_LANGUAGE, shortCircuit: true };
    // `@/` is the app's own folder; the kit's pieces are `.jsx`, its plain modules `.js`.
    if (specifier.startsWith('@/')) {
      for (const ending of ['.jsx', '.js']) {
        const candidate = new URL(`${specifier.slice(2)}${ending}`, root);
        if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    const typed = url.endsWith('.tsx');
    if (!typed && !url.endsWith('.jsx')) return nextLoad(url, context);
    const { code } = swc.transformSync(readFileSync(fileURLToPath(url), 'utf8'), {
      filename: fileURLToPath(url),
      jsc: {
        parser: typed ? { syntax: 'typescript', tsx: true } : { syntax: 'ecmascript', jsx: true },
        transform: { react: { runtime: 'automatic' } },
        target: 'es2022',
      },
      module: { type: 'es6' },
    });
    return { format: 'module', source: code, shortCircuit: true };
  },
});

const { createElement } = await import('react');
const { renderToString } = await import('react-dom/server');
const { default: Page } = await import('../app/page.tsx');
const { BuyPart, EventCleared, EventProblem, TicketsArea, TicketsAreaView } = await import('../app/tickets-area.tsx');
const { deskStart } = await import('../app/tickets-desk.ts');
const { MyTickets, OwnTicket } = await import('../app/tickets-mine.tsx');
const { Collected, Door, OrganizerParts } = await import('../app/tickets-owner.tsx');
const { NoticeLine } = await import('../app/notice-line.tsx');
const { EmptyStub, EventPoster, HowItWorks, PosterReading, PublishGuide, TicketStub, nameSize } = await import('../app/tickets-parts.tsx');
const { WalletCardView } = await import('../app/wallet-card.tsx');
const { problemWords } = await import('../app/stellar-problems.ts');
const { MESSAGES, getLocale, t } = await import('../lib/i18n/index.js');
const { TEST_MONEY_CONTRACT } = await import('../lib/stellar/deployment.ts');
const { STROOPS_PER_UNIT } = await import('../lib/stellar/network.ts');

const LANGUAGES = ['en', 'tr'];
const XLM = STROOPS_PER_UNIT;
const ME = WALLET.publicKey();
const MY_FRIEND = FRIEND.publicKey();
const ORGANIZER = BENEFICIARY.publicKey();
const NOTHING = () => {};
const NO_TICKETS = async () => null;

/** Runs `work` with the project's language named as `locale`. */
async function inLanguage(locale, work) {
  globalThis.eventTicketsTestLanguage = locale;
  try {
    return await work();
  } finally {
    delete globalThis.eventTicketsTestLanguage;
  }
}

/** Folders of this file's own, in the system's temporary folder: removed when the file ends. */
const folders = [];
const startedIn = process.cwd();
after(() => {
  process.chdir(startedIn);
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

/** A project folder with no contract record, or with the record Tellop writes when the contract is published. */
function projectFolder(published) {
  const folder = mkdtempSync(path.join(tmpdir(), 'event-tickets-page-'));
  folders.push(folder);
  if (published) {
    mkdirSync(path.join(folder, 'stellar', 'contracts'), { recursive: true });
    const record = { contractId: CONTRACT_ID, publishedAt: '2026-10-23T09:41:07.512Z', wasmSha256: 'ab'.repeat(32), checked: false };
    writeFileSync(path.join(folder, 'stellar', 'contracts', 'tickets.json'), `${JSON.stringify(record, null, 2)}\n`);
  }
  return folder;
}

/** The first page as the server draws it for a project in `folder`, in `locale`. */
async function firstPage(folder, locale) {
  process.chdir(folder);
  try {
    return await inLanguage(locale, async () => draw(await Page()));
  } finally {
    process.chdir(startedIn);
  }
}

/** Draws `element` with the network and the console watched: neither may be touched. */
function draw(element) {
  const network = installFakeNetwork();
  const quiet = captureConsole();
  try {
    return renderToString(element);
  } finally {
    quiet.restore();
    network.restore();
    assert.deepEqual(quiet.seen, [], 'something was written to the console');
    assert.deepEqual(network.requests, [], 'the network was asked something');
  }
}

/** The words of a drawn page: its tags and entities taken out. */
function wordsOf(html) {
  return html
    .replace(/<!--.*?-->/g, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#x27;/g, '\'')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');
}

/** Whether the page shows the words of `key` (with `values` filled in). */
function shows(html, key, locale, values) {
  return wordsOf(html).includes(wordsOf(t(key, locale, values)));
}

/** Message keys that reached the page as they are. */
function bareKeys(html) {
  return Object.keys(MESSAGES.en).filter((key) => html.includes(key));
}

/** The buttons of a drawn page: each one's words, whether it rests, and whether it is the kit's piece. */
function buttonsOf(html) {
  return [...html.matchAll(/<button\b([^>]*)>(.*?)<\/button>/gs)].map((match) => ({
    words: wordsOf(match[2]).trim(),
    rests: /\sdisabled(=|\s|$)/.test(match[1]),
    kit: /data-slot="button"/.test(match[1]),
  }));
}

/** The one button with the words of `key`, or `undefined`. */
function button(html, key, locale) {
  return buttonsOf(html).find((one) => one.words === t(key, locale));
}

/** What every drawing must hold: no bare message, only the kit's buttons, no plain field, no link to Stellar Expert. */
function assertClean(html, label) {
  assert.deepEqual(bareKeys(html), [], `${label}: a message key reached the page`);
  assert.deepEqual(buttonsOf(html).filter((one) => !one.kit), [], `${label}: a button that is not the kit's`);
  for (const tag of html.matchAll(/<input\b[^>]*>/g)) assert.match(tag[0], /data-slot="input"/, `${label}: a field that is not the kit's`);
  assert.ok(!html.includes('stellar.expert'), `${label}: a link to Stellar Expert on a first paint`);
  assert.ok(!/\{[a-z]+\}/i.test(wordsOf(html)), `${label}: a value was left unfilled`);
}

/** An event as the contract gives it: 5 test XLM a ticket, 63 of 100 sold, 315 test XLM collected. */
function eventWith(change = {}) {
  return {
    name: 'Violet Night Live',
    owner: ORGANIZER,
    moneyContract: CONTRACT_ID,
    price: 5n * XLM,
    ticketCount: 100,
    sold: 63,
    used: 12,
    left: 37,
    moneyWaiting: 315n * XLM,
    mostPerWallet: 4,
    ...change,
  };
}

const connected = (testMoney, address = ME) => ({ kind: 'connected', address, testMoney });
const holding = (...tickets) => ({ kind: 'read', tickets: tickets.map(([number, used]) => ({ number, holder: ME, used })) });

test('the language this file names is the one the page reads, whatever the project’s own file holds', async () => {
  assert.equal(getLocale(), 'en');
  assert.equal(await inLanguage('tr', () => getLocale()), 'tr');
  assert.equal(getLocale(), 'en');
});

test('before publishing, the first page says what the app is, shows an example and says what to fill in', async () => {
  const folder = projectFolder(false);
  for (const locale of LANGUAGES) {
    const html = await firstPage(folder, locale);
    // The marker Tellop looks for is on the outermost element.
    assert.match(html, /^<main\b[^>]*data-tellop-app-marker="ok"/);
    // What the app is and that its money is test money, then the example event and its tickets, then what it
    // shows about Stellar and how it works, then what to fill in, then what it is built on: in this order.
    const words = wordsOf(html);
    const order = [
      'app.title',
      'app.tagline',
      'stellar.testNetwork',
      'stellar.testMoneyApp',
      'tickets.exampleEventName',
      'tickets.buyNotPublished',
      'tickets.toPublishGuide',
      'tickets.exampleNote',
      'tickets.exampleTicketsNote',
      'tickets.howTitle',
      'tickets.showsStellar',
      'tickets.how1Title',
      'tickets.how2Title',
      'tickets.how3Title',
      'tickets.how4Title',
      'tickets.notPublishedTitle',
      'tickets.notPublishedIntro',
      'tickets.thenPublish',
      'tickets.builtOn',
    ];
    const places = order.map((key) => words.indexOf(wordsOf(t(key, locale))));
    assert.ok(places.every((place) => place >= 0), `${locale}: ${order.filter((_, at) => places[at] < 0)}`);
    assert.deepEqual(places, [...places].sort((one, other) => one - other), `${locale}: the page is out of order`);
    // The page has one first heading, and it is the app's name.
    assert.deepEqual([...html.matchAll(/<h1\b[^>]*>(.*?)<\/h1>/gs)].map((match) => wordsOf(match[1]).trim()), [t('app.title', locale)]);
    // The rested buy button's reason leads to the part that says how to publish, which carries that name.
    assert.match(html, /<a class="tix-link" href="#before-publishing">/);
    assert.equal((html.match(/id="before-publishing"/g) ?? []).length, 1);
    for (const key of ['tickets.how1', 'tickets.how2', 'tickets.how3', 'tickets.how4']) assert.ok(shows(html, key, locale), key);
    // The example event and its two tickets, marked as examples; its buy button rests and says why.
    for (const key of ['tickets.exampleBadge', 'tickets.exampleEventName', 'tickets.exampleTicketsNote', 'tickets.valid', 'tickets.used', 'tickets.validNote', 'tickets.usedNote', 'tickets.buyNotPublished']) {
      assert.ok(shows(html, key, locale), `${locale} ${key}`);
    }
    assert.ok(words.includes('5 test XLM'));
    assert.equal(button(html, 'tickets.buyAction', locale)?.rests, true);
    assert.equal((html.match(/class="tix-ticket"/g) ?? []).length, 2);
    // What goes into each of the five values, the test money's address for copying, and where to publish.
    for (const key of ['tickets.notPublishedTitle', 'tickets.notPublishedIntro', 'tickets.valueOwner', 'tickets.valueMoney', 'tickets.valuePrice', 'tickets.valueCount', 'tickets.valueName', 'tickets.thenPublish', 'tickets.yourAddressLater']) {
      assert.ok(shows(html, key, locale), `${locale} ${key}`);
    }
    // Each value stands under its own name, spelled as Tellop's Stellar page shows it, in the order of that page.
    assert.deepEqual(
      [...html.matchAll(/<h3 class="tix-value-name">(.*?)<\/h3>/gs)].map((match) => wordsOf(match[1]).trim()),
      ['Owner', 'Money contract', 'Ticket price', 'Ticket count', 'Event name'],
    );
    assert.ok(words.includes(TEST_MONEY_CONTRACT), 'the test money’s address is shown');
    assert.equal(button(html, 'tickets.copyAddress', locale)?.rests, false);
    // The wallet card is the kit's, still looking for the wallet on a first paint; nothing of a published event shows.
    assert.ok(shows(html, 'wallet.title', locale) && shows(html, 'wallet.introStart', locale) && shows(html, 'wallet.checking', locale));
    assert.ok(!shows(html, 'tickets.eventReading', locale) && !shows(html, 'tickets.organizerTitle', locale));
    assertClean(html, `${locale} first page`);
  }
});

test('the test money’s address is shown from the kit’s own constant, and typed into none of the app’s own files', () => {
  const own = [
    ...readdirSync(new URL('../app/', import.meta.url)).filter((name) => /\.(tsx?|jsx?|css)$/.test(name)).map((name) => `app/${name}`),
    'lib/stellar/tickets.ts',
    'lib/i18n/locales/en.json',
    'lib/i18n/locales/tr.json',
  ];
  assert.ok(own.includes('app/page.tsx') && own.includes('app/tickets-parts.tsx'));
  for (const name of own) {
    const text = readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
    assert.ok(!text.includes(TEST_MONEY_CONTRACT), `${name} holds the test money’s address`);
    assert.ok(!/\bC[A-Z2-7]{55}\b/.test(text), `${name} holds a contract’s address`);
  }
  // And the guide draws whatever address it is handed.
  const html = draw(createElement(PublishGuide, { locale: 'en', testMoneyContract: CONTRACT_ID, wallet: { kind: 'checking' } }));
  assert.ok(html.includes(CONTRACT_ID) && !html.includes(TEST_MONEY_CONTRACT));
});

test('once the organizer’s wallet is connected, the guide shows its whole address for copying', () => {
  for (const locale of LANGUAGES) {
    const html = draw(createElement(PublishGuide, { locale, testMoneyContract: TEST_MONEY_CONTRACT, wallet: connected(0n) }));
    assert.ok(html.includes(ME) && shows(html, 'tickets.yourAddress', locale) && !shows(html, 'tickets.yourAddressLater', locale));
    assert.equal(buttonsOf(html).filter((one) => one.words === t('tickets.copyAddress', locale)).length, 2);
    for (const kind of ['preview', 'missing', 'not-connected', 'wrong-network']) {
      const waiting = draw(createElement(PublishGuide, { locale, testMoneyContract: TEST_MONEY_CONTRACT, wallet: { kind } }));
      assert.ok(!waiting.includes(ME) && shows(waiting, 'tickets.yourAddressLater', locale), kind);
    }
    assertClean(html, `${locale} guide`);
  }
});

test('a published contract’s first paint says it is reading, and shows no example', async () => {
  const folder = projectFolder(true);
  for (const locale of LANGUAGES) {
    const html = await firstPage(folder, locale);
    assert.match(html, /^<main\b[^>]*data-tellop-app-marker="ok"/);
    assert.ok(shows(html, 'tickets.eventReading', locale) && shows(html, 'wallet.checking', locale) && shows(html, 'tickets.howTitle', locale));
    // Once published, the working part comes first and "How it works" follows it.
    assert.ok(wordsOf(html).indexOf(wordsOf(t('tickets.eventReading', locale))) < wordsOf(html).indexOf(wordsOf(t('tickets.howTitle', locale))));
    for (const key of ['tickets.exampleBadge', 'tickets.exampleNote', 'tickets.notPublishedTitle', 'tickets.buyNotPublished']) {
      assert.ok(!shows(html, key, locale), `${locale} ${key}`);
    }
    // Until the event is read there is nothing to buy: no buy button is drawn.
    assert.equal(button(html, 'tickets.buyAction', locale), undefined);
    assert.ok(!html.includes(TEST_MONEY_CONTRACT));
    assertClean(html, `${locale} published first paint`);
    // The working part alone, handed the address, draws the same state.
    assert.ok(shows(draw(createElement(TicketsArea, { contractId: CONTRACT_ID, locale, testMoneyContract: TEST_MONEY_CONTRACT })), 'tickets.eventReading', locale));
  }
});

test('the event is drawn with its name, price, tickets left and the most for one wallet', () => {
  for (const locale of LANGUAGES) {
    const html = draw(createElement(EventPoster, { figures: eventWith(), locale }));
    const words = wordsOf(html);
    assert.ok(words.includes('Violet Night Live') && words.includes('5 test XLM'));
    assert.ok(shows(html, 'tickets.left', locale, { left: '37', count: '100' }));
    assert.ok(shows(html, 'tickets.soldAndUsed', locale, { sold: '63', used: '12' }));
    assert.ok(shows(html, 'tickets.oneWalletMost', locale, { most: '4' }));
    assert.ok(!shows(html, 'tickets.exampleBadge', locale), 'a real event is not marked as an example');
    const soldOut = draw(createElement(EventPoster, { figures: eventWith({ sold: 100, left: 0 }), locale }));
    assert.ok(shows(soldOut, 'tickets.soldOut', locale) && !shows(soldOut, 'tickets.left', locale, { left: '0', count: '100' }));
    // "Sold out" is printed with the stamp, once; while a ticket is left the poster carries no stamp.
    assert.equal((soldOut.match(/tix-stamp-strip/g) ?? []).length, 1);
    assert.ok(!html.includes('tix-stamp'), 'a stamp on a poster with tickets left');
    // The figures of a sold-out event still stand: its price and how many were sold and used.
    assert.ok(wordsOf(soldOut).includes('5 test XLM') && shows(soldOut, 'tickets.soldAndUsed', locale, { sold: '100', used: '12' }));
    assertClean(html, `${locale} event`);
    assertClean(soldOut, `${locale} sold-out event`);
  }
});

test('while the event is read the poster keeps its shape, says so once, and shows no figure', () => {
  for (const locale of LANGUAGES) {
    const html = draw(createElement(PosterReading, { locale }));
    // One line says what is happening, as a status; the turning mark beside it says nothing of its own.
    assert.equal((html.match(/role="status"/g) ?? []).length, 1);
    assert.ok(shows(html, 'tickets.eventReading', locale) && shows(html, 'tickets.eventLabel', locale));
    assert.match(html, /<svg[^>]*aria-hidden="true"[^>]*data-slot="spinner"|<svg[^>]*data-slot="spinner"[^>]*aria-hidden="true"/);
    // The quiet blocks are the kit's piece, and the strip of blocks is hidden from a screen reader.
    assert.ok((html.match(/data-slot="skeleton"/g) ?? []).length >= 5);
    assert.match(html, /<div aria-hidden="true" class="tix-poster-stub">/);
    // Nothing is made up while reading: no name, no amount, no count, no button.
    assert.ok(!/\d/.test(wordsOf(html)), wordsOf(html));
    assert.ok(!wordsOf(html).includes('test XLM') && !html.includes('tix-poster-name'));
    assert.deepEqual(buttonsOf(html), []);
    assertClean(html, `${locale} reading poster`);
  }
});

test('a place with no ticket yet is a stub’s outline, and only its words are read out', () => {
  for (const locale of LANGUAGES) {
    const html = draw(createElement(EmptyStub, { locale }, 'WORDS-OF-THE-PLACE'));
    assert.match(html, /^<div class="tix-empty">/);
    // The outline's "No." and its dash are a shape: hidden from a screen reader. The words are not.
    assert.match(html, /<div aria-hidden="true" class="tix-empty-band">/);
    assert.match(html, /<p class="tix-empty-words">WORDS-OF-THE-PLACE<\/p>/);
    assert.ok(shows(html, 'tickets.numberLabel', locale));
    assertClean(html, `${locale} empty stub`);
  }
});

test('a line that says how something ended carries its role, one icon and its own words', () => {
  const kinds = { done: ['tix-done', 'status'], refused: ['tix-alert', 'alert'], flag: ['tix-flag', 'alert'] };
  for (const [kind, [name, role]] of Object.entries(kinds)) {
    const html = draw(createElement(NoticeLine, { kind }, 'WORDS-OF-THE-LINE'));
    assert.ok(html.startsWith(`<div class="tix-note" data-kind="${kind}">`), html);
    assert.ok(html.includes(`<p class="${name}" role="${role}">WORDS-OF-THE-LINE</p>`), html);
    // The icon is beside the words, never inside what is read out, and hidden from a screen reader.
    assert.equal((html.match(/<svg\b/g) ?? []).length, 1);
    assert.match(html, /<svg[^>]*aria-hidden="true"/);
    assert.equal(wordsOf(html).trim(), 'WORDS-OF-THE-LINE');
  }
});

test('the poster sets a longer name smaller, and never changes or cuts the name', () => {
  // The contract takes a name of up to about 40 letters: each length has a size.
  assert.equal(nameSize('Violet Night Live'), 'short');
  assert.equal(nameSize('a'.repeat(18)), 'short');
  assert.equal(nameSize('a'.repeat(19)), 'medium');
  assert.equal(nameSize('a'.repeat(30)), 'medium');
  assert.equal(nameSize('a'.repeat(31)), 'long');
  // A letter counts once whatever it takes to store, and the spaces around a name do not count.
  assert.equal(nameSize('ş'.repeat(18)), 'short');
  assert.equal(nameSize(`  ${'ğ'.repeat(18)}  `), 'short');
  for (const locale of LANGUAGES) {
    for (const name of ['Violet Night Live', 'Mor Gece Konseri: İstanbul', 'The Long Midsummer Night Of Seven Bands', 'Çağrışım ığdır şölen öğün']) {
      const html = draw(createElement(EventPoster, { figures: eventWith({ name }), locale }));
      // The name is drawn once, whole and as it was written, as the poster's heading.
      const heading = /<h2 class="tix-poster-name font-heading" data-size="(short|medium|long)">(.*?)<\/h2>/s.exec(html);
      assert.ok(heading !== null, name);
      assert.equal(heading[1], nameSize(name));
      assert.equal(wordsOf(heading[2]), name);
      assert.equal(wordsOf(html).split(name).length - 1, 1, name);
      assertClean(html, `${locale} poster ${name}`);
    }
  }
});

test('a ticket is drawn as a stub with its number, and is stamped only once it was used', () => {
  for (const locale of LANGUAGES) {
    const valid = draw(createElement(TicketStub, { locale, number: 12, used: false }));
    const used = draw(createElement(TicketStub, { locale, number: 7, used: true }));
    assert.match(valid, /^<li class="tix-ticket" data-used="false">/);
    assert.match(used, /^<li class="tix-ticket" data-used="true">/);
    assert.match(valid, /class="tix-ticket-number">12</);
    assert.match(used, /class="tix-ticket-number">7</);
    // Each says its state in words, and only the used one carries the stamp.
    assert.ok(shows(valid, 'tickets.valid', locale) && !shows(valid, 'tickets.used', locale));
    assert.ok(shows(used, 'tickets.used', locale) && !shows(used, 'tickets.valid', locale));
    assert.ok(!valid.includes('tix-stamp') && used.includes('tix-stamp'));
    assert.equal((used.match(/tix-stamp/g) ?? []).length, 1);
    assertClean(valid, `${locale} valid stub`);
    assertClean(used, `${locale} used stub`);
  }
});

test('“How it works” says what the app shows about Stellar, then its four steps in order', () => {
  for (const locale of LANGUAGES) {
    const html = draw(createElement(HowItWorks, { locale }));
    const words = wordsOf(html);
    const order = ['tickets.howTitle', 'tickets.showsStellar', 'tickets.how1Title', 'tickets.how1', 'tickets.how2Title', 'tickets.how2', 'tickets.how3Title', 'tickets.how3', 'tickets.how4Title', 'tickets.how4'];
    const places = order.map((key) => words.indexOf(wordsOf(t(key, locale))));
    assert.ok(places.every((place) => place >= 0), `${locale}: ${order.filter((_, at) => places[at] < 0)}`);
    assert.deepEqual(places, [...places].sort((one, other) => one - other), locale);
    // The steps are a numbered list of four, and each number is drawn.
    assert.equal((html.match(/<li class="tix-step">/g) ?? []).length, 4);
    assert.deepEqual([...html.matchAll(/class="tix-step-number"[^>]*>(\d+)</g)].map((match) => match[1]), ['1', '2', '3', '4']);
    assertClean(html, `${locale} how it works`);
  }
});

/** The wallet card, drawn in one state. Nothing is pressed here, so no press may reach its work. */
function walletCard(locale, wallet, change = {}) {
  const pressed = [];
  const html = draw(
    createElement(WalletCardView, {
      balance: { kind: 'reading' },
      busy: false,
      connectWait: null,
      fundingOutcome: null,
      fundingProblem: null,
      fundingWait: null,
      locale,
      onConnect: () => pressed.push('connect'),
      onGetTestMoney: () => pressed.push('get'),
      onReadBalance: () => pressed.push('read'),
      wallet,
      ...change,
    }),
  );
  assert.deepEqual(pressed, [], 'a drawing pressed a button');
  return html;
}

test('the wallet card draws each state of the wallet, and each of its buttons rests when it should', () => {
  for (const locale of LANGUAGES) {
    const words = (key) => t(key, locale);
    const onlyButton = (html) => {
      const buttons = buttonsOf(html);
      assert.equal(buttons.length, 1, wordsOf(html));
      return buttons[0];
    };
    // Looking for the wallet, and inside Tellop's preview: words only.
    const checking = walletCard(locale, { kind: 'checking' });
    assert.ok(shows(checking, 'wallet.title', locale) && shows(checking, 'wallet.introStart', locale) && shows(checking, 'wallet.checking', locale));
    assert.deepEqual(buttonsOf(checking), []);
    const preview = walletCard(locale, { kind: 'preview' });
    assert.ok(wordsOf(preview).includes(wordsOf(problemWords('open-in-browser', locale))));
    assert.deepEqual(buttonsOf(preview), []);
    // No wallet: "Connect your wallet" rests beside the way to get Varial.
    const missing = walletCard(locale, { kind: 'missing' });
    assert.ok(wordsOf(missing).includes(wordsOf(problemWords('wallet-missing', locale))) && shows(missing, 'wallet.getFreighter', locale));
    assert.deepEqual(onlyButton(missing), { words: words('wallet.connect'), rests: true, kit: true });
    // A wallet that is not connected: the button is live; while it connects it rests; a refusal stands above it.
    assert.deepEqual(onlyButton(walletCard(locale, { kind: 'ready', problem: null })), { words: words('wallet.connect'), rests: false, kit: true });
    assert.equal(onlyButton(walletCard(locale, { kind: 'connecting' })).rests, true);
    const declined = walletCard(locale, { kind: 'ready', problem: 'declined' });
    assert.ok(wordsOf(declined).includes(wordsOf(problemWords('declined', locale))) && /role="alert"/.test(declined));
    assert.equal(onlyButton(declined).rests, false);
    // Another network: the short address, the reason and "Check again"; never the test XLM.
    const elsewhere = walletCard(locale, { kind: 'wrong-network', address: ME, busy: false });
    assert.ok(shows(elsewhere, 'wallet.wrongNetwork', locale) && wordsOf(elsewhere).includes(`${ME.slice(0, 4)}…${ME.slice(-4)}`));
    assert.ok(!shows(elsewhere, 'wallet.balance', locale) && !shows(elsewhere, 'wallet.getTestMoney', locale));
    assert.deepEqual(onlyButton(elsewhere), { words: words('wallet.checkAgain'), rests: false, kit: true });
    assert.equal(onlyButton(walletCard(locale, { kind: 'wrong-network', address: ME, busy: true })).rests, true);
    // Connected: the test XLM is read, then shown; a wallet that holds some is offered no free test XLM.
    const connectedWallet = { kind: 'connected', address: ME };
    const reading = walletCard(locale, connectedWallet);
    assert.ok(shows(reading, 'wallet.balanceReading', locale) && shows(reading, 'wallet.balance', locale));
    assert.deepEqual(buttonsOf(reading), []);
    const funded = walletCard(locale, connectedWallet, { balance: { kind: 'funded', testMoney: '9987.5000000' } });
    assert.ok(shows(funded, 'stellar.testMoney', locale, { amount: locale === 'tr' ? '9.987,5' : '9,987.5' }), wordsOf(funded));
    assert.deepEqual(buttonsOf(funded), []);
    // No test XLM: "0 test XLM" and a live "Get test XLM"; it rests while the test XLM is on its way.
    const empty = walletCard(locale, connectedWallet, { balance: { kind: 'not-funded' } });
    assert.ok(shows(empty, 'stellar.testMoney', locale, { amount: '0' }));
    assert.deepEqual(onlyButton(empty), { words: words('wallet.getTestMoney'), rests: false, kit: true });
    assert.equal(onlyButton(walletCard(locale, connectedWallet, { balance: { kind: 'not-funded' }, busy: true })).rests, true);
    const refused = walletCard(locale, connectedWallet, { balance: { kind: 'not-funded' }, fundingProblem: 'unreachable' });
    assert.ok(wordsOf(refused).includes(wordsOf(problemWords('unreachable', locale))) && /class="tix-alert" role="alert"/.test(refused));
    assert.equal(onlyButton(refused).rests, false);
    // The line that says free test XLM was added, in its own words.
    const added = walletCard(locale, connectedWallet, { balance: { kind: 'funded', testMoney: '10000' }, fundingOutcome: { ok: true, hash: null, words: 'ADDED-LINE' } });
    assert.match(added, /<p class="tix-done" role="status">ADDED-LINE<\/p>/);
    // The test XLM could not be read: the reason and "Try again", and no amount is made up.
    const unread = walletCard(locale, connectedWallet, { balance: { kind: 'problem', reason: 'unreachable' } });
    const amountIn = (html) => /\d\s*test XLM\b/.test(wordsOf(html));
    assert.ok(wordsOf(unread).includes(wordsOf(problemWords('unreachable', locale))) && !amountIn(unread));
    assert.ok(amountIn(funded) && amountIn(empty) && !amountIn(reading), 'the reading of an amount on the card');
    assert.deepEqual(onlyButton(unread), { words: words('wallet.tryAgain'), rests: false, kit: true });
    // What connecting is for is said until a wallet is connected; after that the card shows the wallet itself.
    for (const [label, html] of Object.entries({ checking, preview, missing, declined, elsewhere })) {
      assert.ok(shows(html, 'wallet.introStart', locale), `${locale} ${label}: the sentence about connecting is gone`);
    }
    assert.ok(shows(walletCard(locale, { kind: 'connecting' }), 'wallet.introStart', locale));
    for (const [label, html] of Object.entries({ reading, funded, empty, refused, added, unread })) {
      assert.ok(!shows(html, 'wallet.introStart', locale) && shows(html, 'wallet.title', locale) && shows(html, 'wallet.address', locale), `${locale} ${label}`);
    }
    for (const [label, html] of Object.entries({ checking, preview, missing, declined, elsewhere, reading, funded, empty, refused, added, unread })) {
      assertClean(html, `${locale} wallet card ${label}`);
    }
  }
});

/** The words inside a drawing's children: its plain text, in order. */
function plainWords(children) {
  if (typeof children === 'string' || typeof children === 'number') return String(children);
  if (Array.isArray(children)) return children.map(plainWords).join('');
  if (children !== null && typeof children === 'object' && children.props !== undefined) return plainWords(children.props.children);
  return '';
}

/** Every press in a drawing that was made but not yet put on a page: each one's words and what pressing it does. */
function pressesIn(drawing, found = []) {
  if (Array.isArray(drawing)) {
    for (const one of drawing) pressesIn(one, found);
    return found;
  }
  if (drawing === null || typeof drawing !== 'object' || drawing.props === undefined) return found;
  if (typeof drawing.props.onClick === 'function') found.push({ words: plainWords(drawing.props.children), press: drawing.props.onClick });
  return pressesIn(drawing.props.children, found);
}

test('each press of the wallet card reaches its own work, with the wallet’s own address', () => {
  /** The card drawn for one state, then every press in it pressed once: the buttons' words, and what each press reached. */
  const pressAll = (wallet, change = {}) => {
    const reached = [];
    const drawing = WalletCardView({
      balance: { kind: 'reading' },
      busy: false,
      connectWait: null,
      fundingOutcome: null,
      fundingProblem: null,
      fundingWait: null,
      locale: 'en',
      onConnect: (...given) => reached.push(['connect', ...given]),
      onGetTestMoney: (...given) => reached.push(['get test XLM', ...given]),
      onReadBalance: (...given) => reached.push(['read test XLM', ...given]),
      wallet,
      ...change,
    });
    const presses = pressesIn(drawing);
    for (const one of presses) one.press();
    return { words: presses.map((one) => one.words), reached };
  };
  const words = (key) => t(key, 'en');
  const connectedWallet = { kind: 'connected', address: ME };

  // "Connect your wallet" and "Check again" both ask the wallet to connect, and nothing else.
  assert.deepEqual(pressAll({ kind: 'ready', problem: null }), { words: [words('wallet.connect')], reached: [['connect']] });
  assert.deepEqual(pressAll({ kind: 'wrong-network', address: ME, busy: false }), { words: [words('wallet.checkAgain')], reached: [['connect']] });
  // "Get test XLM" asks for free test XLM for the connected wallet's own address.
  assert.deepEqual(pressAll(connectedWallet, { balance: { kind: 'not-funded' } }), { words: [words('wallet.getTestMoney')], reached: [['get test XLM', ME]] });
  // "Try again" reads the wallet's test XLM afresh (`false`: it shows "Reading…" and keeps no old figure).
  assert.deepEqual(pressAll(connectedWallet, { balance: { kind: 'problem', reason: 'unreachable' } }), { words: [words('wallet.tryAgain')], reached: [['read test XLM', ME, false]] });
  // A state with nothing to press has no press: looking, the preview, no wallet (its button rests), a wallet with test XLM.
  for (const wallet of [{ kind: 'checking' }, { kind: 'preview' }, { kind: 'missing' }]) assert.deepEqual(pressAll(wallet), { words: [], reached: [] }, wallet.kind);
  assert.deepEqual(pressAll(connectedWallet, { balance: { kind: 'funded', testMoney: '5' } }), { words: [], reached: [] });

  // The card that does the work hands each press its own work: read from the file, because that card needs a browser to run.
  const source = readFileSync(new URL('../app/wallet-card.tsx', import.meta.url), 'utf8');
  for (const join of ['onConnect={connect}', 'onGetTestMoney={getTestMoney}', 'onReadBalance={readBalance}']) {
    assert.equal(source.split(join).length - 1, 1, `${join} is not there exactly once`);
  }
  for (const stranger of ['onConnect={getTestMoney}', 'onConnect={readBalance}', 'onGetTestMoney={connect}', 'onGetTestMoney={readBalance}', 'onReadBalance={connect}', 'onReadBalance={getTestMoney}']) {
    assert.ok(!source.includes(stranger), `${stranger}: a press joined to another press's work`);
  }
});

/** "Buy a ticket", drawn for a wallet, an event and the wallet's tickets. */
function buyPart(locale, wallet, { event = eventWith(), mine = holding(), busy = false } = {}) {
  return draw(createElement(BuyPart, { locale, contractId: CONTRACT_ID, wallet, event, mine, busy, onBusy: NOTHING, onChanged: NO_TICKETS }));
}

test('“Buy a ticket” shows each state of the wallet and the event, and rests with its reason', () => {
  for (const locale of LANGUAGES) {
    // Inside Tellop's preview: the kit's one-line hint, and no button at all.
    const preview = buyPart(locale, { kind: 'preview' });
    assert.ok(wordsOf(preview).includes(wordsOf(problemWords('open-in-browser', locale))));
    assert.deepEqual(buttonsOf(preview), []);

    /** Each state that rests: the wallet, what is drawn with it, and the words that say why. */
    const resting = [
      [{ kind: 'checking' }, {}, 'wallet.checking'],
      [{ kind: 'missing' }, {}, 'error.stellarWalletMissing'],
      [{ kind: 'not-connected' }, {}, 'tickets.buyNeedsWallet'],
      [{ kind: 'wrong-network' }, {}, 'wallet.wrongNetwork'],
      [connected('reading'), {}, 'tickets.buyReading'],
      [connected(10n * XLM), { mine: { kind: 'reading' } }, 'tickets.buyReading'],
      // A reading that failed is not shown as a reading: the words point to "Try again".
      [connected('unread'), {}, 'tickets.buyWalletUnread'],
      [connected(10n * XLM), { mine: { kind: 'problem', reason: 'unreachable' } }, 'tickets.buyTicketsUnread'],
      [connected(0n), {}, 'tickets.buyNeedsTestMoney'],
      [connected(10n * XLM), { event: eventWith({ sold: 100, left: 0 }) }, 'tickets.buySoldOut'],
      [connected(10n * XLM), { mine: holding([1, false], [2, false], [3, true], [4, false]) }, 'tickets.buyHoldsMost'],
      [connected(5n * XLM - 1n), {}, 'tickets.buyTooLittle'],
    ];
    for (const [wallet, drawnWith, key] of resting) {
      const html = buyPart(locale, wallet, drawnWith);
      assert.equal(button(html, 'tickets.buyAction', locale)?.rests, true, `${locale} ${key}`);
      assert.ok(shows(html, key, locale, { most: '4' }), `${locale} ${key}`);
      assertClean(html, `${locale} buy ${key}`);
    }

    // Ready: the button can be pressed and no reason is drawn. While another change is underway, it rests.
    const ready = buyPart(locale, connected(5n * XLM));
    assert.equal(button(ready, 'tickets.buyAction', locale)?.rests, false);
    for (const [, , key] of resting) assert.ok(!shows(ready, key, locale, { most: '4' }), `${locale} ready shows ${key}`);
    assert.equal(button(buyPart(locale, connected(5n * XLM), { busy: true }), 'tickets.buyAction', locale)?.rests, true);
  }
});

/** "My tickets", drawn for a wallet and its tickets. */
function myTickets(locale, wallet, mine, busy = false) {
  return draw(createElement(MyTickets, { locale, contractId: CONTRACT_ID, wallet, mine, busy, onBusy: NOTHING, onChanged: NO_TICKETS, onTryAgain: NOTHING }));
}

test('“My tickets” shows each state, and draws each ticket with its number and whether it is used', () => {
  for (const locale of LANGUAGES) {
    assert.ok(wordsOf(myTickets(locale, { kind: 'preview' }, { kind: 'none' })).includes(wordsOf(problemWords('open-in-browser', locale))));
    for (const kind of ['checking', 'missing', 'not-connected', 'wrong-network']) {
      assert.ok(shows(myTickets(locale, { kind }, { kind: 'none' }), 'tickets.mineNeedsWallet', locale), kind);
    }
    assert.ok(shows(myTickets(locale, connected(1n), { kind: 'reading' }), 'tickets.mineReading', locale));
    assert.ok(shows(myTickets(locale, connected(1n), holding()), 'tickets.mineNone', locale));
    // Each place with no ticket is drawn as a stub's outline, once.
    for (const empty of [myTickets(locale, { kind: 'preview' }, { kind: 'none' }), myTickets(locale, { kind: 'not-connected' }, { kind: 'none' }), myTickets(locale, connected(1n), holding())]) {
      assert.equal((empty.match(/class="tix-empty"/g) ?? []).length, 1);
    }
    const failed = myTickets(locale, connected(1n), { kind: 'problem', reason: 'unreachable' });
    assert.ok(wordsOf(failed).includes(wordsOf(problemWords('unreachable', locale))));
    assert.equal(button(failed, 'wallet.tryAgain', locale)?.rests, false);

    const html = myTickets(locale, connected(1n), holding([7, true], [12, false], [64, false]));
    const tickets = [...html.matchAll(/<li class="tix-ticket" data-used="(true|false)">(.*?)<\/li>/gs)].map((match) => ({ used: match[1] === 'true', html: match[2] }));
    assert.deepEqual(tickets.map((ticket) => ticket.used), [true, false, false]);
    assert.deepEqual(tickets.map((ticket) => /class="tix-ticket-number">(\d+)</.exec(ticket.html)?.[1]), ['7', '12', '64']);
    // A used ticket offers nothing; a valid one offers "Give to a friend".
    assert.ok(shows(tickets[0].html, 'tickets.used', locale) && shows(tickets[0].html, 'tickets.usedNote', locale));
    assert.deepEqual(buttonsOf(tickets[0].html), []);
    for (const ticket of tickets.slice(1)) {
      assert.ok(shows(ticket.html, 'tickets.valid', locale) && !shows(ticket.html, 'tickets.usedNote', locale));
      assert.equal(button(ticket.html, 'tickets.giveAction', locale)?.rests, false);
    }
    assert.ok(!shows(html, 'tickets.mineNone', locale));
    // While another change is underway, "Give to a friend" rests.
    const busy = myTickets(locale, connected(1n), holding([12, false]), true);
    assert.equal(button(busy, 'tickets.giveAction', locale)?.rests, true);
    assertClean(html, `${locale} my tickets`);
  }
});

/** One ticket of the wallet's own, drawn with its give form at `startAt`. */
function ownTicket(locale, startAt, used = false) {
  return draw(
    createElement('ul', null, createElement(OwnTicket, {
      locale, contractId: CONTRACT_ID, holder: ME, ticket: { number: 12, holder: ME, used }, busy: false, onBusy: NOTHING, onChanged: NO_TICKETS, onGave: NOTHING, startAt,
    })),
  );
}

test('giving a ticket asks for the friend’s address, then shows it back whole before the wallet is asked', () => {
  for (const locale of LANGUAGES) {
    const typing = ownTicket(locale, { kind: 'typing' });
    assert.ok(shows(typing, 'tickets.giveTo', locale) && shows(typing, 'tickets.giveToHint', locale));
    assert.equal(button(typing, 'tickets.giveContinue', locale)?.rests, false);
    assert.equal(button(typing, 'tickets.cancel', locale)?.rests, false);
    assert.equal(button(typing, 'tickets.giveYes', locale), undefined, 'nothing is given from the first step');

    const confirming = ownTicket(locale, { kind: 'confirming', to: MY_FRIEND });
    assert.ok(shows(confirming, 'tickets.giveConfirm', locale, { number: '12' }) && shows(confirming, 'tickets.giveConfirmNote', locale));
    assert.ok(confirming.includes(MY_FRIEND), 'the whole address is shown back');
    assert.equal(button(confirming, 'tickets.giveYes', locale)?.rests, false);
    assert.equal(button(confirming, 'tickets.cancel', locale)?.rests, false);
    // A used ticket has no give form, whatever step is asked for.
    assert.deepEqual(buttonsOf(ownTicket(locale, { kind: 'confirming', to: MY_FRIEND }, true)), []);
    assertClean(typing, `${locale} give`);
    assertClean(confirming, `${locale} give confirm`);
  }
});

/** What the organizer's pieces are drawn with. */
function organizerProps(locale, change = {}) {
  return { locale, contractId: CONTRACT_ID, owner: ORGANIZER, event: eventWith(), busy: false, onBusy: NOTHING, onChanged: NO_TICKETS, ...change };
}

test('the door shows a ticket’s holder and its state, and offers “Mark as used” only on a valid one', () => {
  for (const locale of LANGUAGES) {
    const empty = draw(createElement(Door, organizerProps(locale)));
    assert.ok(shows(empty, 'tickets.doorTitle', locale) && shows(empty, 'tickets.doorIntro', locale) && shows(empty, 'tickets.doorNumber', locale));
    assert.equal(button(empty, 'tickets.doorFind', locale)?.rests, false);
    assert.equal(button(empty, 'tickets.doorMark', locale), undefined);

    const valid = draw(createElement(Door, organizerProps(locale, { startWith: { kind: 'found', ticket: { number: 12, holder: MY_FRIEND, used: false } } })));
    assert.ok(valid.includes(MY_FRIEND) && shows(valid, 'tickets.doorHolder', locale) && shows(valid, 'tickets.valid', locale));
    assert.equal(button(valid, 'tickets.doorMark', locale)?.rests, false);
    assert.ok(shows(valid, 'tickets.doorMarkNote', locale));

    const used = draw(createElement(Door, organizerProps(locale, { startWith: { kind: 'found', ticket: { number: 7, holder: MY_FRIEND, used: true } } })));
    assert.ok(used.includes(MY_FRIEND) && shows(used, 'tickets.used', locale) && shows(used, 'tickets.doorAlreadyUsed', locale));
    assert.equal(button(used, 'tickets.doorMark', locale), undefined, 'a used ticket cannot be marked again');

    const none = draw(createElement(Door, organizerProps(locale, { startWith: { kind: 'problem', words: t('tickets.refusedNoSuchTicket', locale) } })));
    assert.ok(shows(none, 'tickets.refusedNoSuchTicket', locale));
    assert.ok(shows(draw(createElement(Door, organizerProps(locale, { startWith: { kind: 'finding' } }))), 'tickets.doorFinding', locale));
    // While another change is underway, "Mark as used" rests.
    const busy = draw(createElement(Door, organizerProps(locale, { busy: true, startWith: { kind: 'found', ticket: { number: 12, holder: MY_FRIEND, used: false } } })));
    assert.equal(button(busy, 'tickets.doorMark', locale)?.rests, true);
    for (const html of [empty, valid, used, none]) assertClean(html, `${locale} door`);
  }
});

test('the collected test XLM is shown, and “Take the test XLM” rests while nothing waits', () => {
  for (const locale of LANGUAGES) {
    const waiting = draw(createElement(Collected, organizerProps(locale)));
    assert.ok(wordsOf(waiting).includes('315 test XLM') && shows(waiting, 'tickets.moneyTitle', locale));
    assert.equal(button(waiting, 'tickets.moneyTake', locale)?.rests, false);
    assert.ok(!shows(waiting, 'tickets.moneyNone', locale));
    // The edge: one smallest unit waits and can be taken; nothing waits and the button rests.
    assert.equal(button(draw(createElement(Collected, organizerProps(locale, { event: eventWith({ moneyWaiting: 1n }) }))), 'tickets.moneyTake', locale)?.rests, false);
    const none = draw(createElement(Collected, organizerProps(locale, { event: eventWith({ moneyWaiting: 0n }) })));
    assert.ok(wordsOf(none).includes('0 test XLM') && shows(none, 'tickets.moneyNone', locale));
    assert.equal(button(none, 'tickets.moneyTake', locale)?.rests, true);
    // Both pieces together, under the organizer's heading.
    const both = draw(createElement(OrganizerParts, organizerProps(locale)));
    for (const key of ['tickets.organizerTitle', 'tickets.organizerNote', 'tickets.doorTitle', 'tickets.moneyTitle']) assert.ok(shows(both, key, locale), key);
    assertClean(both, `${locale} organizer`);
  }
});

test('a cleared test network and a reading that failed are ordinary states, in words', () => {
  for (const locale of LANGUAGES) {
    const cleared = draw(createElement(EventCleared, { locale }));
    assert.ok(shows(cleared, 'tickets.clearedTitle', locale) && shows(cleared, 'tickets.cleared', locale));
    assert.deepEqual(buttonsOf(cleared), [], 'nothing on the page brings a cleared contract back: Tellop’s Stellar page does');
    for (const reason of ['unreachable', 'busy', 'no-such-call', 'unexpected-answer', 'contract-archived']) {
      const failed = draw(createElement(EventProblem, { locale, reason, onTryAgain: NOTHING }));
      assert.ok(shows(failed, 'tickets.eventProblemTitle', locale) && wordsOf(failed).includes(wordsOf(problemWords(reason, locale))), `${locale} ${reason}`);
      assert.equal(button(failed, 'wallet.tryAgain', locale)?.rests, false);
      assertClean(failed, `${locale} ${reason}`);
    }
  }
});

/** The working part, drawn for one state of the page's desk. */
function area(locale, state, contractId = CONTRACT_ID) {
  return draw(
    createElement(TicketsAreaView, {
      locale, contractId, testMoneyContract: TEST_MONEY_CONTRACT, state: { ...deskStart(contractId), ...state }, busy: false,
      onBusy: NOTHING, onWallet: NOTHING, onChanged: NO_TICKETS, onTryEventAgain: NOTHING, onTryMineAgain: NOTHING,
    }),
  );
}

test('the working part draws each state it is handed, and only the organizer’s wallet sees the door', () => {
  const read = { kind: 'read', event: eventWith() };
  /** What belongs to a published event that was read. */
  const ofTheEvent = ['tickets.price', 'tickets.mineTitle', 'tickets.readAgain'];
  for (const locale of LANGUAGES) {
    // Not published: the example and the guide, and nothing of a real event.
    const example = area(locale, {}, null);
    assert.ok(shows(example, 'tickets.exampleNote', locale) && shows(example, 'tickets.notPublishedTitle', locale));
    assert.ok(!shows(example, 'tickets.readAgain', locale) && !shows(example, 'tickets.eventReading', locale));

    // Reading, a cleared test network and a reading that failed: each draws its own words and no part of the event.
    const reading = area(locale, { event: { kind: 'reading' } });
    const cleared = area(locale, { event: { kind: 'cleared' }, wallet: connected(10n * XLM, ORGANIZER) });
    const failed = area(locale, { event: { kind: 'problem', reason: 'unreachable' }, wallet: connected(10n * XLM, ORGANIZER) });
    assert.ok(shows(reading, 'tickets.eventReading', locale) && !shows(reading, 'tickets.clearedTitle', locale));
    assert.ok(shows(cleared, 'tickets.clearedTitle', locale) && shows(cleared, 'tickets.cleared', locale) && !shows(cleared, 'tickets.eventReading', locale));
    assert.ok(shows(failed, 'tickets.eventProblemTitle', locale) && button(failed, 'wallet.tryAgain', locale)?.rests === false);
    for (const [label, html] of [['reading', reading], ['cleared', cleared], ['failed', failed]]) {
      for (const key of [...ofTheEvent, 'tickets.organizerTitle', 'tickets.exampleNote']) assert.ok(!shows(html, key, locale), `${locale} ${label} shows ${key}`);
      assert.equal(button(html, 'tickets.buyAction', locale), undefined, `${locale} ${label}`);
      assertClean(html, `${locale} ${label}`);
    }

    // The event, for a wallet that is not the organizer's and for no wallet at all: no door, no collected test XLM.
    for (const wallet of [connected(10n * XLM), { kind: 'not-connected' }, { kind: 'checking' }, { kind: 'preview' }]) {
      const html = area(locale, { event: read, wallet, mine: wallet.kind === 'connected' ? holding([12, false]) : { kind: 'none' } });
      for (const key of ofTheEvent) assert.ok(shows(html, key, locale), `${locale} ${wallet.kind} ${key}`);
      for (const key of ['tickets.organizerTitle', 'tickets.doorTitle', 'tickets.moneyTitle', 'tickets.eventReading', 'tickets.exampleNote']) {
        assert.ok(!shows(html, key, locale), `${locale} ${wallet.kind} shows ${key}`);
      }
      assert.equal(button(html, 'tickets.readAgain', locale)?.rests, false);
      assertClean(html, `${locale} event ${wallet.kind}`);
    }
    const mine = area(locale, { event: read, wallet: connected(10n * XLM), mine: holding([12, false]) });
    assert.equal(button(mine, 'tickets.buyAction', locale)?.rests, false);
    assert.equal(button(mine, 'tickets.giveAction', locale)?.rests, false);

    // The organizer's wallet: the door and the collected test XLM, above "My tickets".
    const organizer = area(locale, { event: read, wallet: connected(10n * XLM, ORGANIZER), mine: holding() });
    const words = wordsOf(organizer);
    const places = ['tickets.price', 'tickets.organizerTitle', 'tickets.doorTitle', 'tickets.moneyTitle', 'tickets.mineTitle'].map((key) => words.indexOf(wordsOf(t(key, locale))));
    assert.ok(places.every((place) => place >= 0), `${locale}: the organizer's parts are missing`);
    assert.deepEqual(places, [...places].sort((one, other) => one - other), `${locale}: the organizer's parts are out of order`);
    assert.ok(words.includes('315 test XLM'));
    assertClean(organizer, `${locale} organizer's page`);
  }
});

/** The app's own words: the lines it added to the kit's, and the kit lines it gave its own meaning. */
const OWN_WORDS = Object.keys(MESSAGES.en).filter((key) => key.startsWith('tickets.') || ['app.title', 'app.tagline', 'wallet.introStart'].includes(key));

test('every one of the app’s own words is used by a file of the app', () => {
  const sources = readdirSync(new URL('../app/', import.meta.url))
    .filter((name) => /\.(tsx?|jsx?)$/.test(name))
    .map((name) => readFileSync(new URL(`../app/${name}`, import.meta.url), 'utf8'))
    .join('\n');
  assert.ok(OWN_WORDS.length > 90, 'the app’s own words were not found, so nothing here was measured');
  assert.deepEqual(OWN_WORDS.filter((key) => !sources.includes(`'${key}'`)), []);
  // And every `tickets.` message a file asks for has words, in both languages.
  const asked = [...new Set([...sources.matchAll(/'(tickets\.[A-Za-z0-9]+)'/g)].map((match) => match[1]))];
  for (const locale of LANGUAGES) assert.deepEqual(asked.filter((key) => typeof MESSAGES[locale][key] !== 'string'), [], locale);
});

test('the two buttons that move test XLM never read alike', () => {
  // An organizer whose wallet has no test XLM yet sees both: free test XLM into the wallet, and the collected test XLM out of the event.
  const wordsIn = (line) => new Set(line.toLowerCase().replace(/[’'][a-zçğıöşü]+/g, '').split(/\s+/));
  for (const locale of LANGUAGES) {
    const get = wordsIn(t('wallet.getTestMoney', locale));
    const take = wordsIn(t('tickets.moneyTake', locale));
    assert.ok(![...get].every((word) => take.has(word)) && ![...take].every((word) => get.has(word)), `${locale}: ${[...get]} and ${[...take]}`);
    // The line that sends a person to the wallet card's button names it by its own words.
    assert.ok(t('tickets.buyNeedsTestMoney', locale).includes(t('wallet.getTestMoney', locale)), locale);
  }
});

test('the app’s own words keep to what a person should read', () => {
  /** How the app works inside, the main network, and any claim that somebody vouches for the contract. */
  const kept = {
    en: /\b(transactions?|hash(es)?|xdr|tokens?|smart contract|soroban|stroops?|lumens?|wasm|keypair|horizon|friendbot|mainnet|main network|public network|audit\w*|review\w*|verif\w*|approved|certif\w*|secure|safe|guarantee\w*)\b/i,
    tr: /(token|jeton|akıllı sözleşme|soroban|stroop|lumen|wasm|horizon|friendbot|mainnet|ana ağ|denet|incelen|onayl|doğrulan|güvenli|garanti|\bişlem|\bhash|\bxdr)/i,
  };
  for (const locale of LANGUAGES) {
    for (const key of OWN_WORDS) {
      const words = MESSAGES[locale][key];
      assert.ok(typeof words === 'string' && words.trim().length > 0, `${locale} ${key} has no words`);
      assert.equal(kept[locale].exec(words)?.[0], undefined, `${locale} ${key}: ${words}`);
      // The app's own money is test XLM, never a real currency's name or sign.
      // A currency's code is capital letters: the English word "try" is not one.
      assert.ok(!/[$€£₺]|\b(?:USD|EUR|TRY)\b/.test(words) && !/\b(?:dollars?|euros?|liras?)\b/i.test(words), `${locale} ${key}: ${words}`);
    }
  }
  // The check does fire on what it is there to catch.
  assert.ok(kept.en.test('Your transaction was sent.') && kept.en.test('This contract is audited.') && kept.tr.test('Bu sözleşme denetlendi.'));
  // And "Try again" in a line of the app's own is let through.
  assert.ok(typeof MESSAGES.en['tickets.buyWalletUnread'] === 'string' && MESSAGES.en['tickets.buyWalletUnread'].includes('Try again'));
});
