/**
 * What the tickets page shows, decided apart from how it is drawn.
 *
 * Everything here is pure: it takes what the page knows (where the wallet
 * stands, the event as the contract gave it, the wallet's tickets, how a
 * change ended) and answers what to show: whether "Buy a ticket" can be
 * pressed and why not, each refusal of the contract in its own words, the
 * number of the ticket just bought, what was typed at the door or as a
 * friend's address. The pieces that draw (`tickets-parts.tsx`,
 * `tickets-area.tsx`, `tickets-mine.tsx`, `tickets-owner.tsx`) only call it,
 * so `tests/tickets-view.test.mjs` can hold each rule without a browser.
 *
 * Money is counted in the test money's smallest units, as a `bigint`.
 */

import { formatDecimal } from '../lib/format.js';
import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { STROOPS_PER_UNIT, formatTestMoney, isAccountAddress } from '../lib/stellar/network.ts';
import type { StellarProblem } from '../lib/stellar/network.ts';
import type { EventInfo, EventReading, Ticket, TicketsReading } from '../lib/stellar/tickets.ts';

import { problemWords } from './stellar-problems.ts';
import type { WalletSeen } from './wallet-seen.ts';

/* ------------------------------------------------------------------------ */
/* The event                                                                */
/* ------------------------------------------------------------------------ */

/** The figures the event card draws: the published event's, or the example's. */
export type EventFigures = Pick<EventInfo, 'name' | 'price' | 'ticketCount' | 'sold' | 'used' | 'left' | 'mostPerWallet'>;

/** Where the event stands on the page. */
export type EventState =
  /** The contract is not published yet: the page shows the example and what to fill in. */
  | { readonly kind: 'not-published' }
  | { readonly kind: 'reading' }
  | { readonly kind: 'read'; readonly event: EventInfo }
  /** The contract no longer answers: the test network was cleared. */
  | { readonly kind: 'cleared' }
  | { readonly kind: 'problem'; readonly reason: StellarProblem };

/** The event's state after a reading of it. A reading that fails in passing keeps an event already shown. */
export function eventAfterReading(shown: EventState, reading: EventReading): EventState {
  if (reading.ok) return { kind: 'read', event: reading.event };
  if (reading.reason === 'contract-not-found') return { kind: 'cleared' };
  return shown.kind === 'read' ? shown : { kind: 'problem', reason: reading.reason };
}

/** The example event, drawn before anything is published. It asks nothing of the network. */
export function exampleFigures(locale: Locale): EventFigures {
  return {
    name: t('tickets.exampleEventName', locale),
    price: BigInt(5) * STROOPS_PER_UNIT,
    ticketCount: 100,
    sold: 63,
    used: 12,
    left: 37,
    mostPerWallet: 4,
  };
}

/** The example's two tickets: one valid, one used at the door. */
export const EXAMPLE_TICKETS: readonly { readonly number: number; readonly used: boolean }[] = Object.freeze([
  Object.freeze({ number: 12, used: false }),
  Object.freeze({ number: 7, used: true }),
]);

/** An amount of test money in words, like "5 test XLM". */
export function moneyWords(amount: bigint, locale: Locale): string {
  return t('stellar.testMoney', locale, { amount: formatDecimal(formatTestMoney(amount), locale) });
}

/** How many tickets are left, in words: "37 of 100 tickets left", or "Sold out". */
export function leftWords(figures: EventFigures, locale: Locale): string {
  if (figures.left === 0) return t('tickets.soldOut', locale);
  return t('tickets.left', locale, { left: String(figures.left), count: String(figures.ticketCount) });
}

/** Whether the connected wallet is the organizer's: only that wallet sees the door and the collected test XLM. */
export function isOrganizer(wallet: WalletSeen, event: EventInfo): boolean {
  return wallet.kind === 'connected' && wallet.address === event.owner;
}

/* ------------------------------------------------------------------------ */
/* The wallet's own tickets                                                 */
/* ------------------------------------------------------------------------ */

/** Where the connected wallet's tickets stand on the page. */
export type MineState =
  /** No wallet is connected, so there is nothing to read. */
  | { readonly kind: 'none' }
  | { readonly kind: 'reading' }
  | { readonly kind: 'read'; readonly tickets: readonly Ticket[] }
  | { readonly kind: 'problem'; readonly reason: StellarProblem };

/** The wallet's tickets after a reading of them. A reading that fails in passing keeps tickets already shown. */
export function mineAfterReading(shown: MineState, reading: TicketsReading): MineState {
  if (reading.ok) return { kind: 'read', tickets: reading.tickets };
  return shown.kind === 'read' ? shown : { kind: 'problem', reason: reading.reason };
}

/** Reads the event and the wallet's tickets once more, after a change, and answers the tickets (`null` when they could not be read). */
export type ReadAgain = () => Promise<readonly Ticket[] | null>;

/**
 * The number of the ticket that `after` holds and `before` did not: the one
 * just bought. `null` when it cannot be told (a list was not read, or the
 * lists differ by more or less than one ticket). Never taken from the buy's
 * trial run: another wallet may have bought that number first.
 */
