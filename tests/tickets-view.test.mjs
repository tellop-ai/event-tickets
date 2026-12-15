/**
 * What the tickets page decides to show (`app/tickets-view.ts`,
 * `app/wallet-seen.ts`), held rule by rule, in English and in Turkish.
 *
 * Held here:
 *  - what the page sees of the wallet card: where the wallet stands and, once
 *    connected, its test XLM in smallest units (none yet is 0);
 *  - when "Buy a ticket" can be pressed and why it rests, each limit exactly on
 *    it and one on each side: the last ticket, the most tickets for one wallet,
 *    the ticket price;
 *  - each of the contract's refusals in its own words (905 to 910, OpenZeppelin's
 *    200 and 201, the test money's 10), a buy that lost a race in its own, and
 *    the kit's words for every other reason;
 *  - the number of the ticket just bought is the one the wallet's list did not
 *    have before, never a guess;
 *  - what a person types at the door and as a friend's address;
 *  - a reading that fails in passing keeps what the page already shows, and a
 *    cleared test network is a state of its own;
 *  - the example adds up.
 *
 * Every function is called and its answer checked. Nothing reaches the network.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { problemWords } from '../app/stellar-problems.ts';
import {
  EXAMPLE_TICKETS,
  buyLostRace,
  buyRestWords,
  buyView,
  changedThePage,
  eventAfterReading,
  exampleFigures,
  focusAfterStep,
  isOrganizer,
  leftWords,
  mineAfterReading,
  moneyWords,
  newTicketNumber,
  readFriendAddress,
  readTicketNumber,
  refusalWords,
  typedFriendWords,
  typedNumberWords,
} from '../app/tickets-view.ts';
import { walletSeen } from '../app/wallet-seen.ts';
import { MESSAGES, t } from '../lib/i18n/index.js';
import { STELLAR_PROBLEMS, STROOPS_PER_UNIT } from '../lib/stellar/network.ts';

import { BENEFICIARY, CONTRACT_ID, FRIEND, WALLET } from './fixtures/stellar/fake-network.mjs';

const LANGUAGES = ['en', 'tr'];
const XLM = STROOPS_PER_UNIT;
const ME = WALLET.publicKey();
const MY_FRIEND = FRIEND.publicKey();
const ORGANIZER = BENEFICIARY.publicKey();

/** An event as `readEvent` gives it: 5 test XLM a ticket, 63 of 100 sold. */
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
const holding = (...numbers) => ({ kind: 'read', tickets: numbers.map((number) => ({ number, holder: ME, used: false })) });

test('the page sees where the wallet stands, and a connected wallet’s test XLM in smallest units', () => {
  const reading = { kind: 'reading' };
  for (const kind of ['checking', 'preview', 'missing']) assert.deepEqual(walletSeen({ kind }, reading), { kind });
  // Found but not connected yet, and while Varial is asked: both are "not connected" to the page.
  assert.deepEqual(walletSeen({ kind: 'ready', problem: null }, reading), { kind: 'not-connected' });
  assert.deepEqual(walletSeen({ kind: 'connecting' }, reading), { kind: 'not-connected' });
  // Another network: the page gets no address to act for.
  assert.deepEqual(walletSeen({ kind: 'wrong-network', address: ME, busy: false }, reading), { kind: 'wrong-network' });
  const wallet = { kind: 'connected', address: ME };
  assert.deepEqual(walletSeen(wallet, reading), connected('reading'));
  // A reading that failed is not a reading still underway: the page must not say "reading" for it.
  assert.deepEqual(walletSeen(wallet, { kind: 'problem', reason: 'unreachable' }), connected('unread'));
  assert.deepEqual(walletSeen(wallet, { kind: 'not-funded' }), connected(0n));
  assert.deepEqual(walletSeen(wallet, { kind: 'funded', testMoney: '12.5000000' }), connected(125_000_000n));
  assert.deepEqual(walletSeen(wallet, { kind: 'funded', testMoney: '10000.0000000' }), connected(10_000n * XLM));
  // A balance that is not a number is not guessed at.
  assert.deepEqual(walletSeen(wallet, { kind: 'funded', testMoney: 'plenty' }), connected('unread'));
});

