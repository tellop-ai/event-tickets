/**
 * What the tickets page reads, and when: the page's desk (`app/tickets-desk.ts`)
 * run for real, against calls this file answers by hand. No network.
 *
 * Held here:
 *  - before publishing, nothing is ever asked;
 *  - as the page opens, the one reading is the event's, asked once however
 *    often the page says that it opened;
 *  - a wallet's tickets are read only once the wallet is connected and the
 *    event is there, once for each wallet;
 *  - another wallet starts afresh, and an answer for the wallet before is
 *    dropped;
 *  - a cleared test network is its own state; a reading that failed can be
 *    tried again;
 *  - after a change, the event, the tickets and the wallet's test XLM are each
 *    read once more, and a change that never reached the contract reads
 *    nothing;
 *  - in the page's own files, read as code: as the page draws, the one call
 *    to Stellar is `freighterStatus()` in the wallet card, the server page
 *    reads only the contract's record, and every other call waits for a press
 *    (the desk's own reading as the page opens is the one held above).
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import ts from 'typescript';

import { changeThenRead, deskStart, openDesk } from '../app/tickets-desk.ts';
import { STROOPS_PER_UNIT } from '../lib/stellar/network.ts';

import { BENEFICIARY, CONTRACT_ID, FRIEND, WALLET } from './fixtures/stellar/fake-network.mjs';

const ME = WALLET.publicKey();
const MY_FRIEND = FRIEND.publicKey();

const EVENT = Object.freeze({
  name: 'Violet Night Live',
  owner: BENEFICIARY.publicKey(),
  moneyContract: CONTRACT_ID,
  price: 5n * STROOPS_PER_UNIT,
  ticketCount: 100,
  sold: 63,
  used: 12,
  left: 37,
  moneyWaiting: 315n * STROOPS_PER_UNIT,
  mostPerWallet: 4,
});

const connected = (address) => ({ kind: 'connected', address, testMoney: 10n * STROOPS_PER_UNIT });
const ticketsOf = (holder, ...numbers) => numbers.map((number) => ({ number, holder, used: false }));

/** Lets everything that an answer set going run to its end. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** A desk on calls that wait for this file's answers, with a list of every call asked and the state last shown. */
function deskOn(contractId) {
  const asked = [];
  const waiting = [];
  const call = (name) => (...inputs) =>
    new Promise((resolve) => {
      asked.push([name, ...inputs]);
      waiting.push({ name, inputs, resolve });
    });
  let shown = deskStart(contractId);
  const desk = openDesk(contractId, { readEvent: call('readEvent'), readTicketsOf: call('readTicketsOf') }, (state) => {
    shown = state;
  });
  return {
    desk,
    asked,
    shown: () => shown,
    /** Answers the oldest waiting call named `name` (for `holder`, when one is given). */
    async answer(name, value, holder) {
      const at = waiting.findIndex((one) => one.name === name && (holder === undefined || one.inputs[1] === holder));
      assert.ok(at >= 0, `no ${name} is waiting`);
      waiting.splice(at, 1)[0].resolve(value);
      await settle();
    },
  };
}

/** A desk whose event is read, with nothing else asked yet. */
async function deskWithEvent() {
  const page = deskOn(CONTRACT_ID);
  page.desk.pageOpened();
  await page.answer('readEvent', { ok: true, event: EVENT });
  page.asked.length = 0;
  return page;
}

test('before publishing, the page shows the example and nothing is ever asked', async () => {
  const page = deskOn(null);
  assert.deepEqual(page.shown(), { event: { kind: 'not-published' }, wallet: { kind: 'checking' }, mine: { kind: 'none' }, balanceTurn: 0 });
  page.desk.pageOpened();
  page.desk.walletSeen(connected(ME));
  page.desk.tryEventAgain();
  page.desk.tryMineAgain();
  assert.equal(await page.desk.readAgain(), null);
  await settle();
  assert.deepEqual(page.asked, []);
  assert.deepEqual(page.shown().event, { kind: 'not-published' });
  assert.deepEqual(page.shown().mine, { kind: 'none' });
});