export function newTicketNumber(before: readonly Ticket[] | null, after: readonly Ticket[] | null): number | null {
  if (before === null || after === null) return null;
  const held = new Set(before.map((ticket) => ticket.number));
  const fresh = after.filter((ticket) => !held.has(ticket.number));
  return fresh.length === 1 && fresh[0] !== undefined ? fresh[0].number : null;
}

/* ------------------------------------------------------------------------ */
/* Buy a ticket                                                             */
/* ------------------------------------------------------------------------ */

/** Why "Buy a ticket" rests. */
export type BuyRest =
  | 'sold-out'
  | 'preview'
  | 'looking'
  | 'no-wallet'
  | 'other-network'
  | 'needs-wallet'
  | 'wallet-unread'
  | 'tickets-unread'
  | 'reading'
  | 'no-test-money'
  | 'holds-most'
  | 'too-little';

/** Whether "Buy a ticket" can be pressed and, when it rests, why. */
export type BuyView = { readonly kind: 'ready'; readonly buyer: string } | { readonly kind: 'resting'; readonly why: BuyRest };

const resting = (why: BuyRest): BuyView => ({ kind: 'resting', why });

/**
 * Whether the wallet can buy now. The reasons are asked in this order: what
 * is true for everyone first (sold out), then the wallet (no wallet can run
 * inside Tellop's preview; none in this browser; set to another network; not
 * connected), then what the connected wallet holds: its tickets (the most for
 * one wallet) and its test XLM (none yet, or less than the price). A reading
 * that failed is never shown as a reading still underway: nothing is being
 * read then, and the words point to "Try again". A wallet with exactly the
 * price is let through: the contract and the test money decide, and their
 * refusals have their words.
 */
export function buyView(wallet: WalletSeen, event: EventInfo, mine: MineState): BuyView {
  if (event.left === 0) return resting('sold-out');
  if (wallet.kind === 'preview') return resting('preview');
  if (wallet.kind === 'checking') return resting('looking');
  if (wallet.kind === 'missing') return resting('no-wallet');
  if (wallet.kind === 'wrong-network') return resting('other-network');
  if (wallet.kind !== 'connected') return resting('needs-wallet');
  if (wallet.testMoney === 'unread') return resting('wallet-unread');
  if (mine.kind === 'problem') return resting('tickets-unread');
  if (wallet.testMoney === 'reading' || mine.kind !== 'read') return resting('reading');
  if (wallet.testMoney === BigInt(0)) return resting('no-test-money');
  if (mine.tickets.length >= event.mostPerWallet) return resting('holds-most');
  if (wallet.testMoney < event.price) return resting('too-little');
  return { kind: 'ready', buyer: wallet.address };
}

/** Why "Buy a ticket" rests, in words. */
export function buyRestWords(why: BuyRest, event: EventInfo, locale: Locale): string {
  switch (why) {
    case 'sold-out':
      return t('tickets.buySoldOut', locale);
    case 'preview':
      return problemWords('open-in-browser', locale);
    case 'looking':
      return t('wallet.checking', locale);
    case 'no-wallet':
      return problemWords('wallet-missing', locale);
    case 'other-network':
      return t('wallet.wrongNetwork', locale);
    case 'needs-wallet':
      return t('tickets.buyNeedsWallet', locale);
    case 'wallet-unread':
      return t('tickets.buyWalletUnread', locale);
    case 'tickets-unread':
      return t('tickets.buyTicketsUnread', locale);
    case 'reading':
      return t('tickets.buyReading', locale);
    case 'no-test-money':
      return t('tickets.buyNeedsTestMoney', locale);
    case 'holds-most':
      return t('tickets.buyHoldsMost', locale, { most: String(event.mostPerWallet) });
    case 'too-little':
      return t('tickets.buyTooLittle', locale);
  }
}

/* ------------------------------------------------------------------------ */
/* Refusals                                                                 */
/* ------------------------------------------------------------------------ */

/** The four changes a wallet can ask of the contract. */
export type TicketAction = 'buy' | 'give' | 'door' | 'take';

/** A call that did not go ahead, as `lib/stellar/tickets.ts` answers it. */
export type TicketProblem = { readonly reason: StellarProblem; readonly code?: number; readonly hash?: string | null };

/**
 * The message for one of the contract's refusal numbers, or `null` for a
 * number this page has no words of its own for. 905 to 910 are the contract's
 * own; 200 and 201 are OpenZeppelin's (no ticket has this number; the ticket
 * is not in the sender's wallet); 10 is the test money's own, met by a buy
 * from a wallet whose test XLM covers the price but not the small amount the
 * network keeps back. Each key is written out, so that a word check can see it.
 */