test('“Buy a ticket” can be pressed only by a connected wallet that can pay and may hold one more', () => {
  const event = eventWith();
  assert.deepEqual(buyView(connected(10_000n * XLM), event, holding()), { kind: 'ready', buyer: ME });
  // The wallet: no wallet runs inside Tellop's preview; none found, none connected, another network.
  assert.deepEqual(buyView({ kind: 'preview' }, event, { kind: 'none' }), { kind: 'resting', why: 'preview' });
  assert.deepEqual(buyView({ kind: 'checking' }, event, { kind: 'none' }), { kind: 'resting', why: 'looking' });
  // Each of the three says its own true reason, the one the wallet card gives beside it.
  assert.deepEqual(buyView({ kind: 'missing' }, event, { kind: 'none' }), { kind: 'resting', why: 'no-wallet' });
  assert.deepEqual(buyView({ kind: 'wrong-network' }, event, { kind: 'none' }), { kind: 'resting', why: 'other-network' });
  assert.deepEqual(buyView({ kind: 'not-connected' }, event, { kind: 'none' }), { kind: 'resting', why: 'needs-wallet' });
  // Until the wallet's test XLM and its tickets are read, nothing is assumed.
  assert.deepEqual(buyView(connected('reading'), event, holding()), { kind: 'resting', why: 'reading' });
  assert.deepEqual(buyView(connected(10n * XLM), event, { kind: 'reading' }), { kind: 'resting', why: 'reading' });
  assert.deepEqual(buyView(connected(10n * XLM), event, { kind: 'none' }), { kind: 'resting', why: 'reading' });
  // A reading that failed is not underway: the reason names which one, so the words can point to its "Try again".
  assert.deepEqual(buyView(connected('unread'), event, holding()), { kind: 'resting', why: 'wallet-unread' });
  assert.deepEqual(buyView(connected('unread'), event, { kind: 'reading' }), { kind: 'resting', why: 'wallet-unread' });
  assert.deepEqual(buyView(connected(10n * XLM), event, { kind: 'problem', reason: 'unreachable' }), { kind: 'resting', why: 'tickets-unread' });
  assert.deepEqual(buyView(connected('reading'), event, { kind: 'problem', reason: 'unreachable' }), { kind: 'resting', why: 'tickets-unread' });
  assert.deepEqual(buyView(connected(0n), event, holding()), { kind: 'resting', why: 'no-test-money' });
});

test('the limits of a buy, each exactly on it and one on each side', () => {
  const rich = connected(10_000n * XLM);
  // The last ticket can be bought; with none left, nobody can buy, whatever their wallet.
  assert.equal(buyView(rich, eventWith({ sold: 99, left: 1 }), holding()).kind, 'ready');
  for (const wallet of [rich, { kind: 'preview' }, { kind: 'not-connected' }, connected(0n)]) {
    assert.deepEqual(buyView(wallet, eventWith({ sold: 100, left: 0 }), holding()), { kind: 'resting', why: 'sold-out' });
  }
  // The most for one wallet is 4: with 3 it buys, with 4 or more it rests.
  assert.equal(buyView(rich, eventWith(), holding(1, 2, 3)).kind, 'ready');
  assert.deepEqual(buyView(rich, eventWith(), holding(1, 2, 3, 4)), { kind: 'resting', why: 'holds-most' });
  assert.deepEqual(buyView(rich, eventWith(), holding(1, 2, 3, 4, 5)), { kind: 'resting', why: 'holds-most' });
  assert.equal(buyView(rich, eventWith({ mostPerWallet: 5 }), holding(1, 2, 3, 4)).kind, 'ready');
  // The price is 5 test XLM: one smallest unit less rests; exactly the price and more are let through.
  assert.deepEqual(buyView(connected(5n * XLM - 1n), eventWith(), holding()), { kind: 'resting', why: 'too-little' });
  assert.equal(buyView(connected(5n * XLM), eventWith(), holding()).kind, 'ready');
  assert.equal(buyView(connected(5n * XLM + 1n), eventWith(), holding()).kind, 'ready');
});

test('each reason “Buy a ticket” rests has its own words, in both languages', () => {
  const reasons = ['sold-out', 'preview', 'looking', 'no-wallet', 'other-network', 'needs-wallet', 'wallet-unread', 'tickets-unread', 'reading', 'no-test-money', 'holds-most', 'too-little'];
  for (const locale of LANGUAGES) {
    const words = reasons.map((why) => buyRestWords(why, eventWith(), locale));
    assert.equal(new Set(words).size, reasons.length, `${locale}: two reasons share their words`);
    for (const line of words) assert.ok(line.trim().length > 0 && !line.includes('tickets.') && !line.includes('{'), line);
    // Inside Tellop's preview it is the kit's own hint to open the app in the browser.
    assert.equal(buyRestWords('preview', eventWith(), locale), problemWords('open-in-browser', locale));
    assert.ok(buyRestWords('holds-most', eventWith({ mostPerWallet: 4 }), locale).includes('4'));
    // No Varial here and another network are said in the wallet card's own words, so the two never differ.
    assert.equal(buyRestWords('no-wallet', eventWith(), locale), problemWords('wallet-missing', locale));
    assert.equal(buyRestWords('other-network', eventWith(), locale), t('wallet.wrongNetwork', locale));
    // A reading that failed points to the button that reads again, by that button's own words.
    for (const why of ['wallet-unread', 'tickets-unread']) assert.ok(buyRestWords(why, eventWith(), locale).includes(t('wallet.tryAgain', locale)), why);
    assert.ok(buyRestWords('tickets-unread', eventWith(), locale).includes(t('tickets.mineTitle', locale)));
  }
});