test('as the page opens, the one reading is the event’s, asked once however often the page opens', async () => {
  const page = deskOn(CONTRACT_ID);
  assert.deepEqual(page.shown().event, { kind: 'reading' });
  assert.deepEqual(page.asked, [], 'nothing is asked before the page opens');
  page.desk.pageOpened();
  // React's strict mode runs the page's opening twice.
  page.desk.pageOpened();
  assert.deepEqual(page.asked, [['readEvent', CONTRACT_ID]]);
  await page.answer('readEvent', { ok: true, event: EVENT });
  assert.deepEqual(page.shown().event, { kind: 'read', event: EVENT });
  // No wallet is connected: nothing else is asked, of the contract or of anyone.
  assert.deepEqual(page.asked, [['readEvent', CONTRACT_ID]]);
  assert.deepEqual(page.shown().mine, { kind: 'none' });
});

test('a wallet’s tickets are read only once it is connected and the event is there, once for each wallet', async () => {
  // The wallet connects first: its tickets wait for the event.
  const early = deskOn(CONTRACT_ID);
  early.desk.pageOpened();
  early.desk.walletSeen(connected(ME));
  assert.deepEqual(early.asked, [['readEvent', CONTRACT_ID]]);
  assert.deepEqual(early.shown().mine, { kind: 'none' });
  await early.answer('readEvent', { ok: true, event: EVENT });
  assert.deepEqual(early.asked, [['readEvent', CONTRACT_ID], ['readTicketsOf', CONTRACT_ID, ME]]);
  assert.deepEqual(early.shown().mine, { kind: 'reading' });
  await early.answer('readTicketsOf', { ok: true, tickets: ticketsOf(ME, 7, 12) });
  assert.deepEqual(early.shown().mine, { kind: 'read', tickets: ticketsOf(ME, 7, 12) });

  // The event is read first: a wallet that is not connected reads nothing, a connected one reads once.
  const late = await deskWithEvent();
  for (const kind of ['preview', 'missing', 'not-connected', 'wrong-network']) late.desk.walletSeen({ kind });
  assert.deepEqual(late.asked, []);
  late.desk.walletSeen(connected(ME));
  assert.deepEqual(late.asked, [['readTicketsOf', CONTRACT_ID, ME]]);
  // The card tells the page again when only the wallet's test XLM changed: the tickets are not asked for again.
  late.desk.walletSeen({ ...connected(ME), testMoney: 0n });
  assert.deepEqual(late.asked, [['readTicketsOf', CONTRACT_ID, ME]]);
  assert.equal(late.shown().wallet.testMoney, 0n);
});

test('another wallet starts afresh, and an answer for the wallet before is dropped', async () => {
  const page = await deskWithEvent();
  page.desk.walletSeen(connected(ME));
  page.desk.walletSeen(connected(MY_FRIEND));
  assert.deepEqual(page.asked, [['readTicketsOf', CONTRACT_ID, ME], ['readTicketsOf', CONTRACT_ID, MY_FRIEND]]);
  // The first wallet's answer arrives late: it is not shown as the second wallet's tickets.
  await page.answer('readTicketsOf', { ok: true, tickets: ticketsOf(ME, 7) }, ME);
  assert.deepEqual(page.shown().mine, { kind: 'reading' });
  await page.answer('readTicketsOf', { ok: true, tickets: ticketsOf(MY_FRIEND, 12) }, MY_FRIEND);
  assert.deepEqual(page.shown().mine, { kind: 'read', tickets: ticketsOf(MY_FRIEND, 12) });
  // The wallet is gone: so are its tickets.
  page.desk.walletSeen({ kind: 'not-connected' });
  assert.deepEqual(page.shown().mine, { kind: 'none' });
});

test('a cleared test network is its own state, and no tickets are read from it', async () => {
  const page = deskOn(CONTRACT_ID);
  page.desk.pageOpened();
  page.desk.walletSeen(connected(ME));
  await page.answer('readEvent', { ok: false, reason: 'contract-not-found' });
  assert.deepEqual(page.shown().event, { kind: 'cleared' });
  assert.deepEqual(page.shown().mine, { kind: 'none' });
  assert.deepEqual(page.asked, [['readEvent', CONTRACT_ID]]);
});