function refusalKey(action: TicketAction, code: number | undefined): string | null {
  switch (code) {
    case 905:
      return 'tickets.refusedSoldOut';
    case 906:
      return action === 'give' ? 'tickets.refusedFriendHoldsMost' : 'tickets.refusedYouHoldMost';
    case 907:
      return 'tickets.refusedNotEnough';
    case 10:
      return action === 'buy' ? 'tickets.refusedNotEnough' : null;
    case 908:
      return action === 'give' ? 'tickets.refusedUsedGive' : 'tickets.refusedUsedDoor';
    case 909:
      return 'tickets.refusedToEvent';
    case 910:
      return 'tickets.refusedNothingWaiting';
    case 200:
      return 'tickets.refusedNoSuchTicket';
    case 201:
      return 'tickets.refusedNotYours';
    default:
      return null;
  }
}

/**
 * Whether a buy lost a race: it was sent, and the network turned it down with
 * no number of the contract's. Ticket numbers count up, so another wallet's
 * buy took the number this one was prepared for. The price did not move.
 */
export function buyLostRace(action: TicketAction, problem: TicketProblem): boolean {
  return action === 'buy' && problem.reason === 'call-refused' && problem.code === undefined && typeof problem.hash === 'string';
}

/**
 * The words for a change or a reading that did not go ahead: each of the
 * contract's refusals in its own words, a lost race in its own, and the kit's
 * words for every other reason.
 */
export function refusalWords(action: TicketAction, problem: TicketProblem, locale: Locale): string {
  if (problem.reason === 'call-refused') {
    const key = refusalKey(action, problem.code);
    if (key !== null) return t(key, locale);
    if (buyLostRace(action, problem)) return t('tickets.buyRace', locale);
  }
  return problemWords(problem.reason, locale);
}

/** Whether a change altered what the page shows: it went through, or the contract turned it down (the page's figures were old). */
export function changedThePage(change: { readonly ok: boolean; readonly reason?: StellarProblem }): boolean {
  return change.ok || change.reason === 'call-refused';
}

/* ------------------------------------------------------------------------ */
/* Give to a friend                                                         */
/* ------------------------------------------------------------------------ */

/** The steps of one ticket's give form: closed, typing the friend's address, or asking "this wallet?". */
export type GiveStepKind = 'closed' | 'typing' | 'confirming';

/**
 * Where the keyboard's place goes when the give form moves from one step to
 * the next. Each step takes the pressed control out of the page, so its place
 * moves to what replaced it: the address field, the question with the address
 * shown back, or the "Give to a friend" button again. `null` on the first
 * drawing: nothing moved.
 */
export function focusAfterStep(before: GiveStepKind, now: GiveStepKind): 'address' | 'question' | 'opener' | null {
  if (before === now) return null;
  if (now === 'typing') return 'address';
  return now === 'confirming' ? 'question' : 'opener';
}

/* ------------------------------------------------------------------------ */
/* What a person types                                                      */
/* ------------------------------------------------------------------------ */

/** The largest number a ticket can have: the contract counts tickets in 32 bits. */
const LARGEST_TICKET_NUMBER = 4_294_967_295;

/** A ticket number typed at the door, or why it is not one. */
export type TypedNumber =
  | { readonly ok: true; readonly number: number }
  | { readonly ok: false; readonly problem: 'empty' | 'not-digits' | 'no-such-ticket' };

/** Reads a ticket number as typed: digits only, from 1. Spaces around it are let go. */
export function readTicketNumber(typed: string): TypedNumber {
  const text = typed.trim();
  if (text === '') return { ok: false, problem: 'empty' };
  if (!/^[0-9]{1,12}$/.test(text)) return { ok: false, problem: 'not-digits' };
  const number = Number(text);
  if (number < 1 || number > LARGEST_TICKET_NUMBER) return { ok: false, problem: 'no-such-ticket' };
  return { ok: true, number };
}

/** Why a typed ticket number is not one, in words. */
export function typedNumberWords(problem: 'empty' | 'not-digits' | 'no-such-ticket', locale: Locale): string {
  if (problem === 'empty') return t('tickets.doorNumberEmpty', locale);
  if (problem === 'not-digits') return t('tickets.doorNumberDigits', locale);
  return t('tickets.refusedNoSuchTicket', locale);
}

/** A friend's wallet address typed for a gift, or why the ticket cannot go there. */
export type TypedFriend =
  | { readonly ok: true; readonly to: string }
  | { readonly ok: false; readonly problem: 'empty' | 'not-a-wallet' | 'yourself' };

/** Reads a friend's wallet address as typed. `own` is the holder's wallet: a gift to yourself changes nothing. */
export function readFriendAddress(typed: string, own: string): TypedFriend {
  const to = typed.trim();
  if (to === '') return { ok: false, problem: 'empty' };
  if (!isAccountAddress(to)) return { ok: false, problem: 'not-a-wallet' };
  if (to === own) return { ok: false, problem: 'yourself' };
  return { ok: true, to };
}

/** Why a typed friend's address cannot take the ticket, in words. */
export function typedFriendWords(problem: 'empty' | 'not-a-wallet' | 'yourself', locale: Locale): string {
  if (problem === 'empty') return t('tickets.giveEmpty', locale);
  if (problem === 'yourself') return t('tickets.giveToYourself', locale);
  return problemWords('invalid-address', locale);
}