test('a change reads the page again only when it altered what the page shows', () => {
  assert.equal(changedThePage({ ok: true }), true);
  // The contract turned it down: what the page showed was old.
  assert.equal(changedThePage({ ok: false, reason: 'call-refused' }), true);
  // It never reached the contract: a "no" in the wallet, no connection, a wrong value.
  for (const reason of ['user-declined', 'unreachable', 'invalid-address', 'needs-another-signature']) {
    assert.equal(changedThePage({ ok: false, reason }), false, reason);
  }
});

test('each step of “Give to a friend” moves the keyboard’s place to what replaced the pressed control', () => {
  assert.equal(focusAfterStep('closed', 'typing'), 'address');
  assert.equal(focusAfterStep('typing', 'confirming'), 'question');
  // A give that was turned down goes back to the address.
  assert.equal(focusAfterStep('confirming', 'typing'), 'address');
  // Cancel, from either step, goes back to the button that opened the form.
  assert.equal(focusAfterStep('typing', 'closed'), 'opener');
  assert.equal(focusAfterStep('confirming', 'closed'), 'opener');
  // Nothing moved: a first drawing takes the keyboard's place nowhere.
  for (const step of ['closed', 'typing', 'confirming']) assert.equal(focusAfterStep(step, step), null);
});

/** The contract's refusals: the number, the change it is met in, and the message that says it. */
const REFUSALS = [
  [905, 'buy', 'tickets.refusedSoldOut'],
  [906, 'buy', 'tickets.refusedYouHoldMost'],
  [906, 'give', 'tickets.refusedFriendHoldsMost'],
  [907, 'buy', 'tickets.refusedNotEnough'],
  [10, 'buy', 'tickets.refusedNotEnough'],
  [908, 'give', 'tickets.refusedUsedGive'],
  [908, 'door', 'tickets.refusedUsedDoor'],
  [909, 'give', 'tickets.refusedToEvent'],
  [910, 'take', 'tickets.refusedNothingWaiting'],
  [200, 'door', 'tickets.refusedNoSuchTicket'],
  [200, 'give', 'tickets.refusedNoSuchTicket'],
  [201, 'give', 'tickets.refusedNotYours'],
];

test('each refusal number of the contract is said in its own words, in both languages', () => {
  for (const locale of LANGUAGES) {
    const general = problemWords('call-refused', locale);
    for (const [code, action, key] of REFUSALS) {
      const words = refusalWords(action, { reason: 'call-refused', code, hash: null }, locale);
      assert.equal(words, MESSAGES[locale][key], `${locale} ${code} ${action}`);
      assert.notEqual(words, general, `${locale} ${code} ${action} fell back to the general words`);
    }
    // The same number reads differently where it means something different.
    assert.notEqual(refusalWords('buy', { reason: 'call-refused', code: 906 }, locale), refusalWords('give', { reason: 'call-refused', code: 906 }, locale));
    assert.notEqual(refusalWords('give', { reason: 'call-refused', code: 908 }, locale), refusalWords('door', { reason: 'call-refused', code: 908 }, locale));
    // A number with no words of its own, and the test money's 10 outside a buy, read as the kit's general refusal.
    for (const [action, code] of [['buy', 999], ['give', 10], ['take', 10], ['door', 904], ['buy', 0]]) {
      assert.equal(refusalWords(action, { reason: 'call-refused', code, hash: null }, locale), general, `${locale} ${action} ${code}`);
    }
  }
});