test('a reading that failed says why and is read again only on “Try again”', async () => {
  const page = deskOn(CONTRACT_ID);
  page.desk.pageOpened();
  page.desk.walletSeen(connected(ME));
  await page.answer('readEvent', { ok: false, reason: 'unreachable' });
  assert.deepEqual(page.shown().event, { kind: 'problem', reason: 'unreachable' });
  assert.deepEqual(page.asked, [['readEvent', CONTRACT_ID]], 'nothing is asked again by itself');
  page.desk.tryEventAgain();
  assert.deepEqual(page.shown().event, { kind: 'reading' });
  await page.answer('readEvent', { ok: true, event: EVENT });
  assert.deepEqual(page.shown().event, { kind: 'read', event: EVENT });

  await page.answer('readTicketsOf', { ok: false, reason: 'busy' });
  assert.deepEqual(page.shown().mine, { kind: 'problem', reason: 'busy' });
  page.asked.length = 0;
  page.desk.tryMineAgain();
  assert.deepEqual(page.shown().mine, { kind: 'reading' });
  assert.deepEqual(page.asked, [['readTicketsOf', CONTRACT_ID, ME]]);
  await page.answer('readTicketsOf', { ok: true, tickets: [] });
  assert.deepEqual(page.shown().mine, { kind: 'read', tickets: [] });
});

test('after a change, the event, the wallet’s tickets and its test XLM are each read once more', async () => {
  const page = await deskWithEvent();
  page.desk.walletSeen(connected(ME));
  await page.answer('readTicketsOf', { ok: true, tickets: ticketsOf(ME, 7) });
  page.asked.length = 0;

  let answered = 'not yet';
  const reading = page.desk.readAgain().then((tickets) => {
    answered = tickets;
  });
  assert.deepEqual([...page.asked].sort(), [['readEvent', CONTRACT_ID], ['readTicketsOf', CONTRACT_ID, ME]]);
  // The wallet card reads the wallet's test XLM again when this count rises.
  assert.equal(page.shown().balanceTurn, 1);
  await page.answer('readTicketsOf', { ok: true, tickets: ticketsOf(ME, 7, 64) });
  assert.equal(answered, 'not yet', 'the figures are not all read yet');
  await page.answer('readEvent', { ok: true, event: { ...EVENT, sold: 64, left: 36 } });
  await reading;
  assert.deepEqual(answered, ticketsOf(ME, 7, 64));
  assert.equal(page.shown().event.event.sold, 64);
  assert.deepEqual(page.shown().mine, { kind: 'read', tickets: ticketsOf(ME, 7, 64) });

  // A reading that fails in passing keeps what is shown, and answers no tickets.
  const again = page.desk.readAgain();
  await page.answer('readTicketsOf', { ok: false, reason: 'unreachable' });
  await page.answer('readEvent', { ok: false, reason: 'unreachable' });
  assert.equal(await again, null);
  assert.equal(page.shown().event.event.sold, 64);
  assert.deepEqual(page.shown().mine, { kind: 'read', tickets: ticketsOf(ME, 7, 64) });
  assert.equal(page.shown().balanceTurn, 2);

  // With no wallet connected, only the event is read again.
  const alone = await deskWithEvent();
  const nothing = alone.desk.readAgain();
  assert.deepEqual(alone.asked, [['readEvent', CONTRACT_ID]]);
  await alone.answer('readEvent', { ok: true, event: EVENT });
  assert.equal(await nothing, null);
});

test('a change reads the page again once it went through or was turned down, and never before or otherwise', async () => {
  const steps = [];
  const readAgain = async () => {
    steps.push('read again');
    return ticketsOf(ME, 7);
  };
  const changeWith = (answer) => async () => {
    steps.push('change');
    return answer;
  };

  const through = { ok: true, hash: 'a1' };
  assert.deepEqual(await changeThenRead(changeWith(through), readAgain), { change: through, tickets: ticketsOf(ME, 7) });
  const refused = { ok: false, reason: 'call-refused', code: 905, hash: null };
  assert.deepEqual(await changeThenRead(changeWith(refused), readAgain), { change: refused, tickets: ticketsOf(ME, 7) });
  assert.deepEqual(steps, ['change', 'read again', 'change', 'read again']);

  // A "no" in the wallet, or no connection: nothing changed, so nothing is read.
  steps.length = 0;
  for (const reason of ['user-declined', 'unreachable', 'needs-another-signature']) {
    const stopped = { ok: false, reason, hash: null };
    assert.deepEqual(await changeThenRead(changeWith(stopped), readAgain), { change: stopped, tickets: null });
  }
  assert.deepEqual(steps, ['change', 'change', 'change']);
});

/** Names from `lib/stellar/` that only work on what they are handed: they ask nobody. */
const ASK_NOBODY = new Set(['insideTellopPreview', 'explorerTxUrl', 'balanceToStroops', 'formatTestMoney', 'isAccountAddress']);
/** React runs what these are handed as the page draws. */
const RUN_AS_THE_PAGE_DRAWS = new Set(['useEffect', 'useLayoutEffect', 'useInsertionEffect', 'useState', 'useMemo']);

/**
 * The calls a file makes to `lib/stellar/`, by when they run: as the page
 * draws (in a component's own body, or in what React runs then, and in the
 * answers chained to those), or later (in a press's handler).
 */
function stellarCalls(file, text = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const taken = new Set();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !statement.moduleSpecifier.text.includes('lib/stellar/')) continue;
    const clause = statement.importClause;
    if (clause === undefined || clause.isTypeOnly) continue;
    assert.ok(clause.name === undefined && clause.namedBindings !== undefined && ts.isNamedImports(clause.namedBindings), `${file} takes lib/stellar by another kind of import`);
    for (const one of clause.namedBindings.elements) if (!one.isTypeOnly) taken.add(one.name.text);
  }
  const handedTo = (node) => {
    if (!ts.isCallExpression(node.parent)) return null;
    const callee = node.parent.expression;
    return ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : null;
  };
  const runsAsThePageDraws = (node) => {
    for (let at = node.parent; at !== undefined; at = at.parent) {
      if (!ts.isFunctionLike(at)) continue;
      if (at.parent === source) return true;
      const receiver = handedTo(at);
      if (receiver !== null && RUN_AS_THE_PAGE_DRAWS.has(receiver)) return true;
      if (receiver === null || !['then', 'catch', 'finally'].includes(receiver)) return false;
    }
    return true;
  };
  const found = { asThePageDraws: new Set(), later: new Set() };
  const walk = (node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && taken.has(node.expression.text) && !ASK_NOBODY.has(node.expression.text)) {
      (runsAsThePageDraws(node) ? found.asThePageDraws : found.later).add(node.expression.text);
    }
    ts.forEachChild(node, walk);
  };
  walk(source);
  return { asThePageDraws: [...found.asThePageDraws].sort(), later: [...found.later].sort() };
}

test('as the page draws, its files ask Varial one thing and the network nothing; every change waits for a press', () => {
  // The server page reads the contract's record from the project's own folder: no network.
  assert.deepEqual(stellarCalls('app/page.tsx'), { asThePageDraws: ['loadContractRecord'], later: [] });
  assert.deepEqual(stellarCalls('app/wallet-card.tsx'), { asThePageDraws: ['freighterStatus'], later: ['connectWallet', 'fundWithTestMoney', 'loadBalances'] });
  // The desk is handed its two readings; the page itself calls neither.
  assert.deepEqual(stellarCalls('app/tickets-area.tsx'), { asThePageDraws: [], later: ['buyTicket'] });
  assert.deepEqual(stellarCalls('app/tickets-mine.tsx'), { asThePageDraws: [], later: ['giveTicket'] });
  assert.deepEqual(stellarCalls('app/tickets-owner.tsx'), { asThePageDraws: [], later: ['markTicketUsed', 'readTicket', 'takeMoney'] });
  for (const file of ['app/tickets-parts.tsx', 'app/copy-line.tsx', 'app/tickets-desk.ts', 'app/tickets-view.ts', 'app/wallet-seen.ts']) {
    assert.deepEqual(stellarCalls(file), { asThePageDraws: [], later: [] }, file);
  }
});

test('that reading of the files does catch a call as the page draws: in an effect, in a chained answer and in the drawing itself', () => {
  const area = readFileSync(new URL('../app/tickets-area.tsx', import.meta.url), 'utf8');
  const card = readFileSync(new URL('../app/wallet-card.tsx', import.meta.url), 'utf8');
  for (const [file, text, from, to, caught] of [
    ['app/tickets-area.tsx', area, 'desk.pageOpened();', "desk.pageOpened();\n    void buyTicket('C', 'G');", ['buyTicket']],
    ['app/tickets-area.tsx', area, 'const [busy, setBusy] = useState(false);', "const [busy, setBusy] = useState(false);\n  void readTicketsOf('C', 'G');", ['readTicketsOf']],
    ['app/wallet-card.tsx', card, 'if (wanted) setWallet(', 'void connectWallet();\n      if (wanted) setWallet(', ['connectWallet', 'freighterStatus']],
  ]) {
    assert.equal(text.split(from).length, 2, `the plant's place is not unique: ${from}`);
    assert.deepEqual(stellarCalls(file, text.replace(from, to)).asThePageDraws, caught, `${caught[0]} as the page draws was not caught`);
  }
});