test('a buy that lost a race says so; a refusal before anything was sent does not', () => {
  const sentAndFailed = { reason: 'call-refused', hash: 'ab'.repeat(32) };
  assert.equal(buyLostRace('buy', sentAndFailed), true);
  // Not sent (no reference), refused with a number, another change, another reason: none is a lost race.
  assert.equal(buyLostRace('buy', { reason: 'call-refused', hash: null }), false);
  assert.equal(buyLostRace('buy', { reason: 'call-refused' }), false);
  assert.equal(buyLostRace('buy', { ...sentAndFailed, code: 905 }), false);
  assert.equal(buyLostRace('give', sentAndFailed), false);
  assert.equal(buyLostRace('buy', { reason: 'still-pending', hash: 'ab'.repeat(32) }), false);
  for (const locale of LANGUAGES) {
    assert.equal(refusalWords('buy', sentAndFailed, locale), MESSAGES[locale]['tickets.buyRace']);
    assert.equal(refusalWords('buy', { reason: 'call-refused', hash: null }, locale), problemWords('call-refused', locale));
    assert.equal(refusalWords('give', sentAndFailed, locale), problemWords('call-refused', locale));
  }
});

test('every other reason a call can give reads as the kit’s own words, never as a bare reason', () => {
  for (const locale of LANGUAGES) {
    for (const reason of STELLAR_PROBLEMS.filter((one) => one !== 'call-refused')) {
      for (const action of ['buy', 'give', 'door', 'take']) {
        // A number beside another reason changes nothing: only a refusal of the contract carries one.
        assert.equal(refusalWords(action, { reason, code: 905, hash: null }, locale), problemWords(reason, locale), `${locale} ${reason}`);
      }
    }
  }
});

test('the ticket just bought is the one the wallet did not hold before', () => {
  const ticket = (number) => ({ number, holder: ME, used: false });
  assert.equal(newTicketNumber([], [ticket(1)]), 1);
  assert.equal(newTicketNumber([ticket(3)], [ticket(3), ticket(64)]), 64);
  // A ticket given away in another window at the same moment does not confuse it.
  assert.equal(newTicketNumber([ticket(3), ticket(8)], [ticket(8), ticket(64)]), 64);
  // It cannot be told: a list was not read, nothing is new, or two are new.
  assert.equal(newTicketNumber(null, [ticket(1)]), null);
  assert.equal(newTicketNumber([ticket(1)], null), null);
  assert.equal(newTicketNumber([ticket(1)], [ticket(1)]), null);
  assert.equal(newTicketNumber([], [ticket(1), ticket(2)]), null);
});

test('a ticket number typed at the door is digits only, from 1', () => {
  assert.deepEqual(readTicketNumber('12'), { ok: true, number: 12 });
  assert.deepEqual(readTicketNumber('  12 '), { ok: true, number: 12 });
  assert.deepEqual(readTicketNumber('007'), { ok: true, number: 7 });
  for (const empty of ['', '   ']) assert.deepEqual(readTicketNumber(empty), { ok: false, problem: 'empty' });
  for (const typed of ['1.5', '1,5', '-1', '+1', '12a', 'twelve', '1 2', '١٢', '1e3']) {
    assert.deepEqual(readTicketNumber(typed), { ok: false, problem: 'not-digits' }, typed);
  }
  // The edges: 0 is no ticket, 1 is the first; the largest number the contract can count, and one past it.
  assert.deepEqual(readTicketNumber('0'), { ok: false, problem: 'no-such-ticket' });
  assert.deepEqual(readTicketNumber('1'), { ok: true, number: 1 });
  assert.deepEqual(readTicketNumber('4294967295'), { ok: true, number: 4_294_967_295 });
  assert.deepEqual(readTicketNumber('4294967296'), { ok: false, problem: 'no-such-ticket' });
  assert.deepEqual(readTicketNumber('999999999999'), { ok: false, problem: 'no-such-ticket' });
  assert.deepEqual(readTicketNumber('9999999999999'), { ok: false, problem: 'not-digits' });
  for (const locale of LANGUAGES) {
    const words = ['empty', 'not-digits', 'no-such-ticket'].map((problem) => typedNumberWords(problem, locale));
    assert.equal(new Set(words).size, 3, locale);
    assert.equal(words[2], MESSAGES[locale]['tickets.refusedNoSuchTicket']);
  }
});

test('a friend’s address is a wallet’s, and never the holder’s own', () => {
  assert.deepEqual(readFriendAddress(MY_FRIEND, ME), { ok: true, to: MY_FRIEND });
  assert.deepEqual(readFriendAddress(`  ${MY_FRIEND}\n`, ME), { ok: true, to: MY_FRIEND });
  assert.deepEqual(readFriendAddress('', ME), { ok: false, problem: 'empty' });
  assert.deepEqual(readFriendAddress('   ', ME), { ok: false, problem: 'empty' });
  assert.deepEqual(readFriendAddress(ME, ME), { ok: false, problem: 'yourself' });
  // A contract's address (the event itself, or any other), a wallet's in small letters, one character short.
  for (const typed of [CONTRACT_ID, MY_FRIEND.toLowerCase(), MY_FRIEND.slice(0, -1), 'my friend']) {
    assert.deepEqual(readFriendAddress(typed, ME), { ok: false, problem: 'not-a-wallet' }, typed);
  }
  for (const locale of LANGUAGES) {
    const words = ['empty', 'not-a-wallet', 'yourself'].map((problem) => typedFriendWords(problem, locale));
    assert.equal(new Set(words).size, 3, locale);
    assert.equal(words[1], problemWords('invalid-address', locale));
  }
});

test('a reading that fails in passing keeps what is shown; a cleared test network is its own state', () => {
  const event = eventWith();
  const shown = { kind: 'read', event };
  assert.deepEqual(eventAfterReading({ kind: 'reading' }, { ok: true, event }), shown);
  assert.deepEqual(eventAfterReading({ kind: 'reading' }, { ok: false, reason: 'unreachable' }), { kind: 'problem', reason: 'unreachable' });
  assert.deepEqual(eventAfterReading({ kind: 'reading' }, { ok: false, reason: 'no-such-call' }), { kind: 'problem', reason: 'no-such-call' });
  assert.equal(eventAfterReading(shown, { ok: false, reason: 'busy' }), shown);
  // The contract is gone: the old event is never kept on the page.
  assert.deepEqual(eventAfterReading(shown, { ok: false, reason: 'contract-not-found' }), { kind: 'cleared' });
  assert.deepEqual(eventAfterReading({ kind: 'reading' }, { ok: false, reason: 'contract-not-found' }), { kind: 'cleared' });
  const sold = eventWith({ sold: 64, left: 36 });
  assert.deepEqual(eventAfterReading(shown, { ok: true, event: sold }), { kind: 'read', event: sold });

  const mine = holding(3);
  assert.deepEqual(mineAfterReading({ kind: 'reading' }, { ok: true, tickets: mine.tickets }), mine);
  assert.deepEqual(mineAfterReading({ kind: 'reading' }, { ok: false, reason: 'busy' }), { kind: 'problem', reason: 'busy' });
  assert.equal(mineAfterReading(mine, { ok: false, reason: 'busy' }), mine);
  assert.deepEqual(mineAfterReading(mine, { ok: true, tickets: [] }), { kind: 'read', tickets: [] });
});

test('money and counts are written for a person, in each language’s own way', () => {
  assert.equal(moneyWords(5n * XLM, 'en'), '5 test XLM');
  assert.equal(moneyWords(5n * XLM, 'tr'), '5 test XLM');
  assert.equal(moneyWords(125_000_000n, 'en'), '12.5 test XLM');
  assert.equal(moneyWords(125_000_000n, 'tr'), '12,5 test XLM');
  assert.equal(moneyWords(1_000n * XLM, 'en'), '1,000 test XLM');
  assert.equal(moneyWords(1_000n * XLM, 'tr'), '1.000 test XLM');
  assert.equal(moneyWords(0n, 'en'), '0 test XLM');
  for (const locale of LANGUAGES) {
    assert.equal(leftWords(eventWith({ sold: 100, left: 0 }), locale), t('tickets.soldOut', locale));
    for (const left of [1, 37, 100]) {
      const words = leftWords(eventWith({ sold: 100 - left, left }), locale);
      assert.ok(words.includes(String(left)) && words.includes('100') && !words.includes('{'), `${locale} ${words}`);
      assert.notEqual(words, t('tickets.soldOut', locale));
    }
  }
});

test('only the wallet the event was published with is the organizer’s', () => {
  const event = eventWith();
  assert.equal(isOrganizer(connected(1n, ORGANIZER), event), true);
  assert.equal(isOrganizer(connected(1n, ME), event), false);
  for (const kind of ['checking', 'preview', 'missing', 'not-connected', 'wrong-network']) assert.equal(isOrganizer({ kind }, event), false, kind);
});

test('the example adds up: an event with tickets left, one valid ticket and one used', () => {
  // Nothing here reads the contract's values file: a person changes those on Tellop's Stellar page.
  for (const locale of LANGUAGES) {
    const example = exampleFigures(locale);
    assert.equal(example.name, t('tickets.exampleEventName', locale));
    assert.equal(example.price, 5n * XLM);
    assert.equal(example.sold + example.left, example.ticketCount);
    assert.ok(example.used <= example.sold && example.left > 0 && example.mostPerWallet === 4);
  }
  assert.deepEqual(EXAMPLE_TICKETS.map((ticket) => ticket.used), [false, true]);
  for (const ticket of EXAMPLE_TICKETS) assert.ok(ticket.number >= 1 && ticket.number <= exampleFigures('en').sold);
});
